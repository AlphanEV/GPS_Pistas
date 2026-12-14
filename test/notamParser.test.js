'use strict';

// No necesita base de datos: solo lee los .geojson de resources/ (igual que
// notamGeoIndex.js) y prueba el mismo texto contra el parser de NOTAMs.

const assert = require('node:assert/strict');
const { identificarUbicaciones } = require('../notams/notamParser');

// NOTAM real que no se estaba resaltando en el mapa: "STAND 09" (con cero a
// la izquierda, formato OACI) no encontraba "POSICION 9" (sin cero a la
// izquierda, como está en resources/posiciones.geojson).
const traducido = 'aeronaves plataforma 09 CENTRAL área de plataforma cerrado';
const crudo = 'ACFT STAND 09 CENTRAL APN CLSD';

for (const [nombre, texto] of [['descripción traducida', traducido], ['contenido crudo (Q/E)', crudo]]) {
    const ubicaciones = identificarUbicaciones(texto);
    assert(
        ubicaciones.some(u => u.tipo === 'posicion' && u.codigo === 'POSICION 9'),
        `debe encontrar POSICION 9 en la ${nombre}: ${JSON.stringify(ubicaciones)}`
    );
}

// El resto de los números de una sola cifra que tienen el mismo problema
// (POSICION 1..6, 8, 9 en resources/posiciones.geojson).
for (const numero of [1, 2, 3, 4, 5, 6, 8, 9]) {
    const conCero = String(numero).padStart(2, '0');
    const ubicaciones = identificarUbicaciones(`STAND ${conCero} CLSD`);
    assert(
        ubicaciones.some(u => u.tipo === 'posicion' && u.codigo === `POSICION ${numero}`),
        `STAND ${conCero} debe encontrar POSICION ${numero}`
    );
}

// No debe romper los casos que ya funcionaban: varias posiciones en una
// lista, con letra, y una plataforma nombrada (no numérica).
assert.deepEqual(
    identificarUbicaciones('STANDS 52 y 58A').map(u => u.codigo).sort(),
    ['POSICION 52', 'POSICION 58A']
);
assert(
    identificarUbicaciones('PLATAFORMA CENTRAL').some(u => u.tipo === 'plataforma' && u.codigo === 'PLATAFORMA CENTRAL'),
    'una plataforma nombrada (no numérica) debe seguir resolviendo por nombre completo'
);
assert.deepEqual(
    identificarUbicaciones('pista 05R/23L cerrada').map(u => u.codigo),
    ['05R/23L']
);

console.log('notamParser: coincidencia de posiciones con y sin cero a la izquierda OK');
