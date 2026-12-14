'use strict';

// =======================================================
// notamIALocalProceso.js - (ya no lanza Python)
// =======================================================
// Antes este archivo arrancaba "uvicorn servidor:app" como subproceso, lo que
// exigía Python y sus librerías en cada computadora. El identificador de
// ubicaciones ahora vive dentro de Node (notams/notamIdentificador.js), así
// que aquí solo se precarga el catálogo al iniciar. Se conservan los nombres
// de las funciones para no tocar index.js.

const { identificarUbicaciones } = require('./notamIdentificador');

async function iniciarServicioLocalNotams() {
    // Una consulta de prueba fuerza la carga del catálogo ahora, no en el
    // primer NOTAM.
    identificarUbicaciones('precarga');
    console.log('Identificador local de NOTAMs listo (integrado en Node, sin Python).');
}

function detenerServicioLocalNotams() {}

module.exports = { iniciarServicioLocalNotams, detenerServicioLocalNotams };
