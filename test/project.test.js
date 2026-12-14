'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const main = read('js/main.js');
const html = read('vistas/index.html');
const mapInteres = read('js/mapInteres.js');
const mapCapas = read('js/mapCapasEspeciales.js');
const mapEtiquetas = read('js/mapEtiquetas.js');
const serviceWorker = read('service-worker.js');
const orientationModel = read('js/orientationModel.js');
const mapAeronaves = read('js/mapAeronaves.js');
const reportes = read('js/reportes.js');
const network = JSON.parse(read('resources/red_vascular_unida_con_peso.geojson'));

const taxiways = network.features.filter(feature => feature.properties && feature.properties.aeroway === 'taxiway');
const weights = new Set(network.features.map(feature => feature.properties && feature.properties.peso).filter(Number.isFinite));

assert(taxiways.length > 0, 'la red debe incluir rodajes');
assert(weights.has(1) && weights.has(2), 'la red debe conservar pesos reales');
assert(main.includes("fetch('/resources/red_vascular_unida_con_peso.geojson')"));
assert(main.includes('buscarLugarTocado'));
assert(main.includes('Selecciona una estructura marcada en el mapa'));
assert(!main.includes("socket.emit('actualizar-ubicacion'"), 'el GPS personal no debe gastar datos en un viaje al servidor');
assert(main.includes("window.map.invalidateSize({ pan: false })"));
assert(main.includes("panel.style.removeProperty('display')"));

assert(mapInteres.includes('marcarEstructura(feature)'));
assert(mapInteres.includes('window.estructurasSeleccionables.push'));
assert(!mapCapas.includes('directorioLugares.push'), 'las capas aeronáuticas no deben ser destinos');
assert(!mapEtiquetas.includes('directorioLugares.push'), 'los rodajes no deben ser destinos');

assert(html.includes('panelAlternativasRuta'));
assert(html.includes('chkMapaBase'));
assert(html.indexOf('selectionPolicy.js') < html.indexOf('mapInteres.js'));
assert(html.indexOf('routeEngine.js') < html.indexOf('main.js'));
assert(html.indexOf('orientationModel.js') < html.indexOf('mapAeronaves.js'));
assert(html.indexOf('orientationModel.js') < html.indexOf('main.js'));
assert(!/https:\/\/(cdn\.jsdelivr\.net|unpkg\.com|fonts\.googleapis\.com)/.test(html), 'la interfaz no debe depender de CDN');

assert(orientationModel.includes('return normalizarAngulo(rumbo + (rotacionMapa'));
assert(main.includes('const bearing = (window.map && typeof window.map.getBearing'));
assert(main.includes('((angulo - bearing + 180) % 360 + 360) % 360'));
assert(main.includes("querySelector('svg')"), 'sólo el SVG del usuario debe girar');
assert(main.includes('pos.coords.accuracy'), 'debe mostrarse la precisión GPS');
assert(mapAeronaves.includes('OFFSET_SVG_AVION'));
assert(mapAeronaves.includes('rotacionVisualMapa'));
assert(!mapAeronaves.includes('deviceorientation'), 'los aviones no deben reaccionar al giroscopio del usuario');
assert(main.includes("window.map.on('rotate', () =>"));
assert(main.includes('requestAnimationFrame(() =>'), 'el giro del mapa debe sincronizarse por frame');

assert(html.includes('btnModoReportes'));
assert(html.includes('panelHistorialReportes'));
assert(html.includes('fotoReporteCamara') && html.includes('fotoReporteGaleria'));
assert(html.includes('observacionesReporte') && html.includes('observacionesAccion'));
assert(html.includes('filtroTextoReportes'));
assert(html.indexOf('main.js') < html.indexOf('reportes.js'));
assert(main.includes('if (window.modoReportesActivo) return'));
assert(main.includes('window.irHaciaReporte'));
assert(main.includes('window.obtenerUbicacionUsuarioActual'));
assert(reportes.includes("const API = '/api/reportes'"));
assert(reportes.includes('turf.nearestPointOnLine'));
assert(reportes.includes('navigator.geolocation.getCurrentPosition'));
assert(reportes.includes('const MAXIMO_FOTOS = 3'));
assert(!reportes.includes('L.circle('), 'el radio anti duplicados no debe dibujarse en el mapa');
assert(reportes.includes('reporte-pin-${estadoSeguro}'), 'el pin debe reconstruirse según su estado');

for (const relative of [
    'vendor/leaflet/leaflet.js',
    'vendor/bootstrap/bootstrap.min.css',
    'vendor/bootstrap-icons/fonts/bootstrap-icons.woff2',
    'vendor/turf/turf.min.js',
    'js/orientationModel.js',
    'js/reportes.js',
    'estilos/reportes.css',
    'reportes/reporteStore.js',
    'reportes/routes.js',
    'bridge/radarBridge.js',
    'service-worker.js'
]) {
    assert(fs.existsSync(path.join(root, relative)), `falta ${relative}`);
}

assert(serviceWorker.includes('/resources/red_vascular_unida_con_peso.geojson'));
assert(serviceWorker.includes("url.pathname.startsWith('/api/')"), 'el estado vivo no debe guardarse como respuesta HTTP');

console.log(`project: ${taxiways.length} rodajes, GPS de reportes, pines por estado y radio invisible verificados`);
