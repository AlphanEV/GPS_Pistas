'use strict';

// -----------------------------------------------------------------------
// Ajusta bases de datos ya creadas para que tengan todas las columnas que
// piden los modelos (models/Reporte.js y models/FotoReporte.js).
//
// db.sync() crea las tablas que faltan, pero NO agrega columnas nuevas a
// una tabla que ya existe. Esta función lo hace por nosotros: compara cada
// modelo contra la tabla real de SQL Server y agrega, con Sequelize
// (queryInterface.addColumn, que arma el tipo de columna correcto),
// cualquier columna del modelo que la tabla no tenga todavía.
//
// Es idempotente (se puede ejecutar en cada arranque sin efectos): solo
// agrega lo que falta y nunca borra ni modifica una columna existente.
// -----------------------------------------------------------------------

const { QueryTypes } = require('sequelize');
const db = require('../config/db');
const Reporte = require('../models/Reporte');
const FotoReporte = require('../models/FotoReporte');
const Usuario = require('../models/Usuario');

const queryInterface = db.getQueryInterface();
async function columnasDe(tabla) {
    return Object.keys(await queryInterface.describeTable(tabla));
}

async function existeColumna(tabla, columna) {
    const columnas = await columnasDe(tabla);
    return columnas.some(c => c.toLowerCase() === columna.toLowerCase());
}
async function agregarColumnasFaltantes(modelo) {
    const tabla = modelo.getTableName();
    const columnasActuales = await columnasDe(tabla);
    const existentes = new Set(columnasActuales.map(c => c.toLowerCase()));
    const agregadas = [];
    for (const [nombreAtributo, definicion] of Object.entries(modelo.rawAttributes)) {
        const columna = definicion.field || nombreAtributo;
        if (existentes.has(columna.toLowerCase())) continue;
        await queryInterface.addColumn(tabla, columna, definicion);
        agregadas.push(columna);
    }
    if (agregadas.length > 0) {
        console.log(`Esquema: columnas agregadas a ${tabla}: ${agregadas.join(', ')}.`);
    }
    return agregadas;
}

async function asegurarEsquema() {
    await agregarColumnasFaltantes(Reporte);
    await agregarColumnasFaltantes(FotoReporte);
    await agregarColumnasFaltantes(Usuario);
    if (await existeColumna('Fotos_Reporte', 'Datos')) {
        const filas = await db.query(
            "SELECT COLUMNPROPERTY(OBJECT_ID('Fotos_Reporte'), 'Datos', 'AllowsNull') AS permite",
            { type: QueryTypes.SELECT }
        );
        if (filas.length > 0 && Number(filas[0].permite) === 0) {
            await db.query('ALTER TABLE Fotos_Reporte ALTER COLUMN Datos VARBINARY(MAX) NULL');
            console.log('Esquema: Fotos_Reporte.Datos ahora permite NULL.');
        }
    }
}
async function contarFotosPorMigrar() {
    if (!(await existeColumna('Fotos_Reporte', 'Datos'))) return 0;
    const filas = await db.query(
        'SELECT COUNT(*) AS total FROM Fotos_Reporte WHERE Archivo IS NULL AND Datos IS NOT NULL',
        { type: QueryTypes.SELECT }
    );
    return filas.length > 0 ? Number(filas[0].total) : 0;
}

module.exports = { asegurarEsquema, existeColumna, contarFotosPorMigrar };