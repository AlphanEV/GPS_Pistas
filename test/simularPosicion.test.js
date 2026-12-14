'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const codigo = fs.readFileSync(path.join(__dirname, '..', 'js', 'simularPosicion.js'), 'utf8');

function entorno(busqueda) {
    const eventos = {};
    let alternar = null;
    const marcadores = [];
    const caja = {
        hidden: true, style: {}, children: [],
        append(...n) { this.children.push(...n); },
        querySelector: () => ({ checked: true })
    };
    const casilla = { style: {}, addEventListener(n, cb) { alternar = cb; }, checked: false };
    const documento = {
        readyState: 'complete',
        createElement: (t) => (t === 'input' ? casilla : caja),
        body: { appendChild() {} },
        addEventListener() {}
    };
    const L = {
        divIcon: (o) => o,
        marker: (pos, o) => {
            const m = { pos, o, tips: 0, handlers: {}, getLatLng: () => ({ lat: m.pos[0], lng: m.pos[1] }),
                addTo() { marcadores.push(m); return m; }, bindTooltip() { m.tips++; },
                on(n, cb) { m.handlers[n] = cb; } };
            return m;
        }
    };
    const ventana = {
        location: { search: busqueda },
        map: { getCenter: () => ({ lat: 19.436, lng: -99.07 }), removeLayer(m) { marcadores.splice(marcadores.indexOf(m), 1); } },
        obtenerUbicacionUsuarioActual: () => ({ lat: 1, lng: 2, accuracy: 9, timestamp: 0, real: true }),
        addEventListener(n, cb) { eventos[n] = cb; }
    };
    vm.runInContext(codigo, vm.createContext({ window: ventana, document: documento, L, Object, Date }));
    return { ventana, eventos, marcadores, caja, activar: (v) => { casilla.checked = v; alternar(); } };
}

// Sin ?simular=1 no hace nada: la función original queda intacta.
let e = entorno('');
assert.equal(e.ventana.obtenerUbicacionUsuarioActual().real, true);
assert.equal(e.caja.hidden, true);

// Con ?simular=1: el control aparece al iniciar sesión, y al activarlo
// devuelve la posición del marcador (arrastrable) en vez del GPS real.
e = entorno('?simular=1');
assert.equal(e.caja.hidden, true, 'oculto hasta que haya sesión');
e.eventos['gps:sesion-lista']();
assert.equal(e.caja.hidden, false);
assert.equal(e.ventana.obtenerUbicacionUsuarioActual().real, true, 'apagado: usa el GPS real');

e.activar(true);
assert.equal(e.marcadores.length, 1);
assert.equal(e.marcadores[0].o.draggable, true);
assert.equal(e.ventana.obtenerUbicacionUsuarioActual().lat, 19.436);

e.marcadores[0].pos = [19.5, -99.2];
e.marcadores[0].handlers['drag dragend']();
const pos = e.ventana.obtenerUbicacionUsuarioActual();
assert.deepEqual([pos.lat, pos.lng, pos.accuracy], [19.5, -99.2, 5], 'seguir el marcador arrastrado');

e.activar(false);
assert.equal(e.marcadores.length, 0);
assert.equal(e.ventana.obtenerUbicacionUsuarioActual().real, true, 'al apagar vuelve al GPS real');

e.activar(true);
e.eventos['gps:sesion-cerrada']();
assert.equal(e.marcadores.length, 0, 'cerrar sesión quita la simulación');
assert.equal(e.caja.hidden, true);

console.log('simularPosicion.test.js OK');
