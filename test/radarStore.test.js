'use strict';

const assert = require('node:assert/strict');
const { RadarStore } = require('../radar/radarStore');

const store = new RadarStore();
const inicial = store.reemplazar([
    { id: 'abc123', callsign: 'AMX1', lat: 19.43, lng: -99.07, track: 90 },
    { id: 'def456', lat: 19.44, lng: -99.08 },
    { id: '', lat: 0, lng: 0 }
]);

assert(inicial.cambio);
assert.equal(inicial.estado.vuelos.length, 2);
assert.equal(inicial.delta.actualizados.length, 2);
assert.equal(inicial.estado.version, 1);

const latido = store.reemplazar(inicial.estado.vuelos);
assert(!latido.cambio);
assert.equal(latido.estado.version, 1);

const cambio = store.reemplazar([
    { id: 'abc123', callsign: 'AMX1', lat: 19.431, lng: -99.071, track: 95 }
]);
assert(cambio.cambio);
assert.deepEqual(cambio.delta.eliminados, ['def456']);
assert.equal(cambio.delta.actualizados.length, 1);
assert.equal(cambio.estado.version, 2);

console.log('radarStore: instantáneas, deltas y latidos verificados');
