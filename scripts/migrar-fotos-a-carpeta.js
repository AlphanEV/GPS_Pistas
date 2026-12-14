'use strict';

// -----------------------------------------------------------------------
// Pasa a la carpeta de fotos las imágenes de reportes que todavía estén
// guardadas dentro de SQL Server (columna Fotos_Reporte.Datos), y registra
// en la base el nombre del archivo creado (columna Archivo).
//
// Es seguro repetirlo: solo procesa las fotos que aún no tienen archivo.
// Por defecto NO borra nada de la base de datos.
//
// Uso (desde la raíz del proyecto, con el .env presente):
//
//   1) node scripts/migrar-fotos-a-carpeta.js
//        Copia las fotos a la carpeta (datos/reportes-fotos o la que
//        indique REPORTES_FOTOS_DIR en el .env). Revisa que se vean bien
//        en la aplicación.
//
//   2) node scripts/migrar-fotos-a-carpeta.js --vaciar
//        Cuando ya confirmaste que todo se ve bien: pone en NULL la copia
//        binaria que queda en la base, solo de las fotos cuyo archivo existe
//        en la carpeta con el mismo tamaño. Esto libera espacio en la base
//        pero no se puede deshacer, así que haz antes un respaldo.
// -----------------------------------------------------------------------

const fs = require('fs/promises');
const { QueryTypes } = require('sequelize');
const db = require('../config/db');
const fotoArchivos = require('../reportes/fotoArchivos');
const { asegurarEsquema, existeColumna } = require('../reportes/esquema');

const VACIAR = process.argv.includes('--vaciar');

async function exportarPendientes() {
    const pendientes = await db.query(
        'SELECT Id, MimeType FROM Fotos_Reporte WHERE Archivo IS NULL AND Datos IS NOT NULL',
        { type: QueryTypes.SELECT }
    );
    console.log(`Fotos por pasar a la carpeta: ${pendientes.length}`);

    let exportadas = 0;
    let fallidas = 0;
    for (const { Id, MimeType } of pendientes) {
        try {
            // De una en una para no cargar todas las imágenes en memoria.
            const [fila] = await db.query(
                'SELECT Datos FROM Fotos_Reporte WHERE Id = :id',
                { replacements: { id: Id }, type: QueryTypes.SELECT }
            );
            const datos = fila && fila.Datos;
            if (!Buffer.isBuffer(datos) || datos.length === 0) throw new Error('La foto no tiene datos');

            const nombre = await fotoArchivos.guardar(datos, MimeType, String(Id).toLowerCase());
            const { size } = await fs.stat(fotoArchivos.rutaDe(nombre));
            if (size !== datos.length) throw new Error('El archivo escrito no coincide en tamaño con la base');

            await db.query(
                'UPDATE Fotos_Reporte SET Archivo = :nombre WHERE Id = :id',
                { replacements: { nombre, id: Id } }
            );
            exportadas += 1;
        } catch (error) {
            fallidas += 1;
            console.error(`  No se pudo pasar la foto ${Id}: ${error.message}`);
        }
    }
    console.log(`Fotos copiadas a ${fotoArchivos.carpetaFotos()}: ${exportadas}` + (fallidas ? ` (con error: ${fallidas})` : ''));
    return fallidas;
}

async function vaciarCopiasEnBase() {
    const filas = await db.query(
        'SELECT Id, Archivo, DATALENGTH(Datos) AS bytes FROM Fotos_Reporte WHERE Archivo IS NOT NULL AND Datos IS NOT NULL',
        { type: QueryTypes.SELECT }
    );

    let vaciadas = 0;
    let omitidas = 0;
    for (const { Id, Archivo, bytes } of filas) {
        try {
            const ruta = fotoArchivos.rutaDe(Archivo);
            const { size } = await fs.stat(ruta);
            if (size !== Number(bytes)) throw new Error('el archivo no coincide en tamaño con la copia de la base');
            await db.query('UPDATE Fotos_Reporte SET Datos = NULL WHERE Id = :id', { replacements: { id: Id } });
            vaciadas += 1;
        } catch (error) {
            omitidas += 1;
            console.error(`  Se conserva la copia en la base de la foto ${Id} (${error.message})`);
        }
    }
    console.log(`Copias binarias retiradas de la base: ${vaciadas}` + (omitidas ? ` (conservadas por seguridad: ${omitidas})` : ''));
}

(async () => {
    let codigo = 0;
    try {
        await db.authenticate();
        console.log('Conexión a SQL Server establecida correctamente.');

        await asegurarEsquema();

        if (!(await existeColumna('Fotos_Reporte', 'Datos'))) {
            console.log('La base ya no guarda imágenes en la tabla Fotos_Reporte. No hay nada que migrar.');
        } else {
            if ((await exportarPendientes()) > 0) codigo = 1;
            if (VACIAR) {
                if (codigo !== 0) {
                    console.log('No se vaciaron copias porque hubo fotos con error; corrige y vuelve a ejecutar.');
                } else {
                    await vaciarCopiasEnBase();
                }
            } else {
                console.log('Las copias dentro de la base se conservaron. Cuando confirmes que todo se ve bien, ejecuta con --vaciar para liberarlas.');
            }
        }
    } catch (error) {
        console.error('La migración falló:', error.message);
        codigo = 1;
    } finally {
        await db.close().catch(() => {});
    }
    process.exit(codigo);
})();
