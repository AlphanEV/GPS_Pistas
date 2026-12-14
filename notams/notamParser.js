'use strict';

// =======================================================
// notamParser.js - Lectura de Traduccion_Notams
// =======================================================
// Convierte el texto largo de la columna Traduccion_Notams en un
// objeto estructurado: fechas de vigencia + lista de ubicaciones
// reales (pista/rodaje/posición) usando notamGeoIndex.js.

const { construirIndice, normalizar, escaparRegex, normalizarNumeroPosicion } = require('./notamGeoIndex');
const { desambiguarLimitesIA } = require('./notamIA'); // IMPORTAR IA

// Etiquetas tal cual vienen redactadas en la traducción, EN EL ORDEN
// en que normalmente aparecen. Si el traductor agrega o quita alguna,
// el resto se sigue extrayendo igual (cada campo se corta hasta la
// siguiente etiqueta que sí exista en el texto).
const ETIQUETAS = [
    'Código Q',
    'Región FIR',
    'Tipo y categoría de NOTAM',
    'Nivel de vuelo afectado',
    'Tipo de tráfico afectado',
    'Propósito del NOTAM',
    'Altitud inferior afectada',
    'Altitud superior afectada',
    'Coordenadas del centro del área afectada',
    'Radio del área afectada (en millas náuticas)',
    'Aeropuerto',
    'Fecha y hora de inicio',
    'Fecha y hora de finalización',
    'Información adicional',
    'Descripción'
];

/**
 * Separa el texto plano en { "Nombre de etiqueta": "valor" }
 * usando la posición de cada etiqueta conocida dentro del texto.
 */
function extraerCampos(texto) {
    const cadena = String(texto || '');
    const posiciones = [];

    for (const etiqueta of ETIQUETAS) {
        const regex = new RegExp(`${escaparRegex(etiqueta)}\\s*:`, 'i');
        const coincidencia = regex.exec(cadena);
        if (coincidencia) {
            posiciones.push({ etiqueta, inicio: coincidencia.index, finEtiqueta: coincidencia.index + coincidencia[0].length });
        }
    }

    posiciones.sort((a, b) => a.inicio - b.inicio);

    const campos = {};
    for (let i = 0; i < posiciones.length; i++) {
        const actual = posiciones[i];
        const siguiente = posiciones[i + 1];
        const finValor = siguiente ? siguiente.inicio : cadena.length;
        campos[actual.etiqueta] = cadena.slice(actual.finEtiqueta, finValor).trim().replace(/\.\s*$/, '');
    }
    return campos;
}

// "06/01/2026 17:30 UTC" -> Date (UTC real)
function parsearFechaUTC(valor) {
    if (!valor) return null;
    const coincidencia = /(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})/.exec(valor);
    if (!coincidencia) return null;
    const [, dd, mm, yyyy, hh, min] = coincidencia;
    const fecha = new Date(Date.UTC(Number(yyyy), Number(mm) - 1, Number(dd), Number(hh), Number(min)));
    return Number.isNaN(fecha.getTime()) ? null : fecha;
}

// Nombres fonéticos OACI de una sola palabra: son tan ambiguos como una
// letra suelta (GOLF="campo de golf", LIMA=ciudad/fruta, KILO="kilómetro"...),
// así que se tratan igual: solo cuentan si hay una palabra de contexto cerca.
const FONETICOS_UNA_PALABRA = new Set([
    'ALFA', 'BRAVO', 'CHARLY', 'CHARLIE', 'DELTA', 'ECHO', 'FOX', 'FOXTROT',
    'GOLF', 'HOTEL', 'JULIET', 'JULIETT', 'KILO', 'LIMA'
]);

// Palabras que, si aparecen cerca (antes) de un código de una sola
// letra, confirman que sí se está hablando de un rodaje y no de una
// letra suelta que aparezca por casualidad en el texto (p. ej. restos
// del formato crudo ICAO "A) B) C) D)..." o abreviaturas de otros campos).
const CONTEXTO_RODAJE = ['RODAJE', 'RODAJES', 'TWY', 'TWYS', 'VIA ', 'CALLE DE RODAJE'];
const VENTANA_CONTEXTO = 30; // caracteres hacia atrás donde se busca la palabra de contexto

function tieneContextoDeRodajeCerca(textoNormalizado, indiceCoincidencia) {
    const inicio = Math.max(0, indiceCoincidencia - VENTANA_CONTEXTO);
    const fragmento = textoNormalizado.slice(inicio, indiceCoincidencia);
    return CONTEXTO_RODAJE.some(palabra => fragmento.includes(palabra));
}

// =======================================================
// DETECCIÓN DE CIERRE REAL (Código Q, OACI Doc 8126)
// =======================================================
// El grupo Q de un NOTAM (ej. "Q)MMMX/QMXLC/...") trae 2 letras de
// ASUNTO ("MX" = rodaje, "RW" = pista, etc.) + 2 letras de CONDICIÓN.
// La condición "LC" (Closed) es la que la OACI reserva para "cerrado",
// sin importar el asunto -- es mucho más confiable que buscar la
// palabra "cerrado" en el texto libre de la Descripción, que puede
// redactarse de mil formas distintas o ni mencionarlo.
const CONDICION_Q_CIERRE = 'LC';

/**
 * El campo "Código Q" ya extraído de la traducción puede venir en
 * varias formas según cómo lo redacte el traductor:
 *   "Q)MMMX/QMXLC/IV/NBO/A/000/999/1926N09904W005"  (grupo completo)
 *   "QMXLC"                                          (solo el grupo Q)
 *   "MXLC"                                            (sin la "Q" inicial)
 * En cualquier caso nos interesan solo los ÚLTIMOS 2 caracteres del
 * bloque de 4 letras (asunto+condición) que sigue a una "Q" aislada.
 */
function extraerCondicionQ(valorCodigoQ) {
    const texto = String(valorCodigoQ || '').toUpperCase();

    // Caso "Q)FIR/QXXYY/..." -> el grupo bueno va entre barras.
    let coincidencia = /\/Q([A-Z]{4})(?:\/|$)/.exec(texto);
    // Caso "QXXYY" o "XXYY" sueltos, sin el resto del grupo Q completo.
    if (!coincidencia) coincidencia = /^Q?([A-Z]{4})$/.exec(texto.replace(/\s+/g, ''));
    if (!coincidencia) return null;

    return coincidencia[1].slice(2); // los últimos 2 = condición
}

/**
 * Decide si un NOTAM representa un cierre físico real.
 * Prioridad 1: Código Q (determinista, estándar OACI).
 * Prioridad 2 (repliegue): si el Código Q no vino o no se pudo leer,
 * se busca la palabra "cerrado/cerrada" tal cual en la Descripción.
 * Se marca el origen para poder distinguir una detección confiable
 * de una heurística en la interfaz o en reportes.
 */
function determinarCierre(campos, descripcion) {
    const condicionQ = extraerCondicionQ(campos['Código Q']);
    if (condicionQ) {
        return {
            esCierre: condicionQ === CONDICION_Q_CIERRE,
            condicionQ,
            origenCierre: 'codigo-q'
        };
    }

    const esHeuristico = /CERRAD[OA]/.test(normalizar(descripcion));
    return {
        esCierre: esHeuristico,
        condicionQ: null,
        origenCierre: esHeuristico ? 'heuristico-texto' : 'desconocido'
    };
}

// Disparadores -- en español e inglés, como realmente los redacta el
// traductor -- seguidos de uno o más números de posición/stand. Un solo
// disparador puede traer VARIOS separados por "y", coma, diagonal o guion
// ("STANDS 1 y 20", "posiciones 52, 52A y 58"), así que se captura la
// lista completa y se parte después. Requiere que el número aparezca
// PEGADO al disparador -- si en vez de eso sigue una palabra ("PLATAFORMA
// CENTRAL", "PLATAFORMA TERMINAL 2") no es una posición por número, es una
// plataforma real y la resuelve el matching normal de nombre completo.
const PATRON_LISTA_POSICIONES = '(?:AERONAVES\\s+)?(?:STANDS?|POSICIONES?(?:\\s+DE\\s+PLATAFORMA)?|PLATAFORMA)\\s+(\\d+[A-Z]?(?:\\s*(?:Y|,|\\/|-)\\s*\\d+[A-Z]?)*)';

function extraerPosicionesPorLista(texto) {
    const { posicionPorNumero } = construirIndice();
    const encontrados = [];
    const regex = new RegExp(PATRON_LISTA_POSICIONES, 'g');
    let coincidencia;
    while ((coincidencia = regex.exec(texto)) !== null) {
        const numeros = coincidencia[1].match(/\d+[A-Z]?/g) || [];
        for (const numero of numeros) {
            // "09" (como lo escribe el NOTAM) debe encontrar "POSICION 9"
            // (como está registrada, sin cero a la izquierda).
            const nombreReal = posicionPorNumero.get(normalizarNumeroPosicion(numero));
            if (nombreReal) encontrados.push({ tipo: 'posicion', codigo: nombreReal });
        }
    }
    return encontrados;
}

function identificarUbicacionesEnNormalizado(normalizado) {
    const { tokens } = construirIndice();
    const encontrados = new Map(); // clave `${tipo}|${codigo}` -> {tipo, codigo}

    for (const { patron, tipo, codigo } of tokens) {
        if (!patron) continue;
        const regex = new RegExp(`(?:^|[^A-Z0-9])${escaparRegex(patron)}(?:[^A-Z0-9]|$)`, 'g');
        let coincidencia;
        while ((coincidencia = regex.exec(normalizado)) !== null) {
            const esCodigoAmbiguo = tipo === 'rodaje' && (patron.length === 1 || FONETICOS_UNA_PALABRA.has(patron));
            if (esCodigoAmbiguo && !tieneContextoDeRodajeCerca(normalizado, coincidencia.index)) {
                continue; // letra o nombre fonético suelto sin contexto de rodaje: se ignora
            }
            encontrados.set(`${tipo}|${codigo}`, { tipo, codigo });
            break; // ya confirmado este código, no hace falta seguir buscando más ocurrencias
        }
    }
    for (const extra of extraerPosicionesPorLista(normalizado)) {
        encontrados.set(`${extra.tipo}|${extra.codigo}`, extra);
    }
    return Array.from(encontrados.values());
}

/**
 * Igual que identificarUbicacionesEnNormalizado, pero para buscar SOLO
 * dentro de un rango [inicio, fin) de un texto más grande (un lado del
 * patrón "entre X y Y"), mientras el chequeo de contexto de letras
 * ambiguas se hace contra el TEXTO COMPLETO original.
 *
 * Esto importa porque "TWYS E y B" reparte la palabra de contexto
 * ("TWYS") del lado de A, así que si se revisara el contexto solo
 * dentro del fragmento aislado de B ("B NO USEFUL...") la letra suelta
 * "B" nunca tendría nada delante y se descartaría por ambigua, aunque
 * en el texto real sí está clarísimamente hablando de una calle de
 * rodaje ("TWYS E y B" = "calles de rodaje E y B").
 */
function identificarUbicacionesEnRango(normalizadoCompleto, inicio, fin) {
    const { tokens } = construirIndice();
    const encontrados = new Map();
    const fragmento = normalizadoCompleto.slice(inicio, fin);

    for (const { patron, tipo, codigo } of tokens) {
        if (!patron) continue;
        const regex = new RegExp(`(?:^|[^A-Z0-9])${escaparRegex(patron)}(?:[^A-Z0-9]|$)`, 'g');
        let coincidencia;
        while ((coincidencia = regex.exec(fragmento)) !== null) {
            const indiceAbsoluto = inicio + coincidencia.index;
            const esCodigoAmbiguo = tipo === 'rodaje' && (patron.length === 1 || FONETICOS_UNA_PALABRA.has(patron));
            if (esCodigoAmbiguo && !tieneContextoDeRodajeCerca(normalizadoCompleto, indiceAbsoluto)) {
                continue;
            }
            encontrados.set(`${tipo}|${codigo}`, { tipo, codigo });
            break;
        }
    }
    for (const extra of extraerPosicionesPorLista(fragmento)) {
        encontrados.set(`${extra.tipo}|${extra.codigo}`, extra);
    }
    return Array.from(encontrados.values());
}

/**
 * Busca dentro del texto (normalmente la Descripción) todas las
 * ubicaciones reales que coincidan con pistas / rodajes / posiciones /
 * plataformas ya mapeadas. Devuelve un arreglo sin duplicados:
 * [{ tipo, codigo }]
 *
 * Los códigos de UNA sola letra (A, B, C, D, E, F, G, H, J, K, L) son
 * demasiado ambiguos para aceptarlos a ciegas: solo cuentan si aparece
 * cerca una palabra de contexto ("rodaje", "TWY", "vía", etc.). Los
 * códigos de 2+ caracteres (A5, D1, PH, POSICION 81, 05R/23L...) casi
 * no tienen riesgo de choque y se aceptan directo.
 */
function identificarUbicaciones(texto) {
    return identificarUbicacionesEnNormalizado(normalizar(texto));
}

// Patrón "ENTRE <A> Y <B>" -- así es como se redacta en la práctica el
// tramo acotado de un cierre (ver notams_ia_local/README.md: "TWYS A5
// y E1 entre pista 05R y calle de rodaje D cerrado"). A y B son los DOS
// puntos que limitan la zona cerrada dentro del rodaje/pista principal,
// no elementos cerrados en sí mismos.
const PATRON_ENTRE = /ENTRE\s+(.+?)\s+Y\s+(.+?)(?=\s+CERRAD[OA]\b|\.|$)/;

/**
 * Si la descripción trae un patrón "entre X y Y", resuelve X y Y contra
 * el mismo catálogo real de ubicaciones (pistas/rodajes/posiciones/
 * plataformas). Esto es lo que le permite al mapa recortar el tramo
 * cerrado en vez de resaltar la vialidad completa.
 * Devuelve null si no hay patrón, o si no se pudo identificar alguno
 * de los dos lados contra el catálogo real (mejor no recortar con un
 * límite adivinado que recortar mal).
 */
/**
 * Se vuelve ASÍNCRONA. Si falla el cruce estricto en JavaScript por exceso
 * de texto basura, se lo delegamos al matching difuso del microservicio en Python.
 */
async function identificarLimites(texto) {
    const normalizado = normalizar(texto);
    const coincidencia = PATRON_ENTRE.exec(normalizado);
    if (!coincidencia) return null;

    const [, ladoA, ladoB] = coincidencia;

    // Posiciones absolutas de cada lado dentro del texto completo (no de
    // un fragmento aislado), para que el chequeo de contexto de letras
    // ambiguas (ver identificarUbicacionesEnRango) pueda "ver" palabras
    // de contexto que quedaron del otro lado del "y" (p. ej. "TWYS E y B").
    const inicioLadoA = normalizado.indexOf(ladoA, coincidencia.index);
    const finLadoA = inicioLadoA + ladoA.length;
    const inicioLadoB = normalizado.indexOf(ladoB, finLadoA);
    const finLadoB = inicioLadoB + ladoB.length;

    let desde = identificarUbicacionesEnRango(normalizado, inicioLadoA, finLadoA)[0] || null;
    let hasta = identificarUbicacionesEnRango(normalizado, inicioLadoB, finLadoB)[0] || null;
    
    // Si JS falló al identificar algún límite debido a ruido semántico, vamos a Python
    if (!desde || !hasta) {
        const iaRes = await desambiguarLimitesIA(ladoA, ladoB);
        if (iaRes.servicioDisponible) {
            desde = iaRes.desde || desde;
            hasta = iaRes.hasta || hasta;
        }
    }

    if (!desde || !hasta) return null;

    return { desde, hasta };
}

// =======================================================
// COORDENADAS EXPLÍCITAS (para NOTAMs sin ubicación catalogada:
// luces, torres, obstáculos... que no son pista/rodaje/posición/
// plataforma pero sí traen su posición exacta en el texto)
// =======================================================
// Formato con segundos explícitos, como lo redacta el traductor en la
// Descripción o en el campo dedicado: "331719.00N0915245.00W"
// (DD MM SS.ss N/S, DDD MM SS.ss E/W).
const PATRON_COORD_CON_SEGUNDOS = /(\d{2})(\d{2})(\d{2}(?:\.\d+)?)\s*([NS])\s*[\/,;]?\s*(\d{3})(\d{2})(\d{2}(?:\.\d+)?)\s*([EW])/;

// Formato compacto de la línea Q (siempre presente en un NOTAM OACI
// válido, ver Q)MMMX/QMXLC/IV/NBO/A/000/999/1926N09904W005): solo
// grados y minutos, con el radio del área afectada pegado al final.
const PATRON_COORD_Q = /(\d{2})(\d{2})([NS])(\d{3})(\d{2})([EW])(\d{3})/;

function dmsADecimal(gradosLat, minLat, segLat, hemisferioLat, gradosLon, minLon, segLon, hemisferioLon) {
    let lat = Number(gradosLat) + Number(minLat) / 60 + Number(segLat || 0) / 3600;
    let lon = Number(gradosLon) + Number(minLon) / 60 + Number(segLon || 0) / 3600;
    if (hemisferioLat === 'S') lat = -lat;
    if (hemisferioLon === 'W') lon = -lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null; // valores fuera de rango: no es una coordenada real
    return { lat, lon };
}

/**
 * Busca coordenadas explícitas en, por este orden: el campo dedicado
 * "Coordenadas del centro del área afectada", la Descripción completa,
 * y como último repliegue la línea Q (que trae el centro + radio del
 * área que reporta el NOTAM aunque el resto del texto no mencione
 * ningún recurso catalogado). Devuelve { lat, lon, radioNm } o null.
 */
function extraerCoordenadas(campos, descripcion) {
    const candidatos = [campos['Coordenadas del centro del área afectada'], descripcion];
    for (const texto of candidatos) {
        const coincidencia = PATRON_COORD_CON_SEGUNDOS.exec(String(texto || ''));
        if (coincidencia) {
            const [, latG, latM, latS, latH, lonG, lonM, lonS, lonH] = coincidencia;
            const punto = dmsADecimal(latG, latM, latS, latH, lonG, lonM, lonS, lonH);
            if (punto) {
                const radioTexto = campos['Radio del área afectada (en millas náuticas)'];
                const radioNm = radioTexto ? parseFloat(radioTexto.replace(',', '.')) : null;
                return { ...punto, radioNm: Number.isFinite(radioNm) ? radioNm : null };
            }
        }
    }

    // Repliegue final: la línea Q, si el Código Q vino completo.
    const coincidenciaQ = PATRON_COORD_Q.exec(String(campos['Código Q'] || ''));
    if (coincidenciaQ) {
        const [, latG, latM, latH, lonG, lonM, lonH, radio] = coincidenciaQ;
        const punto = dmsADecimal(latG, latM, null, latH, lonG, lonM, null, lonH);
        if (punto) return { ...punto, radioNm: Number(radio) || null };
    }

    return null;
}

// =======================================================
// CAMPO D) -- HORARIO DE APLICACIÓN DENTRO DE B)-C)
// =======================================================
// El formato OACI crudo (columna Contenido, NO la traducción) trae los
// campos pegados como "A) ... B) ... C) ... D) ... E) ...". El campo D)
// es el "Schedule": los días/horas DENTRO del rango B)-C) en que el
// NOTAM realmente aplica. Fuera de esas ventanas, el NOTAM sigue
// "vigente" (estamos dentro de B)-C)) pero NO está activo en ese
// instante -- ver ejemplo real: D) "16 17 19 0630-1200" = únicamente
// esos 3 días del mes, de 06:30 a 12:00 UTC.

// Los mismos marcadores de campo ICAO A)..G) (además de D) que ya se
// usa para acotar el propio valor) sirven para saber dónde termina
// cada campo dentro del texto crudo pegado.
const MARCADORES_CAMPO_ICAO = 'A-G';

/**
 * Extrae el valor crudo de un campo ICAO de una sola letra (p. ej. "D")
 * directamente de la columna Contenido (NO de la traducción), cortando
 * hasta el siguiente marcador de campo que exista.
 */
function extraerCampoICAOCrudo(contenidoCrudo, letra) {
    const texto = String(contenidoCrudo || '');
    const marcadorInicio = new RegExp(`(?:^|\\s)${letra}\\)\\s*`);
    const coincidenciaInicio = marcadorInicio.exec(texto);
    if (!coincidenciaInicio) return null;

    const inicioValor = coincidenciaInicio.index + coincidenciaInicio[0].length;
    const marcadorSiguiente = new RegExp(`(?:^|\\s)[${MARCADORES_CAMPO_ICAO}]\\)\\s*`, 'g');
    marcadorSiguiente.lastIndex = inicioValor;

    let finValor = texto.length;
    let coincidenciaSiguiente;
    while ((coincidenciaSiguiente = marcadorSiguiente.exec(texto)) !== null) {
        finValor = coincidenciaSiguiente.index;
        break;
    }

    const valor = texto.slice(inicioValor, finValor).trim();
    return valor || null;
}

// Días de la semana tal como los abrevia el formato OACI.
const DIAS_SEMANA_ICAO = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 };

// Reconoce, EN ORDEN DE PRIORIDAD: H24 (24h ese día), DAILY/DLY (todos
// los días), un día de la semana, un rango horario "HHMM-HHMM", o un
// número de 1-2 dígitos (día del mes). El rango horario va ANTES que
// el número suelto para que "0630-1200" no se lea como el número "06".
const PATRON_TOKEN_HORARIO_D = /H24|DAILY|DLY|MON|TUE|WED|THU|FRI|SAT|SUN|\d{4}-\d{4}|\d{1,2}/g;

/**
 * Convierte el texto crudo del campo D) en un conjunto de reglas
 * { dias: [...], rangos: [{inicio:'HHMM', fin:'HHMM'}] }.
 * - Sin campo D) (texto vacío/null): devuelve null -> el llamador debe
 *   tratarlo como "sin restricción horaria" (activo todo B)-C)).
 * - "H24" solo: devuelve { crudo, reglas: [] } (mismo efecto: sin
 *   restricción, ya que aplica las 24h todos los días de B)-C)).
 * - Texto presente pero no reconocible (redacción atípica): devuelve
 *   { crudo, reglas: null } para poder avisarlo, sin bloquear nada
 *   (ver horarioActivoEnMomento: reglas null/vacías = siempre activo).
 */
function parsearHorarioD(textoDCrudo) {
    const crudo = textoDCrudo ? String(textoDCrudo).trim() : '';
    if (!crudo) return null;

    const texto = crudo.toUpperCase();
    if (/^H24$/.test(texto)) return { crudo, reglas: [] };

    const tokens = texto.match(PATRON_TOKEN_HORARIO_D) || [];
    if (!tokens.length) return { crudo, reglas: null };

    const reglas = [];
    let diasActuales = [];
    let rangosActuales = [];
    let grupoTieneRango = false;

    function cerrarGrupo() {
        if (rangosActuales.length) {
            reglas.push({
                dias: diasActuales.length ? diasActuales.slice() : ['DAILY'],
                rangos: rangosActuales.slice()
            });
        }
        diasActuales = [];
        rangosActuales = [];
        grupoTieneRango = false;
    }

    for (const token of tokens) {
        if (/^\d{4}-\d{4}$/.test(token)) {
            const [inicio, fin] = token.split('-');
            rangosActuales.push({ inicio, fin });
            grupoTieneRango = true;
        } else if (token === 'H24') {
            rangosActuales.push({ inicio: '0000', fin: '2400' });
            grupoTieneRango = true;
        } else {
            // Token de día (DAILY/DLY/día de semana/día del mes): si el
            // grupo actual ya tenía rango(s) horario(s) asignado(s), este
            // día pertenece a un grupo NUEVO ("MON 0600-0700 TUE 0800-0900").
            if (grupoTieneRango) cerrarGrupo();
            diasActuales.push(token);
        }
    }
    cerrarGrupo();

    if (!reglas.length) return { crudo, reglas: null };
    return { crudo, reglas };
}

function diaCoincideConToken(tokenDia, fechaUTC) {
    if (tokenDia === 'DAILY' || tokenDia === 'DLY') return true;
    if (tokenDia in DIAS_SEMANA_ICAO) return fechaUTC.getUTCDay() === DIAS_SEMANA_ICAO[tokenDia];
    if (/^\d{1,2}$/.test(tokenDia)) return fechaUTC.getUTCDate() === Number(tokenDia);
    return false;
}

function horaComoMinutos(hhmm) {
    const horas = Number(hhmm.slice(0, 2));
    const minutos = Number(hhmm.slice(2, 4));
    return horas * 60 + (Number.isFinite(minutos) ? minutos : 0);
}

function reglaActivaEnMomento(regla, momentoUTC) {
    const minutosAhora = momentoUTC.getUTCHours() * 60 + momentoUTC.getUTCMinutes();
    const ayerUTC = new Date(momentoUTC.getTime() - 24 * 60 * 60 * 1000);

    return regla.rangos.some(rango => {
        const inicio = horaComoMinutos(rango.inicio);
        const fin = rango.fin === '2400' ? 1440 : horaComoMinutos(rango.fin);

        if (inicio <= fin) {
            // Rango normal, dentro del mismo día calendario UTC.
            return regla.dias.some(d => diaCoincideConToken(d, momentoUTC))
                && minutosAhora >= inicio && minutosAhora < fin;
        }

        // Rango que cruza medianoche (ej. 2300-0100): activo desde
        // "inicio" hasta fin de día en la fecha marcada, y desde 00:00
        // hasta "fin" ya en el día siguiente.
        const activoTramoTarde = regla.dias.some(d => diaCoincideConToken(d, momentoUTC)) && minutosAhora >= inicio;
        const activoTramoTemprano = regla.dias.some(d => diaCoincideConToken(d, ayerUTC)) && minutosAhora < fin;
        return activoTramoTarde || activoTramoTemprano;
    });
}

/**
 * true si, dado el horario ya parseado (ver parsearHorarioD) y un
 * momento concreto, el NOTAM está activo AHORA. Sin campo D), con
 * H24, o con un D) que no se pudo interpretar: siempre true (más
 * seguro no ocultar un cierre real por un vacío/fallo de parseo que
 * dar un falso "inactivo").
 */
function horarioActivoEnMomento(horario, momentoUTC) {
    if (!horario || !horario.reglas || !horario.reglas.length) return true;
    return horario.reglas.some(regla => reglaActivaEnMomento(regla, momentoUTC));
}

/**
 * Parsea la ESTRUCTURA de un registro { ID_Notam, Contenido,
 * FechaRegistro, Traduccion_Notam }: todo lo que NO depende del
 * instante en que se consulta (fechas de vigencia, ubicaciones,
 * límites del recorte, horario D)...). Esta parte es la que conviene
 * cachear por hash de contenido (ver notamStore.js), porque incluye
 * las llamadas a la IA local para desambiguar límites/ubicaciones.
 */
async function parsearEstructuraNotam(registro) {
    const traduccion = registro.Traduccion_Notam || '';
    const campos = extraerCampos(traduccion);

    const fechaInicio = parsearFechaUTC(campos['Fecha y hora de inicio']);
    const fechaFin = parsearFechaUTC(campos['Fecha y hora de finalización']);
    const descripcion = campos['Descripción'] || '';

    const limites = await identificarLimites(descripcion);
    const ubicacionesCrudas = identificarUbicaciones(descripcion);
    const coordenadas = extraerCoordenadas(campos, descripcion);

    const clavesLimite = new Set();
    if (limites) {
        clavesLimite.add(`${limites.desde.tipo}|${limites.desde.codigo}`);
        clavesLimite.add(`${limites.hasta.tipo}|${limites.hasta.codigo}`);
    }
    const ubicaciones = ubicacionesCrudas.filter(u => !clavesLimite.has(`${u.tipo}|${u.codigo}`));
    const descripcionSinIdentificar = descripcion !== '' && ubicaciones.length === 0;
    const { esCierre, condicionQ, origenCierre } = determinarCierre(campos, descripcion);

    // El horario D) se lee del CRUDO (Contenido), no de la traducción:
    // el traductor no siempre conserva ese campo de forma estructurada.
    const horario = parsearHorarioD(extraerCampoICAOCrudo(registro.Contenido, 'D'));

    return {
        idNotam: registro.ID_Notam,
        contenido: registro.Contenido || null,
        fechaRegistro: registro.FechaRegistro || null,
        traduccion,
        aeropuerto: campos['Aeropuerto'] || null,
        descripcion,
        fechaInicio: fechaInicio ? fechaInicio.toISOString() : null,
        fechaFin: fechaFin ? fechaFin.toISOString() : null,
        ubicaciones,
        descripcionSinIdentificar,
        esCierre,
        condicionQ,
        origenCierre,
        limites,
        coordenadas,
        horario
    };
}

/**
 * Calcula, a partir de la estructura ya parseada y de UN INSTANTE dado
 * (por defecto "ahora"), el estado de vigencia. Es puro y síncrono a
 * propósito: a diferencia del resto del parseo, esto SÍ debe
 * recalcularse en cada consulta (aunque el NOTAM no haya cambiado en
 * la base), porque "vigente activo" vs "vigente inactivo" puede
 * cambiar varias veces al día según el horario D), sin que cambie ni
 * una letra del contenido del NOTAM.
 *
 *   estado: PROGRAMADO | VIGENTE | VENCIDO | DESCONOCIDO   (igual que antes)
 *   vigenciaDetalle: solo cuando estado === 'VIGENTE':
 *       'VIGENTE_ACTIVO'   -> dentro de B)-C) Y dentro de la ventana D)
 *       'VIGENTE_INACTIVO' -> dentro de B)-C) pero FUERA de la ventana D)
 *     En cualquier otro estado, vigenciaDetalle es null.
 */
function calcularEstadoYVigencia(estructura, instante = Date.now()) {
    const fechaInicio = estructura.fechaInicio ? new Date(estructura.fechaInicio) : null;
    const fechaFin = estructura.fechaFin ? new Date(estructura.fechaFin) : null;

    let estado = 'DESCONOCIDO';
    let vigenciaDetalle = null;

    if (fechaInicio && fechaFin) {
        if (instante < fechaInicio.getTime()) {
            estado = 'PROGRAMADO';
        } else if (instante > fechaFin.getTime()) {
            estado = 'VENCIDO';
        } else {
            estado = 'VIGENTE';
            const activoAhora = horarioActivoEnMomento(estructura.horario, new Date(instante));
            vigenciaDetalle = activoAhora ? 'VIGENTE_ACTIVO' : 'VIGENTE_INACTIVO';
        }
    }

    return { estado, vigenciaDetalle };
}

/**
 * Parsea un registro completo de una sola vez (estructura + estado en
 * el instante actual). Se conserva para uso puntual/pruebas; el flujo
 * normal (notamStore.js) separa ambas partes para poder cachear solo
 * la estructura y recalcular el estado siempre fresco.
 */
async function parsearNotam(registro) {
    const estructura = await parsearEstructuraNotam(registro);
    return { ...estructura, ...calcularEstadoYVigencia(estructura) };
}

module.exports = {
    extraerCampos,
    parsearFechaUTC,
    identificarUbicaciones,
    identificarLimites,
    extraerCondicionQ,
    determinarCierre,
    extraerCoordenadas,
    extraerCampoICAOCrudo,
    parsearHorarioD,
    horarioActivoEnMomento,
    parsearEstructuraNotam,
    calcularEstadoYVigencia,
    parsearNotam
};
