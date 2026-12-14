'use strict';

const assert = require('node:assert/strict');
const fs = require('fs/promises');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

function puertoLibre() {
    return new Promise((resolve, reject) => {
        const servidor = net.createServer();
        servidor.once('error', reject);
        servidor.listen(0, '127.0.0.1', () => {
            const puerto = servidor.address().port;
            servidor.close(error => error ? reject(error) : resolve(puerto));
        });
    });
}

async function esperar(url) {
    for (let i = 0; i < 60; i++) {
        try {
            if ((await fetch(`${url}/api/reportes`)).ok) return;
        } catch (_) {}
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('El servidor de prueba no inició');
}

(async () => {
    const temporal = await fs.mkdtemp(path.join(os.tmpdir(), 'gps-reportes-api-'));
    const puerto = await puertoLibre();
    const root = path.resolve(__dirname, '..');
    const child = spawn(process.execPath, ['index.js'], {
        cwd: root,
        env: {
            ...process.env,
            PORT: String(puerto),
            RADAR_BRIDGE_TOKEN: 'token-prueba-reportes',
            REPORTES_ARCHIVO: path.join(temporal, 'reportes.json'),
            REPORTES_FOTOS_DIR: path.join(temporal, 'fotos')
        },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    const url = `http://127.0.0.1:${puerto}`;
    let errorServidor = '';
    child.stderr.on('data', bloque => { errorServidor += bloque; });

    const imagen = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64')}`;
    const post = (ruta, cuerpo) => fetch(`${url}${ruta}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(cuerpo)
    });

    try {
        await esperar(url);
        const vacio = await fetch(`${url}/api/reportes`);
        assert.equal(vacio.headers.get('cache-control'), 'no-store');
        const datosVacios = await vacio.json();
        assert.deepEqual(datosVacios.reportes, []);
        assert.equal(datosVacios.configuracion.maximoFotosPorEtapa, 3);

        const cuerpo = {
            nombre: 'Bache frente a terminal',
            categoria: 'BACHE',
            prioridad: 'URGENTE',
            observaciones: 'Afecta el carril derecho',
            via: 'Delta 1',
            ubicacion: { lat: 19.436, lng: -99.07 },
            fotos: [{ datos: imagen }, { datos: imagen }, { datos: imagen }]
        };
        const creadoRespuesta = await post('/api/reportes', cuerpo);
        assert.equal(creadoRespuesta.status, 201);
        const creado = (await creadoRespuesta.json()).reporte;
        assert.equal(creado.estado, 'REPORTADO');
        assert.equal(creado.categoria, 'BACHE');
        assert.equal(creado.prioridad, 'URGENTE');
        assert.equal(creado.fotosReporteUrls.length, 3);
        assert.equal(creado.observacionesReporte, 'Afecta el carril derecho');
        for (const foto of creado.fotosReporteUrls) {
            assert.equal((await fetch(`${url}${foto}`)).status, 200);
        }
        const archivosEnCarpeta = await fs.readdir(path.join(temporal, 'fotos')).catch(() => []);
        assert.equal(archivosEnCarpeta.length, 3, 'las fotos deben quedar como archivos en REPORTES_FOTOS_DIR');

        assert.equal((await post('/api/reportes', cuerpo)).status, 409);
        assert.equal((await post('/api/reportes', { ...cuerpo, observaciones: '' })).status, 400);
        assert.equal((await post('/api/reportes', { ...cuerpo, categoria: 'NO_EXISTE' })).status, 400);
        assert.equal((await post('/api/reportes', { ...cuerpo, ubicacion: { lat: 19.437, lng: -99.07 }, fotos: [...cuerpo.fotos, { datos: imagen }] })).status, 400);
        assert.equal((await post(`/api/reportes/${creado.id}/programar`, { fechaProgramada: '2026-99-99' })).status, 400);

        const programado = await post(`/api/reportes/${creado.id}/programar`, {
            fechaProgramada: '2030-02-20',
            observaciones: 'Asignado a mantenimiento'
        });
        const programadoDatos = (await programado.json()).reporte;
        assert.equal(programadoDatos.estado, 'PROGRAMADO');
        assert.equal(programadoDatos.historial.at(-1).observaciones, 'Asignado a mantenimiento');

        const reprogramado = await post(`/api/reportes/${creado.id}/programar`, {
            fechaProgramada: '2030-02-25',
            observaciones: 'Cambio por operación'
        });
        assert.equal((await reprogramado.json()).reporte.historial.at(-1).tipo, 'REPROGRAMADO');

        const atendido = await post(`/api/reportes/${creado.id}/atender`, {
            observaciones: 'Se colocó mezcla y se compactó',
            fotos: [{ datos: imagen }, { datos: imagen }]
        });
        const atendidoDatos = (await atendido.json()).reporte;
        assert.equal(atendidoDatos.estado, 'ATENDIDO');
        assert.equal(atendidoDatos.fotosAtendidoUrls.length, 2);
        assert.equal(atendidoDatos.observacionesAtencion, 'Se colocó mezcla y se compactó');
        for (const foto of atendidoDatos.fotosAtendidoUrls) {
            assert.equal((await fetch(`${url}${foto}`)).status, 200);
        }

        const oculto = await post(`/api/reportes/${creado.id}/ocultar`, {});
        assert.equal((await oculto.json()).reporte.pinVisible, false);
        const historial = (await (await fetch(`${url}/api/reportes?estado=ATENDIDO`)).json()).reportes;
        assert.equal(historial.length, 1);
        assert(historial[0].historial.some(evento => evento.tipo === 'PROGRAMADO'));
        assert(historial[0].historial.some(evento => evento.tipo === 'REPROGRAMADO'));
        assert(historial[0].historial.some(evento => evento.tipo === 'ATENDIDO'));
        assert(historial[0].historial.some(evento => evento.tipo === 'PIN_OCULTADO_MANUALMENTE'));

        const html = await (await fetch(`${url}/`)).text();
        assert(html.includes('observacionesReporte'));
        assert(html.includes('vistaFotosReporte'));
        assert(html.includes('filtroTextoReportes'));
        assert(html.includes('/js/reportes.js'));
        assert.equal(errorServidor, '');
        console.log('reportesApi: GPS, observaciones, hasta 3 fotos, estados e historial servidos correctamente');
    } finally {
        child.kill('SIGTERM');
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
