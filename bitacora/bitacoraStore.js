'use strict';

const { Op } = require('sequelize');
const { Bitacora } = require('../models');

const TIPOS = new Set([
    'ACCESO', 'LOGIN', 'LOGIN_FALLIDO', 'LOGOUT',
    'REPORTE_CREADO', 'REPORTE_PROGRAMADO', 'REPORTE_ATENDIDO', 'REPORTE_OCULTADO'
]);
const LIMITE_MAXIMO = 500;
// Una sesión que sigue abierta (cookie) y recarga la página solo se vuelve a
// anotar como ACCESO si pasó este tiempo desde la última anotación.
const MINUTOS_ENTRE_ACCESOS = 30;

function cortar(valor, largo) {
    if (valor === undefined || valor === null) return null;
    return String(valor).slice(0, largo);
}

function datosDeSolicitud(req) {
    if (!req) return {};
    const ip = (req.ip || (req.socket && req.socket.remoteAddress) || '').replace(/^::ffff:/, '');
    return {
        Ip: cortar(ip, 64),
        Dispositivo: cortar(req.get && req.get('user-agent'), 255)
    };
}

// Nunca lanza: si la bitácora falla, la operación del usuario sigue adelante.
async function registrar(req, tipo, datos = {}) {
    try {
        const sesion = (req && req.session && req.session.usuario) || {};
        const usuario = datos.usuario || sesion;
        await Bitacora.create({
            Fecha: new Date(),
            Tipo: tipo,
            UsuarioId: cortar(usuario.id, 40),
            Usuario: cortar(usuario.usuario, 100),
            Nombre: cortar(usuario.nombre, 100),
            Rol: cortar(usuario.rol, 50),
            ReporteId: cortar(datos.reporteId, 40),
            Folio: cortar(datos.folio, 20),
            Detalle: cortar(datos.detalle, 500),
            ...datosDeSolicitud(req)
        });
    } catch (error) {
        console.error('No se pudo escribir en la bitácora:', error.message);
    }
}

function registrarReporte(req, tipo, reporte, detalle) {
    return registrar(req, tipo, {
        reporteId: reporte && reporte.id,
        folio: reporte && reporte.folio,
        detalle
    });
}

// Anota ACCESO cuando se abre la web con una sesión ya iniciada.
async function registrarAccesoDeSesion(req) {
    const ahora = Date.now();
    const ultimo = Number(req.session.ultimoAccesoBitacora) || 0;
    if (ahora - ultimo < MINUTOS_ENTRE_ACCESOS * 60 * 1000) return;
    req.session.ultimoAccesoBitacora = ahora;
    await registrar(req, 'ACCESO', { detalle: 'Abrió la web con la sesión iniciada' });
}

function fechaLocal(texto, finDeDia) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(texto || '')) return null;
    // La API trabaja con la zona del servidor (-06:00, igual que config/db.js).
    const fecha = new Date(`${texto}T${finDeDia ? '23:59:59.999' : '00:00:00.000'}-06:00`);
    return Number.isNaN(fecha.getTime()) ? null : fecha;
}

async function listar(filtros = {}) {
    const where = {};
    if (filtros.tipo) {
        const tipos = String(filtros.tipo).split(',').filter(t => TIPOS.has(t));
        if (tipos.length) where.Tipo = { [Op.in]: tipos };
    }
    if (filtros.usuario) {
        const q = `%${String(filtros.usuario).slice(0, 60).replace(/[%_\[]/g, '')}%`;
        where[Op.or] = [{ Usuario: { [Op.like]: q } }, { Nombre: { [Op.like]: q } }];
    }
    if (filtros.folio) {
        where.Folio = { [Op.like]: `%${String(filtros.folio).slice(0, 20).replace(/[%_\[]/g, '')}%` };
    }
    const desde = fechaLocal(filtros.desde, false);
    const hasta = fechaLocal(filtros.hasta, true);
    if (desde || hasta) {
        where.Fecha = {};
        if (desde) where.Fecha[Op.gte] = desde;
        if (hasta) where.Fecha[Op.lte] = hasta;
    }
    const limite = Math.min(Math.max(parseInt(filtros.limite, 10) || 100, 1), LIMITE_MAXIMO);
    const pagina = Math.max(parseInt(filtros.pagina, 10) || 1, 1);

    const { rows, count } = await Bitacora.findAndCountAll({
        where,
        order: [['Fecha', 'DESC'], ['Id', 'DESC']],
        limit: limite,
        offset: (pagina - 1) * limite
    });
    return {
        total: count,
        pagina,
        limite,
        eventos: rows.map(r => ({
            id: Number(r.Id),
            fecha: r.Fecha,
            tipo: r.Tipo,
            usuario: r.Usuario,
            nombre: r.Nombre,
            rol: r.Rol,
            folio: r.Folio,
            detalle: r.Detalle,
            ip: r.Ip,
            dispositivo: r.Dispositivo
        }))
    };
}

module.exports = { TIPOS, registrar, registrarReporte, registrarAccesoDeSesion, listar };
