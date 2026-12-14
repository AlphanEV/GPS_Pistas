// =======================================================
// main.js - GPS, Sockets, Motor VECTORIAL y Brújula de Rotación
// =======================================================

// Un único marcador local: solo tú existes en el mapa.
// Se elimina el Map de marcadores múltiples y el sistema multijugador.
let miMarcadorLocal = null;
let primerAjuste = true;
let trayectoria = null;
let marcador = null;
let siguiendoUsuario = false;

let ultimoGPS = null;
let seguimientoRuta = null;
let estadoSeguimiento = null;

// =======================================================
// 1. CONSTRUCCIÓN DEL GRAFO VIAL
// =======================================================
let grafoRutas = new Map();
let nodosCaminos = null;
let grafoRutasCargado = false;
let resolverCargaGrafo;
const promesaGrafoRutas = new Promise(resolve => { resolverCargaGrafo = resolve; });

window.moverBotonesFlotantes = function(subir, idPanel = null) {
    const contenedorBotones = document.querySelector('.fab-container');
    if (!contenedorBotones) return;
    window._versionMovimientoFab = (window._versionMovimientoFab || 0) + 1;
    const versionActual = window._versionMovimientoFab;

    if (subir && idPanel) {
        const panel = document.getElementById(idPanel);
        if (panel) {
            void panel.offsetHeight; 

            requestAnimationFrame(() => {
                if (versionActual !== window._versionMovimientoFab) return;
                // Ahora sí, la altura es 100% precisa
                const alturaReal = panel.offsetHeight;
                
                if (idPanel === 'panelNavegacion' || idPanel === 'panelAlternativasRuta') {
                    contenedorBotones.classList.add('modo-horizontal');
                    contenedorBotones.style.transform = `translateY(-${alturaReal + 5}px)`;
                } else {
                    contenedorBotones.classList.remove('modo-horizontal');
                    contenedorBotones.style.transform = `translateY(-${alturaReal + 5}px)`;
                }
            });
        }
    } else {
        contenedorBotones.classList.remove('modo-horizontal');
        contenedorBotones.style.transform = '';
    }
};

// -------------------------------------------------------
// Ponderación por afluencia (propiedad "peso" del geojson)
// -------------------------------------------------------
// peso = 1 -> tramo "principal" (presente tanto en red_sin_pista_lateral
//             como en red_vascular_unida): costo normal.
// peso = 2 -> tramo exclusivo de red_vascular_unida (zona de mayor
//             afluencia / vía lateral): el A* la evita de forma fuerte
//             AUNQUE la ruta alterna sea más larga en el mapa, salvo
//             que el usuario ya se encuentre muy cerca de esa zona
//             (ver UMBRAL_CERCANIA_ZONA_PESO_M en la sección 5), caso en
//             el que sí se permite cruzarla sin penalización extra.
// El costo real (distReal) y el peso se guardan en cada arista; la
// penalización se calcula en tiempo real dentro del A* (sección 5),
// porque depende de dónde está parado el usuario en cada trazado.

// -------------------------------------------------------
// Vialidades destacadas: referencia para los perfiles de ruta
// -------------------------------------------------------
// Cada tramo del grafo se marca con "esDestacada: true/false" según qué
// tan cerca esté de alguna línea de vialidades_destacadas.geojson. Como
// ambos archivos NO comparten coordenadas exactas (fueron digitalizados
// por separado), la comparación es por CERCANÍA GEOMÉTRICA, no por
// coincidencia de vértices.
const TOLERANCIA_VIALIDAD_DESTACADA_M = 15; // ajustable si hay falsos +/-

// Determina si el punto medio de una arista del grafo está lo bastante
// cerca de alguna vialidad destacada. Usa un chequeo de bbox primero
// (barato) antes de calcular la distancia real (turf.pointToLineDistance),
// para no penalizar el rendimiento con miles de aristas.
function obtenerVialidadDestacada(p1, p2, destacadasConBbox) {
    if (!destacadasConBbox || destacadasConBbox.length === 0) return null;

    const medio = turf.midpoint(turf.point(p1), turf.point(p2));
    const [mlng, mlat] = medio.geometry.coordinates;
    const margenGrados = 0.0003; // ~30m de margen alrededor del bbox de cada vía destacada

    for (let d of destacadasConBbox) {
        const [minX, minY, maxX, maxY] = d.bbox;
        if (mlng < minX - margenGrados || mlng > maxX + margenGrados ||
            mlat < minY - margenGrados || mlat > maxY + margenGrados) {
            continue; // descartado barato por bbox, sin calcular distancia real
        }
        const dist = turf.pointToLineDistance(medio, d.linea, { units: 'meters' });
        if (dist <= TOLERANCIA_VIALIDAD_DESTACADA_M) return d;
    }
    return null;
}

function obtenerComponentePrincipal(grafo) {
    const visitados = new Set();
    let principal = new Set();

    for (const inicio of grafo.keys()) {
        if (visitados.has(inicio)) continue;
        const componente = new Set([inicio]);
        const pendientes = [inicio];
        visitados.add(inicio);

        while (pendientes.length > 0) {
            const actual = pendientes.pop();
            for (const vecino of grafo.get(actual) || []) {
                if (visitados.has(vecino.target)) continue;
                visitados.add(vecino.target);
                componente.add(vecino.target);
                pendientes.push(vecino.target);
            }
        }

        if (componente.size > principal.size) principal = componente;
    }

    return principal;
}

Promise.all([
    // Esta red sí conserva sus pesos originales e incluye vialidades
    // complementarias y 377 tramos de rodaje (aeroway=taxiway).
    fetch('/resources/red_vascular_unida_con_peso.geojson').then(r => r.json()),
    fetch('/resources/vialidades_destacadas.geojson').then(r => r.json()).catch(() => null)
])
    .then(([geojson, geojsonDestacadas]) => {
        // El modo de reportes reutiliza esta red para asociar cada toque con
        // el rodaje o la vialidad más cercana, sin descargar otro archivo.
        window.redVialParaReportes = geojson;
        window.dibujarRedVial(geojson);
        const nodosTemp = new Map();
        grafoRutas = new Map();
        window.viasNombradas = window.viasNombradas || [];
        window.viasConLimite = window.viasConLimite || [];

        // [NUEVO] Preparamos las líneas de vialidades destacadas (con su
        // bbox precalculado) para poder comparar cada tramo del grafo.
        const destacadasConBbox = [];
        if (geojsonDestacadas) {
            turf.featureEach(geojsonDestacadas, function(feature) {
                if (feature.geometry && feature.geometry.type === 'LineString') {
                    const propiedades = feature.properties || {};
                    destacadasConBbox.push({
                        linea: feature,
                        bbox: turf.bbox(feature),
                        nombre: propiedades.name || null,
                        velocidad: Number(propiedades.velocidad) || null
                    });
                }
            });
        }

        turf.featureEach(geojson, function(feature) {
            if (feature.geometry.type === 'LineString') {
                const coords = feature.geometry.coordinates;

                // Si la vialidad tiene nombre, la registramos para navegación
                const nombreVia = feature.properties && feature.properties.name;
                if (nombreVia) {
                    window.viasNombradas.push({ linea: feature, nombre: nombreVia });
                }

                // [NUEVO] Si la vialidad tiene límite de velocidad, la registramos
                // para mostrar el letrero de km/h en tiempo real.
                const velocidadRaw = feature.properties && feature.properties.velocidad;
                const velocidadNum = velocidadRaw !== undefined && velocidadRaw !== null
                    ? parseInt(velocidadRaw, 10)
                    : null;
                if (velocidadNum !== null && !isNaN(velocidadNum)) {
                    window.viasConLimite.push({ linea: feature, maxspeed: velocidadNum });
                }

                // Peso de la vía completa (viene del geojson, default 1 si no existe)
                const peso = (feature.properties && typeof feature.properties.peso === 'number')
                    ? feature.properties.peso
                    : 1;

                for (let i = 0; i < coords.length - 1; i++) {
                    const p1 = coords[i];
                    const p2 = coords[i+1];
                    const id1 = `${p1[0]},${p1[1]}`; 
                    const id2 = `${p2[0]},${p2[1]}`;
                    
                    const distReal = turf.distance(turf.point(p1), turf.point(p2));

                    // ¿Este tramo coincide con una vialidad destacada?
                    const vialidadDestacada = obtenerVialidadDestacada(p1, p2, destacadasConBbox);
                    const esDestacada = Boolean(vialidadDestacada);
                    const esRodaje = feature.properties && feature.properties.aeroway === 'taxiway';
                    const nombreTramo = nombreVia || (vialidadDestacada && vialidadDestacada.nombre) || null;
                    const velocidadTramo = velocidadNum || (vialidadDestacada && vialidadDestacada.velocidad) || null;

                    if (!grafoRutas.has(id1)) { grafoRutas.set(id1, []); nodosTemp.set(id1, turf.point(p1, {id: id1})); }
                    if (!grafoRutas.has(id2)) { grafoRutas.set(id2, []); nodosTemp.set(id2, turf.point(p2, {id: id2})); }

                    // cost conserva la distancia real. Las preferencias de cada
                    // perfil se aplican al calcular las alternativas (sección 5).
                    const metadatos = { cost: distReal, peso, esDestacada, esRodaje, nombre: nombreTramo, velocidad: velocidadTramo };
                    grafoRutas.get(id1).push({ target: id2, ...metadatos });
                    grafoRutas.get(id2).push({ target: id1, ...metadatos });
                }
            }
        });

        // Evita que el origen o destino se adhieran a una isla aislada de la red.
        const componentePrincipal = obtenerComponentePrincipal(grafoRutas);
        nodosCaminos = turf.featureCollection(
            [...componentePrincipal].map(id => nodosTemp.get(id)).filter(Boolean)
        );
        grafoRutasCargado = true;
        resolverCargaGrafo(true);
    })
    .catch(err => {
        console.error("Error cargando la red vascular:", err);
        resolverCargaGrafo(false);
    });

// =======================================================
// 3. GEOLOCALIZACIÓN Y SOCKETS (SOLO USUARIO ACTUAL)
// =======================================================
let ultimaActualizacionEspacial = 0;
let ultimaMuestraMovimiento = null;
let velocidadUsuarioSuavizadaKmh = 0;
let ultimaVelocidadUsuarioMostrada = null;
let limiteVelocidadViaActual = null;

function calcularVelocidadUsuario(posicion) {
    const coords = posicion.coords;
    const timestamp = Number(posicion.timestamp) || Date.now();
    const velocidadSensor = coords.speed === null || coords.speed === undefined
        ? null
        : Number(coords.speed);
    let velocidadInstantaneaKmh = velocidadSensor !== null
        && Number.isFinite(velocidadSensor)
        && velocidadSensor >= 0
        ? velocidadSensor * 3.6
        : null;

    if (
        velocidadInstantaneaKmh === null
        && ultimaMuestraMovimiento
        && window.map
        && typeof window.map.distance === "function"
    ) {
        const segundos = (timestamp - ultimaMuestraMovimiento.timestamp) / 1000;
        if (segundos >= 0.5 && segundos <= 15) {
            const distanciaMetros = window.map.distance(
                [ultimaMuestraMovimiento.lat, ultimaMuestraMovimiento.lng],
                [coords.latitude, coords.longitude]
            );
            const precision = Number(coords.accuracy);
            const umbralRuidoMetros = Number.isFinite(precision)
                ? Math.max(3, Math.min(precision * 0.25, 12))
                : 3;

            velocidadInstantaneaKmh = distanciaMetros <= umbralRuidoMetros
                ? 0
                : (distanciaMetros / segundos) * 3.6;
        }
    }

    ultimaMuestraMovimiento = {
        lat: coords.latitude,
        lng: coords.longitude,
        timestamp
    };

    if (!Number.isFinite(velocidadInstantaneaKmh)) {
        velocidadInstantaneaKmh = 0;
    }

    // Descarta saltos imposibles provocados por una lectura GPS defectuosa.
    velocidadInstantaneaKmh = Math.min(
        Math.max(velocidadInstantaneaKmh, 0),
        200
    );
    if (velocidadInstantaneaKmh < 1) velocidadInstantaneaKmh = 0;

    const factorSuavizado = velocidadInstantaneaKmh === 0 ? 0.6 : 0.35;
    velocidadUsuarioSuavizadaKmh += factorSuavizado
        * (velocidadInstantaneaKmh - velocidadUsuarioSuavizadaKmh);

    if (velocidadUsuarioSuavizadaKmh < 0.8) {
        velocidadUsuarioSuavizadaKmh = 0;
    }

    return velocidadUsuarioSuavizadaKmh;
}

function actualizarUbicacionLocal(
    lat,
    lng,
    velocidadUsuarioKmh = 0,
    datosGPS = {}
) {
    ultimoGPS = {
        ...datosGPS,
        lat,
        lng
    };

    actualizarVelocidadUsuario(velocidadUsuarioKmh);

    // Conservar el GPS real para consultas y detección de desvíos.
    actualizarLimiteViaActual(lat, lng);
    actualizarPasoActualPorPosicion(ultimoGPS);

    const posicionVisual = estadoSeguimiento && rutaActiva
        ? estadoSeguimiento.punto
        : { lat, lng };

    const capa = window.capas && window.capas.usuarios || window.map;

    if (miMarcadorLocal) {
        miMarcadorLocal.setLatLng(posicionVisual);
    } else {
        const icono = window.iconos && window.iconos.miUbicacion
            || new L.Icon.Default();

        miMarcadorLocal = L.marker(posicionVisual, {
            icon: icono
        }).addTo(capa);
    }

    // Modo monitor (js/modoMonitor.js): el mapa nunca se centra ni se mueve
    // con el GPS de quien monitorea; solo se muestra funcionando.
    if (primerAjuste) {
        if (!window.modoMonitorActivo) window.map.setView(posicionVisual, 16);
        primerAjuste = false;
        siguiendoUsuario = !window.modoMonitorActivo;
    } else if (siguiendoUsuario && !inspeccionandoDestinoTemporal && !window.modoMonitorActivo) {
        const puntoPantalla = window.map.latLngToContainerPoint(
            posicionVisual
        );

        const centroPantalla = window.map.getSize().divideBy(2);

        if (puntoPantalla.distanceTo(centroPantalla) > 4) {
            window.map.panTo(posicionVisual, {
                animate: true,
                duration: 0.35
            });
        }
    }
}

// Los reportes usan la lectura GPS real, no la posición visual ajustada a una ruta.
window.obtenerUbicacionUsuarioActual = function() {
    if (!ultimoGPS || !Number.isFinite(Number(ultimoGPS.lat)) || !Number.isFinite(Number(ultimoGPS.lng))) {
        return null;
    }
    return {
        lat: Number(ultimoGPS.lat),
        lng: Number(ultimoGPS.lng),
        accuracy: Number.isFinite(Number(ultimoGPS.accuracy)) ? Number(ultimoGPS.accuracy) : null,
        timestamp: Number(ultimoGPS.timestamp) || Date.now()
    };
};

if (navigator.geolocation) {
    navigator.geolocation.watchPosition(
        (pos) => {
            const ahora = Date.now();
            const { latitude, longitude } = pos.coords;
            const velocidadUsuarioKmh = calcularVelocidadUsuario(pos);
            actualizarUbicacionLocal(
              latitude,
              longitude,
              velocidadUsuarioKmh,
              {
                  accuracy: pos.coords.accuracy,
                  heading: pos.coords.heading,
                  speed: pos.coords.speed,
                  timestamp: pos.timestamp
              }
);          

            if (ahora - ultimaActualizacionEspacial > 2000) {
                if (typeof window.desbloquearZonaOrigen === 'function') window.desbloquearZonaOrigen(latitude, longitude);
                ultimaActualizacionEspacial = ahora;
            }
        },
        (err) => console.error("Error de GPS:", err),
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 1500 }
    );
}

// =======================================================
// 4. INTERACCIÓN Y SELECCIÓN DE DESTINOS
// =======================================================
let marcadorTemp = null;      
let nombreLugarTemporal = ""; 
let trazandoRuta = false;
let opcionesRutasCalculadas = [];
let previsualizacionesRutas = [];
let perfilRutaActivo = null;
let rutaActiva = null;
let toqueMapaPendiente = null;
let inspeccionandoDestinoTemporal = false;
// Estructura elegida como destino de la ruta en curso. Las estructuras son
// polígonos bloqueados para el A*; el nodo de la red más cercano al destino
// puede caer dentro de ella, así que debe seguir permitida durante TODO el
// cálculo (inicial, recálculos por desvío y cambio de filtros), no solo
// mientras el panel de confirmación está abierto.
let zonaDestinoRuta = null;

const MODULOS_SELECCION_REQUERIDOS = ['prohibidos', 'interes', 'especiales'];

function lugaresDelMapaListos() {
    return MODULOS_SELECCION_REQUERIDOS.every(nombre => window.modulosMapaListos && window.modulosMapaListos.has(nombre));
}

function mostrarAvisoMapa(texto, duracionMs = 1800) {
    let aviso = document.getElementById('avisoMapa');
    if (!aviso) {
        aviso = document.createElement('div');
        aviso.id = 'avisoMapa';
        aviso.className = 'aviso-mapa shadow';
        document.body.appendChild(aviso);
    }
    aviso.textContent = texto;
    aviso.classList.add('visible');
    clearTimeout(mostrarAvisoMapa._timer);
    mostrarAvisoMapa._timer = setTimeout(() => aviso.classList.remove('visible'), duracionMs);
}

function obtenerCentroLugar(lugar) {
    if (lugar.centro && Number.isFinite(lugar.centro.lat) && Number.isFinite(lugar.centro.lng)) {
        return lugar.centro;
    }
    if (Number.isFinite(lugar.lat) && Number.isFinite(lugar.lng)) {
        return { lat: lugar.lat, lng: lugar.lng };
    }
    if (lugar.feature) {
        const centro = turf.centerOfMass(lugar.feature);
        return { lat: centro.geometry.coordinates[1], lng: centro.geometry.coordinates[0] };
    }
    return null;
}

// Resolución espacial centralizada: no depende de cuál canvas/capa terminó
// arriba después de las peticiones asíncronas. Esto hace estable el toque en
// polígonos, líneas y puntos aun al terminar de cargar o después de cancelar.
function buscarLugarTocado(latlng) {
    if (!window.SelectionPolicy) return null;
    return window.SelectionPolicy.buscarEstructuraEnPunto(
        window.estructurasSeleccionables || [],
        latlng,
        turf
    );
}

function procesarToqueMapa(latlng) {
    if (!lugaresDelMapaListos()) {
        toqueMapaPendiente = latlng;
        mostrarAvisoMapa('Terminando de cargar los lugares…');
        return;
    }

    const lugar = buscarLugarTocado(latlng);
    if (lugar) {
        const centro = obtenerCentroLugar(lugar);
        if (!centro) return;
        window.zonaPermitidaTemporal = lugar.feature;
        window.irHacia(centro.lat, centro.lng, lugar.nombre);
        return;
    }

    window.zonaPermitidaTemporal = null;
    mostrarAvisoMapa('Selecciona una estructura marcada en el mapa');
}

window.addEventListener('gps:modulo-mapa-listo', () => {
    if (toqueMapaPendiente && lugaresDelMapaListos()) {
        const pendiente = toqueMapaPendiente;
        toqueMapaPendiente = null;
        procesarToqueMapa(pendiente);
    }
});

window.map.on('click', function(e) {
    // Cuando está activo el modo Reportes, su módulo procesa el mismo toque.
    if (window.modoReportesActivo) return;

    const panel = document.getElementById('panelDestino');

    if (panel && !panel.classList.contains('d-none')) {
        window.cerrarPanelDestino();
    }

    procesarToqueMapa(e.latlng);
});

window.irHacia = function(lat, lng, nombreLugar) {
    const zonaSeleccionada = window.zonaPermitidaTemporal;
    if (!window.SelectionPolicy || !window.SelectionPolicy.esEstructura(zonaSeleccionada)) {
        window.zonaPermitidaTemporal = null;
        mostrarAvisoMapa('Sólo se permiten estructuras como destino');
        return;
    }
    window.zonaPermitidaTemporal = zonaSeleccionada;
    nombreLugarTemporal = nombreLugar; 
    procesarSeleccionTemporal(lat, lng, nombreLugarTemporal);
};

// Los reportes son destinos válidos aunque no sean polígonos de estructuras.
window.irHaciaReporte = function(lat, lng, nombreReporte) {
    window.zonaPermitidaTemporal = null;
    nombreLugarTemporal = nombreReporte;
    procesarSeleccionTemporal(lat, lng, nombreReporte, true);
};

// Los puntos ROMEO/QUEBEC son destinos válidos aunque no sean polígonos de
// estructuras. Si el punto cae dentro de una estructura (p. ej. una terminal),
// esa estructura se permite como zona de destino, igual que cuando se elige
// la propia estructura; si no, el A* no podría entrar a la zona bloqueada.
window.irHaciaPunto = function(lat, lng, nombrePunto) {
    const estructura = buscarLugarTocado(L.latLng(lat, lng));
    window.zonaPermitidaTemporal = estructura ? estructura.feature : null;
    nombreLugarTemporal = nombrePunto;
    procesarSeleccionTemporal(lat, lng, nombrePunto, true);
};

function procesarSeleccionTemporal(lat, lng, nombre, permitirPuntoVial = false) {
    if (
        !permitirPuntoVial &&
        (!window.SelectionPolicy || !window.SelectionPolicy.esEstructura(window.zonaPermitidaTemporal))
    ) {
        mostrarAvisoMapa('Sólo se permiten estructuras como destino');
        return;
    }

    inspeccionandoDestinoTemporal = true;

    const panelNavegacion = document.getElementById('panelNavegacion');
    if(panelNavegacion){
        panelNavegacion.classList.add('d-none');
    }

    if (marcadorTemp) {
        marcadorTemp.setLatLng([lat, lng]);
    } else {
        marcadorTemp = L.marker([lat, lng], { icon: window.iconos.destinoTemporal }).addTo(window.map);
    }

    document.getElementById('bs-titulo').innerText = nombre;
    document.getElementById('panelDestino').classList.remove('d-none');
    window.moverBotonesFlotantes(true, 'panelDestino');
}

window.cerrarPanelDestino = function() {
    inspeccionandoDestinoTemporal = false;

    document.getElementById('panelDestino').classList.add('d-none');

    if (marcadorTemp) {
        window.map.removeLayer(marcadorTemp);
        marcadorTemp = null;
    }

    window.zonaPermitidaTemporal = null;

    if (trazandoRuta && rutaActiva && seguimientoRuta) {
        renderizarPanelInstrucciones();
    } else {
        window.moverBotonesFlotantes(false);
    }
};

window.confirmarNuevoDestino = async function() {
    if(!marcadorTemp) return;

    const nuevaCoordenada = marcadorTemp.getLatLng();
    const nombreFinal = nombreLugarTemporal;
    const zonaDestinoElegida = window.zonaPermitidaTemporal;

    const habiaEnrutamientoAnterior = Boolean(
        trazandoRuta
        || rutaActiva
        || trayectoria
        || marcador
        || opcionesRutasCalculadas.length > 0
    );

    inspeccionandoDestinoTemporal = false;

    // la ruta anterior se elimina unicamente cuando se confirma explicitamente el nuevo destino
    if (
        habiaEnrutamientoAnterior && typeof window.cancelarRuta === "function"
    ) {
        window.cancelarRuta();
    } else {
            document.getElementById('panelDestino').classList.add('d-none');
            window.moverBotonesFlotantes(false);

            const tempRef = marcadorTemp;
            marcadorTemp = null;
            window.map.removeLayer(tempRef);
            window.zonaPermitidaTemporal = null;
    }

    // cancelarRuta() y la limpieza de arriba borran zonaPermitidaTemporal;
    // se conserva la estructura elegida para que el A* pueda llegar a ella.
    zonaDestinoRuta = zonaDestinoElegida || null;

    if(marcador){
        marcador.setLatLng(nuevaCoordenada);
        marcador.bindPopup(
        `<strong class="text-success">${nombreFinal}</strong>`
        );
    } else {
        const capaParaDestino = window.capas && window.capas.destinos ? window.capas.destinos : window.map;

        marcador = L.marker(nuevaCoordenada, {
            icon: window.iconos.destino
        }).addTo(capaParaDestino);

        marcador.bindPopup(
            `<strong class="text_success">${nombreFinal}</strong>`
        );
    }

    await window.solicitarRuta();
};

window.solicitarRuta = async function() {
    if (!marcador) return;
    if (!miMarcadorLocal) {
        mostrarAvisoMapa('Esperando una ubicación GPS válida…');
        return;
    }
    const redDisponible = grafoRutasCargado || await promesaGrafoRutas;
    if (!redDisponible) {
        mostrarAvisoMapa('No fue posible cargar la red de rutas');
        return;
    }
    trazandoRuta = false;
    marcador.closePopup();
    try {
        mostrarOpcionesRuta(miMarcadorLocal.getLatLng(), marcador.getLatLng());
    } catch (error) {
        console.error('Error al calcular las rutas:', error);
        mostrarAvisoMapa('Error al calcular la ruta (ver consola)');
    }
    window.enfocarUsuario();
};

// =======================================================
// 5. MOTOR A* Y GENERACIÓN DE ALTERNATIVAS
// =======================================================
const PERFILES_RUTA = {
    recomendada: {
        id: 'recomendada',
        titulo: 'Recomendada',
        descripcion: 'Equilibrio entre distancia y vialidades principales',
        color: '#2563eb',
        factorComplementaria: 1.18,
        factorRodaje: 1.10,
        factorPesoAlto: 1.8
    },
    corta: {
        id: 'corta',
        titulo: 'Más corta',
        descripcion: 'Prioriza la menor distancia disponible',
        color: '#16a34a',
        factorComplementaria: 1,
        factorRodaje: 1,
        factorPesoAlto: 1.15
    },
    principales: {
        id: 'principales',
        titulo: 'Vialidades principales',
        descripcion: 'Prefiere las vialidades destacadas sin bloquear el resto',
        color: '#f97316',
        factorComplementaria: 1.75,
        factorRodaje: 1.45,
        factorPesoAlto: 2.2
    },
    alternativa: {
        id: 'alternativa',
        titulo: 'Alternativa',
        descripcion: 'Usa un recorrido distinto cuando la red lo permite',
        color: '#8b5cf6',
        factorComplementaria: 1.15,
        factorRodaje: 1.08,
        factorPesoAlto: 1.7
    }
};

function aristaPermitida(edge, sourceId, cacheNodos, cacheAristas) {
    const clave = `${sourceId}>${edge.target}`;
    if (cacheAristas.has(clave)) return cacheAristas.get(clave);

    const destino = window.RouteEngine.coordenadasNodo(edge.target);
    let permitida = true;

    if (!cacheNodos.has(edge.target)) {
        cacheNodos.set(
            edge.target,
            typeof window.esUbicacionValida !== 'function' || window.esUbicacionValida(destino.lat, destino.lng)
        );
    }
    permitida = cacheNodos.get(edge.target);

    if (permitida && window.evitarPistasVuelo && typeof window.segmentoCruzaPista === 'function') {
        const origen = window.RouteEngine.coordenadasNodo(sourceId);
        permitida = !window.segmentoCruzaPista(origen, destino);
    }

    cacheAristas.set(clave, permitida);
    return permitida;
}

function convertirResultadoRuta(resultado, inicioGPS, finGPS, perfil, penalizadas) {
    if (!resultado) return null;

    const pathCoords = [
        { lat: inicioGPS.lat, lng: inicioGPS.lng },
        ...resultado.ids.map(id => window.RouteEngine.coordenadasNodo(id)),
        { lat: finGPS.lat, lng: finGPS.lng }
    ].filter((punto, index, lista) => {
        if (index === 0) return true;
        const anterior = lista[index - 1];
        return punto.lat !== anterior.lat || punto.lng !== anterior.lng;
    });

    let distanciaRedKm = 0;
    let distanciaDestacadaKm = 0;
    let distanciaRodajeKm = 0;
    for (const edge of resultado.edges) {
        distanciaRedKm += edge.cost;
        if (edge.esDestacada) distanciaDestacadaKm += edge.cost;
        if (edge.esRodaje) distanciaRodajeKm += edge.cost;
    }

    const distanciaConectoresKm = turf.distance(
        turf.point([inicioGPS.lng, inicioGPS.lat]),
        turf.point(
            resultado.ids[0].split(',').map(Number)
        )
    ) + turf.distance(
        turf.point(
            resultado.ids[resultado.ids.length - 1]
                .split(',')
                .map(Number)
        ),
        turf.point([finGPS.lng, finGPS.lat])
    );
    const distanciaKm = distanciaRedKm + distanciaConectoresKm;
    const minutos = Math.max(1, Math.round((distanciaKm / 20) * 60));
    const porcentajeDestacada = distanciaRedKm > 0 ? Math.round((distanciaDestacadaKm / distanciaRedKm) * 100) : 0;

    let resumenRed = `${porcentajeDestacada}% por vialidades destacadas`;
    if (distanciaRodajeKm > 0.02) resumenRed += ' · incluye rodajes';

    return {
        id: perfil.id,
        perfil,
        penalizadas: penalizadas || new Set(),
        resultado,
        pathCoords,
        distanciaMetros: Math.round(distanciaKm * 1000),
        minutos,
        resumenRed
    };
}

// Nodo de la red al que se "engancha" el origen o el destino.
// El nodo geométricamente más cercano puede ser inservible: un ramal sin
// salida, o un nodo dentro de una estructura/zona bloqueada (por ejemplo, el
// tramo interior de la Terminal 1 estando el GPS afuera del polígono). Entre
// los candidatos cercanos se elige el más próximo que sea válido y tenga al
// menos una arista permitida (saliente para el origen, entrante para el
// destino). Si ninguno cumple, se conserva el más cercano como antes.
const RADIO_MAX_ENGANCHE_M = 250;
const MAX_CANDIDATOS_ENGANCHE = 60;
const MAX_INTENTOS_INICIO = 6;
const MAX_INTENTOS_FIN = 3;

function nodosRutaCandidatos(punto, esInicio, maximo = 1) {
    const nodos = nodosCaminos.features;
    const cosLat = Math.cos(punto.lat * Math.PI / 180);
    const candidatos = [];
    for (const nodo of nodos) {
        const [lng, lat] = nodo.geometry.coordinates;
        const dx = (lng - punto.lng) * cosLat;
        const dy = lat - punto.lat;
        candidatos.push({ id: nodo.properties.id, lat, lng, d2: dx * dx + dy * dy });
    }
    candidatos.sort((a, b) => a.d2 - b.d2);
    if (!candidatos.length) return [];

    const zonaPrevia = window.zonaPermitidaTemporal;
    if (zonaDestinoRuta) window.zonaPermitidaTemporal = zonaDestinoRuta;
    try {
        const cacheNodos = new Map();
        const cacheAristas = new Map();
        const limiteGrados = RADIO_MAX_ENGANCHE_M / 111320;
        const limiteD2 = limiteGrados * limiteGrados;
        const total = Math.min(MAX_CANDIDATOS_ENGANCHE, candidatos.length);
        const elegidos = [];
        for (let i = 0; i < total; i++) {
            const c = candidatos[i];
            if (i > 0 && c.d2 > limiteD2) break;
            if (typeof window.esUbicacionValida === 'function' && !window.esUbicacionValida(c.lat, c.lng)) continue;
            const aristas = grafoRutas.get(c.id) || [];
            const utilizable = esInicio
                ? aristas.some(a => aristaPermitida(a, c.id, cacheNodos, cacheAristas))
                : aristas.some(a => aristaPermitida({ target: c.id }, a.target, cacheNodos, cacheAristas));
            if (utilizable) {
                elegidos.push(c.id);
                if (elegidos.length >= maximo) break;
            }
        }
        return elegidos.length ? elegidos : [candidatos[0].id];
    } finally {
        window.zonaPermitidaTemporal = zonaPrevia;
    }
}

function nodoRutaCercano(punto, esInicio) {
    return nodosRutaCandidatos(punto, esInicio, 1)[0] || null;
}

function calcularRutaConPerfil(inicioGPS, finGPS, perfil, penalizadas = new Set()) {
    if (!grafoRutas.size || !nodosCaminos || !window.RouteEngine) return null;

    // Varios nodos candidatos de origen/destino: el más cercano puede quedar en
    // un "bolsón" de red cerrado por zonas restringidas (sin salida hacia el
    // resto del aeropuerto). Se prueban en orden de cercanía hasta hallar ruta.
    const iniciosCandidatos = nodosRutaCandidatos(inicioGPS, true, MAX_INTENTOS_INICIO);
    const finesCandidatos = nodosRutaCandidatos(finGPS, false, MAX_INTENTOS_FIN);
    if (!iniciosCandidatos.length || !finesCandidatos.length) return null;
    const cacheNodos = new Map();
    const cacheAristas = new Map();

    const zonaPrevia = window.zonaPermitidaTemporal;
    if (zonaDestinoRuta) window.zonaPermitidaTemporal = zonaDestinoRuta;
    let resultado = null;
    try {
        const opciones = {
            edgeAllowed: (edge, sourceId) => aristaPermitida(edge, sourceId, cacheNodos, cacheAristas),
            edgeCost: (edge, sourceId) => {
                let factor = 1;
                if (!edge.esDestacada) factor *= perfil.factorComplementaria;
                if (edge.esRodaje) factor *= perfil.factorRodaje;
                if (edge.peso > 1) factor *= perfil.factorPesoAlto;
                if (penalizadas.has(window.RouteEngine.claveArista(sourceId, edge.target))) factor *= 2.4;
                return edge.cost * factor;
            }
        };
        busqueda:
        for (const endId of finesCandidatos) {
            for (const startId of iniciosCandidatos) {
                resultado = window.RouteEngine.buscarRuta(grafoRutas, startId, endId, opciones);
                if (resultado) break busqueda;
            }
        }
    } finally {
        window.zonaPermitidaTemporal = zonaPrevia;
    }

    return convertirResultadoRuta(resultado, inicioGPS, finGPS, perfil, penalizadas);
}

function esOpcionDistinta(opcion, existentes) {
    return existentes.every(existente => {
        return window.RouteEngine.similitudAristas(opcion.resultado, existente.resultado) < 0.82;
    });
}

function calcularOpcionesRuta(inicioGPS, finGPS) {
    const opciones = [];
    const recomendada = calcularRutaConPerfil(inicioGPS, finGPS, PERFILES_RUTA.recomendada);
    if (recomendada) opciones.push(recomendada);

    for (const perfil of [PERFILES_RUTA.corta, PERFILES_RUTA.principales]) {
        const opcion = calcularRutaConPerfil(inicioGPS, finGPS, perfil);
        if (opcion && esOpcionDistinta(opcion, opciones)) opciones.push(opcion);
    }

    if (recomendada && opciones.length < 3) {
        const penalizadas = window.RouteEngine.conjuntoAristas(recomendada.resultado);
        const alternativa = calcularRutaConPerfil(inicioGPS, finGPS, PERFILES_RUTA.alternativa, penalizadas);
        if (alternativa && esOpcionDistinta(alternativa, opciones)) opciones.push(alternativa);
    }

    return opciones.slice(0, 3);
}

// Diagnóstico de "No hay una ruta válida": explica POR QUÉ el A* no encuentra
// camino con las restricciones actuales. Se ejecuta solo cuando no hay ruta
// (queda escrito en la consola) y también a mano: window.diagnosticarRuta()
window.diagnosticarRuta = function() {
    if (!miMarcadorLocal || !marcador || !nodosCaminos || !window.RouteEngine) {
        console.warn('diagnosticarRuta: falta ubicación, destino o red de rutas');
        return null;
    }
    const inicio = miMarcadorLocal.getLatLng();
    const fin = marcador.getLatLng();
    const iniciosCand = nodosRutaCandidatos(inicio, true, MAX_INTENTOS_INICIO);
    const finesCand = nodosRutaCandidatos(fin, false, MAX_INTENTOS_FIN);
    let startId = iniciosCand[0];
    const endId = finesCand[0];
    let s = window.RouteEngine.coordenadasNodo(startId);
    const e = window.RouteEngine.coordenadasNodo(endId);

    const alcanzables = (inicioId = startId) => {
        const cacheN = new Map();
        const cacheA = new Map();
        const vistos = new Set([inicioId]);
        const pila = [inicioId];
        while (pila.length) {
            const actual = pila.pop();
            for (const arista of grafoRutas.get(actual) || []) {
                if (vistos.has(arista.target)) continue;
                if (!aristaPermitida(arista, actual, cacheN, cacheA)) continue;
                vistos.add(arista.target);
                pila.push(arista.target);
            }
        }
        return { vistos, cacheN, cacheA };
    };

    const zonaPrevia = window.zonaPermitidaTemporal;
    const pistasPrevio = window.evitarPistasVuelo;
    if (zonaDestinoRuta) window.zonaPermitidaTemporal = zonaDestinoRuta;
    try {
        // De los nodos de origen probados, se reporta el que más red alcanza.
        let conFiltros = alcanzables(startId);
        for (const candidato of iniciosCand.slice(1)) {
            const otro = alcanzables(candidato);
            if (otro.vistos.has(endId) || otro.vistos.size > conFiltros.vistos.size) {
                conFiltros = otro;
                startId = candidato;
                s = window.RouteEngine.coordenadasNodo(startId);
            }
        }
        window.evitarPistasVuelo = false;
        const sinPistas = alcanzables();
        window.evitarPistasVuelo = pistasPrevio;

        const salientes = grafoRutas.get(startId) || [];
        const entrantes = grafoRutas.get(endId) || [];
        const informe = {
            gpsANodoInicio_m: Math.round(turf.distance(turf.point([inicio.lng, inicio.lat]), turf.point([s.lng, s.lat])) * 1000),
            destinoANodoFin_m: Math.round(turf.distance(turf.point([fin.lng, fin.lat]), turf.point([e.lng, e.lat])) * 1000),
            nodoInicio: startId,
            nodoFin: endId,
            nodoInicioEsValido: window.esUbicacionValida(s.lat, s.lng),
            nodoFinEsValido: window.esUbicacionValida(e.lat, e.lng),
            aristasDesdeInicio: salientes.length,
            aristasDesdeInicioPermitidas: salientes.filter(a => aristaPermitida(a, startId, conFiltros.cacheN, conFiltros.cacheA)).length,
            aristasHaciaFin: entrantes.length,
            aristasHaciaFinPermitidas: entrantes.filter(a => aristaPermitida({ target: endId }, a.target, conFiltros.cacheN, conFiltros.cacheA)).length,
            nodosAlcanzablesDesdeInicio: conFiltros.vistos.size,
            destinoAlcanzable: conFiltros.vistos.has(endId),
            destinoAlcanzableSinFiltroDePistas: sinPistas.vistos.has(endId),
            filtroEvitarPistasActivo: Boolean(pistasPrevio),
            destinoEsEstructuraPermitida: Boolean(zonaDestinoRuta)
        };
        // Motivo legible (se muestra en pantalla: en celular no hay consola).
        const m = (n) => `${n} m`;
        if (informe.gpsANodoInicio_m > 250) {
            informe.motivo = `Tu ubicación está a ${m(informe.gpsANodoInicio_m)} de la red de rutas (¿fuera del aeropuerto o GPS impreciso?)`;
        } else if (informe.destinoANodoFin_m > 250) {
            informe.motivo = `El destino está a ${m(informe.destinoANodoFin_m)} de la red de rutas`;
        } else if (informe.aristasDesdeInicioPermitidas === 0) {
            informe.motivo = 'Tu ubicación está rodeada de zonas restringidas: no hay salida permitida';
        } else if (informe.aristasHaciaFinPermitidas === 0) {
            informe.motivo = 'El destino está rodeado de zonas restringidas: no hay entrada permitida';
        } else if (!informe.destinoAlcanzable && informe.destinoAlcanzableSinFiltroDePistas) {
            informe.motivo = 'La única ruta cruza una pista (desactiva "evitar pistas" para permitirlo)';
        } else if (!informe.destinoAlcanzable) {
            informe.motivo = `Zonas restringidas separan origen y destino (solo ${informe.nodosAlcanzablesDesdeInicio} tramos alcanzables desde tu posición)`;
        } else {
            informe.motivo = 'El destino es alcanzable; el fallo está en el cálculo de perfiles (ver consola)';
        }
        console.log('Diagnóstico de ruta:', informe);
        return informe;
    } finally {
        window.zonaPermitidaTemporal = zonaPrevia;
        window.evitarPistasVuelo = pistasPrevio;
    }
};

function removerCapaRuta(layer) {
    if (!layer) return;
    const grupo = window.capas && window.capas.trayectorias;
    if (grupo && grupo.hasLayer(layer)) grupo.removeLayer(layer);
    else if (window.map && window.map.hasLayer(layer)) window.map.removeLayer(layer);
}

function limpiarPrevisualizacionesRutas() {
    for (const layer of previsualizacionesRutas) removerCapaRuta(layer);
    previsualizacionesRutas = [];
}

function mostrarOpcionesRuta(inicioGPS, finGPS) {
    limpiarPrevisualizacionesRutas();
    opcionesRutasCalculadas = calcularOpcionesRuta(inicioGPS, finGPS);

    if (opcionesRutasCalculadas.length === 0) {
        mostrarAvisoMapa('No hay una ruta válida con las restricciones actuales');
        try {
            const informe = window.diagnosticarRuta();
            if (informe && informe.motivo) mostrarAvisoMapa(`Sin ruta: ${informe.motivo}`, 7000);
        } catch (error) {
            console.warn('diagnosticarRuta falló:', error);
        }
        return;
    }

    const capa = (window.capas && window.capas.trayectorias) ? window.capas.trayectorias : window.map;
    for (const opcion of opcionesRutasCalculadas) {
        const preview = L.polyline(
            opcion.pathCoords.map(p => [p.lat, p.lng]),
            {
                color: opcion.perfil.color,
                weight: 6,
                opacity: 0.62,
                dashArray: '8, 10',
                lineCap: 'round',
                interactive: false,
                className: 'ruta-vista-previa',
                pane: 'rutasPrevias',
                renderer: window.renderRutasPrevias
            }
        ).addTo(capa);
        previsualizacionesRutas.push(preview);
    }

    const panel = document.getElementById('panelAlternativasRuta');
    const resumen = document.getElementById('resumenAlternativasRuta');
    const lista = document.getElementById('listaAlternativasRuta');
    if (!panel || !resumen || !lista) return;

    resumen.textContent = opcionesRutasCalculadas.length === 1
        ? 'Sólo existe un recorrido válido para este destino'
        : `${opcionesRutasCalculadas.length} recorridos diferentes disponibles`;
    lista.innerHTML = opcionesRutasCalculadas.map(opcion => `
        <button type="button" class="alternativa-ruta" onclick="window.seleccionarRuta('${opcion.id}')">
            <span class="alternativa-ruta-color" style="background:${opcion.perfil.color}"></span>
            <span>
                <span class="alternativa-ruta-titulo">${opcion.perfil.titulo}</span>
                <span class="alternativa-ruta-detalle">${formatearDistancia(opcion.distanciaMetros)} · ${opcion.minutos} min aprox.</span>
                <span class="alternativa-ruta-red">${opcion.resumenRed}</span>
            </span>
            <span class="alternativa-ruta-accion">Elegir</span>
        </button>
    `).join('');

    const searchBox = document.querySelector('.search-container');
    if (searchBox) searchBox.classList.add('d-none');
    panel.style.removeProperty('display');
    panel.classList.remove('d-none');
    window.moverBotonesFlotantes(true, 'panelAlternativasRuta');
}

function formatearDistancia(metros) {
    return metros >= 1000 ? `${(metros / 1000).toFixed(1)} km` : `${metros} m`;
}

window.seleccionarRuta = function(id) {
    const opcion = opcionesRutasCalculadas.find(
        item => item.id === id
    );

    if (!opcion) return;

    limpiarPrevisualizacionesRutas();

    const panel = document.getElementById('panelAlternativasRuta');
    if (panel) panel.classList.add('d-none');

    perfilRutaActivo = opcion.perfil;
    rutaActiva = opcion;
    trazandoRuta = true;

    prepararSeguimientoRuta(opcion);

    // Seleccionar una ruta reactiva el seguimiento.
    window.enfocarUsuario();
};

function recalcularRutaActiva(inicioGPS, finGPS, forzar = false) {
    if (!rutaActiva || !perfilRutaActivo) return;

    if (
        !forzar
        && !(estadoSeguimiento && estadoSeguimiento.recalcular)
    ) {
        return;
    }

    const origenReal = ultimoGPS || inicioGPS;

    const actualizada = calcularRutaConPerfil(
        origenReal,
        finGPS,
        perfilRutaActivo,
        rutaActiva.penalizadas
    );

    if (!actualizada) {
        if (forzar) window.cancelarRuta();

        mostrarAvisoMapa(
            'No hay ruta válida con las restricciones actuales'
        );

        return;
    }

    rutaActiva = actualizada;
    prepararSeguimientoRuta(actualizada);
}


// =======================================================
// 6. FUNCIONES AUXILIARES Y DIBUJO
// =======================================================
function dibujarLineaEnMapa(puntos, reiniciar = false) {
    const capa = window.capas && window.capas.trayectorias
        || window.map;

    const opciones = {
        pane: 'rutaActivaGPS',
        renderer: window.renderRutaActiva,
        interactive: false,
        lineCap: 'round',
        lineJoin: 'round',
        smoothFactor: 0
    };

    if (!trayectoria) {
        // Recorrido completo: queda atenuado detrás del avance.
        const fondo = L.polyline(puntos, {
            ...opciones,
            color: '#64748b',
            weight: 5,
            opacity: 0.55
        });

        // Borde blanco para separar la ruta de otras vialidades.
        const borde = L.polyline(puntos, {
            ...opciones,
            color: '#ffffff',
            weight: 10,
            opacity: 0.95
        });

        // Parte pendiente del recorrido.
        const linea = L.polyline(puntos, {
            ...opciones,
            color: '#2563eb',
            weight: 6,
            opacity: 1,
            className: 'ruta-navegacion'
        });

        trayectoria = L.featureGroup([
            fondo,
            borde,
            linea
        ]).addTo(capa);

        trayectoria.fondo = fondo;
        trayectoria.borde = borde;
        trayectoria.linea = linea;
    }

    if (reiniciar) {
        trayectoria.fondo.setLatLngs(puntos);
    }

    trayectoria.borde.setLatLngs(puntos);
    trayectoria.linea.setLatLngs(puntos);
}

// Suelta el seguimiento del GPS sin mover el mapa. Devuelve true si el mapa
// estaba siguiendo al usuario (lo usa el modo monitor).
window.detenerSeguimientoUsuario = function() {
    const estabaSiguiendo = siguiendoUsuario;
    siguiendoUsuario = false;
    return estabaSiguiendo;
};

window.enfocarUsuario = function() {
    if (miMarcadorLocal && window.map) {
        siguiendoUsuario = true;
        window.map.flyTo(miMarcadorLocal.getLatLng(), 18, { animate: true, duration: 1.5 });
        const btnEnfoque = document.getElementById('btnEnfocarGps');
        if (btnEnfoque) btnEnfoque.style.display = 'none';
    }
};

// =======================================================
// 7. FILTROS, BRÚJULA Y ORIENTACIÓN AL NORTE
// =======================================================
const chkEvitarPistas = document.getElementById('chkEvitarPistas');
if (chkEvitarPistas) {
    chkEvitarPistas.addEventListener('change', function(e) {
        window.evitarPistasVuelo = e.target.checked;
        if (window.capaPistasVuelo) {
            // Las pistas ya no se marcan en rojo en ningún estado del filtro;
            // solo cambia sutilmente la opacidad para dar una pista visual de
            // que el filtro de enrutamiento está activo o no.
            window.capaPistasVuelo.setStyle({
                fillOpacity: window.evitarPistasVuelo ? 0.12 : 0.05,
                color: "#6c757d",
                fillColor: "#6c757d"
            });
        }
        if (miMarcadorLocal && marcador) {
            if (rutaActiva) recalcularRutaActiva(miMarcadorLocal.getLatLng(), marcador.getLatLng(), true);
            else mostrarOpcionesRuta(miMarcadorLocal.getLatLng(), marcador.getLatLng());
        }
    });
}

// =======================================================
// GIROSCOPIO — Filtro de suavizado con zona muerta (anti-erratico)
// =======================================================
let usandoAbsoluto = false;
let anguloCrudo = null;
let anguloSuavizado = null;
let ultimoAnguloRenderizado = -1;

document.addEventListener('DOMContentLoaded', () => {
    const btnEnfoque = document.getElementById('btnEnfocarGps');
    if (btnEnfoque && window.map) {
        // El dragstart que cancela el seguimiento y muestra el botón
        // está en la sección 8 junto al resto de eventos del mapa.
        btnEnfoque.addEventListener('click', () => { window.enfocarUsuario(); inicializarBrujula(); });
    }

    // Brújula: efecto visual de clic y regresa el mapa al norte (bearing 0).
    const btnBrujula = document.getElementById('btnBrujula');
    if (btnBrujula) {
        btnBrujula.addEventListener('click', () => {
            // Solo alternamos clases. Antes se reescribía el innerHTML, lo que
            // borraba la etiqueta de texto del botón y lo dejaba sin describir.
            btnBrujula.classList.add('fab-btn-activo');
            setTimeout(() => btnBrujula.classList.remove('fab-btn-activo'), 200);

            if (window.map && typeof window.map.setBearing === 'function') {
                const bearingPredeterminado = Number.isFinite(window.BEARING_PISTAS_HORIZONTAL)
                ? window.BEARING_PISTAS_HORIZONTAL
                : 0;
            window.map.setBearing(bearingPredeterminado);
            }
            // Re-renderizamos el ícono con el nuevo bearing tras la animación
            setTimeout(() => {
                if (ultimoAnguloRenderizado !== -1) actualizarRotacionIcono(ultimoAnguloRenderizado);
            }, 520);
        });
    }

    inicializarBrujula();
    requestAnimationFrame(bucleIconoSuave);
});

function inicializarBrujula() {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        DeviceOrientationEvent.requestPermission().then(p => { if (p === 'granted') escucharOrientacion(); }).catch(console.error);
    } else escucharOrientacion();
}

function escucharOrientacion() {
    // Preferimos deviceorientationabsolute (más preciso, ya referenciado al norte magnético)
    window.addEventListener('deviceorientationabsolute', (e) => { usandoAbsoluto = true; handlerOrientacion(e); }, true);
    window.addEventListener('deviceorientation', (e) => { if (!usandoAbsoluto) handlerOrientacion(e); }, true);
}

function handlerOrientacion(event) {
    let heading;
    if (event.webkitCompassHeading !== undefined && event.webkitCompassHeading !== null) {
        heading = event.webkitCompassHeading;
    } else if (event.alpha !== null) {
        heading = (360 - event.alpha) % 360;
    }
    if (heading !== undefined && heading !== null) {
        anguloCrudo = heading;
        // Inicializamos el suavizado en el primer dato recibido
        if (anguloSuavizado === null) anguloSuavizado = heading;
    }
}

// Bucle RAF: suaviza el ángulo crudo y solo renderiza cuando el cambio es visible.
// Alpha adaptativo: absorbe vibraciones pequeñas, responde rápido a giros grandes.
// Zona muerta gráfica de 2°: evita micro-temblores constantes en el SVG.
function bucleIconoSuave() {
    if (anguloCrudo !== null && anguloSuavizado !== null) {

        // Diferencia circular (evita saltos en el cruce 0°/360°)
        let diferencia = anguloCrudo - anguloSuavizado;
        while (diferencia >  180) diferencia -= 360;
        while (diferencia < -180) diferencia += 360;

        // Alpha adaptativo según la magnitud del giro
        const abs = Math.abs(diferencia);
        let alpha = 0.012;           // Reposo: absorción casi total de vibración
        if      (abs > 20) alpha = 0.055;  // Giro rápido: respuesta ágil
        else if (abs > 8)  alpha = 0.025;  // Giro medio: transición fluida

        anguloSuavizado += diferencia * alpha;
        if (anguloSuavizado <   0) anguloSuavizado += 360;
        if (anguloSuavizado >= 360) anguloSuavizado -= 360;

        // Zona muerta gráfica: solo renderizamos si el cambio es ≥ 2°
        let difRender = anguloSuavizado - ultimoAnguloRenderizado;
        while (difRender >  180) difRender -= 360;
        while (difRender < -180) difRender += 360;

        if (Math.abs(difRender) >= 2 || ultimoAnguloRenderizado === -1) {
            ultimoAnguloRenderizado = Math.round(anguloSuavizado);
            actualizarRotacionIcono(ultimoAnguloRenderizado);
        }
    }
    requestAnimationFrame(bucleIconoSuave);
}

function actualizarRotacionIcono(angulo) {
    if (miMarcadorLocal && miMarcadorLocal._icon) {
        const svgEl = miMarcadorLocal._icon.querySelector('svg');
        if (svgEl) {
            const bearing = (window.map && typeof window.map.getBearing === 'function') ? window.map.getBearing() : 0;
            const anguloCSS = ((angulo - bearing + 180) % 360 + 360) % 360;
            svgEl.style.transform = `rotateZ(${anguloCSS}deg)`;
        }
    }
}

// =======================================================
// 8. OPTIMIZADOR DE RENDIMIENTO VISUAL (ANTI-LAG)
// =======================================================
document.addEventListener('DOMContentLoaded', () => {
    if (window.map) {
        const mapaDOM = document.getElementById('map');
        let temporizadorMovimiento;

        function activarModoMovimiento() {
            mapaDOM.classList.add('mapa-en-movimiento');
            clearTimeout(temporizadorMovimiento);
        }

        function desactivarModoMovimiento() {
            temporizadorMovimiento = setTimeout(() => {
                mapaDOM.classList.remove('mapa-en-movimiento');
            }, 200); 
        }

        // Cuando el usuario arrastra el mapa manualmente, cancelamos el seguimiento
        // y mostramos el botón para volver a centrar.
        window.map.on('dragstart', () => {
            siguiendoUsuario = false;
            const btnEnfoque = document.getElementById('btnEnfocarGps');
            if (btnEnfoque) btnEnfoque.style.display = 'flex';
        });

        window.map.on('rotatestart', activarModoMovimiento);
        window.map.on('dragstart', activarModoMovimiento);
        window.map.on('zoomstart', activarModoMovimiento);

        window.map.on('rotateend', desactivarModoMovimiento);
        window.map.on('dragend', desactivarModoMovimiento);
        window.map.on('zoomend', desactivarModoMovimiento);

        window.map.on('rotate', () => {
            if (ultimoAnguloRenderizado !== -1) actualizarRotacionIcono(ultimoAnguloRenderizado);
        });
    }
});

// =======================================================
// 9. INSTRUCCIONES DE NAVEGACIÓN (Turn-by-turn) Y FLECHAS DE DIRECCIÓN
// =======================================================

function prepararSeguimientoRuta(opcion) {
    seguimientoRuta = window.RouteEngine.crearSeguimiento(
        opcion.pathCoords,
        opcion.resultado.ids
    );

    if (!seguimientoRuta) {
        window.cancelarRuta();

        mostrarAvisoMapa(
            'El recorrido es demasiado corto para iniciar navegación'
        );

        return;
    }

    estadoSeguimiento = ultimoGPS
        ? seguimientoRuta.actualizar(ultimoGPS)
        : null;

    dibujarLineaEnMapa(
        opcion.pathCoords.map(p => [p.lat, p.lng]),
        true
    );

    renderizarPanelInstrucciones();
}

// -------------------------------------------------------
// [CORRECCIÓN CRÍTICA] Función blindada para cancelar la ruta activa
// -------------------------------------------------------
window.cancelarRuta = function(e) {
    // 1. Prevenir cualquier comportamiento automático del navegador al hacer clic
    if (e) {
        e.preventDefault();
        e.stopPropagation();
    }

    // 2. Limpieza completa de capas y estados de selección.
    try {
        limpiarPrevisualizacionesRutas();
        if (trayectoria) {
            removerCapaRuta(trayectoria);
            trayectoria = null;
        }
        if (marcador) {
            const grupoDestinos = window.capas && window.capas.destinos;
            if (grupoDestinos && grupoDestinos.hasLayer(marcador)) grupoDestinos.removeLayer(marcador);
            else if (window.map && window.map.hasLayer(marcador)) window.map.removeLayer(marcador);
            marcador = null;
        }
        if (marcadorTemp) {
            if (window.map && window.map.hasLayer(marcadorTemp)) window.map.removeLayer(marcadorTemp);
            marcadorTemp = null;
        }
    } catch (error) {
        console.warn("Advertencia al limpiar capas del mapa:", error);
    }

    zonaDestinoRuta = null;
    trazandoRuta = false;
    perfilRutaActivo = null;
    rutaActiva = null;
    seguimientoRuta = null;
    estadoSeguimiento = null;
    inspeccionandoDestinoTemporal = false;

    if (miMarcadorLocal && ultimoGPS) {
        miMarcadorLocal.setLatLng(ultimoGPS);
    }
    opcionesRutasCalculadas = [];
    toqueMapaPendiente = null;
    window.zonaPermitidaTemporal = null;
    nombreLugarTemporal = '';
    
    // 3. Apagar ambos paneles sin dejar una caja invisible sobre el mapa.
    ocultarPanelInstrucciones();
    const panelAlternativas = document.getElementById('panelAlternativasRuta');
    if (panelAlternativas) {
        panelAlternativas.classList.add('d-none');
        panelAlternativas.style.removeProperty('display');
    }
    const panelDestino = document.getElementById('panelDestino');
    if (panelDestino) panelDestino.classList.add('d-none');
    
    // 4. Regresamos la barra del buscador a la pantalla
    const searchBox = document.querySelector('.search-container');
    if (searchBox) searchBox.classList.remove('d-none');

    if (window.map) {
        window.map.closePopup();
        if (window.map.dragging) window.map.dragging.enable();
        if (window.map.touchZoom) window.map.touchZoom.enable();
        if (window.map.doubleClickZoom) window.map.doubleClickZoom.enable();
        requestAnimationFrame(() => window.map.invalidateSize({ pan: false }));
    }
};

// -------------------------------------------------------
// 9.3 Panel de instrucciones (turn-by-turn en vivo)
// -------------------------------------------------------
function renderizarPanelInstrucciones() {
    const panel = document.getElementById('panelNavegacion');

    if (
        !panel
        || !seguimientoRuta
        || inspeccionandoDestinoTemporal
    ) {
        return;
    }

    const instruccion = seguimientoRuta.instruccion();

    if (!ultimoGPS || Date.now() - ultimoGPS.timestamp > 10000) {
        instruccion.texto = 'Esperando una lectura GPS reciente';
        instruccion.detalle = 'La posición mostrada es la última recibida';
        instruccion.icono = 'bi-geo-alt';
    }

    if (!panel.querySelector('[data-nav-texto]')) {
        panel.innerHTML = `
            <div class="d-flex align-items-center gap-3">
                <i
                    data-nav-icono
                    class="bi fs-2 text-primary"
                    aria-hidden="true"
                ></i>

                <div class="flex-grow-1">
                    <div
                        data-nav-texto
                        class="fw-bold text-dark"
                    ></div>

                    <div
                        data-nav-detalle
                        class="text-primary small mt-1"
                    ></div>

                    <div
                        data-nav-limite
                        class="text-muted small mt-1"
                    ></div>
                </div>

                <button
                    data-nav-cancelar
                    type="button"
                    class="btn btn-light rounded-circle border"
                    aria-label="Cancelar ruta"
                >
                    <i class="bi bi-x-lg text-danger"></i>
                </button>
            </div>
        `;

        panel.querySelector('[data-nav-cancelar]').addEventListener(
            'click',
            window.cancelarRuta
        );
    }

    panel.querySelector('[data-nav-texto]').textContent =
        instruccion.texto;

    panel.querySelector('[data-nav-detalle]').textContent =
        instruccion.detalle;

    panel.querySelector('[data-nav-icono]').className =
        `bi ${instruccion.icono} fs-2 text-primary`;

    panel.querySelector('[data-nav-limite]').textContent =
        Number.isFinite(limiteVelocidadViaActual)
            ? `Límite de la vía: ${
                Math.round(limiteVelocidadViaActual)
            } km/h`
            : 'Límite de la vía: no disponible';

    const searchBox = document.querySelector('.search-container');

    if (searchBox) searchBox.classList.add('d-none');

    panel.style.removeProperty('display');
    panel.classList.remove('d-none');

    window.moverBotonesFlotantes(true, 'panelNavegacion');
}

// -------------------------------------------------------
// Función auxiliar que apaga y destruye el contenido del panel
// -------------------------------------------------------
function ocultarPanelInstrucciones() {
    const panel = document.getElementById('panelNavegacion');

    if (panel) {
        panel.classList.add('d-none');
        panel.style.setProperty('display', 'none', 'important');
        panel.innerHTML = '';

        window.moverBotonesFlotantes(false);
    }
}

// Avanza el paso "actual" según qué tan cerca esté el usuario del final del tramo
function actualizarPasoActualPorPosicion(lectura) {
    if (!rutaActiva || !seguimientoRuta) return;

    estadoSeguimiento = seguimientoRuta.actualizar(lectura);

    if (estadoSeguimiento.recalcular && marcador) {
        recalcularRutaActiva(
            lectura,
            marcador.getLatLng()
        );
    }

    if (!seguimientoRuta) return;

    dibujarLineaEnMapa(
        seguimientoRuta.pendientes().map(p => [p.lat, p.lng])
    );

    window._ubicacionActualTexto = buscarNombreViaCercana(
        lectura.lat,
        lectura.lng
    );

    renderizarPanelInstrucciones();
}

// Actualizar el aviso aunque el GPS deje de entregar lecturas.
setInterval(() => {
    if (rutaActiva && seguimientoRuta) {
        renderizarPanelInstrucciones();
    }
}, 2000);
// -------------------------------------------------------
// Busca el nombre de la vía (rodaje o vialidad) más cercana
// a un punto dado. Se usa tanto para "dónde estás" en tiempo
// real como para nombrar cada paso de las instrucciones.
// -------------------------------------------------------
const DISTANCIA_MAXIMA_VIA_M = 30; // más allá de esto, no se asume ninguna vía

function buscarNombreViaCercana(lat, lng) {
    if (!window.viasNombradas || window.viasNombradas.length === 0) return null;

    const punto = turf.point([lng, lat]);
    let mejorNombre = null;
    let mejorDistancia = Infinity;

    for (let via of window.viasNombradas) {
        const dist = turf.pointToLineDistance(punto, via.linea, { units: 'meters' });
        if (dist < mejorDistancia) {
            mejorDistancia = dist;
            mejorNombre = via.nombre;
        }
    }

    return mejorDistancia <= DISTANCIA_MAXIMA_VIA_M ? mejorNombre : null;
}

// -------------------------------------------------------
// [NUEVO] Límite de velocidad vigente según la posición actual
// -------------------------------------------------------
const DISTANCIA_MAXIMA_LIMITE_M = 25;

function buscarLimiteVelocidadCercano(lat, lng) {
    if (!window.viasConLimite || window.viasConLimite.length === 0) return null;

    const punto = turf.point([lng, lat]);
    let mejorLimite = null;
    let mejorDistancia = Infinity;

    for (let via of window.viasConLimite) {
        const dist = turf.pointToLineDistance(punto, via.linea, { units: 'meters' });
        if (dist < mejorDistancia) {
            mejorDistancia = dist;
            mejorLimite = via.maxspeed;
        }
    }

    return mejorDistancia <= DISTANCIA_MAXIMA_LIMITE_M ? mejorLimite : null;
}

function actualizarVelocidadUsuario(velocidadKmh) {
    const letrero = document.getElementById('letreroLimiteVelocidad');
    if (!letrero) return;

    const velocidadMostrada = Math.max(
        0,
        Math.round(Number(velocidadKmh) || 0)
    );
    if (velocidadMostrada === ultimaVelocidadUsuarioMostrada) return;

    ultimaVelocidadUsuarioMostrada = velocidadMostrada;
    const numero = letrero.querySelector('.limite-numero');
    if (numero) numero.textContent = velocidadMostrada;

    letrero.setAttribute(
        'aria-label',
        `Velocidad actual: ${velocidadMostrada} kilómetros por hora`
    );
    letrero.classList.remove('oculto');
}

function actualizarLimiteViaActual(lat, lng) {
    limiteVelocidadViaActual = buscarLimiteVelocidadCercano(lat, lng);
}

// =======================================================
// BUSCADOR PRINCIPAL (Estructuras, Puntos, Posiciones E HISTORIAL)
// =======================================================
document.addEventListener('DOMContentLoaded', () => {
    const inputBuscador = document.getElementById('buscadorMapa');
    const listaResultados = document.getElementById('resultadosBusqueda');
    const btnLimpiar = document.getElementById('btnLimpiarBusqueda');
    const searchBackdrop = document.getElementById('searchBackdrop');
    
    // Clave para guardar el historial en el navegador
    const KEY_HISTORIAL = 'gps_pistas_historial_busqueda';

    if (!inputBuscador || !listaResultados) return;

    // --- LÓGICA DEL HISTORIAL ---
    function obtenerHistorial() {
        try { return JSON.parse(localStorage.getItem(KEY_HISTORIAL)) || []; }
        catch { return []; }
    }

    function guardarEnHistorial(lugar) {
        let historial = obtenerHistorial();
        // Filtrar duplicados (si ya estaba en el historial, lo sacamos para ponerlo primero)
        historial = historial.filter(item => item.nombre !== lugar.nombre);
        
        // Agregar al inicio
        historial.unshift({
            nombre: lugar.nombre,
            lat: lugar.centro?.lat || lugar.lat, // Soporta el objeto original o el del historial
            lng: lugar.centro?.lng || lugar.lng,
            categoria: lugar.categoria
        });
        
        // Guardar un máximo de 5 búsquedas recientes
        if (historial.length > 5) historial.pop();
        localStorage.setItem(KEY_HISTORIAL, JSON.stringify(historial));
    }

    // --- FUNCIÓN PARA RENDERIZAR LA LISTA (RESULTADOS O HISTORIAL) ---
    function renderizarLista(resultados, esHistorial = false) {
        listaResultados.innerHTML = '';

        // Título del historial
        if (esHistorial && resultados.length > 0) {
            const header = document.createElement('li');
            header.className = 'list-group-item bg-light text-muted small fw-bold px-3 py-1';
            header.textContent = 'Búsquedas recientes';
            listaResultados.appendChild(header);
        }

        if (resultados.length > 0) {
            resultados.forEach(lugar => {
                const li = document.createElement('li');
                li.className = 'list-group-item list-group-item-action d-flex justify-content-between align-items-center';
                li.style.cursor = 'pointer';
                
                // Ponerle un ícono diferente según qué es
                let icono = 'bi-geo-alt';
                if (lugar.categoria === 'estructura') icono = 'bi-building';
                else if (lugar.categoria === 'posicion') icono = 'bi-airplane';

                // Si es historial, agregamos un relojito a la izquierda
                const iconoHistorial = esHistorial ? '<i class="bi bi-clock-history text-muted me-2"></i>' : '';
                
                li.innerHTML = `<span>${iconoHistorial}<i class="bi ${icono} text-secondary me-2"></i><strong>${lugar.nombre}</strong></span>`;
                
                // Al hacer clic en un resultado...
                li.addEventListener('click', () => {
                    inputBuscador.value = lugar.nombre;
                    listaResultados.classList.add('d-none');
                    if (btnLimpiar) btnLimpiar.classList.remove('d-none');
                    if (searchBackdrop) searchBackdrop.classList.add('d-none');
                    inputBuscador.blur(); // Cerrar teclado
                    
                    // 1. Guardar en el historial
                    guardarEnHistorial(lugar);

                    // 2. Extraer coordenadas (sea del json original o del historial)
                    const lat = lugar.centro?.lat || lugar.lat;
                    const lng = lugar.centro?.lng || lugar.lng;
                    
                    // 3. Centrar mapa
                    window.map.flyTo([lat, lng], 18, { duration: 1 });
                    
                    // 4. Buscar el feature original para pasarlo al A*
                    const lugarDirectorio = (window.directorioLugares || []).find(l => l.nombre === lugar.nombre) || lugar;
                    window.zonaPermitidaTemporal = lugarDirectorio.feature || null;
                    
                    // 5. Iniciar ruta
                    if (lugar.categoria === 'estructura') {
                        window.irHacia(lat, lng, lugar.nombre);
                    } else {
                        window.irHaciaPunto(lat, lng, lugar.nombre);
                    }
                });
                
                listaResultados.appendChild(li);
            });
            listaResultados.classList.remove('d-none');
            if (searchBackdrop) searchBackdrop.classList.remove('d-none');
            
        } else if (!esHistorial) {
            listaResultados.innerHTML = `<li class="list-group-item text-muted text-center">No se encontraron lugares</li>`;
            listaResultados.classList.remove('d-none');
            if (searchBackdrop) searchBackdrop.classList.remove('d-none');
        } else {
            // Historial vacío, apagar lista
            listaResultados.classList.add('d-none');
            if (searchBackdrop) searchBackdrop.classList.add('d-none');
        }
    }

    // --- EVENTOS DEL INPUT ---

    // Al hacer foco en el input (tocarlo) mostrar el historial si está vacío
    inputBuscador.addEventListener('focus', (e) => {
        const texto = e.target.value.trim();
        if (texto.length === 0) {
            renderizarLista(obtenerHistorial(), true);
        }
    });

    // Al escribir
    inputBuscador.addEventListener('input', (e) => {
        const texto = e.target.value.toLowerCase().trim();
        
        if (btnLimpiar) {
            if (texto.length > 0) btnLimpiar.classList.remove('d-none');
            else btnLimpiar.classList.add('d-none');
        }

        // Si se borra el texto, mostramos el historial de nuevo
        if (texto.length === 0) {
            renderizarLista(obtenerHistorial(), true);
            return;
        }

        // Reconocimiento inteligente de posiciones ("81" => "posicion 81", "58A" => "posicion 58a")
        const esSoloNumeroYLetra = /^\d+[a-zA-Z]*$/.test(texto); 
        const textoBuscado = esSoloNumeroYLetra ? `posicion ${texto}` : texto;

        // Filtrar directorio
        const resultados = (window.directorioLugares || []).filter(lugar => 
            lugar.nombre.toLowerCase().includes(textoBuscado) || 
            lugar.nombre.toLowerCase().includes(texto)
        ).slice(0, 8); 

        renderizarLista(resultados, false);
    });

    // Limpiar búsqueda y volver a mostrar historial
    if (btnLimpiar) {
        btnLimpiar.addEventListener('click', () => {
            inputBuscador.value = '';
            btnLimpiar.classList.add('d-none');
            inputBuscador.focus();
            renderizarLista(obtenerHistorial(), true);
        });
    }

    // Ocultar al hacer clic fuera del buscador
    document.addEventListener('click', (e) => {
        if (!inputBuscador.contains(e.target) && !listaResultados.contains(e.target)) {
            listaResultados.classList.add('d-none');
            if (searchBackdrop) searchBackdrop.classList.add('d-none');
        }
    });
});