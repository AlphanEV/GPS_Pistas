// =======================================================
// exportarImagen.js - Exporta el mapa de MMMX como imagen (PNG/JPG)
// =======================================================
// - Abre un cuadro donde se elige qué nombres y capas incluir.
// - Encuadra TODO el aeropuerto (perímetro de zona_principal.geojson)
//   con la rotación actual del mapa (pistas horizontales).
// - Para tener la mejor definición agranda el contenedor del mapa al
//   tamaño que ocupa el aeropuerto en el zoom elegido, así los nombres
//   salen con su tamaño normal y no se encimen como en un zoom lejano.
// - Al terminar deja el mapa exactamente como estaba.
//
// Requiere /vendor/html-to-image/html-to-image.js (window.htmlToImage).
(function iniciarExportarImagen() {
    'use strict';

    const ID_BOTON = 'btnImprimirMapa';          // mismo id que usa roles.js
    const CLAVE_PREFERENCIAS = 'gpsPistasExportarImagen';
    const MARGEN_PX = 160;                       // aire alrededor del perímetro
    const MAX_PIXELES = 120e6;                   // tope de la imagen final (ancho × alto)
    const MAX_LADO = 16000;                      // tope por lado (límite del canvas del navegador)
    const BBOX_MMMX = [[19.4170, -99.0918], [19.4517, -99.0474]];

    // tipo "chk": se apaga/enciende la capa real con su interruptor del panel de filtros.
    // tipo "css": son marcadores DOM; se ocultan con una clase temporal sobre #map.
    const OPCIONES = [
        { id: 'edificios',   grupo: 'nombres', texto: 'Nombres de edificios',                 tipo: 'chk', chk: 'chkEtiquetasEdificios' },
        { id: 'pistas',      grupo: 'nombres', texto: 'Nombres de pistas y rodajes',          tipo: 'chk', chk: 'chkEtiquetasPistas' },
        { id: 'puntos',      grupo: 'nombres', texto: 'Controles de acceso y sus nombres',    tipo: 'chk', chk: 'chkPuntosDestino' },
        { id: 'senal',       grupo: 'nombres', texto: 'Señalizaciones (con su texto)',        tipo: 'chk', chk: 'chkSenalizaciones' },
        { id: 'peligro',     grupo: 'capas',   texto: 'Zonas de precaución vial',             tipo: 'chk', chk: 'chkZonasPeligro' },
        { id: 'vialidades',  grupo: 'capas',   texto: 'Vialidades destacadas',                tipo: 'chk', chk: 'chkVialidadesDestacadas' },
        { id: 'plataformas', grupo: 'capas',   texto: 'Plataformas',                          tipo: 'chk', chk: 'chkPlataformas' },
        { id: 'posiciones',  grupo: 'capas',   texto: 'Posiciones',                           tipo: 'chk', chk: 'chkPosiciones' },
        { id: 'hs',          grupo: 'capas',   texto: 'Hot Spots',                            tipo: 'chk', chk: 'chkZonasHS' },
        { id: 'notams',      grupo: 'capas',   texto: 'NOTAMs',                               tipo: 'chk', chk: 'chkNotams' },
        { id: 'aeronaves',   grupo: 'capas',   texto: 'Aeronaves en vivo',                    tipo: 'css', clase: 'exp-sin-aeronaves', depende: 'chkAeronaves' },
        { id: 'usuarios',    grupo: 'capas',   texto: 'Usuarios conectados',                  tipo: 'css', clase: 'exp-sin-usuarios',  depende: 'chkUsuariosConectados' },
        { id: 'reportes',    grupo: 'capas',   texto: 'Pines de reportes',                    tipo: 'css', clase: 'exp-sin-reportes',  dependeBoton: 'btnHistorialReportes' },
        { id: 'flechas',     grupo: 'capas',   texto: 'Flechas de pista en uso',              tipo: 'css', clase: 'exp-sin-flechas' },
        { id: 'base',        grupo: 'capas',   texto: 'Mapa base en línea (requiere internet)', tipo: 'chk', chk: 'chkMapaBase', porDefecto: false }
    ];

    const AJUSTES_INICIALES = { zoom: 17, escala: 2, fondo: 'blanco', formato: 'png' };

    let modal = null;
    let ocupado = false;

    // ---------------------------------------------------
    // Utilidades
    // ---------------------------------------------------
    function leerPreferencias() {
        try {
            return JSON.parse(localStorage.getItem(CLAVE_PREFERENCIAS)) || {};
        } catch (_) {
            return {};
        }
    }

    function guardarPreferencias(datos) {
        try {
            localStorage.setItem(CLAVE_PREFERENCIAS, JSON.stringify(datos));
        } catch (_) { /* sin almacenamiento: no pasa nada */ }
    }

    function oculto(elemento) {
        if (!elemento) return true;
        return elemento.hidden
            || elemento.classList.contains('d-none')
            || elemento.style.display === 'none';
    }

    // Una opción se ofrece solo si el rol del usuario puede ver ese filtro/botón.
    function opcionDisponible(opcion) {
        if (opcion.tipo === 'chk') {
            const chk = document.getElementById(opcion.chk);
            if (!chk) return false;
            return !oculto(chk.closest('.form-check') || chk);
        }
        if (opcion.depende) {
            const chk = document.getElementById(opcion.depende);
            return Boolean(chk) && !oculto(chk.closest('.form-check') || chk);
        }
        if (opcion.dependeBoton) {
            const boton = document.getElementById(opcion.dependeBoton);
            return Boolean(boton) && !oculto(boton);
        }
        return true;
    }

    function esperar(ms) {
        return new Promise(resolver => setTimeout(resolver, ms));
    }

    function esperarFotograma() {
        return new Promise(resolver => requestAnimationFrame(() => requestAnimationFrame(resolver)));
    }

    // ---------------------------------------------------
    // Encuadre: tamaño que ocupa el aeropuerto con la rotación actual
    // ---------------------------------------------------
    function puntosPerimetro() {
        const puntos = [];
        const feature = window.geojsonDataPrincipalPermitida;
        const recorrer = coordenadas => {
            if (!Array.isArray(coordenadas)) return;
            if (typeof coordenadas[0] === 'number') {
                puntos.push(L.latLng(coordenadas[1], coordenadas[0]));
                return;
            }
            coordenadas.forEach(recorrer);
        };
        if (feature && feature.geometry) recorrer(feature.geometry.coordinates);
        if (!puntos.length) {
            const [[sur, oeste], [norte, este]] = BBOX_MMMX;
            puntos.push(L.latLng(sur, oeste), L.latLng(sur, este), L.latLng(norte, oeste), L.latLng(norte, este));
        }
        return puntos;
    }

    // Devuelve el tamaño (px CSS) del contenedor y el centro geográfico que
    // dejan el perímetro completo, girado como está el mapa, con un margen.
    function calcularDisenio(zoom) {
        const mapa = window.map;
        const angulo = mapa.getBearing() * Math.PI / 180;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

        for (const punto of puntosPerimetro()) {
            const girado = mapa.project(punto, zoom).rotate(angulo);
            if (girado.x < minX) minX = girado.x;
            if (girado.y < minY) minY = girado.y;
            if (girado.x > maxX) maxX = girado.x;
            if (girado.y > maxY) maxY = girado.y;
        }

        const centroGirado = L.point((minX + maxX) / 2, (minY + maxY) / 2);
        return {
            zoom,
            ancho: Math.ceil(maxX - minX + 2 * MARGEN_PX),
            alto: Math.ceil(maxY - minY + 2 * MARGEN_PX),
            centro: mapa.unproject(centroGirado.rotate(-angulo), zoom)
        };
    }

    // Respeta los límites del navegador bajando primero la escala y luego el zoom.
    function resolverTamano(zoomPedido, escalaPedida) {
        let zoom = zoomPedido;
        let escala = escalaPedida;
        let disenio = calcularDisenio(zoom);
        let aviso = '';

        const cabe = (d, e) => d.ancho * e <= MAX_LADO && d.alto * e <= MAX_LADO
            && d.ancho * d.alto * e * e <= MAX_PIXELES;

        if (!cabe(disenio, escala) && escala > 1) {
            escala = 1;
            aviso = 'Se bajó la resolución a 1× para no exceder el límite del navegador.';
        }
        while (!cabe(disenio, escala) && zoom > 15) {
            zoom -= 1;
            disenio = calcularDisenio(zoom);
            aviso = `Se bajó el detalle a zoom ${zoom} para no exceder el límite del navegador.`;
        }
        return { disenio, escala, aviso, ancho: Math.round(disenio.ancho * escala), alto: Math.round(disenio.alto * escala) };
    }

    // ---------------------------------------------------
    // Cuadro de opciones
    // ---------------------------------------------------
    function crearInterruptor(opcion, marcado) {
        const fila = document.createElement('label');
        fila.className = 'exp-opcion form-check form-switch';
        const entrada = document.createElement('input');
        entrada.type = 'checkbox';
        entrada.className = 'form-check-input';
        entrada.setAttribute('role', 'switch');
        entrada.dataset.opcion = opcion.id;
        entrada.checked = marcado;
        const texto = document.createElement('span');
        texto.textContent = opcion.texto;
        fila.append(entrada, texto);
        return fila;
    }

    function crearSelector(id, etiqueta, valores) {
        const caja = document.createElement('div');
        caja.className = 'exp-campo';
        const rotulo = document.createElement('label');
        rotulo.htmlFor = id;
        rotulo.textContent = etiqueta;
        const selector = document.createElement('select');
        selector.id = id;
        selector.className = 'form-select form-select-sm';
        for (const [valor, texto] of valores) {
            const opcion = document.createElement('option');
            opcion.value = String(valor);
            opcion.textContent = texto;
            selector.appendChild(opcion);
        }
        caja.append(rotulo, selector);
        return caja;
    }

    function construirModal() {
        const raiz = document.createElement('div');
        raiz.id = 'modalExportarImagen';
        raiz.className = 'reporte-modal';
        raiz.setAttribute('role', 'dialog');
        raiz.setAttribute('aria-modal', 'true');
        raiz.setAttribute('aria-labelledby', 'tituloExportarImagen');
        raiz.hidden = true;
        raiz.innerHTML = `
            <section class="reporte-tarjeta exp-tarjeta">
                <div class="reporte-encabezado">
                    <div>
                        <h2 id="tituloExportarImagen">Exportar mapa como imagen</h2>
                        <p class="reporte-ayuda mb-0">Elige qué incluir. La imagen abarca todo el aeropuerto con las pistas en horizontal.</p>
                    </div>
                    <button id="btnCerrarExportarImagen" class="reporte-cerrar" type="button" aria-label="Cerrar">&times;</button>
                </div>
                <form id="formExportarImagen" novalidate>
                    <div class="exp-seccion">
                        <div class="exp-titulo"><span>Nombres</span></div>
                        <div id="expOpcionesNombres" class="exp-rejilla"></div>
                    </div>
                    <div class="exp-seccion">
                        <div class="exp-titulo">
                            <span>Capas</span>
                            <span class="exp-atajos">
                                <button type="button" class="exp-atajo" data-atajo="todo">Marcar todo</button>
                                <button type="button" class="exp-atajo" data-atajo="nada">Quitar todo</button>
                            </span>
                        </div>
                        <div id="expOpcionesCapas" class="exp-rejilla"></div>
                    </div>
                    <div class="exp-seccion">
                        <div class="exp-titulo"><span>Calidad</span></div>
                        <div id="expAjustes" class="exp-ajustes"></div>
                        <p id="expEstimacion" class="reporte-ayuda mb-0 mt-2"></p>
                    </div>
                    <p id="expEstado" class="reporte-ayuda" role="status" hidden></p>
                    <p id="expError" class="reporte-error" role="alert" hidden></p>
                    <div class="reporte-acciones">
                        <button id="btnCancelarExportarImagen" class="reporte-boton reporte-boton-secundario" type="button">Cancelar</button>
                        <button id="btnGenerarImagen" class="reporte-boton reporte-boton-primario" type="submit">
                            <i class="bi bi-download me-1" aria-hidden="true"></i>Generar imagen
                        </button>
                    </div>
                </form>
            </section>`;
        document.body.appendChild(raiz);

        const ajustes = raiz.querySelector('#expAjustes');
        ajustes.append(
            crearSelector('expZoom', 'Detalle del mapa', [[16, 'Normal (zoom 16)'], [17, 'Alto (zoom 17)'], [18, 'Máximo (zoom 18)']]),
            crearSelector('expEscala', 'Resolución', [[1, 'Estándar (1×)'], [2, 'Alta definición (2×)']]),
            crearSelector('expFondo', 'Fondo', [['blanco', 'Blanco'], ['mapa', 'Gris del mapa'], ['transparente', 'Transparente (PNG)']]),
            crearSelector('expFormato', 'Formato', [['png', 'PNG (sin pérdida)'], ['jpeg', 'JPG (más ligero)']])
        );

        raiz.querySelector('#btnCerrarExportarImagen').addEventListener('click', cerrarModal);
        raiz.querySelector('#btnCancelarExportarImagen').addEventListener('click', cerrarModal);
        raiz.querySelector('#formExportarImagen').addEventListener('submit', evento => {
            evento.preventDefault();
            generarImagen();
        });
        raiz.addEventListener('change', actualizarEstimacion);
        raiz.addEventListener('click', evento => {
            const atajo = evento.target.closest('[data-atajo]');
            if (!atajo) return;
            raiz.querySelectorAll('input[data-opcion]').forEach(entrada => {
                entrada.checked = atajo.dataset.atajo === 'todo';
            });
        });
        return raiz;
    }

    function llenarModal() {
        const preferencias = leerPreferencias();
        const seleccion = preferencias.seleccion || {};
        const nombres = modal.querySelector('#expOpcionesNombres');
        const capas = modal.querySelector('#expOpcionesCapas');
        nombres.replaceChildren();
        capas.replaceChildren();

        for (const opcion of OPCIONES) {
            if (!opcionDisponible(opcion)) continue;
            const porDefecto = opcion.id === 'base'
                ? Boolean(window.map && window.capaMapaBase && window.map.hasLayer(window.capaMapaBase))
                : opcion.porDefecto !== false;
            const marcado = opcion.id === 'base' ? porDefecto : (opcion.id in seleccion ? Boolean(seleccion[opcion.id]) : porDefecto);
            (opcion.grupo === 'nombres' ? nombres : capas).appendChild(crearInterruptor(opcion, marcado));
        }

        const ajustes = Object.assign({}, AJUSTES_INICIALES, preferencias.ajustes || {});
        modal.querySelector('#expZoom').value = String(ajustes.zoom);
        modal.querySelector('#expEscala').value = String(ajustes.escala);
        modal.querySelector('#expFondo').value = ajustes.fondo;
        modal.querySelector('#expFormato').value = ajustes.formato;
        mostrarEstado('');
        mostrarError('');
        actualizarEstimacion();
    }

    function leerAjustes() {
        return {
            zoom: Number(modal.querySelector('#expZoom').value),
            escala: Number(modal.querySelector('#expEscala').value),
            fondo: modal.querySelector('#expFondo').value,
            formato: modal.querySelector('#expFormato').value
        };
    }

    function leerSeleccion() {
        const seleccion = {};
        modal.querySelectorAll('input[data-opcion]').forEach(entrada => {
            seleccion[entrada.dataset.opcion] = entrada.checked;
        });
        return seleccion;
    }

    function actualizarEstimacion() {
        if (!modal || !window.map) return;
        const ajustes = leerAjustes();
        const tamano = resolverTamano(ajustes.zoom, ajustes.escala);
        const megapixeles = (tamano.ancho * tamano.alto / 1e6).toFixed(0);
        modal.querySelector('#expEstimacion').textContent =
            `Tamaño aproximado: ${tamano.ancho.toLocaleString('es-MX')} × ${tamano.alto.toLocaleString('es-MX')} px (${megapixeles} MP).`
            + (tamano.aviso ? ` ${tamano.aviso}` : '');
    }

    function mostrarEstado(mensaje) {
        const elemento = modal.querySelector('#expEstado');
        elemento.textContent = mensaje;
        elemento.hidden = !mensaje;
    }

    function mostrarError(mensaje) {
        const elemento = modal.querySelector('#expError');
        elemento.textContent = mensaje;
        elemento.hidden = !mensaje;
    }

    function abrirModal() {
        if (!window.map) return;
        if (!window.htmlToImage) {
            alert('Falta /vendor/html-to-image/html-to-image.js para exportar la imagen.');
            return;
        }
        if (!modal) modal = construirModal();
        llenarModal();
        modal.hidden = false;
    }

    function cerrarModal() {
        if (ocupado || !modal) return;
        modal.hidden = true;
    }

    // ---------------------------------------------------
    // Pantalla de espera mientras se genera
    // ---------------------------------------------------
    function mostrarEspera(texto) {
        let capa = document.getElementById('exportandoImagenEspera');
        if (!capa) {
            capa = document.createElement('div');
            capa.id = 'exportandoImagenEspera';
            capa.setAttribute('role', 'status');
            capa.setAttribute('aria-live', 'polite');
            capa.innerHTML = '<div class="exp-espera-caja"><div class="spinner-border text-primary" aria-hidden="true"></div><p class="mb-0 fw-bold"></p></div>';
            document.body.appendChild(capa);
        }
        capa.querySelector('p').textContent = texto;
        capa.hidden = false;
    }

    function ocultarEspera() {
        const capa = document.getElementById('exportandoImagenEspera');
        if (capa) capa.hidden = true;
    }

    // ---------------------------------------------------
    // Estado del mapa: se guarda y se restaura
    // ---------------------------------------------------
    function renderizadores() {
        const mapa = window.map;
        const lista = new Set();
        if (mapa._renderer) lista.add(mapa._renderer);
        Object.values(mapa._paneRenderers || {}).forEach(r => lista.add(r));
        [window.renderRedVial, window.renderRutasPrevias, window.renderRutaActiva].forEach(r => r && lista.add(r));
        return Array.from(lista);
    }

    function refrescarRenderizadores() {
        for (const renderizador of renderizadores()) {
            try {
                if (typeof renderizador._update === 'function') renderizador._update();
                if (typeof renderizador._updatePaths === 'function') renderizador._updatePaths();
                else if (typeof renderizador._redraw === 'function') renderizador._redraw();
            } catch (_) { /* un renderizador sin dibujar no debe frenar la exportación */ }
        }
    }

    function actualizarEtiquetas() {
        // Los módulos de etiquetas son scripts clásicos: sus funciones son globales.
        const tareas = [
            window.recalcularTodasLasEtiquetas,
            window.recalcularEtiquetasEspeciales,
            window.actualizarEtiquetasPuntosDestino,
            window.actualizarEtiquetasSiguiendoVista
        ];
        for (const tarea of tareas) {
            if (typeof tarea === 'function') {
                try { tarea(); } catch (_) { /* se ignora */ }
            }
        }
    }

    function fijarInterruptor(id, valor) {
        const chk = document.getElementById(id);
        if (!chk || chk.checked === valor) return;
        chk.checked = valor;
        chk.dispatchEvent(new Event('change', { bubbles: true }));
    }

    async function esperarTeselas(contenedor) {
        const limite = Date.now() + 20000;
        await esperar(400);
        while (Date.now() < limite) {
            const pendientes = contenedor.querySelectorAll('img.leaflet-tile:not(.leaflet-tile-loaded)');
            if (!pendientes.length) return;
            await esperar(250);
        }
    }

    // ---------------------------------------------------
    // Generación
    // ---------------------------------------------------
    async function generarImagen() {
        if (ocupado) return;
        ocupado = true;
        mostrarError('');

        const mapa = window.map;
        const contenedor = mapa.getContainer();
        const html = document.documentElement;
        const seleccion = leerSeleccion();
        const ajustes = leerAjustes();
        guardarPreferencias({ seleccion, ajustes });

        const previo = {
            centro: mapa.getCenter(),
            zoom: mapa.getZoom(),
            minZoom: mapa.getMinZoom(),
            clases: contenedor.className,
            claseBody: document.body.className,
            estilo: contenedor.getAttribute('style'),
            interruptores: {},
            retina: L.Browser.retina,
            rellenos: renderizadores().map(r => [r, r.options.padding])
        };
        const boton = document.getElementById('btnGenerarImagen');
        if (boton) boton.disabled = true;

        try {
            mostrarEspera('Preparando el mapa…');
            await esperarFotograma();

            mapa.closePopup();
            if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
            contenedor.classList.remove('mapa-en-movimiento');
            document.body.classList.remove('mapa-en-movimiento');
            contenedor.classList.add('exp-limpio');

            // 1) Capas y nombres elegidos
            for (const opcion of OPCIONES) {
                if (!(opcion.id in seleccion)) continue;
                if (opcion.tipo === 'chk') {
                    const chk = document.getElementById(opcion.chk);
                    if (!chk) continue;
                    previo.interruptores[opcion.chk] = chk.checked;
                    fijarInterruptor(opcion.chk, seleccion[opcion.id]);
                } else if (!seleccion[opcion.id]) {
                    contenedor.classList.add(opcion.clase);
                }
            }

            // 2) Tamaño y encuadre
            const tamano = resolverTamano(ajustes.zoom, ajustes.escala);
            const { disenio, escala } = tamano;

            html.classList.add('exportando-imagen');
            contenedor.style.setProperty('width', `${disenio.ancho}px`, 'important');
            contenedor.style.setProperty('height', `${disenio.alto}px`, 'important');

            // Con 2× los canvas de Leaflet se dibujan al doble de resolución.
            L.Browser.retina = escala >= 2;
            // Sin relleno extra: un canvas del doble de lado ×4 de píxeles no cabe en el navegador.
            renderizadores().forEach(r => { r.options.padding = 0; });

            mapa.setMinZoom(Math.min(previo.minZoom, disenio.zoom));
            mapa.invalidateSize({ animate: false, pan: false });
            mapa.setView(disenio.centro, disenio.zoom, { animate: false });
            refrescarRenderizadores();
            actualizarEtiquetas();

            mostrarEspera('Cargando capas y nombres…');
            await esperarFotograma();
            await esperarTeselas(contenedor);
            if (document.fonts && document.fonts.ready) await document.fonts.ready;
            await esperar(700);
            actualizarEtiquetas();
            await esperarFotograma();

            // 3) Captura
            mostrarEspera(`Generando imagen de ${tamano.ancho.toLocaleString('es-MX')} × ${tamano.alto.toLocaleString('es-MX')} px…`);
            await esperarFotograma();

            const colorFondo = ajustes.fondo === 'blanco' ? '#ffffff'
                : ajustes.fondo === 'mapa' ? '#e6ebef'
                : (ajustes.formato === 'jpeg' ? '#ffffff' : undefined);

            const lienzo = await window.htmlToImage.toCanvas(contenedor, {
                width: disenio.ancho,
                height: disenio.alto,
                pixelRatio: escala,
                backgroundColor: colorFondo,
                cacheBust: false,
                filter: nodo => !(nodo.classList && (
                    nodo.classList.contains('leaflet-control-container')
                    || nodo.classList.contains('leaflet-popup-pane')
                    || nodo.classList.contains('gps-marcador')
                )),
                style: { position: 'static', margin: '0', transform: 'none' }
            });

            const tipo = ajustes.formato === 'jpeg' ? 'image/jpeg' : 'image/png';
            const blob = await new Promise(resolver => lienzo.toBlob(resolver, tipo, 0.95));
            lienzo.width = 0;
            lienzo.height = 0;
            if (!blob) throw new Error('El navegador no pudo crear el archivo (la imagen es demasiado grande). Baja la resolución o el detalle.');

            descargar(blob, ajustes.formato === 'jpeg' ? 'jpg' : 'png');
            if (modal) modal.hidden = true;
        } catch (error) {
            console.error('Exportar imagen:', error);
            mostrarError(`No se pudo generar la imagen: ${error && error.message ? error.message : error}`);
        } finally {
            // 4) Todo vuelve a como estaba
            try {
                html.classList.remove('exportando-imagen');
                contenedor.className = previo.clases;
                document.body.className = previo.claseBody;
                if (previo.estilo === null) contenedor.removeAttribute('style');
                else contenedor.setAttribute('style', previo.estilo);

                L.Browser.retina = previo.retina;
                previo.rellenos.forEach(([renderizador, relleno]) => { renderizador.options.padding = relleno; });
                for (const [id, valor] of Object.entries(previo.interruptores)) fijarInterruptor(id, valor);

                mapa.invalidateSize({ animate: false, pan: false });
                mapa.setView(previo.centro, previo.zoom, { animate: false });
                mapa.setMinZoom(previo.minZoom);
                refrescarRenderizadores();
                actualizarEtiquetas();
            } catch (error) {
                console.error('Exportar imagen: no se pudo restaurar el mapa', error);
            }
            ocultarEspera();
            if (boton) boton.disabled = false;
            ocupado = false;
        }
    }

    function descargar(blob, extension) {
        const ahora = new Date();
        const dos = n => String(n).padStart(2, '0');
        const sello = `${ahora.getFullYear()}${dos(ahora.getMonth() + 1)}${dos(ahora.getDate())}-${dos(ahora.getHours())}${dos(ahora.getMinutes())}`;
        const enlace = document.createElement('a');
        enlace.href = URL.createObjectURL(blob);
        enlace.download = `mapa-MMMX-${sello}.${extension}`;
        document.body.appendChild(enlace);
        enlace.click();
        enlace.remove();
        setTimeout(() => URL.revokeObjectURL(enlace.href), 60000);
    }

    // ---------------------------------------------------
    // Enlace con el botón flotante
    // ---------------------------------------------------
    const boton = document.getElementById(ID_BOTON);
    if (boton) boton.addEventListener('click', abrirModal);
    window.exportarMapaComoImagen = abrirModal;
})();