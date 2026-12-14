'use strict';

// No necesita base de datos: revisa que los tipos de reporte y prioridades
// del servidor coincidan con los <select> del formulario, y que las fotos se
// guarden y lean de la carpeta de forma segura.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'vistas/index.html'), 'utf8');
const { CATEGORIAS, CATEGORIA_OTRO, PRIORIDADES, PRIORIDAD_POR_DEFECTO } = require('../reportes/catalogos');

function opcionesDe(idSelect) {
    const bloque = html.match(new RegExp(`<select id="${idSelect}"[^>]*>([\\s\\S]*?)</select>`));
    assert(bloque, `falta el <select id="${idSelect}"> en index.html`);
    return [...bloque[1].matchAll(/<option value="([^"]*)"/g)].map(coincidencia => coincidencia[1]).filter(Boolean);
}

(async () => {
    // --- catálogos vs formulario
    assert.deepEqual([...opcionesDe('categoriaReporte')].sort(), [...CATEGORIAS].sort(),
        'las opciones de #categoriaReporte deben ser las mismas que reportes/catalogos.js');
    assert.deepEqual([...opcionesDe('prioridadReporte')].sort(), [...PRIORIDADES].sort(),
        'las opciones de #prioridadReporte deben ser las mismas que reportes/catalogos.js');
    assert(CATEGORIAS.has(CATEGORIA_OTRO), 'debe existir la categoría "Otro"');
    assert(PRIORIDADES.has(PRIORIDAD_POR_DEFECTO));
    assert(html.includes('id="categoriaOtroReporte"') && html.includes('id="campoCategoriaOtro"'));

    // --- almacén de fotos en carpeta
    const temporal = fs.mkdtempSync(path.join(os.tmpdir(), 'gps-fotos-'));
    process.env.REPORTES_FOTOS_DIR = path.join(temporal, 'carpeta', 'nueva');
    const fotos = require('../reportes/fotoArchivos');

    assert.equal(fotos.carpetaFotos(), path.resolve(process.env.REPORTES_FOTOS_DIR));

    const contenido = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const nombre = await fotos.guardar(contenido, 'image/jpeg');
    assert(fotos.NOMBRE_VALIDO.test(nombre) && nombre.endsWith('.jpg'));
    assert.deepEqual(fs.readFileSync(fotos.rutaDe(nombre)), contenido, 'crea la carpeta si no existe y guarda el archivo');
    assert.equal((await fotos.guardar(contenido, 'image/png')).endsWith('.png'), true);
    await assert.rejects(fotos.guardar(contenido, 'image/gif'), /no soportado/);

    // Un nombre raro guardado en la base no debe poder salir de la carpeta.
    for (const malo of ['../secreto.jpg', '..\\secreto.jpg', 'foto.jpg', '/etc/passwd', null, undefined, '']) {
        assert.equal(fotos.rutaDe(malo), null, `rutaDe debe rechazar ${JSON.stringify(malo)}`);
    }

    await fotos.borrar([nombre, '../fuera.jpg', null]);
    assert(!fs.existsSync(path.join(fotos.carpetaFotos(), nombre)), 'borra las fotos indicadas');
    await fotos.borrar([nombre]); // borrar algo que ya no existe no debe fallar

    fs.rmSync(temporal, { recursive: true, force: true });
    console.log('reportesCatalogos: tipos, prioridades y almacén de fotos en carpeta OK');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
