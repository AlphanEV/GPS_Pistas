'use strict';

(() => {
    const API = '/api/reportes';
    const DISTANCIA_MAXIMA_RED_METROS = 30;
    const MAXIMO_ARCHIVO_ORIGINAL = 12 * 1024 * 1024;
    const MAXIMO_LADO_IMAGEN = 1600;
    const MAXIMO_FOTOS = 3;

    const elementos = {};
    const reportes = new Map();
    const capaReportes = L.layerGroup().addTo(window.map);
    let ubicacionPendiente = null;
    let fotosReporte = [];
    let accionActual = null;
    let temporizadorNotificacion = null;
    let solicitudGpsActual = 0;

    const porId = id => document.getElementById(id);

    const ETIQUETAS_CATEGORIA = {
        BACHE: 'Bache', FUGA: 'Fuga', GRIETA: 'Grieta', DRENAJE: 'Drenaje',
        ILUMINACION: 'Iluminación', SENALIZACION: 'Señalización',
        OBJETO_EXTRANO: 'Objeto extraño', OBSTRUCCION: 'Obstrucción', OTRO: 'Otro'
    };
    const ETIQUETAS_PRIORIDAD = { URGENTE: 'Urgente', PRIORITARIO: 'Prioritario', NORMAL: 'Normal', BAJA: 'Baja' };

    function etiquetaCategoria(reporte) {
        const base = ETIQUETAS_CATEGORIA[reporte.categoria] || reporte.categoria || 'Sin categoría';
        return reporte.categoria === 'OTRO' && reporte.categoriaOtro ? `${base}: ${reporte.categoriaOtro}` : base;
    }

    function etiquetaPrioridad(reporte) {
        return ETIQUETAS_PRIORIDAD[reporte.prioridad] || reporte.prioridad || 'Normal';
    }

    function obtenerElementos() {
        for (const id of [
            'btnModoReportes', 'btnHistorialReportes', 'barraModoReportes',
            'btnSalirModoReportes', 'modalCrearReporte', 'formCrearReporte',
            'btnCerrarCrearReporte', 'btnCancelarCrearReporte', 'btnGuardarReporte',
            'nombreReporte', 'categoriaReporte', 'prioridadReporte', 'campoCategoriaOtro',
            'categoriaOtroReporte', 'observacionesReporte', 'viaReporte', 'latitudReporte',
            'longitudReporte', 'fotoReporteCamara', 'fotoReporteGaleria',
            'vistaFotosReporte', 'estadoFotosReporte', 'errorCrearReporte',
            'panelDetalleReporte', 'btnCerrarDetalleReporte', 'contenidoDetalleReporte',
            'modalAccionReporte', 'tituloAccionReporte', 'formAccionReporte',
            'btnCerrarAccionReporte', 'btnCancelarAccionReporte', 'btnGuardarAccionReporte',
            'campoFechaProgramada', 'fechaProgramadaReporte', 'observacionesAccion',
            'campoFotoAtendido', 'fotoAtendidoCamara', 'fotoAtendidoGaleria',
            'vistaFotosAtendido', 'estadoFotosAtendido', 'errorAccionReporte',
            'panelHistorialReportes', 'btnCerrarHistorialReportes',
            'filtroTextoReportes', 'filtroEstadoReportes', 'resumenHistorialReportes',
            'listaHistorialReportes', 'notificacionReportes'
        ]) elementos[id] = porId(id);
    }

    function escapar(valor) {
        return String(valor == null ? '' : valor).replace(/[&<>'"]/g, caracter => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
        })[caracter]);
    }

    function normalizarTexto(valor) {
        return String(valor || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLocaleLowerCase('es-MX');
    }

    function mostrarError(elemento, mensaje = '') {
        elemento.textContent = mensaje;
        elemento.hidden = !mensaje;
    }

    function notificar(mensaje) {
        clearTimeout(temporizadorNotificacion);
        elementos.notificacionReportes.textContent = mensaje;
        elementos.notificacionReportes.hidden = false;
        temporizadorNotificacion = setTimeout(() => {
            elementos.notificacionReportes.hidden = true;
        }, 4200);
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

    function fechaHora(valor) {
        if (!valor) return 'No disponible';
        const fecha = new Date(valor);
        return Number.isNaN(fecha.getTime())
            ? String(valor)
            : fecha.toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
    }

    function fechaSimple(valor) {
        if (!valor) return 'Sin programar';
        const fecha = new Date(`${valor}T12:00:00`);
        return Number.isNaN(fecha.getTime())
            ? String(valor)
            : fecha.toLocaleDateString('es-MX', { dateStyle: 'medium' });
    }

    function nombreVisible(reporte) {
        return reporte.nombre || `${reporte.folio} · ${reporte.via}`;
    }

    function claseEstado(estado) {
        return `reporte-estado-${String(estado).toLowerCase()}`;
    }

    function iconoEstado(estado) {
        const estadoSeguro = ['REPORTADO', 'PROGRAMADO', 'ATENDIDO'].includes(estado)
            ? estado.toLowerCase()
            : 'reportado';
        return L.divIcon({
            className: '',
            html: `<span class="reporte-pin reporte-pin-${estadoSeguro}"><i class="bi bi-exclamation-lg"></i></span>`,
            iconSize: [34, 34],
            iconAnchor: [17, 31]
        });
    }

    function renderizarPines() {
        capaReportes.clearLayers();
        for (const reporte of reportes.values()) {
            if (reporte.pinVisible === false) continue;
            const posicion = [reporte.ubicacion.lat, reporte.ubicacion.lng];
            const marcador = L.marker(posicion, {
                icon: iconoEstado(reporte.estado),
                title: nombreVisible(reporte),
                pane: 'capaPinesSuperiores',
                bubblingMouseEvents: false,
                riseOnHover: true
            }).addTo(capaReportes);
            const etiqueta = document.createElement('span');
            etiqueta.textContent = `${nombreVisible(reporte)} · ${reporte.estado}`;
            marcador.bindTooltip(etiqueta, { direction: 'top', offset: [0, -25] });
            marcador.on('click', () => abrirDetalle(reporte.id));
        }
    }

    function guardarEnMemoria(lista) {
        reportes.clear();
        for (const reporte of lista) reportes.set(reporte.id, reporte);
        renderizarPines();
        renderizarHistorial();
    }

    async function cargarReportes(silencioso = false) {
        try {
            const datos = await pedir(API);
            guardarEnMemoria(datos.reportes || []);
        } catch (error) {
            if (!silencioso) notificar(`No se cargaron los reportes: ${error.message}`);
        }
    }

    function establecerModoReportes(activo) {
        window.modoReportesActivo = Boolean(activo);
        document.body.classList.toggle('modo-reportes-activo', window.modoReportesActivo);
        elementos.barraModoReportes.hidden = !window.modoReportesActivo;
        elementos.btnModoReportes.classList.toggle('modo-reportes-seleccionado', window.modoReportesActivo);
        elementos.btnModoReportes.setAttribute('aria-pressed', String(window.modoReportesActivo));
        elementos.btnModoReportes.title = window.modoReportesActivo
            ? 'Cancelar nuevo reporte'
            : 'Registrar un reporte en mi posición';
    }

    function buscarViaCercana(posicionGPS) {
        const red = window.redVialParaReportes;
        let nombreVia = 'Fuera de víalidad/rodaje';

        if (red && Array.isArray(red.features)) {
            const punto = turf.point([posicionGPS.lng, posicionGPS.lat]);
            let mejor = null;

            turf.flattenEach(red, linea => {
                if (!linea.geometry || linea.geometry.type !== 'LineString') return;
                try {
                    const cercano = turf.nearestPointOnLine(linea, punto, { units: 'meters' });
                    const distancia = Number(cercano.properties && cercano.properties.dist);
                    if (!Number.isFinite(distancia) || (mejor && distancia >= mejor.distancia)) return;
                    const propiedades = linea.properties || {};
                    mejor = {
                        distancia,
                        via: String(propiedades.name || propiedades.ref || (
                            propiedades.aeroway === 'taxiway' ? 'Rodaje sin nombre' : 'Vialidad sin nombre'
                        ))
                    };
                } catch (_) {}
            });

            if (mejor && mejor.distancia <= DISTANCIA_MAXIMA_RED_METROS) {
                nombreVia = mejor.via;
            }
        }

        return {
            via: nombreVia,
            lat: posicionGPS.lat,
            lng: posicionGPS.lng,
            accuracy: posicionGPS.accuracy
        };
    }

    function solicitarPosicionGPS() {
        return new Promise((resolve, reject) => {
            if (!navigator.geolocation) {
                reject(new Error('Este dispositivo no ofrece ubicación GPS'));
                return;
            }
            navigator.geolocation.getCurrentPosition(posicion => {
                resolve({
                    lat: posicion.coords.latitude,
                    lng: posicion.coords.longitude,
                    accuracy: posicion.coords.accuracy,
                    timestamp: posicion.timestamp
                });
            }, error => {
                const ultima = typeof window.obtenerUbicacionUsuarioActual === 'function'
                    ? window.obtenerUbicacionUsuarioActual()
                    : null;
                if (ultima && Date.now() - ultima.timestamp <= 15000) {
                    resolve(ultima);
                    return;
                }
                const mensaje = error.code === 1
                    ? 'Autoriza el acceso a la ubicación para crear el reporte'
                    : 'No fue posible obtener una posición GPS actual';
                reject(new Error(mensaje));
            }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
        });
    }

    async function iniciarReporteEnPosicionActual() {
        if (window.modoReportesActivo) {
            solicitudGpsActual += 1;
            cerrarCreacion();
            establecerModoReportes(false);
            return;
        }
        const solicitud = ++solicitudGpsActual;
        establecerModoReportes(true);
        notificar('Obteniendo tu posición GPS actual…');
        try {
            const posicion = await solicitarPosicionGPS();
            if (solicitud !== solicitudGpsActual || !window.modoReportesActivo) return;
            
            const ubicacion = buscarViaCercana(posicion);
            abrirCreacion(ubicacion);
            
        } catch (error) {
            if (solicitud !== solicitudGpsActual) return;
            establecerModoReportes(false);
            notificar(error.message);
        }
    }

    function actualizarCampoCategoriaOtro() {
        const esOtro = elementos.categoriaReporte.value === 'OTRO';
        elementos.campoCategoriaOtro.hidden = !esOtro;
        if (!esOtro) elementos.categoriaOtroReporte.value = '';
    }

    function limpiarFormularioCreacion() {
        elementos.formCrearReporte.reset();
        mostrarError(elementos.errorCrearReporte);
        ubicacionPendiente = null;
        fotosReporte = [];
        renderizarFotosSeleccionadas('reporte');
        actualizarCampoCategoriaOtro();
    }

    function abrirCreacion(ubicacion) {
        limpiarFormularioCreacion();
        ubicacionPendiente = ubicacion;
        elementos.viaReporte.value = ubicacion.via;
        elementos.latitudReporte.value = ubicacion.lat.toFixed(7);
        elementos.longitudReporte.value = ubicacion.lng.toFixed(7);
        elementos.modalCrearReporte.hidden = false;
        elementos.nombreReporte.focus();
    }

    function cerrarCreacion() {
        solicitudGpsActual += 1;
        elementos.modalCrearReporte.hidden = true;
        limpiarFormularioCreacion();
        establecerModoReportes(false);
    }

    function cargarImagen(file) {
        return new Promise((resolve, reject) => {
            const url = URL.createObjectURL(file);
            const imagen = new Image();
            imagen.onload = () => {
                URL.revokeObjectURL(url);
                resolve(imagen);
            };
            imagen.onerror = () => {
                URL.revokeObjectURL(url);
                reject(new Error('El navegador no pudo abrir ese formato de imagen'));
            };
            imagen.src = url;
        });
    }

    async function prepararFoto(file) {
        if (!file || !String(file.type).startsWith('image/')) {
            throw new Error('Selecciona un archivo de imagen');
        }
        if (file.size > MAXIMO_ARCHIVO_ORIGINAL) {
            throw new Error('Una imagen original supera 12 MB');
        }
        const imagen = await cargarImagen(file);
        const proporcion = Math.min(1, MAXIMO_LADO_IMAGEN / Math.max(imagen.width, imagen.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(imagen.width * proporcion));
        canvas.height = Math.max(1, Math.round(imagen.height * proporcion));
        const contexto = canvas.getContext('2d');
        contexto.drawImage(imagen, 0, 0, canvas.width, canvas.height);
        const datos = canvas.toDataURL('image/jpeg', 0.82);
        if (datos.length > 8 * 1024 * 1024) {
            throw new Error('Una fotografía procesada sigue siendo demasiado grande');
        }
        return datos;
    }

    function coleccionFotos(tipo) {
        return tipo === 'reporte' ? fotosReporte : (accionActual ? accionActual.fotos : []);
    }

    function renderizarFotosSeleccionadas(tipo) {
        const esReporte = tipo === 'reporte';
        const fotos = coleccionFotos(tipo);
        const contenedor = esReporte ? elementos.vistaFotosReporte : elementos.vistaFotosAtendido;
        const estado = esReporte ? elementos.estadoFotosReporte : elementos.estadoFotosAtendido;
        contenedor.replaceChildren();
        fotos.forEach((datos, indice) => {
            const marco = document.createElement('div');
            marco.className = 'reporte-miniatura';
            const imagen = document.createElement('img');
            imagen.src = datos;
            imagen.alt = `Fotografía ${indice + 1}`;
            const quitar = document.createElement('button');
            quitar.type = 'button';
            quitar.className = 'reporte-quitar-foto';
            quitar.setAttribute('aria-label', `Quitar fotografía ${indice + 1}`);
            quitar.textContent = '×';
            quitar.addEventListener('click', () => {
                fotos.splice(indice, 1);
                renderizarFotosSeleccionadas(tipo);
            });
            marco.append(imagen, quitar);
            contenedor.appendChild(marco);
        });
        estado.textContent = fotos.length
            ? `${fotos.length} de ${MAXIMO_FOTOS} fotografías listas.`
            : `Agrega de 1 a ${MAXIMO_FOTOS} fotografías.`;
    }

    async function recibirFotos(input, tipo) {
        const archivos = Array.from(input.files || []);
        if (!archivos.length) return;
        const fotos = coleccionFotos(tipo);
        const error = tipo === 'reporte' ? elementos.errorCrearReporte : elementos.errorAccionReporte;
        const estado = tipo === 'reporte' ? elementos.estadoFotosReporte : elementos.estadoFotosAtendido;
        const disponibles = MAXIMO_FOTOS - fotos.length;
        mostrarError(error);
        if (disponibles <= 0) {
            mostrarError(error, `Solo se permiten ${MAXIMO_FOTOS} fotografías`);
            input.value = '';
            return;
        }

        estado.textContent = 'Preparando fotografías…';
        input.disabled = true;
        try {
            for (const archivo of archivos.slice(0, disponibles)) {
                fotos.push(await prepararFoto(archivo));
            }
            renderizarFotosSeleccionadas(tipo);
            if (archivos.length > disponibles) {
                mostrarError(error, `Se alcanzó el máximo de ${MAXIMO_FOTOS} fotografías`);
            }
        } catch (problema) {
            renderizarFotosSeleccionadas(tipo);
            mostrarError(error, problema.message);
        } finally {
            input.disabled = false;
            input.value = '';
        }
    }

    async function guardarReporte(evento) {
        evento.preventDefault();
        mostrarError(elementos.errorCrearReporte);
        const observaciones = elementos.observacionesReporte.value.trim();
        const categoria = elementos.categoriaReporte.value;
        const prioridad = elementos.prioridadReporte.value;
        const categoriaOtro = elementos.categoriaOtroReporte.value.trim();
        if (!ubicacionPendiente) {
            mostrarError(elementos.errorCrearReporte, 'Vuelve a obtener tu posición GPS');
            return;
        }
        if (!observaciones) {
            mostrarError(elementos.errorCrearReporte, 'Escribe las observaciones del reporte');
            return;
        }
        if (categoria === 'OTRO' && !categoriaOtro) {
            mostrarError(elementos.errorCrearReporte, 'Escribe de qué tipo de reporte se trata');
            return;
        }
        if (fotosReporte.length < 1 || fotosReporte.length > MAXIMO_FOTOS) {
            mostrarError(elementos.errorCrearReporte, `Agrega entre 1 y ${MAXIMO_FOTOS} fotografías del reporte`);
            return;
        }

        elementos.btnGuardarReporte.disabled = true;
        elementos.btnGuardarReporte.textContent = 'Guardando…';
        try {
            const datos = await pedir(API, {
                method: 'POST',
                body: JSON.stringify({
                    nombre: elementos.nombreReporte.value.trim(),
                    categoria,
                    categoriaOtro: categoria === 'OTRO' ? categoriaOtro : '',
                    prioridad,
                    observaciones,
                    via: ubicacionPendiente.via,
                    ubicacion: { lat: ubicacionPendiente.lat, lng: ubicacionPendiente.lng },
                    fotos: fotosReporte.map(datosFoto => ({ datos: datosFoto }))
                })
            });
            reportes.set(datos.reporte.id, datos.reporte);
            renderizarPines();
            renderizarHistorial();
            cerrarCreacion();
            notificar(`Reporte ${datos.reporte.folio} creado correctamente`);
        } catch (error) {
            mostrarError(elementos.errorCrearReporte, error.message);
            if (error.datos && error.datos.reporteId) {
                const duplicado = reportes.get(error.datos.reporteId);
                window.map.flyTo([
                    duplicado?.ubicacion.lat || ubicacionPendiente.lat,
                    duplicado?.ubicacion.lng || ubicacionPendiente.lng
                ], 19);
            }
        } finally {
            elementos.btnGuardarReporte.disabled = false;
            elementos.btnGuardarReporte.textContent = 'Guardar reporte';
        }
    }

    function historialHtml(reporte) {
        const historial = Array.isArray(reporte.historial) ? reporte.historial : [];
        return historial.map(evento => `
            <li>
                <strong>${escapar(String(evento.tipo || '').replaceAll('_', ' '))}</strong>
                <span>${escapar(fechaHora(evento.fecha))}</span>
                ${evento.detalle ? `<span>${escapar(evento.detalle)}</span>` : ''}
                ${evento.fechaProgramada ? `<span>Programado: ${escapar(fechaSimple(evento.fechaProgramada))}</span>` : ''}
                ${evento.observaciones ? `<span><b>Observaciones:</b> ${escapar(evento.observaciones)}</span>` : ''}
                ${evento.cantidadFotos ? `<span>${evento.cantidadFotos} fotografía${evento.cantidadFotos === 1 ? '' : 's'}</span>` : ''}
            </li>
        `).join('');
    }

    function urlsFotos(reporte, etapa) {
        const plural = etapa === 'reporte' ? reporte.fotosReporteUrls : reporte.fotosAtendidoUrls;
        const singular = etapa === 'reporte' ? reporte.fotoReporteUrl : reporte.fotoAtendidoUrl;
        return Array.isArray(plural) ? plural : (singular ? [singular] : []);
    }

    function fotosDetalleHtml(reporte, etapa, titulo) {
        const urls = urlsFotos(reporte, etapa);
        if (!urls.length) return '';
        return `
            <section class="reporte-grupo-fotos">
                <h4>${escapar(titulo)} (${urls.length})</h4>
                <div class="reporte-fotos-detalle">
                    ${urls.map((url, indice) => `
                        <img src="${escapar(url)}" 
                             alt="${escapar(titulo)} ${indice + 1} de ${escapar(reporte.folio)}" 
                             loading="lazy"
                             data-etapa="${etapa}"
                             data-indice="${indice}"
                             style="cursor: pointer; transition: transform 0.2s;"
                             onmouseover="this.style.transform='scale(1.05)'"
                             onmouseout="this.style.transform='scale(1)'">
                    `).join('')}
                </div>
            </section>
        `;
    }

    function abrirDetalle(id) {
        const reporte = reportes.get(id);
        if (!reporte) return;
        
        // --- INICIO DE REGLAS DINÁMICAS ---
        const config = window.usuarioActual?.configuracion || {};
        const permisos = config.permisos || [];
        const esAdmin = window.usuarioActual && window.usuarioActual.rol === 'admin';

        const puedeAtender = esAdmin || permisos.includes('atender_reportes');
        const puedeProgramar = esAdmin || permisos.includes('programar_reportes');
        const puedeOcultar = esAdmin || permisos.includes('ocultar_pines');
        // --- FIN DE REGLAS DINÁMICAS ---

        const nombre = nombreVisible(reporte);
        elementos.contenidoDetalleReporte.innerHTML = `
            <div class="d-flex align-items-center justify-content-between gap-2">
                <div><div class="reporte-detalle-folio">${escapar(reporte.folio)}</div><h3 class="mt-1 mb-1">${escapar(nombre)}</h3></div>
                <span class="reporte-estado ${claseEstado(reporte.estado)}">${escapar(reporte.estado)}</span>
            </div>
            <div class="reporte-detalle-grid">
                <div class="reporte-dato"><strong>Categoría</strong><span>${escapar(etiquetaCategoria(reporte))}</span></div>
                <div class="reporte-dato"><strong>Prioridad</strong><span>${escapar(etiquetaPrioridad(reporte))}</span></div>
                <div class="reporte-dato"><strong>Reportado</strong><span>${escapar(fechaHora(reporte.fechaReporte))}</span></div>
                <div class="reporte-dato"><strong>Vía</strong><span>${escapar(reporte.via)}</span></div>
                <div class="reporte-dato"><strong>Coordenadas GPS</strong><span>${Number(reporte.ubicacion.lat).toFixed(7)}, ${Number(reporte.ubicacion.lng).toFixed(7)}</span></div>
                <div class="reporte-dato"><strong>Fecha programada</strong><span>${escapar(fechaSimple(reporte.fechaProgramada))}</span></div>
                <div class="reporte-dato"><strong>Atendido</strong><span>${escapar(fechaHora(reporte.fechaAtendido))}</span></div>
            </div>
            <section class="reporte-observaciones"><strong>Observaciones del reporte</strong><p>${escapar(reporte.observacionesReporte || 'Sin observaciones registradas')}</p></section>
            ${reporte.observacionesProgramacion ? `<section class="reporte-observaciones"><strong>Observaciones de programación</strong><p>${escapar(reporte.observacionesProgramacion)}</p></section>` : ''}
            ${reporte.observacionesAtencion ? `<section class="reporte-observaciones"><strong>Observaciones de atención</strong><p>${escapar(reporte.observacionesAtencion)}</p></section>` : ''}
            ${fotosDetalleHtml(reporte, 'reporte', 'Fotografías del reporte')}
            ${fotosDetalleHtml(reporte, 'atendido', 'Fotografías de atención')}
            <h3 class="h6 fw-bold mt-3">Todos los cambios del reporte</h3>
            <ul class="reporte-historial-eventos">${historialHtml(reporte)}</ul>
            <div class="reporte-acciones">
                <button class="reporte-boton reporte-boton-secundario" type="button" data-accion="navegar">Dirigirme</button>
                ${puedeProgramar && reporte.estado !== 'ATENDIDO' ? `<button class="reporte-boton reporte-boton-secundario" type="button" data-accion="programar">${reporte.estado === 'PROGRAMADO' ? 'Reprogramar' : 'Programar'}</button>` : ''}
                ${puedeAtender && reporte.estado !== 'ATENDIDO' ? '<button class="reporte-boton reporte-boton-primario" type="button" data-accion="atender">Marcar atendido</button>' : ''}
                ${reporte.estado === 'ATENDIDO' && reporte.pinVisible !== false && puedeOcultar ? '<button class="reporte-boton reporte-boton-peligro" type="button" data-accion="ocultar">Quitar pin</button>' : ''}
            </div>
        `;

        // Lógica para abrir las fotos en el carrusel al hacer clic en ellas
        const imagenesDetalle = elementos.contenidoDetalleReporte.querySelectorAll('.reporte-fotos-detalle img');
        imagenesDetalle.forEach(img => {
            img.addEventListener('click', (e) => {
                const etapa = e.target.getAttribute('data-etapa');
                const indice = parseInt(e.target.getAttribute('data-indice'), 10);
                const urls = urlsFotos(reporte, etapa);
                window.abrirVisor(urls, indice);
            });
        });

        elementos.contenidoDetalleReporte.querySelector('[data-accion="navegar"]')
            ?.addEventListener('click', () => navegarAReporte(id));
        elementos.contenidoDetalleReporte.querySelector('[data-accion="programar"]')
            ?.addEventListener('click', () => abrirAccion('programar', id));
        elementos.contenidoDetalleReporte.querySelector('[data-accion="atender"]')
            ?.addEventListener('click', () => abrirAccion('atender', id));
        elementos.contenidoDetalleReporte.querySelector('[data-accion="ocultar"]')
            ?.addEventListener('click', () => ocultarPin(id));
        elementos.panelDetalleReporte.hidden = false;
    }

    function cerrarDetalle() {
        elementos.panelDetalleReporte.hidden = true;
        elementos.contenidoDetalleReporte.replaceChildren();
    }

    function navegarAReporte(id) {
        const reporte = reportes.get(id);
        if (!reporte || typeof window.irHaciaReporte !== 'function') return;
        cerrarDetalle();
        cerrarHistorial();
        establecerModoReportes(false);
        window.map.flyTo([reporte.ubicacion.lat, reporte.ubicacion.lng], 18, { animate: true, duration: 1.1 });
        window.irHaciaReporte(reporte.ubicacion.lat, reporte.ubicacion.lng, nombreVisible(reporte));
    }

    function hoyLocal() {
        const ahora = new Date();
        const offset = ahora.getTimezoneOffset() * 60000;
        return new Date(ahora.getTime() - offset).toISOString().slice(0, 10);
    }

    function abrirAccion(tipo, id) {
        const reporte = reportes.get(id);
        if (!reporte) return;
        accionActual = { tipo, id, fotos: [] };
        mostrarError(elementos.errorAccionReporte);
        elementos.formAccionReporte.reset();
        elementos.campoFechaProgramada.hidden = tipo !== 'programar';
        elementos.campoFotoAtendido.hidden = tipo !== 'atender';
        renderizarFotosSeleccionadas('atendido');

        if (tipo === 'programar') {
            elementos.tituloAccionReporte.textContent = reporte.estado === 'PROGRAMADO'
                ? 'Reprogramar atención'
                : 'Programar atención';
            elementos.fechaProgramadaReporte.min = hoyLocal();
            elementos.fechaProgramadaReporte.value = reporte.fechaProgramada || hoyLocal();
            elementos.btnGuardarAccionReporte.textContent = 'Guardar fecha';
        } else {
            elementos.tituloAccionReporte.textContent = 'Marcar reporte como atendido';
            elementos.btnGuardarAccionReporte.textContent = 'Confirmar atención';
        }
        elementos.modalAccionReporte.hidden = false;
    }

    function cerrarAccion() {
        elementos.modalAccionReporte.hidden = true;
        elementos.formAccionReporte.reset();
        mostrarError(elementos.errorAccionReporte);
        accionActual = null;
        elementos.vistaFotosAtendido.replaceChildren();
        elementos.estadoFotosAtendido.textContent = `Agrega de 1 a ${MAXIMO_FOTOS} fotografías.`;
    }

    async function guardarAccion(evento) {
        evento.preventDefault();
        if (!accionActual) return;
        mostrarError(elementos.errorAccionReporte);
        const observaciones = elementos.observacionesAccion.value.trim();
        let ruta;
        let cuerpo;
        if (accionActual.tipo === 'programar') {
            const fecha = elementos.fechaProgramadaReporte.value;
            if (!fecha) {
                mostrarError(elementos.errorAccionReporte, 'Selecciona una fecha programada');
                return;
            }
            ruta = `${API}/${encodeURIComponent(accionActual.id)}/programar`;
            cuerpo = { fechaProgramada: fecha, observaciones };
        } else {
            if (accionActual.fotos.length < 1 || accionActual.fotos.length > MAXIMO_FOTOS) {
                mostrarError(elementos.errorAccionReporte, `Agrega entre 1 y ${MAXIMO_FOTOS} fotografías del trabajo atendido`);
                return;
            }
            ruta = `${API}/${encodeURIComponent(accionActual.id)}/atender`;
            cuerpo = {
                observaciones,
                fotos: accionActual.fotos.map(datosFoto => ({ datos: datosFoto }))
            };
        }

        elementos.btnGuardarAccionReporte.disabled = true;
        try {
            const datos = await pedir(ruta, { method: 'POST', body: JSON.stringify(cuerpo) });
            reportes.set(datos.reporte.id, datos.reporte);
            const id = datos.reporte.id;
            cerrarAccion();
            renderizarPines();
            renderizarHistorial();
            abrirDetalle(id);
            notificar(`Reporte ${datos.reporte.folio} actualizado a ${datos.reporte.estado.toLowerCase()}`);
        } catch (error) {
            mostrarError(elementos.errorAccionReporte, error.message);
        } finally {
            elementos.btnGuardarAccionReporte.disabled = false;
        }
    }

    async function ocultarPin(id) {
        const reporte = reportes.get(id);
        if (!reporte || !window.confirm(`¿Quitar del mapa el pin ${reporte.folio}? El historial se conservará.`)) return;
        try {
            const datos = await pedir(`${API}/${encodeURIComponent(id)}/ocultar`, { method: 'POST', body: '{}' });
            reportes.set(datos.reporte.id, datos.reporte);
            cerrarDetalle();
            renderizarPines();
            renderizarHistorial();
            notificar('El pin se retiró; el reporte continúa en el historial');
        } catch (error) {
            notificar(error.message);
        }
    }

    function renderizarHistorial() {
        if (!elementos.listaHistorialReportes) return;
        const filtroEstado = elementos.filtroEstadoReportes.value || 'TODOS';
        const filtroTexto = normalizarTexto(elementos.filtroTextoReportes.value.trim());
        const lista = [...reportes.values()]
            .filter(reporte => filtroEstado === 'TODOS' || reporte.estado === filtroEstado)
            .filter(reporte => !filtroTexto || normalizarTexto([
                reporte.folio,
                reporte.nombre,
                reporte.via,
                reporte.observacionesReporte
            ].join(' ')).includes(filtroTexto))
            .sort((a, b) => b.fechaReporte.localeCompare(a.fechaReporte));
        const cambios = lista.reduce((total, reporte) => total + (reporte.historial?.length || 0), 0);
        elementos.resumenHistorialReportes.textContent = `${lista.length} reporte${lista.length === 1 ? '' : 's'} · ${cambios} cambio${cambios === 1 ? '' : 's'}`;
        elementos.listaHistorialReportes.replaceChildren();

        if (!lista.length) {
            const vacio = document.createElement('div');
            vacio.className = 'reporte-lista-vacia';
            vacio.textContent = 'No hay reportes que coincidan con los filtros.';
            elementos.listaHistorialReportes.appendChild(vacio);
            return;
        }

        for (const reporte of lista) {
            const item = document.createElement('article');
            item.className = 'reporte-item';
            item.dataset.estado = reporte.estado;
            const cantidadCambios = reporte.historial?.length || 0;
            item.innerHTML = `
                <div class="reporte-item-superior">
                    <strong>${escapar(reporte.folio)}</strong>
                    <span class="reporte-estado ${claseEstado(reporte.estado)}">${escapar(reporte.estado)}</span>
                </div>
                <p class="reporte-item-nombre">${escapar(nombreVisible(reporte))}</p>
                <p class="reporte-item-meta">${escapar(reporte.via)} · ${escapar(fechaHora(reporte.fechaReporte))}</p>
                ${reporte.pinVisible === false ? '<p class="reporte-item-meta mt-1"><i class="bi bi-eye-slash"></i> Pin oculto; historial conservado</p>' : ''}
                <details class="reporte-historial-desplegable">
                    <summary>Ver ${cantidadCambios} cambio${cantidadCambios === 1 ? '' : 's'}</summary>
                    <ul class="reporte-historial-eventos">${historialHtml(reporte)}</ul>
                </details>
                <button class="reporte-boton reporte-boton-secundario reporte-item-abrir" type="button">Abrir reporte</button>
            `;
            item.querySelector('.reporte-item-abrir').addEventListener('click', () => {
                cerrarHistorial();
                abrirDetalle(reporte.id);
            });
            elementos.listaHistorialReportes.appendChild(item);
        }
    }

    function abrirHistorial() {
        cerrarCreacion();
        renderizarHistorial();
        elementos.panelHistorialReportes.hidden = false;
    }

    function cerrarHistorial() {
        elementos.panelHistorialReportes.hidden = true;
    }

    function integrarBuscador() {
        const input = porId('buscadorMapa');
        const lista = porId('resultadosBusqueda');
        if (!input || !lista) return;
        input.addEventListener('input', () => {
            lista.querySelectorAll('[data-resultado-reporte], [data-cabecera-reportes]')
                .forEach(elemento => elemento.remove());
            const texto = normalizarTexto(input.value.trim());
            if (texto.length < 2) return;
            const coincidencias = [...reportes.values()]
                .filter(reporte => reporte.nombre && normalizarTexto(reporte.nombre).includes(texto))
                .slice(0, 5);
            if (!coincidencias.length) return;

            const cabecera = document.createElement('li');
            cabecera.dataset.cabeceraReportes = '1';
            cabecera.className = 'p-2 text-muted small fw-bold bg-light border-bottom';
            cabecera.textContent = 'Reportes';
            lista.appendChild(cabecera);
            for (const reporte of coincidencias) {
                const item = document.createElement('li');
                item.dataset.resultadoReporte = reporte.id;
                item.className = 'list-group-item list-group-item-action resultado-item fw-bold text-dark d-flex align-items-center';
                item.style.cursor = 'pointer';
                const icono = document.createElement('i');
                icono.className = `bi bi-exclamation-diamond-fill me-2 ${claseEstado(reporte.estado)}`;
                const textoResultado = document.createElement('span');
                textoResultado.textContent = `${reporte.nombre} · ${reporte.folio}`;
                item.append(icono, textoResultado);
                item.addEventListener('click', () => seleccionarDesdeBusqueda(reporte.id));
                lista.appendChild(item);
            }
            lista.classList.remove('d-none');
        });
    }

    function seleccionarDesdeBusqueda(id) {
        const reporte = reportes.get(id);
        if (!reporte) return;
        porId('btnCerrarBuscador')?.click();
        porId('buscadorMapa').value = reporte.nombre || '';
        window.map.flyTo([reporte.ubicacion.lat, reporte.ubicacion.lng], 19, { animate: true, duration: 1.2 });
        abrirDetalle(id);
    }

    function conectarEventos() {
        elementos.btnModoReportes.addEventListener('click', iniciarReporteEnPosicionActual);
        elementos.btnSalirModoReportes.addEventListener('click', cerrarCreacion);
        elementos.btnHistorialReportes.addEventListener('click', abrirHistorial);
        elementos.btnCerrarHistorialReportes.addEventListener('click', cerrarHistorial);
        elementos.filtroEstadoReportes.addEventListener('change', renderizarHistorial);
        elementos.filtroTextoReportes.addEventListener('input', renderizarHistorial);
        elementos.btnCerrarCrearReporte.addEventListener('click', cerrarCreacion);
        elementos.btnCancelarCrearReporte.addEventListener('click', cerrarCreacion);
        elementos.formCrearReporte.addEventListener('submit', guardarReporte);
        elementos.categoriaReporte.addEventListener('change', actualizarCampoCategoriaOtro);
        elementos.fotoReporteCamara.addEventListener('change', evento => recibirFotos(evento.target, 'reporte'));
        elementos.fotoReporteGaleria.addEventListener('change', evento => recibirFotos(evento.target, 'reporte'));
        elementos.btnCerrarDetalleReporte.addEventListener('click', cerrarDetalle);
        elementos.btnCerrarAccionReporte.addEventListener('click', cerrarAccion);
        elementos.btnCancelarAccionReporte.addEventListener('click', cerrarAccion);
        elementos.formAccionReporte.addEventListener('submit', guardarAccion);
        elementos.fotoAtendidoCamara.addEventListener('change', evento => recibirFotos(evento.target, 'atendido'));
        elementos.fotoAtendidoGaleria.addEventListener('change', evento => recibirFotos(evento.target, 'atendido'));
    }

    function aplicarPermisosPorRol() {
        // Esta función se queda vacía intencionalmente.
        // La visibilidad de los botones y filtros ahora la controla 
        // aplicarConfiguracionRol() desde el archivo roles.js de forma dinámica.
    }

    /* =======================================================
       LÓGICA DEL VISOR DE GALERÍA (LIGHTBOX)
       ======================================================= */
    let visorGaleriaActual = [];
    let visorIndiceActual = 0;

    window.abrirVisor = function(arrayUrlsFotos, indiceInicial = 0) {
        if (!arrayUrlsFotos || arrayUrlsFotos.length === 0) return;
        
        visorGaleriaActual = arrayUrlsFotos;
        visorIndiceActual = indiceInicial;

        const visor = document.getElementById('visor-galeria');
        const imgAmpliada = document.getElementById('visor-img-ampliada');
        const botonesNav = document.querySelectorAll('.visor-nav');

        imgAmpliada.src = visorGaleriaActual[visorIndiceActual];
        actualizarContadorVisor();

        const displayNav = visorGaleriaActual.length > 1 ? 'block' : 'none';
        botonesNav.forEach(btn => btn.style.display = displayNav);

        visor.classList.remove('visor-oculto');
    };

    window.cerrarVisor = function() {
        document.getElementById('visor-galeria').classList.add('visor-oculto');
        document.getElementById('visor-img-ampliada').src = ''; 
    };

    window.cambiarFotoVisor = function(direccion) {
        visorIndiceActual += direccion;
        
        if (visorIndiceActual >= visorGaleriaActual.length) {
            visorIndiceActual = 0;
        } else if (visorIndiceActual < 0) {
            visorIndiceActual = visorGaleriaActual.length - 1;
        }
        
        document.getElementById('visor-img-ampliada').src = visorGaleriaActual[visorIndiceActual];
        actualizarContadorVisor();
    };

    function actualizarContadorVisor() {
        const contador = document.getElementById('visor-contador');
        if (visorGaleriaActual.length > 1) {
            contador.innerText = `${visorIndiceActual + 1} / ${visorGaleriaActual.length}`;
        } else {
            contador.innerText = '';
        }
    }

    // Controles por teclado para la galería
    document.addEventListener('keydown', (e) => {
        const visor = document.getElementById('visor-galeria');
        if (visor && !visor.classList.contains('visor-oculto')) {
            if (e.key === 'Escape') window.cerrarVisor();
            if (e.key === 'ArrowRight' && visorGaleriaActual.length > 1) window.cambiarFotoVisor(1);
            if (e.key === 'ArrowLeft' && visorGaleriaActual.length > 1) window.cambiarFotoVisor(-1);
        }
    });

    function iniciar() {
        obtenerElementos();
        window.modoReportesActivo = false;
        conectarEventos();
        integrarBuscador();
        renderizarFotosSeleccionadas('reporte');

        const empezarCargaDeReportes = () => {
            cargarReportes();
            setInterval(() => cargarReportes(true), 60000);
        };

        if (window.usuarioActual) {
            empezarCargaDeReportes();
        } else {
            window.addEventListener('gps:sesion-lista', empezarCargaDeReportes, { once: true });
        }

        aplicarPermisosPorRol();
        window.addEventListener('gps:sesion-lista', aplicarPermisosPorRol);
    }

    iniciar();
})();