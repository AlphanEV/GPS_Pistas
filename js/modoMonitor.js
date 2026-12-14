// =======================================================
// modoMonitor.js - Mapa limpio para monitorear
// =======================================================
// Con un solo clic en "Monitor" se oculta toda la interfaz (buscador, sesión,
// botones flotantes, simbología, paneles...) y queda únicamente el mapa
// funcionando, con un recuadro flotante de filtros encima.
//
//  - El mapa sigue vivo: aeronaves, NOTAMs, usuarios conectados, reportes,
//    clima y flechas de pista se siguen actualizando; los pines y ventanas
//    del mapa siguen siendo tocables.
//  - El mapa deja de seguirte: no se centra ni se mueve con tu GPS.
//  - Los switches de filtros son los MISMOS del panel de filtros (el bloque
//    #listaFiltrosMapa se mueve al recuadro y regresa al salir), así que
//    cada cambio sigue guardándose en tu cuenta (preferenciasFiltros.js).
//  - Salir: botón "Salir" del recuadro o tecla Esc.
//  - Recargar la página dentro del mismo navegador conserva el modo; cerrar
//    sesión o cerrar el navegador lo desactiva.
(() => {
    'use strict';

    const CLAVE_SESION = 'gpsPistasModoMonitor';

    let activo = false;
    let lista = null;       // #listaFiltrosMapa
    let origen = null;      // contenedor original de la lista (cuerpo del offcanvas)
    let hermano = null;     // elemento que va justo después de la lista en su lugar original

    const porId = id => document.getElementById(id);

    function leerMarca() {
        try { return sessionStorage.getItem(CLAVE_SESION); } catch (_) { return null; }
    }

    function escribirMarca(valor) {
        try {
            if (valor) sessionStorage.setItem(CLAVE_SESION, valor);
            else sessionStorage.removeItem(CLAVE_SESION);
        } catch (_) { /* sin almacenamiento: el modo simplemente no sobrevive a recargar */ }
    }

    // Cierra lo que pudiera quedar encima del mapa antes de limpiar la pantalla.
    function cerrarSuperposiciones() {
        const bs = window.bootstrap;
        if (bs) {
            const panel = porId('filterPanel');
            const instancia = panel && bs.Offcanvas.getInstance(panel);
            if (instancia) instancia.hide();
            ['modalNotamsSinUbicacion', 'modalClimaMMMX'].forEach(id => {
                const modal = porId(id);
                const m = modal && bs.Modal.getInstance(modal);
                if (m) m.hide();
            });
        }
        if (window.map && typeof window.map.closePopup === 'function') window.map.closePopup();
    }

    function mostrarTodoElMapa() {
        if (!window.map || !window.bordeMapa) return;
        window.map.fitBounds(window.bordeMapa, { animate: true, padding: [8, 8] });
    }

    function plegar(plegado) {
        const dock = porId('dockMonitor');
        if (!dock) return;
        dock.classList.toggle('plegado', plegado);
        const boton = porId('btnDockMonitorPlegar');
        if (boton) boton.setAttribute('aria-expanded', String(!plegado));
    }

    // opciones.restaurar: se reactiva tras recargar la página (el mapa arranca
    // en su vista por defecto, así que se muestra completo).
    function activar(opciones = {}) {
        if (activo) return;
        const dock = porId('dockMonitor');
        const cuerpo = porId('dockMonitorCuerpo');
        lista = porId('listaFiltrosMapa');
        if (!dock || !cuerpo || !lista) return;

        activo = true;
        window.modoMonitorActivo = true;

        cerrarSuperposiciones();

        origen = lista.parentNode;
        hermano = lista.nextElementSibling;
        cuerpo.appendChild(lista);

        document.body.classList.add('modo-monitor');
        dock.hidden = false;
        plegar(false);

        const estabaSiguiendo = typeof window.detenerSeguimientoUsuario === 'function'
            ? window.detenerSeguimientoUsuario()
            : false;
        if (estabaSiguiendo || opciones.restaurar) mostrarTodoElMapa();

        if (window.usuarioActual) escribirMarca(String(window.usuarioActual.id));
        window.dispatchEvent(new CustomEvent('gps:modo-monitor', { detail: { activo: true } }));
    }

    function salir() {
        if (!activo) return;
        activo = false;
        window.modoMonitorActivo = false;

        // Los filtros regresan a su panel de siempre.
        if (lista && origen) origen.insertBefore(lista, hermano && hermano.parentNode === origen ? hermano : null);

        document.body.classList.remove('modo-monitor');
        const dock = porId('dockMonitor');
        if (dock) dock.hidden = true;

        escribirMarca(null);
        window.dispatchEvent(new CustomEvent('gps:modo-monitor', { detail: { activo: false } }));
    }

    document.addEventListener('DOMContentLoaded', () => {
        const entrar = porId('btnModoMonitor');
        if (entrar) entrar.addEventListener('click', () => activar());

        const salirBtn = porId('btnSalirModoMonitor');
        if (salirBtn) salirBtn.addEventListener('click', salir);

        const plegarBtn = porId('btnDockMonitorPlegar');
        if (plegarBtn) {
            plegarBtn.addEventListener('click', () => {
                const dock = porId('dockMonitor');
                plegar(!(dock && dock.classList.contains('plegado')));
            });
        }
    });

    document.addEventListener('keydown', evento => {
        if (evento.key !== 'Escape' || !activo) return;
        const tag = evento.target && evento.target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        salir();
    });

    // Tras recargar: si esta misma persona tenía el modo activo, se reactiva.
    window.addEventListener('gps:sesion-lista', evento => {
        const usuario = (evento && evento.detail) || window.usuarioActual;
        const marca = leerMarca();
        if (usuario && marca && marca === String(usuario.id)) activar({ restaurar: true });
        else if (marca) escribirMarca(null); // la marca era de otra persona
    });

    // Al cerrar sesión se vuelve a la interfaz normal para el siguiente usuario.
    window.addEventListener('gps:sesion-cerrada', salir);

    window.modoMonitor = {
        activar: () => activar(),
        salir,
        get activo() { return activo; }
    };
})();
