'use strict';

// =======================================================
// notamIA.js - Refuerzo de ubicación (100% LOCAL, sin nube)
// =======================================================
// Se usa SOLO cuando el matching determinista simple de notamParser.js no es
// confiable: no encontró nada, o encontró demasiado.
//
// Antes esto llamaba por HTTP a un servicio aparte en Python
// (notams_ia_local/servidor.py), que obligaba a tener Python y sus
// librerías instaladas. Ahora el mismo algoritmo corre dentro de Node
// (notams/notamIdentificador.js): no hay nada que instalar ni arrancar, y
// el servicio nunca "no está disponible".
//
// Nunca "inventa" un rodaje: solo elige entre los elementos reales de
// resources/*.geojson.

const { identificarUbicaciones, desambiguarLimites } = require('./notamIdentificador');

/**
 * @param {string} descripcion - campo "Descripción" ya extraído del NOTAM
 * @returns {Promise<{ubicaciones: Array<{tipo:string, codigo:string}>, servicioDisponible: boolean}>}
 *   servicioDisponible se conserva por compatibilidad con notamStore.js; ya
 *   siempre es true (no depende de un servicio externo).
 */
async function identificarUbicacionesIA(descripcion) {
    if (!descripcion || !descripcion.trim()) {
        return { ubicaciones: [], servicioDisponible: true };
    }
    try {
        return { ubicaciones: identificarUbicaciones(descripcion), servicioDisponible: true };
    } catch (error) {
        console.warn(`No se pudo identificar ubicaciones del NOTAM: ${error.message}`);
        return { ubicaciones: [], servicioDisponible: false };
    }
}

/**
 * Toma los fragmentos A y B del patrón "entre X y Y" y devuelve los códigos
 * reales de cada lado, sin el ruido del texto.
 */
async function desambiguarLimitesIA(ladoA, ladoB) {
    if (!ladoA || !ladoB) {
        return { desde: null, hasta: null, servicioDisponible: true };
    }
    try {
        const { desde, hasta } = desambiguarLimites(ladoA, ladoB);
        return { desde, hasta, servicioDisponible: true };
    } catch (error) {
        console.warn(`Fallo al desambiguar límites de NOTAM: ${error.message}`);
        return { desde: null, hasta: null, servicioDisponible: false };
    }
}

module.exports = { identificarUbicacionesIA, desambiguarLimitesIA };
