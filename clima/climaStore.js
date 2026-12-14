'use strict';

// =======================================================
// climaStore.js - Último METAR/TAF de MMMX
// =======================================================
// Tabla real: [DB_ParteNovedades].[dbo].[ClimaMMMX] (vista). Aunque vive
// en el mismo servidor y base que los NOTAM, usa su propio usuario de
// solo lectura (ver config/dbClima.js): los permisos en SQL Server son
// por objeto, así que el usuario de NOTAMs no necesariamente puede leer
// esta vista. Aquí también SOLO SE LEE: nunca se sincroniza ni se hace
// INSERT/UPDATE/DELETE.
//
// La vista tiene muchísimas columnas (METAR + hasta 6 periodos de
// TAF), así que se lee con una consulta directa (dbClima.query) en
// vez de declarar un modelo de Sequelize con cada columna: así no hay
// que mantener sincronizada una lista larga de campos si la vista
// cambia. La traducción de esas columnas vive en climaTraductor.js.

const dbClima = require('../config/dbClima');
const { QueryTypes } = require('sequelize');
const { traducirRegistro } = require('./climaTraductor');

const CACHE_MS = 2 * 60 * 1000;
let cache = { fila: null, leidoEn: 0 };

async function leerUltimaFila() {
    const ahora = Date.now();
    if (cache.fila && (ahora - cache.leidoEn) < CACHE_MS) {
        return cache.fila;
    }

    const filas = await dbClima.query(
        'SELECT TOP 1 * FROM [DB_ParteNovedades].[dbo].[ClimaMMMX] ORDER BY RegistroFecha DESC',
        { type: QueryTypes.SELECT }
    );

    const fila = filas[0] || null;
    cache = { fila, leidoEn: ahora };
    return fila;
}

async function obtenerClimaMMMX() {
    const fila = await leerUltimaFila();
    if (!fila) return null;
    return traducirRegistro(fila);
}

module.exports = { obtenerClimaMMMX };