// =======================================================
// mapInteres.js - Gestión de Múltiples Archivos de Zonas de Interés
// =======================================================

const archivosInteres = [
    '/resources/zonas_interes.geojson',
    '/resources/carcamos.geojson',
    '/resources/Terminal1.geojson',
    '/resources/Terminal2.geojson' // Corregido el slash inicial
];

window.zonaPermitidaTemporal = null; 
window.estructurasSeleccionables = window.estructurasSeleccionables || [];

function obtenerPuntoInteriorEstructura(feature, layer) {
    try {
        const punto = turf.pointOnFeature(feature);
        return L.latLng(punto.geometry.coordinates[1], punto.geometry.coordinates[0]);
    } catch (_) {
        return layer.getBounds().getCenter();
    }
}

Promise.all(
    // [MODIFICADO] Ahora devolvemos un objeto con la URL y los datos para poder identificarlos
    archivosInteres.map(url => fetch(url).then(r => r.json()).then(data => ({ url, data })).catch(err => {
        console.warn(`No se pudo cargar ${url}`, err);
        return { url, data: null }; 
    }))
).then(resultados => {

    const capaDestino = (window.capas && window.capas.interes) ? window.capas.interes : window.map;

    resultados.forEach(({ url, data }) => {
        if (!data) return; 

        // [NUEVO] Verificamos si el archivo actual es una terminal
        const esTerminal = url.includes('Terminal');
        const esCarcamo = url .includes('carcamo');

        let colorEstructura = "#0d6efd";
        if(esTerminal) colorEstructura = "#dc3545"; // Rojo (#dc3545) para terminales, Azul (#0d6efd) para lo demás
        if(esCarcamo) colorEstructura = "#20c997"

        L.geoJSON(data, {
            style: { 
                color: colorEstructura, 
                weight: 2, 
                fillColor: colorEstructura, 
                fillOpacity: 0.75
            },
            onEachFeature: function(feature, layer) {
                const nombreLugar = feature.properties.nombre || feature.properties.name || '';

                if (window.SelectionPolicy) {
                    window.SelectionPolicy.marcarEstructura(feature);
                }

                window.poligonosInteresBloqueo = window.poligonosInteresBloqueo || [];
                feature.properties = feature.properties || {};
                feature.properties.bbox = turf.bbox(feature); 
                window.poligonosInteresBloqueo.push(feature);

                if (nombreLugar) {
                    const bounds = layer.getBounds();
                    const centroEtiqueta = bounds.getCenter();
                    const centro = obtenerPuntoInteriorEstructura(feature, layer);

                    // Creamos el marcador con icono vacío primero
                    const marcador = L.marker(centroEtiqueta, {
                        icon: L.divIcon({ className: 'etiqueta-pista tipo-edificio', html: nombreLugar, iconSize: [0,0] }),
                        interactive: false,
                        keyboard: false
                    }).addTo(capaDestino);

                    // Registramos en el array global para que zoomend lo recalcule
                    window._etiquetasEdificios = window._etiquetasEdificios || [];
                    const entrada = { nombre: nombreLugar, bounds, marcador };
                    window._etiquetasEdificios.push(entrada);

                    // Calculamos tamaño inicial (reutilizamos la función de mapProhibidos si está disponible)
                    // Si mapProhibidos cargó antes, la función ya existe; si no, hacemos el cálculo inline
                    if (typeof actualizarTamanoEtiqueta === 'function') {
                        actualizarTamanoEtiqueta(entrada);
                    } else {
                        // Fallback inline por si el orden de carga varía
                        const sw = window.map.latLngToLayerPoint(bounds.getSouthWest());
                        const ne = window.map.latLngToLayerPoint(bounds.getNorthEast());
                        const ancho = Math.max(30, Math.abs(ne.x - sw.x));
                        const alto  = Math.max(14, Math.abs(ne.y - sw.y));
                        const area = ancho * alto;
                        const fontSize = Math.min(13, Math.max(8, Math.sqrt(area) * 0.13));
                        marcador.setIcon(L.divIcon({
                            className: 'etiqueta-pista tipo-edificio',
                            html: `<span style="font-size:${fontSize}px">${nombreLugar}</span>`,
                            iconSize:   [ancho * 0.9,  alto * 0.6],
                            iconAnchor: [ancho * 0.45, alto * 0.3]
                        }));
                    }

                    // Directorio del buscador (sin duplicados)
                    window.directorioLugares = window.directorioLugares || [];
                    const yaExiste = window.directorioLugares.some(l => l.nombre === nombreLugar);
                    if (!yaExiste) {
                        const entrada = { nombre: nombreLugar, centro, feature, categoria: 'estructura' };
                        window.directorioLugares.push(entrada);
                        window.estructurasSeleccionables.push(entrada);
                    }
                }

                layer.on('click', function(e) {
                    L.DomEvent.stopPropagation(e); 
                    const centro = obtenerPuntoInteriorEstructura(feature, layer);
                    window.zonaPermitidaTemporal = feature;
                    if (window.irHacia) {
                        window.irHacia(centro.lat, centro.lng, nombreLugar || 'Edificio-Hangar-Estructura');
                    }
                });
            }
        }).addTo(capaDestino);
    });

}).catch(err => console.error("Error crítico cargando edificios:", err))
  .finally(() => {
      if (typeof window.notificarModuloMapaListo === 'function') {
          window.notificarModuloMapaListo('interes');
      }
  });
