'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

function puertoLibre() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            server.close(error => error ? reject(error) : resolve(port));
        });
    });
}

async function esperarServidor(url) {
    for (let intento = 0; intento < 60; intento++) {
        try {
            const respuesta = await fetch(`${url}/api/radar/status`);
            if (respuesta.ok) return;
        } catch (_) {}
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('el servidor no inició a tiempo');
}

(async () => {
    const port = await puertoLibre();
    const root = path.resolve(__dirname, '..');
    const token = 'token-prueba-gps-pistas-123';
    const child = spawn(process.execPath, ['index.js'], {
        cwd: root,
        env: { ...process.env, PORT: String(port), RADAR_BRIDGE_TOKEN: token },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    const url = `http://127.0.0.1:${port}`;

    try {
        await esperarServidor(url);
        const noAutorizado = await fetch(`${url}/api/radar/push`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ vuelos: [] })
        });
        assert.equal(noAutorizado.status, 401);

        const publicado = await fetch(`${url}/api/radar/push`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-radar-token': token },
            body: JSON.stringify({ vuelos: [{ id: 'abc', lat: 19.43, lng: -99.07, callsign: 'TEST1' }] })
        });
        assert.equal(publicado.status, 200);
        assert.equal((await publicado.json()).recibidas, 1);

        const estado = await (await fetch(`${url}/api/vuelos-live`)).json();
        assert.equal(estado.vuelos.length, 1);
        assert.equal(estado.vuelos[0].callsign, 'TEST1');

        const html = await (await fetch(`${url}/`)).text();
        assert(html.includes('GPS Pistas'));
        assert.equal((await fetch(`${url}/vendor/leaflet/leaflet.js`)).status, 200);
        assert.equal((await fetch(`${url}/service-worker.js`)).status, 200);
        const geojsonComprimido = await fetch(`${url}/resources/red_vascular_unida_con_peso.geojson`, {
            headers: { 'accept-encoding': 'gzip' }
        });
        assert.equal(geojsonComprimido.headers.get('content-encoding'), 'gzip');

        const sw = fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8');
        const bloque = sw.match(/const ARCHIVOS_APP = \[([\s\S]*?)\];/);
        assert(bloque, 'no se encontró la lista de precaché');
        const recursosOffline = [...bloque[1].matchAll(/'([^']+)'/g)].map(match => match[1]);
        const respuestasOffline = await Promise.all(recursosOffline.map(ruta => fetch(`${url}${ruta}`)));
        respuestasOffline.forEach((respuesta, indice) => {
            assert.equal(respuesta.status, 200, `recurso offline ausente: ${recursosOffline[indice]}`);
        });

        console.log(`server: publicación autenticada y ${recursosOffline.length} recursos offline verificados`);
    } finally {
        child.kill('SIGTERM');
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
