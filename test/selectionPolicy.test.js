'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const turf = require('@turf/turf');
const SelectionPolicy = require('../js/selectionPolicy');

const root = path.resolve(__dirname, '..');
const estructuras = JSON.parse(fs.readFileSync(path.join(root, 'resources/zonas_interes.geojson'), 'utf8'));
const verdes = JSON.parse(fs.readFileSync(path.join(root, 'resources/zonas_prohibidas.geojson'), 'utf8'));
const estructura = SelectionPolicy.marcarEstructura(estructuras.features[0]);
const areaVerde = verdes.features[0];
const puntoInterior = turf.pointOnFeature(estructura).geometry.coordinates;

const encontrada = SelectionPolicy.buscarEstructuraEnPunto([
    { nombre: 'Estructura de prueba', feature: estructura },
    { nombre: 'Área verde', feature: areaVerde }
], { lng: puntoInterior[0], lat: puntoInterior[1] }, turf);

assert(encontrada);
assert.equal(encontrada.nombre, 'Estructura de prueba');
assert(SelectionPolicy.esEstructura(estructura));
assert(!SelectionPolicy.esEstructura(areaVerde));
assert.equal(
    SelectionPolicy.buscarEstructuraEnPunto([{ nombre: 'Área verde', feature: areaVerde }], { lng: puntoInterior[0], lat: puntoInterior[1] }, turf),
    null
);

console.log('selectionPolicy: sólo los polígonos marcados como estructura son seleccionables');
