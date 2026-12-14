'use strict';

const crypto = require('crypto');
const { Notam } = require('../models');
const { parsearEstructuraNotam, calcularEstadoYVigencia } = require('./notamParser');
const { identificarUbicacionesIA } = require('./notamIA');

// Caché de parseo por ID_Notam: evita re-parsear (y re-consultar la IA
// local) un NOTAM que no cambió desde la última lectura.
//
// IMPORTANTE: lo que se cachea aquí es solo la ESTRUCTURA (fechas,
// ubicaciones, límites, horario D)...), NUNCA el estado de vigencia.
// El estado (VIGENTE/PROGRAMADO/VENCIDO) y, dentro de VIGENTE, si está
// "activo" u "inactivo" según el horario D), dependen del INSTANTE en
// que se consulta -- pueden cambiar varias veces al día sin que el
// contenido del NOTAM cambie ni una letra. Por eso se recalculan
// siempre frescos (calcularEstadoYVigencia) en cada obtenerParseado/
// listar, aunque la estructura venga de caché.
//
// Un NOTAM "sospechoso" (ver abajo) solo se cachea cuando la IA local
// alcanzó a responder de verdad. Si el servicio Python todavía no
// estaba arriba (o no respondió a tiempo), NO se cachea: así, sin
// importar en qué orden arrancaste Node y la IA local, el siguiente
// sondeo (notamWatcher.js, cada NOTAMS_POLL_MS) lo vuelve a intentar
// solo, hasta que consiga respuesta.
const cacheParseo = new Map(); // ID_Notam -> { hashContenido, estructura }

// Si el pase determinista (por texto) encuentra MÁS de este número de
// ubicaciones en un solo NOTAM, es sospechoso (normalmente un NOTAM
// real afecta 1-3 elementos, no 10). Se manda a revisión por IA local.
const UMBRAL_UBICACIONES_SOSPECHOSO = 4;

function hashDe(texto) {
    return crypto.createHash('sha1').update(String(texto || '')).digest('hex');
}

// Combina la estructura (posiblemente cacheada) con el estado/vigencia
// calculado fresco para ESTE instante -- ver el comentario grande de
// arriba sobre por qué no se puede cachear junto con la estructura.
function conEstadoFresco(estructura) {
    return { ...estructura, ...calcularEstadoYVigencia(estructura) };
}

async function obtenerParseado(registro) {
    const plano = registro.toJSON ? registro.toJSON() : registro;
    const hashActual = hashDe(plano.Traduccion_Notam);
    const cacheado = cacheParseo.get(plano.ID_Notam);

    if (cacheado && cacheado.hashContenido === hashActual) {
        return conEstadoFresco(cacheado.estructura);
    }

    let estructura = await parsearEstructuraNotam(plano);
    const esSospechoso = estructura.descripcionSinIdentificar
        || estructura.ubicaciones.length > UMBRAL_UBICACIONES_SOSPECHOSO;

    if (!esSospechoso) {
        estructura.origenUbicaciones = 'texto';
        cacheParseo.set(plano.ID_Notam, { hashContenido: hashActual, estructura });
        return conEstadoFresco(estructura);
    }

    const { ubicaciones: ubicacionesIA, servicioDisponible } = await identificarUbicacionesIA(estructura.descripcion);

    if (!servicioDisponible) {
        // No se pudo preguntar (la IA local no está arriba todavía).
        // Se devuelve el resultado del texto tal cual, pero SIN cachear,
        // para que se reintente en el próximo sondeo.
        estructura.origenUbicaciones = 'texto-sospechoso-pendiente-ia';
        return conEstadoFresco(estructura);
    }

    if (ubicacionesIA.length > 0) {
        estructura = { ...estructura, ubicaciones: ubicacionesIA, origenUbicaciones: 'ia' };
    } else {
        // La IA sí respondió, y confirma que no hay nada que identificar.
        // Esto ya es una respuesta definitiva: se cachea.
        estructura.origenUbicaciones = estructura.ubicaciones.length ? 'texto-sospechoso-confirmado' : 'sin-identificar-confirmado';
    }

    cacheParseo.set(plano.ID_Notam, { hashContenido: hashActual, estructura });
    return conEstadoFresco(estructura);
}

/**
 * Lista los NOTAM ya parseados.
 * @param {{ soloVigentes?: boolean, soloCerrados?: boolean }} opciones
 */
async function listar(opciones = {}) {
    const registros = await Notam.findAll({ order: [['ID_Notam', 'DESC']] });

    // IMPORTANTE: Promise.all es "todo o nada" -- si UN solo registro
    // truena al parsearse (dato corrupto, ubicación rarísima, lo que
    // sea), tira TODA la lista y el endpoint completo responde error,
    // dejando el mapa sin un solo NOTAM (ni siquiera los buenos).
    // Promise.allSettled aísla cada registro: el que falla se reporta
    // por consola y se descarta solo a él, el resto sigue mostrándose.
    const resultados = await Promise.allSettled(registros.map(obtenerParseado));
    let notams = [];
    for (let i = 0; i < resultados.length; i++) {
        const resultado = resultados[i];
        if (resultado.status === 'fulfilled') {
            notams.push(resultado.value);
        } else {
            const idNotam = (registros[i] && registros[i].ID_Notam) || '?';
            console.error(`NOTAM ${idNotam}: no se pudo parsear, se omite de la lista:`, resultado.reason);
        }
    }

    if (opciones.soloVigentes) {
        notams = notams.filter(n => n.estado === 'VIGENTE');
    }
    if (opciones.soloCerrados) {
        notams = notams.filter(n => n.esCierre);
    }
    return notams;
}

/**
 * Huella de todo el listado, para que el watcher detecte cambios
 * baratos. Incluye vigenciaDetalle además de estado: un NOTAM puede
 * pasar de "vigente activo" a "vigente inactivo" (o viceversa) por el
 * horario D) sin que "estado" cambie de VIGENTE, y ese cambio también
 * debe empujarse por socket a los clientes.
 */
function calcularHashListado(notams) {
    const resumen = notams.map(n => `${n.idNotam}:${n.estado}:${n.vigenciaDetalle || ''}`).sort().join('|');
    return hashDe(resumen);
}

module.exports = { listar, calcularHashListado };
