'use strict';

(() => {
    let rolesLocales = [];
    let editandoClave = null;

    const elementos = {
        btnGestionRoles: document.getElementById('btnGestionRoles'),
        panelRoles: document.getElementById('panelRoles'),
        btnCerrarPanelRoles: document.getElementById('btnCerrarPanelRoles'),
        btnNuevoRol: document.getElementById('btnNuevoRol'),
        listaRoles: document.getElementById('listaRoles'),
        
        modalRol: document.getElementById('modalRol'),
        formRol: document.getElementById('formRol'),
        rolClave: document.getElementById('rolClave'),
        rolNombre: document.getElementById('rolNombre'),
        tituloModalRol: document.getElementById('tituloModalRol'),
        btnCerrarModalRol: document.getElementById('btnCerrarModalRol'),
        btnCancelarModalRol: document.getElementById('btnCancelarModalRol'),
        btnGuardarRol: document.getElementById('btnGuardarRol'),
        errorModalRol: document.getElementById('errorModalRol'),
        
        usuarioRolSelect: document.getElementById('usuarioRol')
    };

    function mostrarError(mensaje) {
        elementos.errorModalRol.textContent = mensaje;
        elementos.errorModalRol.hidden = !mensaje;
    }

    async function pedir(ruta, opciones = {}) {
        const respuesta = await fetch(ruta, {
            ...opciones,
            headers: {
                'Accept': 'application/json',
                ...(opciones.body ? { 'Content-Type': 'application/json' } : {})
            }
        });
        const datos = await respuesta.json().catch(() => ({}));
        if (!respuesta.ok) throw new Error(datos.error || 'Error de red');
        return datos;
    }

    async function cargarRoles() {
        try {
            const datos = await pedir('/api/roles');
            rolesLocales = datos.roles || [];
            dibujarListaRoles();
            actualizarSelectDeUsuarios();
        } catch (error) {
            console.error('No se pudieron cargar los roles:', error);
        }
    }

    function actualizarSelectDeUsuarios() {
        if (!elementos.usuarioRolSelect) return;
        const valorActual = elementos.usuarioRolSelect.value;
        elementos.usuarioRolSelect.innerHTML = '';
        
        rolesLocales.forEach(rol => {
            const op = document.createElement('option');
            op.value = rol.clave;
            op.textContent = rol.nombre;
            elementos.usuarioRolSelect.appendChild(op);
        });
        
        if (rolesLocales.some(r => r.clave === valorActual)) {
            elementos.usuarioRolSelect.value = valorActual;
        }
    }

    function dibujarListaRoles() {
        elementos.listaRoles.innerHTML = '';
        if (rolesLocales.length === 0) {
            elementos.listaRoles.innerHTML = '<p class="text-muted p-3">No hay roles registrados.</p>';
            return;
        }

        rolesLocales.forEach(rol => {
            const item = document.createElement('article');
            item.className = 'reporte-item d-flex justify-content-between align-items-center p-3 border-bottom';
            const badges = rol.protegido ? '<span class="badge bg-danger ms-2">Sistema</span>' : '';
            
            item.innerHTML = `
                <div>
                    <strong>${rol.nombre}</strong> ${badges}
                    <div class="text-muted small">Clave: ${rol.clave}</div>
                </div>
                <div class="d-flex gap-2">
                    <button class="btn btn-sm btn-outline-primary btn-editar">Editar</button>
                    ${!rol.protegido ? `<button class="btn btn-sm btn-outline-danger btn-borrar">Borrar</button>` : ''}
                </div>
            `;

            item.querySelector('.btn-editar').addEventListener('click', () => abrirModalEdicion(rol));
            if (!rol.protegido) {
                item.querySelector('.btn-borrar').addEventListener('click', () => confirmarBorrado(rol.clave));
            }

            elementos.listaRoles.appendChild(item);
        });
    }

    function leerConfiguracionCheckboxes() {
        const configuracion = { botones: [], filtros: [], permisos: [] };
        const checkboxes = elementos.formRol.querySelectorAll('.config-check');
        
        checkboxes.forEach(chk => {
            if (chk.checked) {
                const grupo = chk.dataset.grupo;
                configuracion[grupo].push(chk.value);
            }
        });
        return configuracion;
    }

    function llenarCheckboxesConfiguracion(configuracion) {
        elementos.formRol.querySelectorAll('.config-check').forEach(chk => chk.checked = false);
        if (!configuracion) return;

        ['botones', 'filtros', 'permisos'].forEach(grupo => {
            if (Array.isArray(configuracion[grupo])) {
                configuracion[grupo].forEach(valor => {
                    const chk = elementos.formRol.querySelector(`.config-check[data-grupo="${grupo}"][value="${valor}"]`);
                    if (chk) chk.checked = true;
                });
            }
        });
    }

    function abrirModalNuevo() {
        editandoClave = null;
        elementos.formRol.reset();
        elementos.rolClave.readOnly = false;
        elementos.tituloModalRol.textContent = 'Nuevo Rol';
        mostrarError('');
        elementos.modalRol.hidden = false;
    }

    function abrirModalEdicion(rol) {
        editandoClave = rol.clave;
        elementos.formRol.reset();
        elementos.rolClave.value = rol.clave;
        elementos.rolClave.readOnly = true;
        elementos.rolNombre.value = rol.nombre;
        
        llenarCheckboxesConfiguracion(rol.configuracion);
        
        elementos.tituloModalRol.textContent = 'Editar Rol';
        mostrarError('');
        elementos.modalRol.hidden = false;
    }

    function cerrarModal() {
        elementos.modalRol.hidden = true;
    }

    async function guardarRol(evento) {
        evento.preventDefault();
        mostrarError('');
        
        const clave = elementos.rolClave.value.trim();
        const nombre = elementos.rolNombre.value.trim();
        const configuracion = leerConfiguracionCheckboxes();

        if (!clave || !nombre) return mostrarError('Clave y Nombre son obligatorios');

        elementos.btnGuardarRol.disabled = true;
        try {
            const payload = { clave, nombre, configuracion };
            const ruta = editandoClave ? `/api/roles/${editandoClave}` : '/api/roles';
            const metodo = editandoClave ? 'PUT' : 'POST';

            await pedir(ruta, { method: metodo, body: JSON.stringify(payload) });
            await cargarRoles();
            cerrarModal();
        } catch (error) {
            mostrarError(error.message);
        } finally {
            elementos.btnGuardarRol.disabled = false;
        }
    }

    async function confirmarBorrado(clave) {
        if (!confirm(`¿Eliminar definitivamente el rol "${clave}"?`)) return;
        try {
            await pedir(`/api/roles/${clave}`, { method: 'DELETE' });
            await cargarRoles();
        } catch (error) {
            alert('Error eliminando rol: ' + error.message);
        }
    }

    elementos.btnGestionRoles?.addEventListener('click', () => {
        document.getElementById('menuSesion').hidden = true;
        cargarRoles();
        elementos.panelRoles.hidden = false;
    });
    
    elementos.btnCerrarPanelRoles?.addEventListener('click', () => elementos.panelRoles.hidden = true);
    elementos.btnNuevoRol?.addEventListener('click', abrirModalNuevo);
    elementos.btnCerrarModalRol?.addEventListener('click', cerrarModal);
    elementos.btnCancelarModalRol?.addEventListener('click', cerrarModal);
    elementos.formRol?.addEventListener('submit', guardarRol);

    // =======================================================
    // Motor de Permisos Dinámicos (Fase 3 - Ampliado)
    // =======================================================
    function aplicarConfiguracionRol(sesion) {
        if (!sesion) return;
        
        const esAdminMaestro = sesion.rol === 'admin';
        const config = sesion.configuracion || {};

        // 1. Todos los Botones Flotantes
        const botonesPermitidos = config.botones || [];
        const todosLosBotones = [
            'btnModoReportes', 'btnHistorialReportes', 'btnNotamsSinUbicacion', 
            'btnClimaMMMX', 'btnBrujula', 'btnEnfocarGps', 'btnImprimirMapa'
        ];
        
        todosLosBotones.forEach(idBtn => {
            const btn = document.getElementById(idBtn);
            if (btn) {
                const tienePermiso = esAdminMaestro || botonesPermitidos.includes(idBtn);
                
                // LA CORRECCIÓN: Usar tanto .hidden como .style.display para forzar la visibilidad
                btn.hidden = !tienePermiso;
                btn.style.display = tienePermiso ? '' : 'none';
            }
        });

        // 2. Todos los Filtros del Panel Lateral
        const filtrosPermitidos = config.filtros || [];
        const todosLosFiltros = [
            'chkEvitarPistas', 'chkMapaBase', 'chkAeronaves', 'chkEtiquetasEdificios',
            'chkEtiquetasPistas', 'chkSenalizaciones', 'chkZonasPeligro', 
            'chkVialidadesDestacadas', 'chkPlataformas', 'chkPosiciones', 
            'chkUsuariosConectados', 'chkZonasHS', 'chkNotams', 'chkPuntosDestino'
        ];

        todosLosFiltros.forEach(idFiltro => {
            const elementoCheck = document.getElementById(idFiltro);
            const contenedorFiltro = elementoCheck?.closest('.form-check');
            const contenedorFinal = contenedorFiltro || elementoCheck?.parentNode; 
            
            if (contenedorFinal && elementoCheck) {
                const tienePermiso = esAdminMaestro || filtrosPermitidos.includes(idFiltro);
                
                if (tienePermiso) {
                    // MODO ENCENDIDO: Forzamos la clase flex de Bootstrap
                    contenedorFinal.hidden = false;
                    contenedorFinal.style.display = 'flex'; // ¡El secreto! Los form-switch de Bootstrap ocupan flex
                    contenedorFinal.classList.remove('d-none', 'oculto', 'hidden'); 
                } else {
                    // MODO APAGADO: Forzamos desaparición absoluta
                    contenedorFinal.hidden = true;
                    contenedorFinal.style.display = 'none';
                    contenedorFinal.classList.add('d-none'); // Nos aseguramos doble
                    
                    if (elementoCheck.checked) {
                        elementoCheck.checked = false;
                        elementoCheck.dispatchEvent(new Event('change'));
                    }
                }
            }
        });
    }

    // Único listener para cuando la sesión está lista
    window.addEventListener('gps:sesion-lista', (evento) => {
        const sesion = evento.detail;
        const config = sesion.configuracion || {};
        const permisos = config.permisos || [];
        const esAdminMaestro = sesion.rol === 'admin';

        // 1. Mostrar/Ocultar botón de Gestión de Roles
        if (esAdminMaestro || permisos.includes('gestionar_roles') || permisos.includes('todo')) {
            if (elementos.btnGestionRoles) elementos.btnGestionRoles.hidden = false;
        } else {
            if (elementos.btnGestionRoles) elementos.btnGestionRoles.hidden = true;
        }

        // 2. Mostrar/Ocultar botón de Gestión de Usuarios
        const btnGestionUsuarios = document.getElementById('btnGestionUsuarios');
        if (btnGestionUsuarios) {
            if (esAdminMaestro || permisos.includes('gestionar_usuarios') || permisos.includes('todo')) {
                btnGestionUsuarios.hidden = false;
            } else {
                btnGestionUsuarios.hidden = true;
            }
        }
        
        // Aplicamos los botones y filtros del mapa
        aplicarConfiguracionRol(sesion);
    });

})(); // <--- FIN DEL ARCHIVO