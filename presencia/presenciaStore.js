'use strict';

// =======================================================
// presenciaStore.js - Usuarios conectados y su última posición
// =======================================================
// Vive solo en memoria: la presencia es efímera y no se guarda en la
// base de datos. Se guarda UNA entrada por conexión (socket) para poder
// distinguir sesiones de la misma cuenta (p. ej. un administrador con el
// celular y la computadora). Al listar se agrupa por cuenta y se conserva
// la posición más reciente de esa cuenta.

const conexiones = new Map(); // socketId -> registro

function esNumero(valor) {
    return typeof valor === 'number' && Number.isFinite(valor);
}

function numeroOpcional(valor) {
    return esNumero(valor) ? valor : null;
}

// Registra (o vuelve a registrar) una conexión autenticada.
function registrar(socketId, usuario, ahora = Date.now()) {
    if (!socketId || !usuario || !usuario.id) return false;

    const previo = conexiones.get(socketId);
    const mismoUsuario = previo && previo.usuarioId === usuario.id;

    conexiones.set(socketId, {
        socketId,
        usuarioId: usuario.id,
        usuario: String(usuario.usuario || '').slice(0, 60),
        nombre: String(usuario.nombre || usuario.usuario || 'Sin nombre').slice(0, 100),
        rol: String(usuario.rol || ''),
        lat: mismoUsuario ? previo.lat : null,
        lng: mismoUsuario ? previo.lng : null,
        precision: mismoUsuario ? previo.precision : null,
        rumbo: mismoUsuario ? previo.rumbo : null,
        actualizadoEn: mismoUsuario ? previo.actualizadoEn : null,
        conectadoEn: mismoUsuario ? previo.conectadoEn : ahora
    });
    return true;
}

// Guarda la posición de un socket ya registrado. Devuelve false si el
// socket no está registrado o si las coordenadas no son válidas.
function actualizarPosicion(socketId, datos, ahora = Date.now()) {
    const registro = conexiones.get(socketId);
    if (!registro || !datos) return false;

    const lat = datos.lat;
    const lng = datos.lng;
    if (!esNumero(lat) || !esNumero(lng)) return false;
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return false;

    registro.lat = lat;
    registro.lng = lng;
    registro.precision = numeroOpcional(datos.precision);
    registro.rumbo = numeroOpcional(datos.rumbo);
    registro.actualizadoEn = ahora;
    return true;
}

// Quita una conexión. Devuelve el id de la cuenta afectada o null.
function quitarSocket(socketId) {
    const registro = conexiones.get(socketId);
    if (!registro) return null;
    conexiones.delete(socketId);
    return registro.usuarioId;
}

function usuarioDeSocket(socketId) {
    const registro = conexiones.get(socketId);
    if (!registro) return null;
    return { id: registro.usuarioId, usuario: registro.usuario, nombre: registro.nombre, rol: registro.rol };
}

// De varias conexiones de la misma cuenta se queda la que tiene la posición
// más reciente (las que aún no tienen posición quedan al final).
function esMejorRepresentante(candidata, actual) {
    const a = candidata.actualizadoEn === null ? -1 : candidata.actualizadoEn;
    const b = actual.actualizadoEn === null ? -1 : actual.actualizadoEn;
    if (a !== b) return a > b;
    return candidata.conectadoEn > actual.conectadoEn;
}

// Lista para el administrador que la pide: todas las cuentas conectadas
// EXCEPTO su propia conexión (excluirSocketId). Si esa misma cuenta tiene
// otra sesión abierta (otro dispositivo u otra pestaña), sí aparece y se
// marca con otraSesionPropia. Solo se exponen los datos necesarios para
// dibujar (nunca ids de socket).
function listar({ excluirSocketId = null } = {}) {
    const yo = excluirSocketId ? conexiones.get(excluirSocketId) : null;
    const porCuenta = new Map();

    for (const registro of conexiones.values()) {
        if (registro.socketId === excluirSocketId) continue;
        const actual = porCuenta.get(registro.usuarioId);
        if (!actual || esMejorRepresentante(registro, actual)) {
            porCuenta.set(registro.usuarioId, registro);
        }
    }

    const lista = [];
    for (const registro of porCuenta.values()) {
        lista.push({
            id: registro.usuarioId,
            usuario: registro.usuario,
            nombre: registro.nombre,
            rol: registro.rol,
            lat: registro.lat,
            lng: registro.lng,
            precision: registro.precision,
            rumbo: registro.rumbo,
            actualizadoEn: registro.actualizadoEn,
            conectadoEn: registro.conectadoEn,
            otraSesionPropia: Boolean(yo && yo.usuarioId === registro.usuarioId)
        });
    }
    lista.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es') || a.id.localeCompare(b.id));
    return lista;
}

function limpiar() {
    conexiones.clear();
}

module.exports = {
    registrar,
    actualizarPosicion,
    quitarSocket,
    usuarioDeSocket,
    listar,
    limpiar
};
