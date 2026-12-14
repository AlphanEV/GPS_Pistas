'use strict';

const crypto = require('crypto');
const fs = require('fs/promises');
const { Op } = require('sequelize');
const { Reporte, HistorialReporte, FotoReporte } = require('../models');
const db = require('../config/db');
const fotoArchivos = require('./fotoArchivos');

const RADIO_DUPLICADO_METROS = 10;
const DIAS_PIN_ATENDIDO = 7;
const MAXIMO_FOTOS_POR_ETAPA = 3;
const ESTADOS = new Set(['REPORTADO', 'PROGRAMADO', 'ATENDIDO']);

function metrosEntre(a, b) {
    const radioTierra = 6371000;
    const rad = grados => grados * Math.PI / 180;
    const dLat = rad(b.lat - a.lat);
    const dLng = rad(b.lng - a.lng);
    const lat1 = rad(a.lat);
    const lat2 = rad(b.lat);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
    return 2 * radioTierra * Math.asin(Math.min(1, Math.sqrt(h)));
}

function errorNegocio(codigo, mensaje, extra = {}) {
    const error = new Error(mensaje);
    error.codigo = codigo;
    Object.assign(error, extra);
    return error;
}

// Las fotos viven como archivos en la carpeta de fotos del servidor (ver
// reportes/fotoArchivos.js). Aquí solo construimos la URL por la que el
// frontend las pide: /api/reportes/fotos/:fotoId sirve el archivo leyéndolo
// de esa carpeta (o el binario en Datos, para fotos antiguas sin migrar).
function urlFoto(foto) {
    return `/api/reportes/fotos/${foto.Id}`;
}

function urlsPorEtapa(fotos, etapa) {
    return (fotos || [])
        .filter(foto => foto.Etapa === etapa)
        .sort((a, b) => a.Orden - b.Orden)
        .map(urlFoto);
}

// Formateamos para que el frontend reciba sus arreglos completos
function formatearReporte(dbReporte) {
    const r = dbReporte.toJSON ? dbReporte.toJSON() : dbReporte;

    const fotosReporteUrls = urlsPorEtapa(r.Fotos, 'REPORTE');
    const fotosAtendidoUrls = urlsPorEtapa(r.Fotos, 'ATENDIDO');

    return {
        id: r.Id,
        folio: r.Folio,
        nombre: r.Nombre,
        categoria: r.Categoria,
        categoriaOtro: r.CategoriaOtro,
        prioridad: r.Prioridad,
        estado: r.Estado,
        fechaReporte: r.FechaReporte,
        fechaProgramada: r.FechaProgramada,
        fechaAtendido: r.FechaAtendido,
        ubicacion: { lat: Number(r.Latitud), lng: Number(r.Longitud) },
        via: r.Via,
        observacionesReporte: r.ObservacionesReporte,
        observacionesProgramacion: r.ObservacionesProgramacion, 
        observacionesAtencion: r.ObservacionesAtencion, 
        fotosReporteUrls: fotosReporteUrls,
        fotosAtendidoUrls: fotosAtendidoUrls, 
        fotoReporteUrl: fotosReporteUrls[0] || null,
        fotoAtendidoUrl: fotosAtendidoUrls[0] || null,
        radioDuplicadoMetros: r.RadioDuplicadoMetros,
        pinVisible: r.PinVisible,
        historial: (r.Historial || []).map(h => ({
            tipo: h.TipoEvento,
            fecha: h.Fecha,
            detalle: h.Detalle
        }))
    };
}

// rango (opcional): { desde, hasta } como Date. Se usa en la exportación a
// CSV para no traer de la base todo el histórico cuando solo se pide el
// último día/semana/mes.
async function listar(estado, rango) {
    const whereClause = {};
    if (estado) whereClause.Estado = estado;
    if (rango && rango.desde && rango.hasta) {
        whereClause.FechaReporte = { [Op.between]: [rango.desde, rango.hasta] };
    }

    const reportes = await Reporte.findAll({
        where: whereClause,
        include: ['Historial', 'Fotos'],
        order: [['FechaReporte', 'DESC']]
    });

    return reportes.map(formatearReporte);
}

async function obtener(id) {
    const reporte = await Reporte.findByPk(id, { include: ['Historial', 'Fotos'] });
    if (!reporte) throw errorNegocio('NO_ENCONTRADO', 'Reporte no encontrado');
    return formatearReporte(reporte);
}

async function crear(datos) {
    const reportesActivos = await Reporte.findAll({ where: { PinVisible: true } });
    let duplicado = null;

    for (const existente of reportesActivos) {
        const ubicacionExistente = { lat: Number(existente.Latitud), lng: Number(existente.Longitud) };
        const distancia = metrosEntre(ubicacionExistente, datos.ubicacion);
        if (distancia <= (existente.RadioDuplicadoMetros || RADIO_DUPLICADO_METROS)) {
            duplicado = { reporte: existente, distancia };
            break;
        }
    }

    if (duplicado) {
        throw errorNegocio(
            'DUPLICADO',
            `Ya existe el reporte ${duplicado.reporte.Folio} a ${duplicado.distancia.toFixed(1)} m`,
            { reporteId: duplicado.reporte.Id, distanciaMetros: duplicado.distancia }
        );
    }

    const transaccion = await db.transaction();
    const archivosGuardados = [];
    try {
        const ahora = new Date();
        const total = await Reporte.count({ transaction: transaccion });
        const folioNuevo = `R-${String(total + 1).padStart(5, '0')}`;
        const uuidNuevo = crypto.randomUUID();
        const fotos = datos.fotos.slice(0, MAXIMO_FOTOS_POR_ETAPA);

        await Reporte.create({
            Id: uuidNuevo,
            Folio: folioNuevo,
            Nombre: datos.nombre || null,
            Categoria: datos.categoria,
            CategoriaOtro: datos.categoriaOtro || null,
            Prioridad: datos.prioridad,
            Estado: 'REPORTADO',
            FechaReporte: ahora,
            Latitud: datos.ubicacion.lat,
            Longitud: datos.ubicacion.lng,
            Via: datos.via,
            ObservacionesReporte: datos.observaciones,
            RadioDuplicadoMetros: RADIO_DUPLICADO_METROS,
            PinVisible: true
        }, { transaction: transaccion });

        for (const [indice, foto] of fotos.entries()) {
            const nombre = await fotoArchivos.guardar(foto.datos, foto.mimeType);
            archivosGuardados.push(nombre);
            await FotoReporte.create({
                Id: crypto.randomUUID(),
                ReporteId: uuidNuevo,
                Etapa: 'REPORTE',
                Orden: indice + 1,
                MimeType: foto.mimeType,
                Archivo: nombre
            }, { transaction: transaccion });
        }

        await HistorialReporte.create({
            ReporteId: uuidNuevo,
            TipoEvento: 'REPORTADO',
            Fecha: ahora,
            Detalle: 'Reporte creado en la posición GPS del usuario'
        }, { transaction: transaccion });

        await transaccion.commit();
        return await obtener(uuidNuevo);
    } catch (error) {
        await transaccion.rollback();
        await fotoArchivos.borrar(archivosGuardados);
        throw error;
    }
}

async function programar(id, fechaProgramada, observaciones) {
    const transaccion = await db.transaction();
    try {
        const reporte = await Reporte.findByPk(id, { transaction: transaccion });
        if (!reporte) throw errorNegocio('NO_ENCONTRADO', 'Reporte no encontrado');
        if (reporte.Estado === 'ATENDIDO') throw errorNegocio('TRANSICION_INVALIDA', 'Un reporte atendido ya no se puede programar');

        const reprogramado = reporte.Estado === 'PROGRAMADO';
        
        await reporte.update({
            Estado: 'PROGRAMADO',
            FechaProgramada: fechaProgramada,
            ObservacionesProgramacion: observaciones || null
        }, { transaction: transaccion });

        await HistorialReporte.create({
            ReporteId: id,
            TipoEvento: reprogramado ? 'REPROGRAMADO' : 'PROGRAMADO',
            Fecha: new Date(),
            Detalle: reprogramado ? 'Fecha de atención modificada' : 'Atención programada'
        }, { transaction: transaccion });

        await transaccion.commit();
        return await obtener(id);
    } catch (error) {
        await transaccion.rollback();
        throw error;
    }
}

async function atender(id, fotosAtendido, observaciones) {
    const transaccion = await db.transaction();
    const archivosGuardados = [];
    try {
        const reporte = await Reporte.findByPk(id, { transaction: transaccion });
        if (!reporte) throw errorNegocio('NO_ENCONTRADO', 'Reporte no encontrado');
        if (reporte.Estado === 'ATENDIDO') throw errorNegocio('TRANSICION_INVALIDA', 'El reporte ya está atendido');

        const fotos = fotosAtendido.slice(0, MAXIMO_FOTOS_POR_ETAPA);

        await reporte.update({
            Estado: 'ATENDIDO',
            FechaAtendido: new Date(),
            PinVisible: true,
            ObservacionesAtencion: observaciones || null
        }, { transaction: transaccion });

        for (const [indice, foto] of fotos.entries()) {
            const nombre = await fotoArchivos.guardar(foto.datos, foto.mimeType);
            archivosGuardados.push(nombre);
            await FotoReporte.create({
                Id: crypto.randomUUID(),
                ReporteId: id,
                Etapa: 'ATENDIDO',
                Orden: indice + 1,
                MimeType: foto.mimeType,
                Archivo: nombre
            }, { transaction: transaccion });
        }

        await HistorialReporte.create({
            ReporteId: id,
            TipoEvento: 'ATENDIDO',
            Fecha: new Date(),
            Detalle: 'Reporte atendido'
        }, { transaction: transaccion });

        await transaccion.commit();
        return await obtener(id);
    } catch (error) {
        await transaccion.rollback();
        await fotoArchivos.borrar(archivosGuardados);
        throw error;
    }
}

async function ocultarPin(id) {
    const transaccion = await db.transaction();
    try {
        const reporte = await Reporte.findByPk(id, { transaction: transaccion });
        if (!reporte) throw errorNegocio('NO_ENCONTRADO', 'Reporte no encontrado');
        if (reporte.Estado !== 'ATENDIDO') throw errorNegocio('TRANSICION_INVALIDA', 'Solo se puede ocultar el pin de un reporte atendido');
        if (reporte.PinVisible === false) {
            await transaccion.rollback();
            return await obtener(id);
        }

        await reporte.update({ PinVisible: false }, { transaction: transaccion });

        await HistorialReporte.create({
            ReporteId: id,
            TipoEvento: 'PIN_OCULTADO_MANUALMENTE',
            Fecha: new Date(),
            Detalle: 'Pin retirado manualmente del mapa'
        }, { transaction: transaccion });

        await transaccion.commit();
        return await obtener(id);
    } catch (error) {
        await transaccion.rollback();
        throw error;
    }
}

// Trae una fotografía puntual (binario + mime type) para servirla por la
// ruta GET /api/reportes/fotos/:fotoId. Las fotos nuevas viven como archivo
// en la carpeta de fotos (columna Archivo); las que quedaron de antes de
// esta migración (sin Archivo, todavía con el binario en Datos) se siguen
// sirviendo desde la base mientras no se migren con
// scripts/migrar-fotos-a-carpeta.js.
async function obtenerFoto(fotoId) {
    const foto = await FotoReporte.findByPk(fotoId);
    if (!foto) throw errorNegocio('NO_ENCONTRADO', 'Fotografía no encontrada');

    if (foto.Archivo) {
        const ruta = fotoArchivos.rutaDe(foto.Archivo);
        if (!ruta) throw errorNegocio('NO_ENCONTRADO', 'Fotografía no encontrada');
        try {
            const datos = await fs.readFile(ruta);
            return { mimeType: foto.MimeType, datos };
        } catch (error) {
            throw errorNegocio('NO_ENCONTRADO', 'Fotografía no encontrada');
        }
    }

    if (foto.Datos) return { mimeType: foto.MimeType, datos: foto.Datos };
    throw errorNegocio('NO_ENCONTRADO', 'Fotografía no encontrada');
}

module.exports = {
    RADIO_DUPLICADO_METROS,
    DIAS_PIN_ATENDIDO,
    MAXIMO_FOTOS_POR_ETAPA,
    ESTADOS,
    listar,
    obtener,
    crear,
    programar,
    atender,
    ocultarPin,
    obtenerFoto,
    metrosEntre
};