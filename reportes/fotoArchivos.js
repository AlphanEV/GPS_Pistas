'use strict';

// -----------------------------------------------------------------------
// Almacén de fotografías de los reportes en una carpeta del servidor.
//
// La base de datos solo guarda el NOMBRE del archivo (columna Archivo de
// Fotos_Reporte) y su tipo MIME; la imagen vive aquí.
//
// Carpeta por defecto: <proyecto>/datos/reportes-fotos
// Para usar otra (otro disco, una ruta de red...) define REPORTES_FOTOS_DIR
// en el .env, por ejemplo:  REPORTES_FOTOS_DIR=D:\GPS_Pistas\fotos
//
// IMPORTANTE: una copia de seguridad ya no basta con respaldar la base de
// datos; hay que respaldar también esta carpeta.
// -----------------------------------------------------------------------

const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');

const EXTENSION_POR_MIME = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp'
};

const NOMBRE_VALIDO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/i;

function carpetaFotos() {
    return path.resolve(process.env.REPORTES_FOTOS_DIR || path.join(__dirname, '..', 'datos', 'reportes-fotos'));
}

function rutaDe(nombre) {
    if (typeof nombre !== 'string' || !NOMBRE_VALIDO.test(nombre)) return null;
    return path.join(carpetaFotos(), nombre);
}

async function guardar(datos, mimeType, id = crypto.randomUUID()) {
    const extension = EXTENSION_POR_MIME[mimeType];
    if (!extension) throw new Error(`Tipo de imagen no soportado: ${mimeType}`);

    const nombre = `${id}.${extension}`;
    await fs.mkdir(carpetaFotos(), { recursive: true });
    await fs.writeFile(path.join(carpetaFotos(), nombre), datos);
    return nombre;
}

async function borrar(nombres) {
    await Promise.all((nombres || []).map(async nombre => {
        const ruta = rutaDe(nombre);
        if (!ruta) return;
        try {
            await fs.rm(ruta, { force: true });
        } catch (error) {
            console.error(`No se pudo borrar la foto ${nombre}:`, error.message);
        }
    }));
}

module.exports = { carpetaFotos, rutaDe, guardar, borrar, NOMBRE_VALIDO };
