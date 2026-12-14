// =======================================================
// preferenciasFiltros.js - Filtros del mapa por persona
// =======================================================
// Reglas:
//  1. El ROL decide qué filtros puede ver la persona (js/roles.js los
//     muestra u oculta al iniciar sesión).
//  2. Al iniciar sesión, todos los filtros que su rol le permite ver quedan
//     ACTIVOS, mientras la persona no haya guardado antes su propia
//     configuración.
//  3. Cada vez que la persona enciende o apaga un switch del panel de
//     filtros, se guarda en el servidor (PUT /api/preferencias), así que se
//     conserva aunque cierre sesión, recargue la página o entre desde otro
//     equipo. Un espejo en localStorage sirve de respaldo sin conexión.
//  4. Si el admin le da después un filtro nuevo a ese rol, ese filtro nace
//     activo; los demás conservan lo que la persona tenía.
//
// Debe cargarse DESPUÉS de roles.js: ese archivo oculta los filtros que no
// corresponden y aquí se decide cuáles quedan encendidos.
(() => {
    'use strict';

    // Mismos ids que roles.js y que usuarios/usuarioStore.js (FILTROS_VALIDOS).
    const FILTROS = [
        'chkEvitarPistas', 'chkMapaBase', 'chkAeronaves', 'chkEtiquetasEdificios',
        'chkEtiquetasPistas', 'chkSenalizaciones', 'chkZonasPeligro',
        'chkVialidadesDestacadas', 'chkPlataformas', 'chkPosiciones',
        'chkUsuariosConectados', 'chkZonasHS', 'chkNotams', 'chkPuntosDestino'
    ];
    const ESPERA_GUARDADO_MS = 400;

    let sesion = null;      // persona con sesión activa
    let listo = false;      // ya se aplicaron las preferencias de ESTA sesión
    let aplicando = false;  // cambios hechos por código (no por la persona)
    let pendiente = false;  // hay cambios sin guardar
    let temporizador = null;

    // ---------------------------------------------------
    // Qué filtros puede ver esta persona (igual que roles.js)
    // ---------------------------------------------------
    function permitidosDe(usuario) {
        if (!usuario) return [];
        if (usuario.rol === 'admin') return FILTROS.slice();
        const config = usuario.configuracion || {};
        const lista = Array.isArray(config.filtros) ? config.filtros : [];
        return FILTROS.filter(id => lista.includes(id));
    }

    // ---------------------------------------------------
    // Respaldo local (por usuario)
    // ---------------------------------------------------
    const claveLocal = usuario => `gpsPistasFiltros:${usuario.id}`;

    function leerLocal(usuario) {
        try {
            const datos = JSON.parse(localStorage.getItem(claveLocal(usuario)) || 'null');
            return datos && typeof datos === 'object' ? datos : null;
        } catch (_) {
            return null;
        }
    }

    function escribirLocal(usuario, filtros) {
        try {
            if (filtros) localStorage.setItem(claveLocal(usuario), JSON.stringify(filtros));
        } catch (_) { /* almacenamiento lleno o bloqueado: no es crítico */ }
    }

    // ---------------------------------------------------
    // Servidor
    // ---------------------------------------------------
    async function pedirGuardadas(usuario) {
        try {
            const respuesta = await fetch('/api/preferencias', {
                cache: 'no-store',
                headers: { Accept: 'application/json' }
            });
            if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
            const datos = await respuesta.json();
            const filtros = (datos && datos.preferencias && datos.preferencias.filtros) || null;
            escribirLocal(usuario, filtros);
            return filtros;
        } catch (_) {
            return leerLocal(usuario); // sin conexión o servidor caído
        }
    }

    function estadoActual() {
        const estado = {};
        for (const id of permitidosDe(sesion)) {
            const casilla = document.getElementById(id);
            if (casilla) estado[id] = casilla.checked;
        }
        return estado;
    }

    async function guardar({ keepalive = false } = {}) {
        clearTimeout(temporizador);
        temporizador = null;
        if (!sesion || !listo || !pendiente) return;
        pendiente = false;

        const filtros = estadoActual();
        if (!Object.keys(filtros).length) return;
        escribirLocal(sesion, { ...(leerLocal(sesion) || {}), ...filtros });

        try {
            const respuesta = await fetch('/api/preferencias', {
                method: 'PUT',
                keepalive,
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify({ filtros })
            });
            if (!respuesta.ok) pendiente = true;
        } catch (_) {
            pendiente = true; // se reintenta con el siguiente cambio
        }
    }

    function programarGuardado() {
        pendiente = true;
        clearTimeout(temporizador);
        temporizador = setTimeout(() => guardar(), ESPERA_GUARDADO_MS);
    }

    // ---------------------------------------------------
    // Aplicar al panel
    // ---------------------------------------------------
    // guardadas = null  -> todo lo permitido queda activo
    function aplicar(permitidas, guardadas) {
        aplicando = true;
        try {
            for (const id of FILTROS) {
                const casilla = document.getElementById(id);
                if (!casilla) continue;

                let deseado;
                if (!permitidas.includes(id)) deseado = false;
                else if (guardadas && typeof guardadas[id] === 'boolean') deseado = guardadas[id];
                else deseado = true;

                if (id === 'chkMapaBase' && deseado && !navigator.onLine) deseado = false;

                if (casilla.checked !== deseado) {
                    casilla.checked = deseado;
                    casilla.dispatchEvent(new Event('change', { bubbles: true }));
                }
            }
        } finally {
            aplicando = false;
        }
    }

    async function alIniciarSesion(usuario) {
        sesion = usuario;
        listo = false;
        pendiente = false;
        clearTimeout(temporizador);

        const permitidas = permitidosDe(usuario);
        const guardadas = await pedirGuardadas(usuario);
        if (sesion !== usuario) return; 

        aplicar(permitidas, guardadas);
        listo = true;
    }

    // Cambios hechos por la persona en cualquier switch del panel de filtros
    // (también cuando el modo monitor los muestra en su recuadro flotante).
    document.addEventListener('change', evento => {
        const objetivo = evento.target;
        if (!objetivo || !FILTROS.includes(objetivo.id)) return;
        if (aplicando || !sesion || !listo) return;
        programarGuardado();
    });

    window.addEventListener('gps:sesion-lista', evento => {
        alIniciarSesion((evento && evento.detail) || window.usuarioActual);
    });

    window.addEventListener('gps:sesion-cerrada', () => {
        sesion = null;
        listo = false;
        pendiente = false;
        clearTimeout(temporizador);
    });

    // auth.js la espera antes de cerrar la sesión en el servidor: así un cambio
    // hecho justo antes de salir no se pierde (después de cerrar sesión el
    // servidor ya no aceptaría el guardado).
    window.antesDeCerrarSesion = () => guardar();

    // Si se cierra la pestaña con un cambio pendiente, se manda de todos modos.
    window.addEventListener('pagehide', () => { if (pendiente) guardar({ keepalive: true }); });

    document.addEventListener('DOMContentLoaded', () => {
        const botonRestablecer = document.getElementById('btnRestablecerFiltros');
        if (!botonRestablecer) return;
        botonRestablecer.addEventListener('click', () => {
            if (!sesion || !listo) return;
            aplicar(permitidosDe(sesion), null);
            programarGuardado();
        });
    });
})();
