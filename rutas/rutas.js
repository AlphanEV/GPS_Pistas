'use strict';

const express = require('express');
const path = require('path');
const radarStore = require('../radar/radarStore');
const { estadoFuenteRadar } = require('../radar/localRadar');
const store = require('../reportes/reporteStore'); // Ajusta la ruta a reporteStore.js si es necesario
const { CATEGORIAS, CATEGORIA_OTRO, MAXIMO_CATEGORIA_OTRO, PRIORIDADES, PRIORIDAD_POR_DEFECTO } = require('../reportes/catalogos');
const usuarioStore = require('../usuarios/usuarioStore');
const bitacora = require('../bitacora/bitacoraStore');
const notamStore = require('../notams/notamStore');
const climaStore = require('../clima/climaStore');
const exportador = require('../exportacion/exportador');
const { requiereSesion, requiereRol, requierePermiso } = require('../middleware/auth');

const router = express.Router();

// =======================================================
// 1. CONFIGURACIÓN GENERAL Y MIDDLEWARES
// =======================================================

const TAMANO_MAXIMO_FOTO = 6 * 1024 * 1024;
const LIMITES = {
    latMin: 19.413817,
    latMax: 19.4591931,
    lngMin: -99.092546,
    lngMax: -99.0451066
};

// Middleware para las rutas de reportes (permite hasta 27mb para las fotos en base64)
const parsearJsonReportes = express.json({ limit: '27mb', strict: true });
// Middleware para las rutas de autenticación y usuarios (cuerpos pequeños)
const parsearJsonAuth = express.json({ limit: '64kb', strict: true });

// Evitar caché en las peticiones a la API
router.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
});

// =======================================================
// 2. FUNCIONES AUXILIARES PARA REPORTES
// =======================================================

function texto(valor, maximo) {
    if (typeof valor !== 'string') return '';
    return valor.trim().slice(0, maximo);
}

function validarCoordenadas(ubicacion) {
    const lat = Number(ubicacion && ubicacion.lat);
    const lng = Number(ubicacion && ubicacion.lng);
    if (
        !Number.isFinite(lat) || !Number.isFinite(lng) ||
        lat < LIMITES.latMin || lat > LIMITES.latMax ||
        lng < LIMITES.lngMin || lng > LIMITES.lngMax
    ) return null;
    return { lat, lng };
}

function extensionValida(tipo, buffer) {
    if (
        tipo === 'image/jpeg' && buffer.length >= 3 &&
        buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
    ) return 'jpg';
    if (
        tipo === 'image/png' && buffer.length >= 8 &&
        buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    ) return 'png';
    if (
        tipo === 'image/webp' && buffer.length >= 12 &&
        buffer.toString('ascii', 0, 4) === 'RIFF' &&
        buffer.toString('ascii', 8, 12) === 'WEBP'
    ) return 'webp';
    return null;
}

function errorFotos(mensaje) {
    const error = new Error(mensaje);
    error.codigo = 'FOTOS_INVALIDAS';
    return error;
}

// Decodifica y valida una fotografía enviada como data URL base64 y
// devuelve el binario (Buffer) y su mime type. El llamador (reporteStore)
// la guarda como archivo en la carpeta de fotos del servidor (ver
// reportes/fotoArchivos.js); la base de datos solo guarda el nombre del
// archivo.
function leerFoto(foto) {
    const datos = foto && typeof foto.datos === 'string' ? foto.datos : '';
    const coincidencia = datos.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!coincidencia) throw errorFotos('Cada fotografía debe ser JPEG, PNG o WebP');

    const buffer = Buffer.from(coincidencia[2], 'base64');
    const extension = extensionValida(coincidencia[1], buffer);
    if (!extension || buffer.length === 0 || buffer.length > TAMANO_MAXIMO_FOTO) {
        throw errorFotos('Una fotografía no es válida o supera 6 MB');
    }

    return { mimeType: coincidencia[1], datos: buffer };
}

function fotosDelCuerpo(cuerpo) {
    if (Array.isArray(cuerpo && cuerpo.fotos)) return cuerpo.fotos;
    return cuerpo && cuerpo.foto ? [cuerpo.foto] : [];
}

function leerFotos(fotos) {
    if (!Array.isArray(fotos) || fotos.length < 1 || fotos.length > store.MAXIMO_FOTOS_POR_ETAPA) {
        throw errorFotos(`Agrega entre 1 y ${store.MAXIMO_FOTOS_POR_ETAPA} fotografías`);
    }
    return fotos.map(leerFoto);
}

function responderError(res, error) {
    if (error.codigo === 'NO_ENCONTRADO') {
        return res.status(404).json({ ok: false, error: error.message });
    }
    if (error.codigo === 'DUPLICADO') {
        return res.status(409).json({
            ok: false,
            error: error.message,
            reporteId: error.reporteId,
            distanciaMetros: error.distanciaMetros
        });
    }
    if (['TRANSICION_INVALIDA', 'FOTOS_INVALIDAS'].includes(error.codigo)) {
        return res.status(400).json({ ok: false, error: error.message });
    }
    console.error('Error en la API:', error);
    return res.status(500).json({ ok: false, error: 'No fue posible procesar la solicitud' });
}

// =======================================================
// 3. RUTAS DE AUTENTICACIÓN
// =======================================================
router.post('/api/auth/login', parsearJsonAuth, async (req, res) => {
    const usuario = texto(req.body && req.body.usuario, 60);
    const password = typeof (req.body && req.body.password) === 'string' ? req.body.password : '';
    
    if (!usuario || !password) {
        return res.status(400).json({ ok: false, error: 'Ingresa usuario y contraseña' });
    }
    
    try {
        const usuarioValidado = await usuarioStore.verificarCredenciales(usuario, password);
        
        // AQUÍ ESTABA EL ERROR: Construimos la sesión pero no le pasábamos la configuración
        req.session.usuario = {
            id: usuarioValidado.id,
            usuario: usuarioValidado.usuario,
            nombre: usuarioValidado.nombre,
            rol: usuarioValidado.rol,
            configuracion: usuarioValidado.configuracion // <-- ESTA LÍNEA ES LA MAGIA
        };
        
        req.session.ultimoAccesoBitacora = Date.now();
        await bitacora.registrar(req, 'LOGIN', { detalle: 'Inició sesión' });

        res.json({ ok: true, usuario: req.session.usuario });
    } catch (error) {
        if (error.codigo === 'CREDENCIALES_INVALIDAS') {
            await bitacora.registrar(req, 'LOGIN_FALLIDO', {
                usuario: { usuario },
                detalle: 'Usuario o contraseña incorrectos'
            });
            return res.status(401).json({ ok: false, error: error.message });
        }
        console.error('Error en login:', error);
        res.status(500).json({ ok: false, error: 'No fue posible iniciar sesión' });
    }
});

router.post('/api/auth/logout', (req, res) => {
    if (!req.session) return res.json({ ok: true });
    if (req.session.usuario) bitacora.registrar(req, 'LOGOUT', { detalle: 'Cerró sesión' });
    req.session.destroy(() => {
        res.clearCookie('connect.sid');
        res.json({ ok: true });
    });
});

router.get('/api/auth/yo', async (req, res) => {
    if (!req.session || !req.session.usuario) {
        return res.status(401).json({ ok: false, error: 'No hay sesión activa' });
    }
    
    // SIEMPRE recargar la configuración del rol desde la base de datos
    // para que los cambios en los permisos se apliquen inmediatamente
    // al refrescar la página, sin necesidad de volver a iniciar sesión.
    try {
        const { Rol } = require('../models');
        const rolRecord = await Rol.findByPk(req.session.usuario.rol);
        let configuracion = {};
        if (rolRecord && rolRecord.Configuracion) {
            configuracion = JSON.parse(rolRecord.Configuracion);
        }
        req.session.usuario.configuracion = configuracion;
    } catch (e) {
        req.session.usuario.configuracion = {};
    }

    await bitacora.registrarAccesoDeSesion(req);
    res.json({ ok: true, usuario: req.session.usuario });
});

// =======================================================
// 4. GESTIÓN DE USUARIOS
// =======================================================

router.get('/api/usuarios', requierePermiso('gestionar_usuarios'), async (req, res) => {
    try {
        // Consultamos los roles de la BD (rolStore ya lo importaste en la Fase 1 más abajo)
        const rolStore = require('../usuarios/rolStore'); 
        const rolesDB = await rolStore.listar();
        
        // Extraemos solo las claves para mantener compatibilidad con el frontend anterior
        const rolesClaves = rolesDB.map(r => r.clave);

        res.json({ ok: true, usuarios: await usuarioStore.listar(), roles: rolesClaves });
    } catch (error) {
        console.error('Error listando usuarios:', error);
        res.status(500).json({ ok: false, error: 'No fue posible obtener los usuarios' });
    }
});

router.post('/api/usuarios', requierePermiso('gestionar_usuarios'), parsearJsonAuth, async (req, res) => {
    try {
        const nuevo = await usuarioStore.crear(req.body || {});
        res.status(201).json({ ok: true, usuario: nuevo });
    } catch (error) {
        if (['DATOS_INVALIDOS', 'DUPLICADO'].includes(error.codigo)) {
            return res.status(400).json({ ok: false, error: error.message });
        }
        console.error('Error creando usuario:', error);
        res.status(500).json({ ok: false, error: 'No fue posible crear el usuario' });
    }
});

router.put('/api/usuarios/:id', requierePermiso('gestionar_usuarios'), parsearJsonAuth, async (req, res) => {
    try {
        const actualizado = await usuarioStore.actualizar(req.params.id, req.body || {});
        // Si el admin se edita a sí mismo, refrescamos también su propia sesión.
        if (req.session.usuario.id === actualizado.id) {
            req.session.usuario.nombre = actualizado.nombre;
            req.session.usuario.rol = actualizado.rol;
        }
        res.json({ ok: true, usuario: actualizado });
    } catch (error) {
        if (error.codigo === 'NO_ENCONTRADO') return res.status(404).json({ ok: false, error: error.message });
        if (error.codigo === 'DATOS_INVALIDOS') return res.status(400).json({ ok: false, error: error.message });
        console.error('Error actualizando usuario:', error);
        res.status(500).json({ ok: false, error: 'No fue posible actualizar el usuario' });
    }
});

router.delete('/api/usuarios/:id', requierePermiso('gestionar_usuarios'), async (req, res) => {
    if (req.session.usuario.id === req.params.id) {
        return res.status(400).json({ ok: false, error: 'No puedes eliminar tu propia cuenta' });
    }
    try {
        await usuarioStore.eliminar(req.params.id);
        res.json({ ok: true });
    } catch (error) {
        if (error.codigo === 'NO_ENCONTRADO') return res.status(404).json({ ok: false, error: error.message });
        console.error('Error eliminando usuario:', error);
        res.status(500).json({ ok: false, error: 'No fue posible eliminar el usuario' });
    }
});

// =======================================================
// GESTIÓN DE ROLES
// =======================================================
const rolStore = require('../usuarios/rolStore');

router.get('/api/roles', requierePermiso('gestionar_roles'), async (req, res) => {
    try {
        res.json({ ok: true, roles: await rolStore.listar() });
    } catch (error) {
        console.error('Error listando roles:', error);
        res.status(500).json({ ok: false, error: 'No fue posible obtener los roles' });
    }
});

router.post('/api/roles', requierePermiso('gestionar_roles'), parsearJsonAuth, async (req, res) => {
    try {
        const nuevo = await rolStore.crear(req.body || {});
        res.status(201).json({ ok: true, rol: nuevo });
    } catch (error) {
        if (['DATOS_INVALIDOS', 'DUPLICADO'].includes(error.codigo)) return res.status(400).json({ ok: false, error: error.message });
        res.status(500).json({ ok: false, error: 'No fue posible crear el rol' });
    }
});

router.put('/api/roles/:clave', requierePermiso('gestionar_roles'), parsearJsonAuth, async (req, res) => {
    try {
        const actualizado = await rolStore.actualizar(req.params.clave, req.body || {});
        res.json({ ok: true, rol: actualizado });
    } catch (error) {
        if (error.codigo === 'NO_ENCONTRADO') return res.status(404).json({ ok: false, error: error.message });
        res.status(500).json({ ok: false, error: 'No fue posible actualizar el rol' });
    }
});

router.delete('/api/roles/:clave', requierePermiso('gestionar_roles'), async (req, res) => {
    try {
        await rolStore.eliminar(req.params.clave);
        res.json({ ok: true });
    } catch (error) {
        if (['NO_ENCONTRADO', 'RESTRINGIDO'].includes(error.codigo)) return res.status(400).json({ ok: false, error: error.message });
        res.status(500).json({ ok: false, error: 'No fue posible eliminar el rol' });
    }
});

// =======================================================
// 5. RUTAS DE REPORTES DE INCIDENCIAS
// =======================================================
// Permisos: admin y reporteador pueden crear reportes; programar, atender
// y ocultar el pin quedan reservados a admin. Consultar el listado y el
// detalle requiere sesión activa (cualquier rol autenticado, incluido
// monitoreo, que solo puede visualizar).

router.get('/api/reportes', requiereSesion, async (req, res) => {
    const estado = texto(req.query.estado, 20).toUpperCase();
    if (estado && !store.ESTADOS.has(estado)) {
        return res.status(400).json({ ok: false, error: 'Estado de reporte inválido' });
    }
    try {
        const reportes = await store.listar(estado || null);
        res.json({
            ok: true,
            configuracion: {
                radioDuplicadoMetros: store.RADIO_DUPLICADO_METROS,
                diasPinAtendido: store.DIAS_PIN_ATENDIDO,
                maximoFotosPorEtapa: store.MAXIMO_FOTOS_POR_ETAPA
            },
            reportes
        });
    } catch (error) {
        responderError(res, error);
    }
});

// GET /api/reportes/fotos/:fotoId -> sirve el binario de la foto guardado
// en la base de datos (tabla Fotos_Reporte). Reemplaza al antiguo archivo
// estático servido desde /reportes-fotos/*.
// IMPORTANTE: debe declararse ANTES que '/api/reportes/:id', si no Express
// interpreta "fotos" como el :id de esa ruta y esta nunca se alcanza.
router.get('/api/reportes/fotos/:fotoId', async (req, res) => {
    try {
        const foto = await store.obtenerFoto(req.params.fotoId);
        res.set('Content-Type', foto.mimeType);
        res.set('Cache-Control', 'no-store');
        res.set('X-Content-Type-Options', 'nosniff');
        res.send(foto.datos);
    } catch (error) {
        responderError(res, error);
    }
});

router.get('/api/reportes/:id', requiereSesion, async (req, res) => {
    try {
        res.json({ ok: true, reporte: await store.obtener(req.params.id) });
    } catch (error) {
        responderError(res, error);
    }
});

router.post('/api/reportes', requiereRol('admin', 'reporteador'), parsearJsonReportes, async (req, res) => {
    const ubicacion = validarCoordenadas(req.body && req.body.ubicacion);
    const via = texto(req.body && req.body.via, 160) || 'Ubicación libre'; // Modificación: Relajamos validación
    const nombre = texto(req.body && req.body.nombre, 100);
    const observaciones = texto(req.body && req.body.observaciones, 1000);
    const categoria = texto(req.body && req.body.categoria, 30).toUpperCase();
    const prioridad = texto(req.body && req.body.prioridad, 20).toUpperCase() || PRIORIDAD_POR_DEFECTO;
    const categoriaOtro = texto(req.body && req.body.categoriaOtro, MAXIMO_CATEGORIA_OTRO);

    if (!ubicacion) {
        return res.status(400).json({
            ok: false,
            error: 'No se obtuvo una posición GPS válida'
        });
    }
    if (!observaciones) {
        return res.status(400).json({ ok: false, error: 'Escribe las observaciones del reporte' });
    }
    if (!CATEGORIAS.has(categoria)) {
        return res.status(400).json({ ok: false, error: 'Selecciona una categoría de reporte válida' });
    }
    if (!PRIORIDADES.has(prioridad)) {
        return res.status(400).json({ ok: false, error: 'Selecciona una prioridad válida' });
    }
    if (categoria === CATEGORIA_OTRO && !categoriaOtro) {
        return res.status(400).json({ ok: false, error: 'Escribe de qué tipo de reporte se trata' });
    }

    try {
        const fotos = leerFotos(fotosDelCuerpo(req.body));
        const reporte = await store.crear({
            nombre,
            via,
            ubicacion,
            observaciones,
            categoria,
            categoriaOtro: categoria === CATEGORIA_OTRO ? categoriaOtro : null,
            prioridad,
            fotos
        });
        await bitacora.registrarReporte(req, 'REPORTE_CREADO', reporte,
            `Categoría ${categoria}, prioridad ${prioridad}`);
        res.status(201).json({ ok: true, reporte });
    } catch (error) {
        responderError(res, error);
    }
});

// 1. Crear un nuevo reporte
router.post('/api/reportes', requierePermiso('crear_reportes'), parsearJsonReportes, async (req, res) => {
    const ubicacion = validarCoordenadas(req.body && req.body.ubicacion);
    const via = texto(req.body && req.body.via, 160) || 'Ubicación libre';
    const nombre = texto(req.body && req.body.nombre, 100);
    const observaciones = texto(req.body && req.body.observaciones, 1000);
    const categoria = texto(req.body && req.body.categoria, 30).toUpperCase();
    const prioridad = texto(req.body && req.body.prioridad, 20).toUpperCase() || PRIORIDAD_POR_DEFECTO;
    const categoriaOtro = texto(req.body && req.body.categoriaOtro, MAXIMO_CATEGORIA_OTRO);

    if (!ubicacion) return res.status(400).json({ ok: false, error: 'No se obtuvo una posición GPS válida' });
    if (!observaciones) return res.status(400).json({ ok: false, error: 'Escribe las observaciones del reporte' });
    if (!CATEGORIAS.has(categoria)) return res.status(400).json({ ok: false, error: 'Selecciona una categoría de reporte válida' });
    if (!PRIORIDADES.has(prioridad)) return res.status(400).json({ ok: false, error: 'Selecciona una prioridad válida' });
    if (categoria === CATEGORIA_OTRO && !categoriaOtro) return res.status(400).json({ ok: false, error: 'Escribe de qué tipo de reporte se trata' });

    try {
        const fotos = leerFotos(fotosDelCuerpo(req.body));
        const reporte = await store.crear({
            nombre, via, ubicacion, observaciones, categoria,
            categoriaOtro: categoria === CATEGORIA_OTRO ? categoriaOtro : null,
            prioridad, fotos
        });
        await bitacora.registrarReporte(req, 'REPORTE_CREADO', reporte,
            `Categoría ${categoria}, prioridad ${prioridad}`);
        res.status(201).json({ ok: true, reporte });
    } catch (error) {
        responderError(res, error);
    }
});

// 2. Programar reporte
router.post('/api/reportes/:id/programar', requierePermiso('programar_reportes'), parsearJsonReportes, async (req, res) => {
    const fechaProgramada = texto(req.body && req.body.fechaProgramada, 10);
    const observaciones = texto(req.body && req.body.observaciones, 1000);
    const fechaInterpretada = new Date(`${fechaProgramada}T00:00:00.000Z`);
    if (
        !/^\d{4}-\d{2}-\d{2}$/.test(fechaProgramada) ||
        Number.isNaN(fechaInterpretada.getTime()) ||
        fechaInterpretada.toISOString().slice(0, 10) !== fechaProgramada
    ) {
        return res.status(400).json({ ok: false, error: 'Selecciona una fecha programada válida' });
    }
    try {
        const reporte = await store.programar(req.params.id, fechaProgramada, observaciones);
        await bitacora.registrarReporte(req, 'REPORTE_PROGRAMADO', reporte,
            `Programado para ${fechaProgramada}`);
        res.json({ ok: true, reporte });
    } catch (error) {
        responderError(res, error);
    }
});

// 3. Atender reporte
router.post('/api/reportes/:id/atender', requierePermiso('atender_reportes'), parsearJsonReportes, async (req, res) => {
    const observaciones = texto(req.body && req.body.observaciones, 1000);
    try {
        const fotos = leerFotos(fotosDelCuerpo(req.body));
        const reporte = await store.atender(req.params.id, fotos, observaciones);
        await bitacora.registrarReporte(req, 'REPORTE_ATENDIDO', reporte, 'Reporte atendido');
        res.json({ ok: true, reporte });
    } catch (error) {
        responderError(res, error);
    }
});

// 4. Ocultar pin del reporte
router.post('/api/reportes/:id/ocultar', requierePermiso('ocultar_pines'), parsearJsonReportes, async (req, res) => {
    try {
        const reporte = await store.ocultarPin(req.params.id);
        await bitacora.registrarReporte(req, 'REPORTE_OCULTADO', reporte, 'Pin ocultado del mapa');
        res.json({ ok: true, reporte });
    } catch (error) {
        responderError(res, error);
    }
});

// =======================================================
// BITÁCORA (solo lectura; quien la ve necesita el permiso ver_bitacora)
// =======================================================
router.get('/api/bitacora', requierePermiso('ver_bitacora'), async (req, res) => {
    try {
        res.json({ ok: true, ...(await bitacora.listar(req.query)) });
    } catch (error) {
        console.error('Error al leer la bitácora:', error);
        res.status(500).json({ ok: false, error: 'No fue posible leer la bitácora' });
    }
});

// =======================================================
// EXPORTACIÓN A CSV (reportes y NOTAMs)
// =======================================================
// GET /api/exportar/reportes?periodo=dia|semana|mes|6meses[&estado=ATENDIDO]
// GET /api/exportar/notams?periodo=dia|semana|mes|6meses[&criterio=registro|vigencia]
//
// Sin "formato" responden JSON con una vista previa (para mostrar la
// información en pantalla); con formato=csv descargan el archivo completo.
// Cada exportación exige su propio permiso (exportar_reportes /
// exportar_notams); el admin siempre puede. La lógica de periodos y columnas
// vive en exportacion/exportador.js.
function responderExportacion(req, res, resultado, tipo) {
    if (req.query.formato === 'csv') {
        const csv = exportador.aCsv(resultado.csv.titulos, resultado.csv.filas);
        res.set('Content-Type', 'text/csv; charset=utf-8');
        res.set('Content-Disposition', `attachment; filename="${exportador.nombreArchivo(tipo, resultado)}"`);
        res.set('X-Content-Type-Options', 'nosniff');
        return res.send(csv);
    }
    return res.json({ ok: true, ...exportador.aRespuestaJson(resultado) });
}

router.get('/api/exportar/reportes', requierePermiso('exportar_reportes'), async (req, res) => {
    const periodo = texto(req.query.periodo, 10);
    if (!exportador.calcularRango(periodo)) {
        return res.status(400).json({ ok: false, error: 'Periodo inválido. Usa dia, semana, mes o 6meses' });
    }
    const estado = texto(req.query.estado, 20).toUpperCase();
    if (estado && !store.ESTADOS.has(estado)) {
        return res.status(400).json({ ok: false, error: 'Estado de reporte inválido' });
    }
    try {
        const rango = exportador.calcularRango(periodo);
        const reportes = await store.listar(estado || null, rango);
        const resultado = exportador.armarReportes(reportes, periodo, { estado, ahora: rango.hasta });
        responderExportacion(req, res, resultado, 'reportes');
    } catch (error) {
        console.error('Error exportando reportes:', error);
        res.status(500).json({ ok: false, error: 'No fue posible generar la exportación de reportes' });
    }
});

router.get('/api/exportar/notams', requierePermiso('exportar_notams'), async (req, res) => {
    const periodo = texto(req.query.periodo, 10);
    if (!exportador.calcularRango(periodo)) {
        return res.status(400).json({ ok: false, error: 'Periodo inválido. Usa dia, semana, mes o 6meses' });
    }
    const criterio = texto(req.query.criterio, 10) === 'vigencia' ? 'vigencia' : 'registro';
    try {
        const notams = await notamStore.listar({ soloVigentes: false });
        const resultado = exportador.armarNotams(notams, periodo, { criterio });
        responderExportacion(req, res, resultado, 'notams');
    } catch (error) {
        console.error('Error exportando NOTAMs:', error);
        res.status(500).json({ ok: false, error: 'No fue posible generar la exportación de NOTAMs' });
    }
});

// =======================================================
// PREFERENCIAS DE LA PERSONA (filtros del mapa)
// =======================================================
// Cada persona guarda en el servidor qué filtros del panel dejó encendidos o
// apagados; así se conservan al cerrar sesión (y entre equipos). El rol solo
// decide QUÉ filtros puede ver: eso lo aplica el navegador (js/roles.js).
router.get('/api/preferencias', requiereSesion, async (req, res) => {
    try {
        res.json({ ok: true, preferencias: await usuarioStore.obtenerPreferencias(req.session.usuario.id) });
    } catch (error) {
        if (error.codigo === 'NO_ENCONTRADO') return res.status(404).json({ ok: false, error: error.message });
        console.error('Error leyendo preferencias:', error);
        res.status(500).json({ ok: false, error: 'No fue posible leer tus preferencias' });
    }
});

router.put('/api/preferencias', requiereSesion, parsearJsonAuth, async (req, res) => {
    try {
        res.json({ ok: true, preferencias: await usuarioStore.guardarPreferencias(req.session.usuario.id, req.body || {}) });
    } catch (error) {
        if (error.codigo === 'NO_ENCONTRADO') return res.status(404).json({ ok: false, error: error.message });
        if (error.codigo === 'DATOS_INVALIDOS') return res.status(400).json({ ok: false, error: error.message });
        console.error('Error guardando preferencias:', error);
        res.status(500).json({ ok: false, error: 'No fue posible guardar tus preferencias' });
    }
});

// =======================================================
// 6. RUTAS DEL RADAR (AERONAVES)
// =======================================================

// El radar se alimenta por sondeo saliente desde radar/localRadar.js hacia
// la API de vuelos (otro servidor). Ya no existe una ruta de escritura
// entrante: se eliminó POST /api/radar/push junto con el puente a Render.

// GET /api/notams            -> solo los vigentes en este momento (por defecto)
// GET /api/notams?vigentes=0 -> catálogo completo (histórico + programados)
// GET /api/notams?cerrados=1 -> solo NOTAMs que son cierres reales (Código Q "LC")
router.get('/api/notams', requiereSesion, async (req, res) => {
    try {
        const soloVigentes = req.query.vigentes !== '0';
        const soloCerrados = req.query.cerrados === '1';
        const notams = await notamStore.listar({ soloVigentes, soloCerrados });
        res.json({ ok: true, notams });
    } catch (error) {
        responderError(res, error);
    }
});

router.get('/api/vuelos-live', requiereSesion, (req, res) => {
    res.json(radarStore.estado());
});

// GET /api/clima/mmmx -> último METAR/TAF de MMMX, ya traducido, con la
// pista en uso ESTIMADA a partir del viento (ver climaTraductor.js).
router.get('/api/clima/mmmx', requiereSesion, async (req, res) => {
    try {
        const clima = await climaStore.obtenerClimaMMMX();
        if (!clima) {
            return res.status(404).json({ ok: false, error: 'Todavía no hay registros de clima disponibles.' });
        }
        res.json({ ok: true, clima });
    } catch (error) {
        responderError(res, error);
    }
});

router.get('/api/radar/status', requiereSesion, (req, res) => {
    const estado = radarStore.estado();
    const fuente = estadoFuenteRadar();

    res.json({
        aeronaves: estado.vuelos.length,
        version: estado.version,
        actualizadoEn: estado.actualizadoEn,
        ultimoPuenteEn: estado.ultimoPuenteEn,
        obsoleto: estado.obsoleto,

        // Salud del enlace con el servidor donde vive la API de vuelos.
        // Sirve para distinguir "no hay aeronaves volando" de "no hay red".
        fuente: {
            url: fuente.url,
            activo: fuente.activo,
            conectado: fuente.conectado,
            ultimoExitoEn: fuente.ultimoExitoEn,
            ultimoIntentoEn: fuente.ultimoIntentoEn,
            fallosSeguidos: fuente.fallosSeguidos,
            ultimoError: fuente.ultimoError,
            latenciaMs: fuente.latenciaMs,
            purgado: fuente.purgado
        }
    });
});

// Sonda para el monitoreo del servidor (PM2, Zabbix, un cron...).
// No expone datos de vuelo: solo dice si el enlace está vivo.
router.get('/api/radar/salud', (req, res) => {
    const fuente = estadoFuenteRadar();
    const sano = fuente.activo && fuente.conectado;
    res.status(sano ? 200 : 503).json({
        ok: sano,
        aeronaves: radarStore.estado().vuelos.length,
        fallosSeguidos: fuente.fallosSeguidos,
        ultimoExitoEn: fuente.ultimoExitoEn
    });
});

// =======================================================
// 7. RUTA PRINCIPAL Y MANEJO DE ERRORES GLOBALES
// =======================================================

router.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, '../vistas/index.html'));
});

router.use((error, _req, res, next) => {
    if (error && error.type === 'entity.too.large') {
        return res.status(413).json({ ok: false, error: 'La información enviada supera el tamaño máximo permitido' });
    }
    if (error instanceof SyntaxError) {
        return res.status(400).json({ ok: false, error: 'El cuerpo de la petición no es válido' });
    }
    return next(error);
});

// Exportamos el router. Ya no se exporta CARPETA_FOTOS: las fotos ya no se
// sirven como archivos estáticos, ver GET /api/reportes/fotos/:fotoId.
module.exports = { router };