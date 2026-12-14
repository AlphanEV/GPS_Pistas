(() => {
    'use strict';

    // Panel de bitácora: quién entra a la web y quién crea, programa o atiende
    // reportes. Solo lectura; el servidor exige el permiso "ver_bitacora".
    const ETIQUETAS = {
        ACCESO: ['Acceso', 'bit-acceso'],
        LOGIN: ['Inicio de sesión', 'bit-login'],
        LOGIN_FALLIDO: ['Intento fallido', 'bit-fallido'],
        LOGOUT: ['Cierre de sesión', 'bit-logout'],
        REPORTE_CREADO: ['Reporte creado', 'bit-creado'],
        REPORTE_PROGRAMADO: ['Reporte programado', 'bit-programado'],
        REPORTE_ATENDIDO: ['Reporte atendido', 'bit-atendido'],
        REPORTE_OCULTADO: ['Pin ocultado', 'bit-ocultado']
    };
    const GRUPOS = {
        accesos: 'ACCESO,LOGIN,LOGIN_FALLIDO,LOGOUT',
        reportes: 'REPORTE_CREADO,REPORTE_PROGRAMADO,REPORTE_ATENDIDO,REPORTE_OCULTADO'
    };
    const POR_PAGINA = 100;

    const el = {};
    let pagina = 1;
    let total = 0;
    let ultimosEventos = [];

    function tienePermiso(sesion) {
        const permisos = (sesion && sesion.configuracion && sesion.configuracion.permisos) || [];
        return Boolean(sesion) && (sesion.rol === 'admin' || permisos.includes('todo') || permisos.includes('ver_bitacora'));
    }

    function formatearFecha(valor) {
        const fecha = new Date(valor);
        if (Number.isNaN(fecha.getTime())) return '';
        return fecha.toLocaleString('es-MX', {
            timeZone: 'America/Mexico_City',
            day: '2-digit', month: '2-digit', year: 'numeric',
            hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
        });
    }

    function celda(fila, texto, clase) {
        const td = document.createElement('td');
        td.textContent = texto || '';
        if (clase) td.className = clase;
        fila.appendChild(td);
        return td;
    }

    function parametros() {
        const p = new URLSearchParams();
        const grupo = el.tipo.value;
        if (GRUPOS[grupo]) p.set('tipo', GRUPOS[grupo]);
        else if (grupo) p.set('tipo', grupo);
        if (el.usuario.value.trim()) p.set('usuario', el.usuario.value.trim());
        if (el.folio.value.trim()) p.set('folio', el.folio.value.trim());
        if (el.desde.value) p.set('desde', el.desde.value);
        if (el.hasta.value) p.set('hasta', el.hasta.value);
        p.set('limite', POR_PAGINA);
        p.set('pagina', pagina);
        return p;
    }

    function pintar() {
        el.cuerpo.textContent = '';
        if (!ultimosEventos.length) {
            const fila = document.createElement('tr');
            const td = celda(fila, 'Sin eventos con estos filtros', 'bit-vacio');
            td.colSpan = 5;
            el.cuerpo.appendChild(fila);
        }
        ultimosEventos.forEach(e => {
            const fila = document.createElement('tr');
            celda(fila, formatearFecha(e.fecha), 'bit-fecha');
            const [texto, clase] = ETIQUETAS[e.tipo] || [e.tipo, ''];
            const tdTipo = document.createElement('td');
            const chip = document.createElement('span');
            chip.className = `bit-chip ${clase}`;
            chip.textContent = texto;
            tdTipo.appendChild(chip);
            fila.appendChild(tdTipo);
            const quien = e.nombre && e.nombre !== e.usuario ? `${e.nombre} (${e.usuario})` : (e.usuario || '—');
            celda(fila, e.rol ? `${quien} · ${e.rol}` : quien);
            celda(fila, [e.folio, e.detalle].filter(Boolean).join(' — '));
            celda(fila, e.ip, 'bit-ip').title = e.dispositivo || '';
            el.cuerpo.appendChild(fila);
        });
        const paginas = Math.max(Math.ceil(total / POR_PAGINA), 1);
        el.resumen.textContent = `${total} evento${total === 1 ? '' : 's'} · página ${pagina} de ${paginas}`;
        el.anterior.disabled = pagina <= 1;
        el.siguiente.disabled = pagina >= paginas;
    }

    async function cargar() {
        el.error.hidden = true;
        el.resumen.textContent = 'Cargando…';
        try {
            const respuesta = await fetch(`/api/bitacora?${parametros()}`, {
                cache: 'no-store',
                headers: { Accept: 'application/json' }
            });
            const datos = await respuesta.json().catch(() => ({}));
            if (!respuesta.ok) throw new Error(datos.error || `Error HTTP ${respuesta.status}`);
            ultimosEventos = datos.eventos || [];
            total = datos.total || 0;
            pintar();
        } catch (error) {
            el.resumen.textContent = '';
            el.error.textContent = error.message;
            el.error.hidden = false;
        }
    }

    function csv(valor) {
        return `"${String(valor ?? '').replace(/"/g, '""')}"`;
    }

    function descargarCsv() {
        const filas = [['Fecha', 'Evento', 'Usuario', 'Nombre', 'Rol', 'Folio', 'Detalle', 'IP']];
        ultimosEventos.forEach(e => filas.push([
            formatearFecha(e.fecha), (ETIQUETAS[e.tipo] || [e.tipo])[0],
            e.usuario, e.nombre, e.rol, e.folio, e.detalle, e.ip
        ]));
        const contenido = '﻿' + filas.map(f => f.map(csv).join(',')).join('\r\n');
        const enlace = document.createElement('a');
        enlace.href = URL.createObjectURL(new Blob([contenido], { type: 'text/csv;charset=utf-8' }));
        enlace.download = `bitacora_${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(enlace);
        enlace.click();
        enlace.remove();
        setTimeout(() => URL.revokeObjectURL(enlace.href), 1000);
    }

    function abrir() {
        const menu = document.getElementById('menuSesion');
        if (menu) menu.hidden = true;
        el.panel.hidden = false;
        pagina = 1;
        cargar();
    }

    function iniciar() {
        ['panelBitacora', 'btnVerBitacora', 'btnCerrarPanelBitacora', 'bitTipo', 'bitUsuario', 'bitFolio',
            'bitDesde', 'bitHasta', 'btnBitBuscar', 'btnBitLimpiar', 'btnBitCsv', 'bitCuerpo', 'bitResumen',
            'bitError', 'btnBitAnterior', 'btnBitSiguiente'].forEach(id => { el[id] = document.getElementById(id); });
        if (!el.panelBitacora || !el.btnVerBitacora) return;
        Object.assign(el, {
            panel: el.panelBitacora, tipo: el.bitTipo, usuario: el.bitUsuario, folio: el.bitFolio,
            desde: el.bitDesde, hasta: el.bitHasta, cuerpo: el.bitCuerpo, resumen: el.bitResumen,
            error: el.bitError, anterior: el.btnBitAnterior, siguiente: el.btnBitSiguiente
        });

        el.btnVerBitacora.addEventListener('click', abrir);
        el.btnCerrarPanelBitacora.addEventListener('click', () => { el.panel.hidden = true; });
        el.btnBitBuscar.addEventListener('click', () => { pagina = 1; cargar(); });
        el.btnBitLimpiar.addEventListener('click', () => {
            [el.tipo, el.usuario, el.folio, el.desde, el.hasta].forEach(c => { c.value = ''; });
            pagina = 1;
            cargar();
        });
        el.btnBitCsv.addEventListener('click', descargarCsv);
        el.anterior.addEventListener('click', () => { pagina -= 1; cargar(); });
        el.siguiente.addEventListener('click', () => { pagina += 1; cargar(); });
        [el.usuario, el.folio].forEach(c => c.addEventListener('keydown', e => {
            if (e.key === 'Enter') { pagina = 1; cargar(); }
        }));

        window.addEventListener('gps:sesion-lista', e => { el.btnVerBitacora.hidden = !tienePermiso(e.detail); });
        window.addEventListener('gps:sesion-cerrada', () => {
            el.btnVerBitacora.hidden = true;
            el.panel.hidden = true;
        });
    }

    document.addEventListener('DOMContentLoaded', iniciar);
})();
