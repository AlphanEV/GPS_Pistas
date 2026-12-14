'use strict';

const assert = require('node:assert/strict');
const Orientation = require('../js/orientationModel.js');

assert.equal(Orientation.normalizarAngulo(370), 10);
assert.equal(Orientation.normalizarAngulo(-10), 350);
assert.equal(Orientation.rumboEnPantalla(30, 0), 30);
assert.equal(Orientation.rumboEnPantalla(30, 90), 120);
assert.equal(Orientation.rumboEnPantalla(60, 90), 150);
assert.equal(Orientation.rumboEnPantalla(0, 90), 90, 'mapa +90: el icono gira +90 con el mapa');
assert.equal(Orientation.rumboEnPantalla(45, 0), 45, 'teléfono +45: el usuario gira +45');
assert.equal(Orientation.rumboEnPantalla(45, 90), 135, 'mapa +90 y teléfono +45: se suman');
assert.equal(Orientation.rumboEnPantalla(330, 90), 60, 'mapa +90 y teléfono -30: resultado +60');
assert.equal(Orientation.rumboEnPantalla(0, 90, -90), 0, 'el offset del SVG se aplica al final');
assert.equal(Orientation.diferenciaCircular(2, 358), 4);
assert.equal(Orientation.diferenciaCircular(358, 2), -4);
assert.equal(Orientation.suavizarCircular(358, 2, 0.5), 0);
assert.equal(Orientation.rumboDesdeEuler(0, 90, 0, 0), 0);
assert.equal(Orientation.rumboDesdeEuler(90, 90, 0, 0), 270);

const ios = Orientation.rumboDesdeEvento({ webkitCompassHeading: 47 }, 90);
assert.equal(ios, 47, 'webkitCompassHeading ya representa la dirección superior de la pantalla');

console.log('orientation: rumbo físico + rotación visual del mapa y cruce 0/360 verificados');
