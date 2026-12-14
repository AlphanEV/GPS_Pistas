'use strict';

const { Rol, Usuario } = require('../models');

function errorNegocio(codigo, mensaje) {
    const error = new Error(mensaje);
    error.codigo = codigo;
    return error;
}

// Formateador para enviar al frontend
function formatearRol(dbRol) {
    let config = {};
    try {
        config = JSON.parse(dbRol.Configuracion);
    } catch (e) {
        config = {};
    }
    
    return {
        clave: dbRol.Clave,
        nombre: dbRol.Nombre,
        configuracion: config,
        protegido: dbRol.Protegido
    };
}

async function listar() {
    const roles = await Rol.findAll({ order: [['Nombre', 'ASC']] });
    return roles.map(formatearRol);
}

async function obtenerPorClave(clave) {
    const rol = await Rol.findByPk(clave);
    if (!rol) throw errorNegocio('NO_ENCONTRADO', 'Rol no encontrado');
    return formatearRol(rol);
}

async function crear(datos) {
    const clave = String(datos.clave || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (!clave) throw errorNegocio('DATOS_INVALIDOS', 'La clave del rol es obligatoria');

    const existe = await Rol.findByPk(clave);
    if (existe) throw errorNegocio('DUPLICADO', 'Ya existe un rol con esa clave');

    const nuevo = await Rol.create({
        Clave: clave,
        Nombre: String(datos.nombre || '').trim().slice(0, 100) || clave,
        Configuracion: JSON.stringify(datos.configuracion || {}),
        Protegido: false
    });

    return formatearRol(nuevo);
}

async function actualizar(clave, cambios) {
    const rol = await Rol.findByPk(clave);
    if (!rol) throw errorNegocio('NO_ENCONTRADO', 'Rol no encontrado');

    const payload = {};
    if (cambios.nombre !== undefined) {
        payload.Nombre = String(cambios.nombre || '').trim().slice(0, 100) || rol.Nombre;
    }
    if (cambios.configuracion !== undefined) {
        payload.Configuracion = JSON.stringify(cambios.configuracion);
    }

    await rol.update(payload);
    return formatearRol(rol);
}

async function eliminar(clave) {
    const rol = await Rol.findByPk(clave);
    if (!rol) throw errorNegocio('NO_ENCONTRADO', 'Rol no encontrado');
    if (rol.Protegido) throw errorNegocio('RESTRINGIDO', 'No puedes eliminar un rol protegido del sistema');

    // VERIFICACIÓN DE SEGURIDAD: Contar si hay usuarios con este rol
    const usuariosUsandoRol = await Usuario.count({ where: { Rol: clave } });
    if (usuariosUsandoRol > 0) {
        throw errorNegocio(
            'RESTRINGIDO', 
            `No se puede eliminar el rol porque hay ${usuariosUsandoRol} usuario(s) usándolo. Asígnales un rol distinto primero.`
        );
    }

    const copia = formatearRol(rol);
    await rol.destroy();
    return copia;
}

// Crea los roles por defecto si la base de datos está vacía
async function asegurarRolesBase() {
    const conteo = await Rol.count();
    if (conteo > 0) return;

    const rolesBase = [
        { 
            Clave: 'admin', 
            Nombre: 'Administrador', 
            Protegido: true, 
            Configuracion: JSON.stringify({ permisos: ['todo'] }) 
        },
        { 
            Clave: 'reporteador', 
            Nombre: 'Reporteador', 
            Protegido: true, 
            Configuracion: JSON.stringify({ 
                botones: ['btnModoReportes', 'btnHistorialReportes', 'btnEnfocarGps'],
                filtros: ['chkMapaBase', 'chkSenalizaciones', 'chkZonasPeligro', 'chkNotams'],
                permisos: ['crear_reportes'] 
            }) 
        },
        { 
            Clave: 'monitoreo', 
            Nombre: 'Monitoreo', 
            Protegido: true, 
            Configuracion: JSON.stringify({ 
                botones: ['btnHistorialReportes', 'btnClimaMMMX', 'btnBrujula'],
                filtros: ['chkMapaBase', 'chkAeronaves', 'chkSenalizaciones', 'chkUsuariosConectados', 'chkNotams'],
                permisos: [] 
            }) 
        }
    ];

    await Rol.bulkCreate(rolesBase);
}

module.exports = {
    listar,
    obtenerPorClave,
    crear,
    actualizar,
    eliminar,
    asegurarRolesBase
};