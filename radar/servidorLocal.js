'use strict';

const http = require('node:http');

const PUERTO = Number(process.env.LOCAL_RADAR_PORT) || 3002;
const INTERVALO_MS = Math.max(10000, Number(process.env.LOCAL_RADAR_SOURCE_INTERVAL_MS) || 15000);
const MAX_AERONAVES = 500;
const URL_OPENSKY = process.env.OPENSKY_URL || 'https://opensky-network.org/api/states/all';
const METROS_A_PIES = 3.28084;
const MS_A_NUDOS = 1.94384;

let vuelos = [];
let actualizadoEn = null;
let consultando = false;

function numero(valor) {
    const resultado = Number(valor);
    return Number.isFinite(resultado) ? resultado : null;
}

function convertirEstadoOpenSky(estado) {
    const id = String(estado[0] || '').trim();
    const callsign = String(estado[1] || '').trim();
    const lng = numero(estado[5]);
    const lat = numero(estado[6]);
    if (!id || lat === null || lng === null) return null;

    return {
        id,
        callsign,
        lat,
        lng,
        track: numero(estado[10]),
        speed: estado[9] === null ? null : numero(estado[9]) * MS_A_NUDOS,
        alt: estado[7] === null ? null : numero(estado[7]) * METROS_A_PIES,
        status: estado[8] ? 'EN_VUELO' : 'EN_TIERRA',
        tipo: 'COMERCIAL'
    };
}

async function actualizar() {
    if (consultando) return;
    consultando = true;
    try {
        const respuesta = await fetch(URL_OPENSKY, {
            headers: { Accept: 'application/json', 'User-Agent': 'gps-pistas-local-radar' },
            signal: AbortSignal.timeout(10000)
        });
        if (!respuesta.ok) throw new Error(`OpenSky respondió HTTP ${respuesta.status}`);
        const datos = await respuesta.json();
        vuelos = (datos.states || [])
            .map(convertirEstadoOpenSky)
            .filter(Boolean)
            .slice(0, MAX_AERONAVES);
        actualizadoEn = new Date().toISOString();
        console.log(`Radar local: ${vuelos.length} aeronaves recibidas`);
    } catch (error) {
        console.error('Radar local: no se pudo actualizar:', error.message);
    } finally {
        consultando = false;
    }
}

const servidor = http.createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== '/api/vuelos-live') {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'Ruta no encontrada' }));
        return;
    }
    res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store'
    });
    res.end(JSON.stringify({ vuelos, actualizadoEn }));
});

servidor.listen(PUERTO, '127.0.0.1', () => {
    console.log(`Servidor de radar local disponible en http://127.0.0.1:${PUERTO}/api/vuelos-live`);
    actualizar();
    setInterval(actualizar, INTERVALO_MS);
});

function cerrar() {
    servidor.close(() => process.exit(0));
}

process.on('SIGINT', cerrar);
process.on('SIGTERM', cerrar);
