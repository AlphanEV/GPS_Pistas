// =======================================================
// mapProhibidos.js - Gestión Espacial, Puentes, Restricciones y Señales
// =======================================================
 
window.evitarPistasVuelo = true; 
window.geojsonDataPrincipalPermitida = null;
const TOLERANCIA_PERIMETRO_M = 10; // holgura del perímetro al validar rutas
window.directorioLugares = window.directorioLugares || [];
window.poligonosInteresBloqueo = window.poligonosInteresBloqueo || [];
window.zonaPermitidaTemporal = window.zonaPermitidaTemporal || null;
window.zonaOrigenTemporal = null;
 
let poligonosProhibidos = [];
let poligonosPistas = [];
 
window._etiquetasEdificios = window._etiquetasEdificios || [];
 
// =======================================================
// FUNCIÓN PARA EVITAR ERRORES SI EL USUARIO ESTÁ DENTRO DE UNA ZONA
// =======================================================
// Se desbloquean TODAS las zonas que contienen la posición del usuario (zonas
// prohibidas, estructuras y pistas), no solo la primera: así se puede salir
// de un edificio, de una pista o de una zona que se traslapa con otra. Al
// salir de ellas vuelven a bloquearse para el enrutamiento.
window.zonasOrigenTemporales = [];
window.esZonaOrigen = function(feat) {
    return window.zonaOrigenTemporal === feat
        || (window.zonasOrigenTemporales || []).includes(feat);
};
window.desbloquearZonaOrigen = function(lat, lng) {
    window.zonaOrigenTemporal = null;
    window.zonasOrigenTemporales = [];
    const pt = turf.point([lng, lat]);
    const coleccion = [poligonosProhibidos, window.poligonosInteresBloqueo, poligonosPistas];
    for (const lista of coleccion) {
        for (let feat of lista) {
            const caja = feat.properties && feat.properties.bbox;
            if (caja && !puntoDentroDeBBox([lng, lat], caja)) continue;
            if (turf.booleanPointInPolygon(pt, feat)) window.zonasOrigenTemporales.push(feat);
        }
    }
    window.zonaOrigenTemporal = window.zonasOrigenTemporales[0] || null;
};
 
// =======================================================
// 1. SISTEMA DE PUENTES
// =======================================================
const hashSize = 0.0005; 
const puentesHash = new Map();
 
function registrarPuentesDesdeGeoJSON(geojson) {
    turf.coordEach(geojson, function (currentCoord) {
        const lng = currentCoord[0];
        const lat = currentCoord[1];
        const key = `${Math.floor(lat / hashSize)},${Math.floor(lng / hashSize)}`;
        if (!puentesHash.has(key)) puentesHash.set(key, []);
        puentesHash.get(key).push({ lat, lng });
    });
}
 
window.esZonaPuente = function(lat, lng) {
    const key = `${Math.floor(lat / hashSize)},${Math.floor(lng / hashSize)}`;
    const vecinos = puentesHash.get(key);
    if (!vecinos) return false;
    const tolerancia = 0.0002; 
    for (let v of vecinos) {
        if (Math.abs(v.lat - lat) < tolerancia && Math.abs(v.lng - lng) < tolerancia) return true;
    }
    return false;
};
 
// =======================================================
// 2. OPTIMIZACIÓN DE BÚSQUEDA (Bounding Boxes)
// =======================================================
function preprocesarPoligono(feature) {
    feature.properties = feature.properties || {};
    feature.properties.bbox = turf.bbox(feature);
    return feature;
}
 
function puntoDentroDeBBox(ptCoord, bbox) {
    return ptCoord[0] >= bbox[0] && ptCoord[0] <= bbox[2] && 
           ptCoord[1] >= bbox[1] && ptCoord[1] <= bbox[3];
}
 
// =======================================================
// 3. MOTOR GLOBAL DE VALIDACIÓN ESPACIAL
// =======================================================
window.esUbicacionValida = function(lat, lng) {
    const pt = turf.point([lng, lat]);
    const ptCoord = [lng, lat];
 
    if (window.geojsonDataPrincipalPermitida) {
        let dentroPrincipal = false;
        if (puntoDentroDeBBox(ptCoord, window.geojsonDataPrincipalPermitida.properties.bbox)) {
            if (turf.booleanPointInPolygon(pt, window.geojsonDataPrincipalPermitida)) dentroPrincipal = true;
        }
        if (!dentroPrincipal) return false; 
    }
 
    for (let feat of poligonosProhibidos) {
        if (window.zonaPermitidaTemporal === feat || window.esZonaOrigen(feat)) continue;
        if (puntoDentroDeBBox(ptCoord, feat.properties.bbox)) {
            if (turf.booleanPointInPolygon(pt, feat)) return false; 
        }
    }
 
    for (let feat of window.poligonosInteresBloqueo) {
        if (window.zonaPermitidaTemporal === feat || window.esZonaOrigen(feat)) continue;
        if (puntoDentroDeBBox(ptCoord, feat.properties.bbox)) {
            if (turf.booleanPointInPolygon(pt, feat)) return false; 
        }
    }
 
    if (window.evitarPistasVuelo) {
        if (window.esZonaPuente(lat, lng)) return true;
        for (let feat of poligonosPistas) {
            if (window.esZonaOrigen(feat)) continue; // saliendo de la pista donde está el usuario
            if (puntoDentroDeBBox(ptCoord, feat.properties.bbox)) {
                if (turf.booleanPointInPolygon(pt, feat)) return false; 
            }
        }
    }
 
    return true; 
};
 
function actualizarTamanoEtiqueta(entrada) {
    const bounds = entrada.bounds;
    const marcador = entrada.marcador;
 
    const sw = window.map.latLngToLayerPoint(bounds.getSouthWest());
    const ne = window.map.latLngToLayerPoint(bounds.getNorthEast());
    const ancho = Math.max(30, Math.abs(ne.x - sw.x));
    const alto  = Math.max(14, Math.abs(ne.y - sw.y));
 
    const area = ancho * alto;
    const fontSize = Math.min(13, Math.max(8, Math.sqrt(area) * 0.13));
 
    const nuevoIcono = L.divIcon({
        className: 'tipo-edificio',
        html: `<div class="etiqueta-texto-plano etiqueta-centrada" style="font-size:${fontSize}px">${entrada.nombre}</div>`,
        iconSize:   [0, 0],
        iconAnchor: [0, 0]
    });
 
    marcador.setIcon(nuevoIcono);
}
 
function recalcularTodasLasEtiquetas() {
    for (let entrada of window._etiquetasEdificios) {
        actualizarTamanoEtiqueta(entrada);
    }
}
 
function crearEtiquetaEdificio(nombre, layer, capaDestino) {
    const bounds = layer.getBounds();
    const centro = bounds.getCenter();
 
    const marcador = L.marker(centro, {
        icon: L.divIcon({ 
            className: 'tipo-edificio', 
            html: `<div class="etiqueta-texto-plano etiqueta-centrada">${nombre}</div>`, 
            iconSize: [0,0],
            iconAnchor: [0,0]
        }),
        interactive: false,
        keyboard: false
    }).addTo(capaDestino);
 
    const entrada = { nombre, bounds, marcador };
    window._etiquetasEdificios.push(entrada);
    actualizarTamanoEtiqueta(entrada);
 
    return marcador;
}
 
window.map.on('zoomend', recalcularTodasLasEtiquetas);
 
// =======================================================
// 4. CARGA DE ARCHIVOS GEOJSON Y RENDERIZADO VISUAL
// =======================================================
Promise.all([
    fetch('/resources/zona_principal.geojson').then(r => r.json()).catch(() => null),
    fetch('/resources/zonas_prohibidas.geojson').then(r => r.json()).catch(() => null),
    fetch('/resources/pistas.geojson').then(r => r.json()).catch(() => null),
    fetch('/resources/señalizaciones.geojson').then(r => r.json()).catch(() => null) // [NUEVO]
]).then(([dataPrincipal, dataProhibidas, dataPistas, dataSenalizaciones]) => {
 
    const capaParaZonas = (window.capas && window.capas.zonas) ? window.capas.zonas : window.map;
 
    if (dataPrincipal) {
        window.geojsonDataPrincipalPermitida = dataPrincipal.features ? dataPrincipal.features[0] : dataPrincipal;
        window.geojsonDataPrincipalPermitida = preprocesarPoligono(window.geojsonDataPrincipalPermitida);
        // Los nodos de la red vial que caen a 0-1 m del borde del perímetro
        // (p. ej. los accesos a INTERJET y ESTAFETA) quedaban "fuera" por
        // simple redondeo del trazo y aislaban zonas completas. Para VALIDAR
        // rutas se usa el perímetro ampliado unos metros; el dibujo del mapa
        // sigue usando el perímetro original.
        try {
            const ampliada = turf.buffer(
                window.geojsonDataPrincipalPermitida,
                TOLERANCIA_PERIMETRO_M,
                { units: 'meters' }
            );
            if (ampliada && ampliada.geometry) {
                window.geojsonDataPrincipalPermitida = preprocesarPoligono(ampliada);
            }
        } catch (error) {
            console.warn('No se pudo ampliar el perímetro principal; se usa el original:', error);
        }
        L.geoJSON(dataPrincipal, {
            style: { color: "#9b9b9b", weight: 2, fillOpacity: 0.05, dashArray: "5, 5" },
            interactive: false
        }).addTo(window.map); 
    }
 
    if (dataProhibidas) {
        L.geoJSON(dataProhibidas, {
            interactive: false,
            // [MODIFICADO] 1. Cambiamos el estilo fijo por una función condicional
            style: function(feature) {
                let opciones = { color: "#28a745", weight: 1, fillColor: "#8d8b55", fillOpacity: 0.5 };
                
                const props = feature.properties || {};
                const nombre = props.nombre || props.name || props.Name || props.NAME || '';
                
                // Si el polígono se llama "Área Verde" o no tiene nombre asignado, apagamos su interactividad
                if (!nombre || nombre.toLowerCase().includes('verde')) {
                    opciones.interactive = false; // El clic lo atravesará hacia el mapa
                }
                
                return opciones;
            },
            onEachFeature: function(feature, layer) {
                poligonosProhibidos.push(preprocesarPoligono(feature));

                // Buscando todas las variantes posibles de nombre en GeoJSON
                const props = feature.properties;
                const nombreLugar = props.nombre || props.name || props.Name || props.NAME || '';

                if (nombreLugar) crearEtiquetaEdificio(nombreLugar, layer, capaParaZonas);
            }
        }).addTo(capaParaZonas); 
    }
 
    if (dataPistas) {
        registrarPuentesDesdeGeoJSON(dataPistas);
        window.capaPistasVuelo = L.geoJSON(dataPistas, {
            // Las pistas (05L/23R y 05R/23L) ya NO se pintan en rojo: se usa
            // un gris neutro. El filtro de enrutamiento (evitarPistasVuelo /
            // poligonosPistas / segmentoCruzaPista) sigue funcionando igual,
            // esto solo cambia cómo se ven en el mapa.
            style: { color: "#6c757d", weight: 2, fillColor: "#6c757d", fillOpacity: 0.12 },
            onEachFeature: function(feature, layer) {
                poligonosPistas.push(preprocesarPoligono(feature));
                const nombrePista = feature.properties.nombre || feature.properties.name;
                
                if (nombrePista) {
                    const centroGeom = layer.getBounds().getCenter();
                    const latPista = feature.properties.etiqueta_lat || feature.properties.lat || centroGeom.lat;
                    const lngPista = feature.properties.etiqueta_lng || feature.properties.lng || centroGeom.lng;

                    L.marker([latPista, lngPista], {
                        icon: L.divIcon({
                            className: 'tipo-pista',
                            html: `<div class="etiqueta-texto-plano etiqueta-centrada" style="font-size: 13px;">${nombrePista}</div>`,
                            iconSize: [0, 0],
                            iconAnchor: [0, 0]
                        }),
                        interactive: false 
                    }).addTo(capaParaZonas);
                }
            }
        }).addTo(capaParaZonas); 
    }

    // [NUEVO] CARGA DE SEÑALIZACIONES VISUALES
    if (dataSenalizaciones) {
        L.geoJSON(dataSenalizaciones, {
            pointToLayer: function (feature, latlng) {

                // [CORRECCIÓN] Buscando todas las variantes posibles de nombre en GeoJSON para Señales
                const props = feature.properties;
                const nombre = props.nombre || props.name || props.Name || props.NAME || '';
                const iconoClass = props.icono || 'bi-info-circle-fill';
                const colorFondo = props.color || '#ffc107';

                const htmlSenal = `
                    <div class="senalizacion-container">
                        <div class="senalizacion-icono" style="background-color: ${colorFondo};">
                            <i class="bi ${iconoClass}"></i>
                        </div>
                        <div class="senalizacion-texto">${nombre}</div>
                    </div>
                `;

                return L.marker(latlng, {
                    icon: L.divIcon({
                        className: 'tipo-senalizacion',
                        html: htmlSenal,
                        iconSize: [0, 0],
                        iconAnchor: [0, 0]
                    }),
                    interactive: false // Puramente visual, el clic las atraviesa
                });
            }
        }).addTo(capaParaZonas);
    }
 
}).catch(err => console.error("Error cargando archivos GeoJSON:", err))
  .finally(() => {
      if (typeof window.notificarModuloMapaListo === 'function') {
          window.notificarModuloMapaListo('prohibidos');
      }
  });

// -------------------------------------------------------
// Exponemos los polígonos de pista para validar SEGMENTOS
// (no solo puntos) desde main.js, y un helper de intersección.
// -------------------------------------------------------
window.poligonosPistas = poligonosPistas;

// Devuelve true si el segmento A->B cruza una zona de pista prohibida.
// Si alguno de los extremos está en zona de puente autorizada, se permite
// (mismo criterio que esUbicacionValida para puntos individuales).
window.segmentoCruzaPista = function(latlngA, latlngB) {
    if (!window.evitarPistasVuelo) return false;
    if (!window.poligonosPistas || window.poligonosPistas.length === 0) return false;

    const esPuenteA = window.esZonaPuente(latlngA.lat, latlngA.lng);
    const esPuenteB = window.esZonaPuente(latlngB.lat, latlngB.lng);
    if (esPuenteA || esPuenteB) return false;

    const linea = turf.lineString([
        [latlngA.lng, latlngA.lat],
        [latlngB.lng, latlngB.lat]
    ]);

    for (let feat of window.poligonosPistas) {
        if (window.esZonaOrigen(feat)) continue; // pista donde está el usuario: se puede salir de ella
        if (turf.booleanIntersects(linea, feat)) return true;
    }
    return false;
};