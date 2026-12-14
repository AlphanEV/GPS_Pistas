// Clase encargada de configurar el mapa y poner límites en la visualización.

// Los módulos GeoJSON notifican aquí cuando terminaron de cargar. La selección
// táctil puede consultar este estado sin depender del orden de las peticiones.
window.modulosMapaListos = window.modulosMapaListos || new Set();
window.notificarModuloMapaListo = function(nombre) {
    window.modulosMapaListos.add(nombre);
    window.dispatchEvent(new CustomEvent('gps:modulo-mapa-listo', { detail: { nombre } }));
};

// constantes de limites del mapa
window.limite1 = L.latLng(19.4591931, -99.0451066) // noreste
window.limite2 = L.latLng(19.413817, -99.092546) // suroeste
window.bordeMapa =  L.latLngBounds(limite1, limite2) // borde del mapa

window.BEARING_PISTAS_HORIZONTAL = 30.8;

// Inicializar el mapa
window.map = L.map('map', {
    center: [40.0, -100.0],
    zoom: 16,
    preferCanvas: true,
    rotate: true,
    touchRotate: true,
    rotateControl: false,
    tapTolerance: 25,
    shiftKeyRotate: true,
    bearing: window.BEARING_PISTAS_HORIZONTAL
});

// Usar el mismo contenedor que rota con leaflet-rotate.
const padreCapasGPS = window.map.getPane('overlayPane').parentNode;

for (const [nombre, nivel] of [
    ['redVialBase', 399],
    ['rutasPrevias', 450],
    ['rutaActivaGPS', 480]
]) {
    const pane = window.map.getPane(nombre)
        || window.map.createPane(nombre, padreCapasGPS);

    pane.style.zIndex = String(nivel);
    pane.style.pointerEvents = 'none';
}

// Pane unificado para pines de usuarios conectados y reportes. Cuelga de
// norotatePane (igual que markerPane): los pines no giran con el mapa y quedan
// por encima de popups (700) y tooltips (650).
const paneSuperior = window.map.getPane('capaPinesSuperiores')
    || window.map.createPane('capaPinesSuperiores', window.map.getPane('markerPane').parentNode);
paneSuperior.style.zIndex = '800';

window.renderRedVial = L.canvas({
    pane: 'redVialBase',
    padding: 0.5
});

window.renderRutasPrevias = L.svg({
    pane: 'rutasPrevias',
    padding: 0.5
});

window.renderRutaActiva = L.svg({
    pane: 'rutaActivaGPS',
    padding: 0.5
});

window.dibujarRedVial = function (geojson) {
    if (window.redVialBase) {
        window.map.removeLayer(window.redVialBase);
    }

    window.redVialBase = L.geoJSON(geojson, {
        pane: 'redVialBase',
        renderer: window.renderRedVial,
        interactive: false,

        filter: feature => feature.geometry
            && ['LineString', 'MultiLineString'].includes(
                feature.geometry.type
            ),

        style: {
            color: '#94a3b8',
            weight: 2.3,
            opacity: 0.7,
            lineCap: 'round',
            lineJoin: 'round'
        }
    }).addTo(window.map);
};

window.capaMapaBase = L.tileLayer('https://{s}.basemaps.cartocdn.com/light_nolabels/{z}/{x}/{y}{r}.png', {
    attribution: '© OpenStreetMap contributors © CARTO',
    subdomains: 'abcd',
    maxZoom: 20,
    detectRetina: false,
    updateWhenIdle: true,
    keepBuffer: 1
});

window.establecerMapaBase = function(activar, guardar = true) {
    const permitido = Boolean(activar && navigator.onLine);
    if (permitido && !window.map.hasLayer(window.capaMapaBase)) {
        window.capaMapaBase.addTo(window.map);
    } else if (!permitido && window.map.hasLayer(window.capaMapaBase)) {
        window.map.removeLayer(window.capaMapaBase);
    }
    if (guardar) localStorage.setItem('gpsPistasMapaBase', activar ? '1' : '0');
    return permitido;
};

// El mapa vectorial local es suficiente para navegar. El mapa de teselas se
// deja apagado por defecto para evitar miles de descargas en uso móvil.
const preferenciaMapaBase = localStorage.getItem('gpsPistasMapaBase') === '1';
window.establecerMapaBase(preferenciaMapaBase, false);

window.addEventListener('offline', () => window.establecerMapaBase(false, false));
window.addEventListener('online', () => {
    if (localStorage.getItem('gpsPistasMapaBase') === '1') window.establecerMapaBase(true, false);
});