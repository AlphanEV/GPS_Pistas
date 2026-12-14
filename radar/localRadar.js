'use strict';

// ---------------------------------------------------------------------------
// Fuente de aeronaves para GPS Pistas.
//
// GPS Pistas sondea por HTTP la API de vuelos que vive en OTRO servidor
// (FrontMapaVuelos -> SQL Server DatosCIRUM). No se modifica nada de
// FrontMapaVuelos ni de LectorTransponder: aquí solo consumimos su
// endpoint tal como está hoy.
//
// Frente a una red entre servidores, este módulo agrega lo que el sondeo
// simple no tenía:
//   - reintento con espera creciente (no satura la red si el otro cae)
//   - purga de aeronaves rancias: si la fuente lleva mucho sin responder
//     se vacía el mapa en vez de dejar aviones congelados en pantalla
//   - recorte defensivo del lote (radarStore rechaza más de 500)
//   - diagnóstico consultable desde /api/radar/status
//
// Variables de entorno (todas opcionales salvo la URL):
//   LOCAL_RADAR_API_URL           URL completa del endpoint remoto
//   LOCAL_RADAR_INTERVAL_MS       cada cuánto se consulta             (5000)
//   LOCAL_RADAR_TIMEOUT_MS        timeout de cada petición            (8000)
//   LOCAL_RADAR_REINTENTO_MAX_MS  tope de la espera creciente        (60000)
//   LOCAL_RADAR_PURGA_MS          sin datos por más de esto -> vaciar (90000)
//                                 0 desactiva la purga
//   LOCAL_RADAR_MAX               máximo de aeronaves por lote         (500)
//   LOCAL_RADAR_TOKEN             si algún día la API pide token
// ---------------------------------------------------------------------------

const DEFAULTS = {
    intervalo: 5000,
    timeout: 8000,
    reintentoMax: 60000,
    purga: 90000,
    max: 500
};

function entero(valor, respaldo, minimo = 0) {
    const numero = Number(valor);
    if (!Number.isFinite(numero)) return respaldo;
    return Math.max(minimo, Math.trunc(numero));
}

function normalizarRespuesta(datos) {
    if (Array.isArray(datos)) return datos;
    if (datos && Array.isArray(datos.vuelos)) return datos.vuelos;
    if (datos && Array.isArray(datos.aircraft)) return datos.aircraft;
    return null;
}

function esperar(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// Diagnóstico vivo, legible desde rutas/rutas.js
const diagnostico = {
    url: '',
    activo: false,
    conectado: false,
    ultimoExitoEn: null,
    ultimoIntentoEn: null,
    ultimoError: null,
    fallosSeguidos: 0,
    latenciaMs: null,
    aeronavesUltimoLote: 0,
    purgado: false
};

function estadoFuenteRadar() {
    return { ...diagnostico };
}

function iniciarRadarLocal(io, radarStore) {
    const url = String(process.env.LOCAL_RADAR_API_URL || '').trim();
    if (!url) {
        console.log('Radar desactivado: falta LOCAL_RADAR_API_URL (endpoint de la API de vuelos).');
        return () => {};
    }

    const intervalo = Math.max(1000, entero(process.env.LOCAL_RADAR_INTERVAL_MS, DEFAULTS.intervalo));
    const timeout = Math.max(1000, entero(process.env.LOCAL_RADAR_TIMEOUT_MS, DEFAULTS.timeout));
    const reintentoMax = Math.max(intervalo, entero(process.env.LOCAL_RADAR_REINTENTO_MAX_MS, DEFAULTS.reintentoMax));
    const purga = entero(process.env.LOCAL_RADAR_PURGA_MS, DEFAULTS.purga);
    const maxAeronaves = Math.max(1, entero(process.env.LOCAL_RADAR_MAX, DEFAULTS.max, 1));
    const token = String(process.env.LOCAL_RADAR_TOKEN || '').trim();

    const cabeceras = { Accept: 'application/json', 'Accept-Encoding': 'gzip, deflate' };
    if (token) cabeceras['x-radar-token'] = token;

    let detenido = false;
    let espera = intervalo;

    diagnostico.url = url;
    diagnostico.activo = true;

    function emitir(delta) {
        io.to('radar-clientes').emit('radar:delta', delta);
    }

    async function consultar() {
        const inicio = Date.now();
        diagnostico.ultimoIntentoEn = new Date(inicio).toISOString();

        const respuesta = await fetch(url, {
            headers: cabeceras,
            signal: AbortSignal.timeout(timeout)
        });
        if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status} ${respuesta.statusText || ''}`.trim());

        const cuerpo = await respuesta.json();
        const vuelos = normalizarRespuesta(cuerpo);
        if (!vuelos) throw new Error('la respuesta no contiene una lista de aeronaves');

        // radarStore lanza RangeError arriba de 500; recortamos antes.
        const lote = vuelos.length > maxAeronaves ? vuelos.slice(0, maxAeronaves) : vuelos;
        if (vuelos.length > maxAeronaves) {
            console.warn(`Radar: la fuente envió ${vuelos.length} aeronaves; se toman las primeras ${maxAeronaves}.`);
        }

        const resultado = radarStore.reemplazar(lote);
        if (resultado.cambio) emitir(resultado.delta);

        diagnostico.latenciaMs = Date.now() - inicio;
        diagnostico.ultimoExitoEn = new Date().toISOString();
        diagnostico.aeronavesUltimoLote = resultado.estado.vuelos.length;
        diagnostico.purgado = false;

        if (!diagnostico.conectado) {
            console.log(`Radar: conexión establecida con ${url} — ${resultado.estado.vuelos.length} aeronaves, ${diagnostico.latenciaMs} ms.`);
            // Diagnóstico único (solo la primera vez que conecta, o cada vez
            // que se reconecta tras haber estado caído): imprime la primera
            // aeronave tal cual la manda la fuente, sin procesar. Sirve para
            // confirmar los nombres reales de campo. radarStore ya tolera
            // variaciones de mayúsculas/minúsculas y el prefijo "asa_" (ver
            // buscarCampo en radar/radarStore.js), pero si algún campo usa
            // un nombre totalmente distinto (por ejemplo "reg" en vez de
            // "matricula"), esto lo muestra para ajustarlo a mano.
            if (lote[0]) {
                console.log('Radar: primera aeronave cruda ->', JSON.stringify(lote[0]));
            }
        }
        diagnostico.conectado = true;
        diagnostico.fallosSeguidos = 0;
        diagnostico.ultimoError = null;
    }

    // Si la fuente lleva demasiado tiempo muda, es más seguro dejar el mapa
    // vacío que mostrar posiciones viejas como si fueran reales.
    function purgarSiHaceFalta() {
        if (!purga || diagnostico.purgado) return;
        const referencia = diagnostico.ultimoExitoEn ? Date.parse(diagnostico.ultimoExitoEn) : 0;
        if (!referencia || Date.now() - referencia < purga) return;
        if (radarStore.estado().vuelos.length === 0) {
            diagnostico.purgado = true;
            return;
        }

        const resultado = radarStore.reemplazar([]);
        if (resultado.cambio) emitir(resultado.delta);
        diagnostico.purgado = true;
        diagnostico.aeronavesUltimoLote = 0;
        console.warn(`Radar: sin datos desde hace más de ${Math.round(purga / 1000)} s; se limpió el mapa de aeronaves.`);
    }

    async function bucle() {
        console.log(`Radar activo: ${url} (cada ${intervalo} ms, timeout ${timeout} ms${token ? ', con token' : ''})`);

        while (!detenido) {
            try {
                await consultar();
                espera = intervalo;
            } catch (error) {
                const mensaje = error && error.message ? error.message : String(error);
                diagnostico.fallosSeguidos += 1;
                diagnostico.conectado = false;
                diagnostico.ultimoError = mensaje;

                // Primer fallo y luego cada ~60 intentos: evita inundar el log.
                if (diagnostico.fallosSeguidos === 1 || diagnostico.fallosSeguidos % 60 === 0) {
                    console.error(`Radar: fallo al consultar ${url} (intento ${diagnostico.fallosSeguidos}): ${mensaje}`);
                }

                purgarSiHaceFalta();
                espera = Math.min(reintentoMax, Math.max(intervalo, espera * 2));
            }

            if (detenido) break;
            await esperar(espera);
        }
    }

    bucle();

    return () => {
        detenido = true;
        diagnostico.activo = false;
    };
}

module.exports = { iniciarRadarLocal, normalizarRespuesta, estadoFuenteRadar };