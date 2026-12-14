'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const plugin = fs.readFileSync(
    path.resolve(__dirname, '../vendor/leaflet-rotate/leaflet-rotate.js'),
    'utf8'
);

// En leaflet-rotate 0.2.8, setBearing convierte el valor positivo a radianes y
// lo aplica directamente al rotatePane. getBearing devuelve ese mismo signo.
// Esto demuestra que el valor representa la rotación visual usada por este
// proyecto y no el bearing de cámara con signo opuesto de MapLibre.
assert(/setBearing:function\(t\).*?DEG_TO_RAD.*?setPosition\(this\._rotatePane,i,o,e\)/.test(plugin));
assert(/getBearing:function\(\)\{return this\._bearing\*L\.DomUtil\.RAD_TO_DEG\}/.test(plugin));

console.log('leaflet-rotate: getBearing conserva el signo aplicado visualmente a rotatePane');
