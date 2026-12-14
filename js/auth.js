// =======================================================
// auth.js - Login, sesión y control de acceso por rol
// =======================================================
// Expone window.usuarioActual y dispara el evento 'gps:sesion-lista'
// cuando hay una sesión válida, para que el resto de los módulos
// (reportes.js, mapAeronaves.js, etc.) empiecen a pedir datos
// solo después de que el usuario inició sesión.
(function iniciarAutenticacion() {
    'use strict';

    window.usuarioActual = null;

    const NOMBRES_ROL = {
        admin: 'Administrador',
        reporteador: 'Reporteador',
        monitoreo: 'Monitoreo'
    };

    const elementos = {};
    const porId = id => document.getElementById(id);

    function obtenerElementos() {
        for (const id of [
            'modalLogin', 'formLogin', 'loginUsuario', 'loginPassword',
            'errorLogin', 'btnEntrarLogin',
            'barraSesion', 'nombreSesionActual', 'btnGestionUsuarios', 'btnCerrarSesion',
            'btnMenuSesion', 'menuSesion', 'inicialesSesion', 'menuSesionNombre', 'menuSesionRol',
            'panelUsuarios', 'btnCerrarPanelUsuarios', 'btnNuevoUsuario', 'listaUsuarios',
            'modalUsuario', 'formUsuario', 'tituloModalUsuario', 'usuarioIdEdicion',
            'usuarioNombreUsuario', 'usuarioNombreCompleto', 'usuarioRol', 'usuarioPassword',
            'etiquetaPasswordOpcional', 'campoUsuarioActivo', 'usuarioActivo', 'usuarioActivoTexto',
            'errorModalUsuario', 'btnCancelarModalUsuario', 'btnCerrarModalUsuario', 'btnGuardarUsuario'
        ]) elementos[id] = porId(id);
    }

    function escapar(valor) {
        return String(valor == null ? '' : valor).replace(/[&<>'"]/g, caracter => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
        })[caracter]);
    }

    function mostrarError(elemento, mensaje = '') {
        elemento.textContent = mensaje;
        elemento.hidden = !mensaje;
    }

    async function pedir(url, opciones = {}) {
        const respuesta = await fetch(url, {
            cache: 'no-store',
            headers: {
                Accept: 'application/json',
                ...(opciones.body ? { 'Content-Type': 'application/json' } : {}),
                ...(opciones.headers || {})
            },
            ...opciones
        });
        const datos = await respuesta.json().catch(() => ({}));
        if (!respuesta.ok) {
            const error = new Error(datos.error || `Error HTTP ${respuesta.status}`);
            error.datos = datos;
            throw error;
        }
        return datos;
    }

    // -------------------------------------------------------
    // Sesión: login / logout / verificación al cargar
    // -------------------------------------------------------

    function iniciales(nombre) {
        const partes = String(nombre || '').trim().split(/\s+/).filter(Boolean);
        if (!partes.length) return '?';
        if (partes.length === 1) return partes[0].slice(0, 2).toUpperCase();
        return (partes[0][0] + partes[partes.length - 1][0]).toUpperCase();
    }

    function cerrarMenuSesion() {
        if (!elementos.menuSesion) return;
        elementos.menuSesion.hidden = true;
        elementos.btnMenuSesion.setAttribute('aria-expanded', 'false');
    }

    function alternarMenuSesion() {
        if (!elementos.menuSesion) return;
        const abierto = elementos.menuSesion.hidden;
        elementos.menuSesion.hidden = !abierto;
        elementos.btnMenuSesion.setAttribute('aria-expanded', String(abierto));
    }

    function aplicarSesion(usuario) {
        window.usuarioActual = usuario;
        const nombreRol = NOMBRES_ROL[usuario.rol] || usuario.rol;

        elementos.modalLogin.hidden = true;
        elementos.barraSesion.hidden = false;
        cerrarMenuSesion();

        elementos.inicialesSesion.textContent = iniciales(usuario.nombre);
        elementos.nombreSesionActual.textContent = usuario.nombre;
        elementos.menuSesionNombre.textContent = usuario.nombre;
        elementos.menuSesionRol.textContent = nombreRol;
        elementos.btnMenuSesion.title = `${usuario.nombre} · ${nombreRol}`;

        // Marcamos el rol en el <body>: cualquier módulo o regla CSS puede
        // reaccionar al rol sin volver a consultar el servidor.
        document.body.dataset.rol = usuario.rol;

        // Este evento es el que despierta al resto de los módulos
        // (NOTAMs, aeronaves, reportes) en cuanto hay sesión, para que no
        // haga falta recargar la página después de entrar.
        window.dispatchEvent(new CustomEvent('gps:sesion-lista', { detail: usuario }));
    }

    function limpiarSesion() {
        const habiaSesion = Boolean(window.usuarioActual);
        window.usuarioActual = null;
        delete document.body.dataset.rol;

        cerrarMenuSesion();
        elementos.barraSesion.hidden = true;
        elementos.panelUsuarios.hidden = true;
        elementos.modalUsuario.hidden = true;
        elementos.modalLogin.hidden = false;
        elementos.formLogin.reset();
        mostrarError(elementos.errorLogin);
        elementos.loginUsuario.focus();

        // Avisamos para que cada capa borre los datos del usuario anterior.
        if (habiaSesion) window.dispatchEvent(new CustomEvent('gps:sesion-cerrada'));
    }

    async function verificarSesionExistente() {
        try {
            const datos = await pedir('/api/auth/yo');
            aplicarSesion(datos.usuario);
        } catch (_) {
            limpiarSesion();
        }
    }

    async function enviarLogin(evento) {
        evento.preventDefault();
        mostrarError(elementos.errorLogin);
        const usuario = elementos.loginUsuario.value.trim();
        const password = elementos.loginPassword.value;
        if (!usuario || !password) {
            mostrarError(elementos.errorLogin, 'Ingresa usuario y contraseña');
            return;
        }
        elementos.btnEntrarLogin.disabled = true;
        try {
            const datos = await pedir('/api/auth/login', {
                method: 'POST',
                body: JSON.stringify({ usuario, password })
            });
            aplicarSesion(datos.usuario);
        } catch (error) {
            mostrarError(elementos.errorLogin, error.message);
        } finally {
            elementos.btnEntrarLogin.disabled = false;
        }
    }

    async function cerrarSesion() {
        // Ganchos que necesitan al servidor con la sesión aún abierta
        // (p. ej. guardar los filtros del mapa pendientes de enviar).
        try {
            if (typeof window.antesDeCerrarSesion === 'function') await window.antesDeCerrarSesion();
        } catch (_) { /* nunca debe impedir cerrar sesión */ }
        try {
            await pedir('/api/auth/logout', { method: 'POST', body: '{}' });
        } catch (_) {
            // Si falla la petición igual limpiamos la sesión visualmente.
        }
        limpiarSesion();
    }

    // -------------------------------------------------------
    // Gestión de usuarios (solo visible/usable para admin)
    // -------------------------------------------------------

    async function cargarUsuarios() {
        elementos.listaUsuarios.replaceChildren();
        try {
            const datos = await pedir('/api/usuarios');
            renderizarUsuarios(datos.usuarios || []);
        } catch (error) {
            const aviso = document.createElement('p');
            aviso.className = 'reporte-error';
            aviso.textContent = error.message;
            elementos.listaUsuarios.appendChild(aviso);
        }
    }

    function renderizarUsuarios(usuarios) {
        elementos.listaUsuarios.replaceChildren();
        if (!usuarios.length) {
            const vacio = document.createElement('div');
            vacio.className = 'reporte-lista-vacia';
            vacio.textContent = 'No hay usuarios registrados.';
            elementos.listaUsuarios.appendChild(vacio);
            return;
        }
        for (const usuario of usuarios) {
            const item = document.createElement('article');
            item.className = 'reporte-item';
            item.innerHTML = `
                <div class="reporte-item-superior">
                    <strong>${escapar(usuario.nombre)}</strong>
                    <span class="reporte-estado">${escapar(NOMBRES_ROL[usuario.rol] || usuario.rol)}</span>
                </div>
                <p class="reporte-item-meta">@${escapar(usuario.usuario)}${usuario.activo ? '' : ' · <b>Inactivo</b>'}</p>
                <div class="reporte-acciones">
                    <button class="reporte-boton reporte-boton-secundario" type="button" data-accion="editar">Editar</button>
                    <button class="reporte-boton reporte-boton-peligro" type="button" data-accion="eliminar">Eliminar</button>
                </div>
            `;
            item.querySelector('[data-accion="editar"]').addEventListener('click', () => abrirModalUsuario(usuario));
            item.querySelector('[data-accion="eliminar"]').addEventListener('click', () => eliminarUsuario(usuario));
            elementos.listaUsuarios.appendChild(item);
        }
    }

    function abrirModalUsuario(usuario = null) {
        mostrarError(elementos.errorModalUsuario);
        elementos.formUsuario.reset();
        elementos.usuarioIdEdicion.value = usuario ? usuario.id : '';
        elementos.tituloModalUsuario.textContent = usuario ? 'Editar usuario' : 'Nuevo usuario';
        elementos.usuarioNombreUsuario.value = usuario ? usuario.usuario : '';
        elementos.usuarioNombreUsuario.disabled = Boolean(usuario); // el login no se puede cambiar
        elementos.usuarioNombreCompleto.value = usuario ? usuario.nombre : '';
        elementos.usuarioRol.value = usuario ? usuario.rol : 'reporteador';
        elementos.usuarioPassword.required = !usuario;
        elementos.etiquetaPasswordOpcional.textContent = usuario ? '(dejar en blanco para no cambiarla)' : '';
        elementos.campoUsuarioActivo.hidden = !usuario;
        elementos.usuarioActivo.checked = usuario ? usuario.activo !== false : true;
        actualizarEstadoCuentaTexto(false);
        mostrarError(elementos.errorModalUsuario);
        elementos.modalUsuario.hidden = false;
    }

    // Refleja en el modal si la cuenta quedará activa o inactiva según el
    // switch, con una animación corta al cambiar.
    function actualizarEstadoCuentaTexto(animar = true) {
        const activa = elementos.usuarioActivo.checked;
        const span = elementos.usuarioActivoTexto;
        span.textContent = activa ? 'activa' : 'inactiva';
        span.classList.toggle('estado-cuenta-activa', activa);
        span.classList.toggle('estado-cuenta-inactiva', !activa);
        if (animar) {
            span.classList.remove('cambiando');
            void span.offsetWidth; // reinicia la animación aunque se repita el estado
            span.classList.add('cambiando');
        }
    }

    function cerrarModalUsuario() {
        elementos.modalUsuario.hidden = true;
    }

    async function guardarUsuario(evento) {
        evento.preventDefault();
        mostrarError(elementos.errorModalUsuario);
        const id = elementos.usuarioIdEdicion.value;
        const cuerpo = {
            usuario: elementos.usuarioNombreUsuario.value.trim(),
            nombre: elementos.usuarioNombreCompleto.value.trim(),
            rol: elementos.usuarioRol.value,
            password: elementos.usuarioPassword.value
        };
        elementos.btnGuardarUsuario.disabled = true;
        try {
            if (id) {
                delete cuerpo.usuario; // el login no se edita
                if (!cuerpo.password) delete cuerpo.password;
                cuerpo.activo = elementos.usuarioActivo.checked;
                await pedir(`/api/usuarios/${encodeURIComponent(id)}`, {
                    method: 'PUT',
                    body: JSON.stringify(cuerpo)
                });
            } else {
                await pedir('/api/usuarios', { method: 'POST', body: JSON.stringify(cuerpo) });
            }
            cerrarModalUsuario();
            cargarUsuarios();
        } catch (error) {
            mostrarError(elementos.errorModalUsuario, error.message);
        } finally {
            elementos.btnGuardarUsuario.disabled = false;
        }
    }

    async function eliminarUsuario(usuario) {
        if (!window.confirm(`¿Eliminar al usuario ${usuario.nombre}? Esta acción no se puede deshacer.`)) return;
        try {
            await pedir(`/api/usuarios/${encodeURIComponent(usuario.id)}`, { method: 'DELETE' });
            cargarUsuarios();
        } catch (error) {
            window.alert(error.message);
        }
    }

    function abrirPanelUsuarios() {
        elementos.panelUsuarios.hidden = false;
        cargarUsuarios();
    }

    function conectarEventos() {
        elementos.formLogin.addEventListener('submit', enviarLogin);

        elementos.btnMenuSesion.addEventListener('click', evento => {
            evento.stopPropagation();
            alternarMenuSesion();
        });

        // Un clic fuera o Escape cierran el menú de sesión.
        document.addEventListener('click', evento => {
            if (!elementos.barraSesion.contains(evento.target)) cerrarMenuSesion();
        });
        document.addEventListener('keydown', evento => {
            if (evento.key === 'Escape') cerrarMenuSesion();
        });

        elementos.btnCerrarSesion.addEventListener('click', () => { cerrarMenuSesion(); cerrarSesion(); });
        elementos.btnGestionUsuarios.addEventListener('click', () => { cerrarMenuSesion(); abrirPanelUsuarios(); });
        elementos.btnCerrarPanelUsuarios.addEventListener('click', () => { elementos.panelUsuarios.hidden = true; });
        elementos.btnNuevoUsuario.addEventListener('click', () => abrirModalUsuario(null));
        elementos.btnCerrarModalUsuario.addEventListener('click', cerrarModalUsuario);
        elementos.btnCancelarModalUsuario.addEventListener('click', cerrarModalUsuario);
        elementos.formUsuario.addEventListener('submit', guardarUsuario);
        elementos.usuarioActivo.addEventListener('change', () => actualizarEstadoCuentaTexto(true));
    }

    document.addEventListener('DOMContentLoaded', () => {
        obtenerElementos();
        conectarEventos();
        verificarSesionExistente();
    });
})();