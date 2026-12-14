'use strict';

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { Usuario, Rol } = require('../models');

const RONDAS_BCRYPT = 10;
const LONGITUD_MINIMA_PASSWORD = 6;

// Formateamos quitando el PasswordHash para proteger la seguridad en el frontend
function formatearUsuario(dbUsuario) {
    return {
        id: dbUsuario.Id,
        usuario: dbUsuario.Usuario,
        nombre: dbUsuario.Nombre,
        rol: dbUsuario.Rol, 
        activo: dbUsuario.Activo !== false, 
        fechaCreacion: dbUsuario.FechaCreacion
    };
}

function normalizarUsuario(nombreUsuario) {
    return String(nombreUsuario || '').trim().toLowerCase();
}

function errorNegocio(codigo, mensaje) {
    const error = new Error(mensaje);
    error.codigo = codigo;
    return error;
}

function validarPassword(password) {
    if (typeof password !== 'string' || password.length < LONGITUD_MINIMA_PASSWORD) {
        throw errorNegocio('DATOS_INVALIDOS', `La contraseña debe tener al menos ${LONGITUD_MINIMA_PASSWORD} caracteres`);
    }
}

async function validarRol(rolClave) {
    const existe = await Rol.findByPk(rolClave);
    if (!existe) {
        throw errorNegocio('DATOS_INVALIDOS', 'Rol inválido. El rol especificado no existe en la base de datos');
    }
}

async function crearUsuarioSemillaSiHaceFalta() {
    const conteo = await Usuario.count();
    if (conteo > 0) return null;

    const passwordInicial = process.env.ADMIN_PASSWORD_INICIAL || crypto.randomBytes(9).toString('base64url');
    await Usuario.create({
        Id: crypto.randomUUID(),
        Usuario: 'admin',
        Nombre: 'Administrador',
        Rol: 'admin',
        Activo: true,
        PasswordHash: bcrypt.hashSync(passwordInicial, RONDAS_BCRYPT)
    });
    console.log(`[usuarios] Cuenta admin inicial creada -> usuario: "admin", contraseña: "${passwordInicial}". Cámbiala cuanto antes.`);
    return null;
}

async function listar() {
    const usuarios = await Usuario.findAll();
    return usuarios.map(formatearUsuario);
}

async function obtenerPorId(id) {
    const usuario = await Usuario.findByPk(id);
    if (!usuario) throw errorNegocio('NO_ENCONTRADO', 'Usuario no encontrado');
    return formatearUsuario(usuario);
}

async function crear(datos) {
    const usuarioLogin = normalizarUsuario(datos.usuario);
    if (!usuarioLogin) throw errorNegocio('DATOS_INVALIDOS', 'El nombre de usuario es obligatorio');
    
    // Validamos duplicados usando la columna Usuario
    const existe = await Usuario.findOne({ where: { Usuario: usuarioLogin } });
    if (existe) throw errorNegocio('DUPLICADO', 'Ya existe un usuario con ese nombre');
    
    // Agregamos await aquí
    await validarRol(datos.rol);
    validarPassword(datos.password);

    const nuevo = await Usuario.create({
        Id: crypto.randomUUID(),
        Usuario: usuarioLogin,
        Nombre: String(datos.nombre || '').trim().slice(0, 100) || usuarioLogin,
        Rol: datos.rol,
        Activo: true,
        PasswordHash: bcrypt.hashSync(datos.password, RONDAS_BCRYPT)
    });

    return formatearUsuario(nuevo);
}

async function actualizar(id, cambios) {
    const usuario = await Usuario.findByPk(id);
    if (!usuario) throw errorNegocio('NO_ENCONTRADO', 'Usuario no encontrado');

    const payload = {};
    if (cambios.nombre !== undefined) {
        payload.Nombre = String(cambios.nombre || '').trim().slice(0, 100) || usuario.Nombre;
    }
    if (cambios.rol !== undefined) {
        // Agregamos await aquí
        await validarRol(cambios.rol);
        payload.Rol = cambios.rol;
    }
    if (cambios.activo !== undefined) {
        payload.Activo = Boolean(cambios.activo);
    }
    if (cambios.password) {
        validarPassword(cambios.password);
        payload.PasswordHash = bcrypt.hashSync(cambios.password, RONDAS_BCRYPT);
    }

    await usuario.update(payload);
    return formatearUsuario(usuario);
}

async function eliminar(id) {
    const usuario = await Usuario.findByPk(id);
    if (!usuario) throw errorNegocio('NO_ENCONTRADO', 'Usuario no encontrado');
    
    const copia = formatearUsuario(usuario);
    await usuario.destroy();
    return copia;
}

async function verificarCredenciales(usuarioLogin, password) {
    const usuario = await Usuario.findOne({ where: { Usuario: normalizarUsuario(usuarioLogin) } });
    if (!usuario) {
        throw errorNegocio('CREDENCIALES_INVALIDAS', 'Usuario o contraseña incorrectos');
    } else if(usuario.Activo === false) {
        throw errorNegocio('CREDENCIALES_INVALIDAS', 'Cuenta de usuario desactivada');
    }
    
    const coincide = bcrypt.compareSync(String(password || ''), usuario.PasswordHash);
    if (!coincide) {
        throw errorNegocio('CREDENCIALES_INVALIDAS', 'Usuario o contraseña incorrectos');
    }
    
    // NUEVO: Consultar la configuración JSON del rol asignado a este usuario
    const rolRecord = await Rol.findByPk(usuario.Rol);
    let configuracion = {};
    if (rolRecord && rolRecord.Configuracion) {
        try {
            configuracion = JSON.parse(rolRecord.Configuracion);
        } catch (e) {
            configuracion = {};
        }
    }
    
    const resultado = formatearUsuario(usuario);
    resultado.configuracion = configuracion; // Inyectamos la config en la sesión
    return resultado;
}

// -------------------------------------------------------
// Preferencias de la persona (filtros del mapa)
// -------------------------------------------------------

// Mismos ids que los switches de #filterPanel (vistas/index.html) y que la
// lista de js/roles.js / js/preferenciasFiltros.js. Cualquier otra clave que
// llegue del navegador se descarta.
const FILTROS_VALIDOS = new Set([
    'chkEvitarPistas', 'chkMapaBase', 'chkAeronaves', 'chkEtiquetasEdificios',
    'chkEtiquetasPistas', 'chkSenalizaciones', 'chkZonasPeligro',
    'chkVialidadesDestacadas', 'chkPlataformas', 'chkPosiciones',
    'chkUsuariosConectados', 'chkZonasHS', 'chkNotams', 'chkPuntosDestino'
]);

function leerPreferencias(texto) {
    try {
        const datos = JSON.parse(texto || '{}');
        return datos && typeof datos === 'object' && !Array.isArray(datos) ? datos : {};
    } catch (_) {
        return {};
    }
}

function limpiarFiltros(entrada) {
    const limpio = {};
    if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) return limpio;
    for (const [id, valor] of Object.entries(entrada)) {
        if (FILTROS_VALIDOS.has(id) && typeof valor === 'boolean') limpio[id] = valor;
    }
    return limpio;
}

// Devuelve { filtros } con { chkId: true|false }, o filtros = null si la
// persona todavía nunca guardó nada (el navegador entonces enciende todo lo
// que su rol le permite ver).
async function obtenerPreferencias(id) {
    const usuario = await Usuario.findByPk(id);
    if (!usuario) throw errorNegocio('NO_ENCONTRADO', 'Usuario no encontrado');
    const guardadas = leerPreferencias(usuario.Preferencias);
    const filtros = limpiarFiltros(guardadas.filtros);
    return { filtros: Object.keys(filtros).length ? filtros : null };
}

// Mezcla los filtros recibidos con los ya guardados: un filtro que hoy el rol
// no deja ver conserva su valor anterior por si el rol lo recupera después.
async function guardarPreferencias(id, cambios) {
    const usuario = await Usuario.findByPk(id);
    if (!usuario) throw errorNegocio('NO_ENCONTRADO', 'Usuario no encontrado');

    const guardadas = leerPreferencias(usuario.Preferencias);
    const nuevos = limpiarFiltros(cambios && cambios.filtros);
    if (!Object.keys(nuevos).length) {
        throw errorNegocio('DATOS_INVALIDOS', 'No llegó ningún filtro válido para guardar');
    }
    guardadas.filtros = { ...limpiarFiltros(guardadas.filtros), ...nuevos };

    await usuario.update({ Preferencias: JSON.stringify(guardadas) });
    return { filtros: guardadas.filtros };
}

module.exports = {
    // Se eliminó ROLES de aquí
    FILTROS_VALIDOS,
    obtenerPreferencias,
    guardarPreferencias,
    crearUsuarioSemillaSiHaceFalta,
    listar,
    obtenerPorId,
    crear,
    actualizar,
    eliminar,
    verificarCredenciales
};