// =======================================================
// exportarDatos.js - Exportar reportes y NOTAMs a CSV
// =======================================================
// Panel (menú de la sesión > "Exportar datos (CSV)") donde se elige qué
// exportar (Reportes o NOTAMs) y el periodo (día, semana, mes, 6 meses). Al
// elegir se despliega la información en una tabla de vista previa y, de ahí,
// se descarga el CSV completo.
//
// El servidor (rutas/rutas.js > /api/exportar/*) exige un permiso por tipo:
//   exportar_reportes  y  exportar_notams  (el admin siempre puede).
// Los periodos, columnas y el formato del CSV viven en
// exportacion/exportador.js.
(() => {
    'use strict';

    const TIPOS = {
        reportes: { permiso: 'exportar_reportes', singular: 'reporte', plural: 'reportes' },
        notams: { permiso: 'exportar_notams', singular: 'NOTAM', plural: 'NOTAMs' }
    };

    const el = {};
    let permitidos = [];      // tipos que esta persona puede exportar
    let tipo = null;          // 'reportes' | 'notams'
    let periodo = 'dia';
    let peticion = 0;         // descarta respuestas viejas si se cambia rápido de opción
    let hayDatos = false;

    function permitidosDe(sesion) {
        if (!sesion) return [];
        const permisos = (sesion.configuracion && sesion.configuracion.permisos) || [];
        const todo = sesion.rol === 'admin' || permisos.includes('todo');
        return Object.keys(TIPOS).filter(t => todo || permisos.includes(TIPOS[t].permiso));
    }

    function construirUrl(csv) {
        const p = new URLSearchParams({ periodo });
        if (tipo === 'reportes' && el.estado.value) p.set('estado', el.estado.value);
        if (tipo === 'notams') p.set('criterio', el.criterio.value);
        if (csv) p.set('formato', 'csv');
        return `/api/exportar/${tipo}?${p}`;
    }

    function mostrarError(mensaje) {
        el.error.textContent = mensaje || '';
        el.error.hidden = !mensaje;
    }

    function limpiarTabla() {
        el.cabecera.textContent = '';
        el.cuerpo.textContent = '';
        el.nota.hidden = true;
    }

    function pintar(datos) {
        limpiarTabla();
        const nombres = TIPOS[tipo];
        const total = datos.total || 0;
        hayDatos = total > 0;
        el.descargar.disabled = !hayDatos;

        const texto = `${total} ${total === 1 ? nombres.singular : nombres.plural}`;
        const extra = datos.criterioEtiqueta ? ` (${datos.criterioEtiqueta.toLowerCase()})` : '';
        el.resumen.textContent = `${datos.periodo.etiqueta}: ${texto}${extra} · del ${datos.periodo.desdeTexto} al ${datos.periodo.hastaTexto} (hora de la Ciudad de México)`;

        const vista = datos.vista || { titulos: [], filas: [] };
        const filaTitulos = document.createElement('tr');
        vista.titulos.forEach(titulo => {
            const th = document.createElement('th');
            th.textContent = titulo;
            filaTitulos.appendChild(th);
        });
        el.cabecera.appendChild(filaTitulos);

        if (!vista.filas.length) {
            const fila = document.createElement('tr');
            const td = document.createElement('td');
            td.className = 'exd-vacio';
            td.colSpan = Math.max(vista.titulos.length, 1);
            td.textContent = `No hay ${nombres.plural} en este periodo.`;
            fila.appendChild(td);
            el.cuerpo.appendChild(fila);
            return;
        }

        vista.filas.forEach(valores => {
            const fila = document.createElement('tr');
            valores.forEach(valor => {
                const td = document.createElement('td');
                td.textContent = valor;
                fila.appendChild(td);
            });
            el.cuerpo.appendChild(fila);
        });

        if (vista.truncada) {
            el.nota.textContent = `Se muestran las primeras ${vista.filas.length} filas. El CSV incluye los ${total} ${nombres.plural}, con más columnas que esta vista.`;
        } else {
            el.nota.textContent = 'El CSV incluye más columnas que esta vista (coordenadas, observaciones completas, fechas, etc.).';
        }
        el.nota.hidden = false;
    }

    async function cargar() {
        if (!tipo) return;
        const mia = ++peticion;
        mostrarError('');
        hayDatos = false;
        el.descargar.disabled = true;
        limpiarTabla();
        el.resumen.textContent = 'Cargando…';

        try {
            const respuesta = await fetch(construirUrl(false), {
                cache: 'no-store',
                headers: { Accept: 'application/json' }
            });
            const datos = await respuesta.json().catch(() => ({}));
            if (mia !== peticion) return;
            if (!respuesta.ok || !datos.ok) throw new Error(datos.error || `Error HTTP ${respuesta.status}`);
            pintar(datos);
        } catch (error) {
            if (mia !== peticion) return;
            el.resumen.textContent = '';
            mostrarError(error.message);
        }
    }

    function nombreDeContentDisposition(respuesta) {
        const cabecera = respuesta.headers.get('Content-Disposition') || '';
        const coincidencia = cabecera.match(/filename="?([^";]+)"?/i);
        return coincidencia ? coincidencia[1] : `${tipo}_${periodo}.csv`;
    }

    async function descargar() {
        if (!tipo || !hayDatos) return;
        mostrarError('');
        el.descargar.disabled = true;
        try {
            const respuesta = await fetch(construirUrl(true), { cache: 'no-store' });
            if (!respuesta.ok) {
                const datos = await respuesta.json().catch(() => ({}));
                throw new Error(datos.error || `Error HTTP ${respuesta.status}`);
            }
            const blob = await respuesta.blob();
            const enlace = document.createElement('a');
            enlace.href = URL.createObjectURL(blob);
            enlace.download = nombreDeContentDisposition(respuesta);
            document.body.appendChild(enlace);
            enlace.click();
            enlace.remove();
            setTimeout(() => URL.revokeObjectURL(enlace.href), 1000);
        } catch (error) {
            mostrarError(error.message);
        } finally {
            el.descargar.disabled = !hayDatos;
        }
    }

    function elegirTipo(nuevo) {
        if (!permitidos.includes(nuevo)) return;
        tipo = nuevo;
        el.tabReportes.setAttribute('aria-selected', String(tipo === 'reportes'));
        el.tabNotams.setAttribute('aria-selected', String(tipo === 'notams'));
        el.filtroReportes.hidden = tipo !== 'reportes';
        el.filtroNotams.hidden = tipo !== 'notams';
        cargar();
    }

    function elegirPeriodo(nuevo) {
        periodo = nuevo;
        el.panel.querySelectorAll('.exd-periodo').forEach(boton => {
            boton.setAttribute('aria-pressed', String(boton.dataset.periodo === periodo));
        });
        cargar();
    }

    function abrir() {
        const menu = document.getElementById('menuSesion');
        if (menu) menu.hidden = true;
        if (!permitidos.length) return;
        el.panel.hidden = false;
        elegirTipo(permitidos.includes(tipo) ? tipo : permitidos[0]);
    }

    function cerrar() {
        el.panel.hidden = true;
        peticion += 1; // ignora cualquier respuesta que siga en camino
    }

    function aplicarPermisos(sesion) {
        permitidos = permitidosDe(sesion);
        el.abrir.hidden = permitidos.length === 0;
        el.tabReportes.hidden = !permitidos.includes('reportes');
        el.tabNotams.hidden = !permitidos.includes('notams');
        // Con un solo tipo disponible no hace falta mostrar las pestañas.
        el.tabReportes.parentElement.hidden = permitidos.length < 2;
        if (!permitidos.includes(tipo)) tipo = null;
    }

    function iniciar() {
        const ids = {
            panel: 'panelExportar', abrir: 'btnExportarDatos', cerrar: 'btnCerrarPanelExportar',
            tabReportes: 'exdTabReportes', tabNotams: 'exdTabNotams',
            filtroReportes: 'exdFiltroReportes', filtroNotams: 'exdFiltroNotams',
            estado: 'exdEstado', criterio: 'exdCriterio',
            resumen: 'exdResumen', error: 'exdError', cabecera: 'exdCabecera', cuerpo: 'exdCuerpo',
            nota: 'exdNota', descargar: 'btnExdDescargar'
        };
        for (const [clave, id] of Object.entries(ids)) el[clave] = document.getElementById(id);
        if (Object.values(el).some(nodo => !nodo)) return;

        el.abrir.addEventListener('click', abrir);
        el.cerrar.addEventListener('click', cerrar);
        el.descargar.addEventListener('click', descargar);
        el.tabReportes.addEventListener('click', () => elegirTipo('reportes'));
        el.tabNotams.addEventListener('click', () => elegirTipo('notams'));
        el.panel.querySelectorAll('.exd-periodo').forEach(boton => {
            boton.addEventListener('click', () => elegirPeriodo(boton.dataset.periodo));
        });
        el.estado.addEventListener('change', cargar);
        el.criterio.addEventListener('change', cargar);

        window.addEventListener('gps:sesion-lista', evento => aplicarPermisos(evento.detail));
        window.addEventListener('gps:sesion-cerrada', () => {
            permitidos = [];
            tipo = null;
            el.abrir.hidden = true;
            cerrar();
        });
        if (window.usuarioActual) aplicarPermisos(window.usuarioActual);
    }

    document.addEventListener('DOMContentLoaded', iniciar);
})();
