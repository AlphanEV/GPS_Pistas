// =======================================================
// mapNotams.js - Capa de NOTAMs sobre recursos reales
// (pistas, rodajes, posiciones, plataformas)
// =======================================================
(function iniciarCapaNotams() {
    'use strict';

    // -------------------------------------------------------
    // 0. PANE PROPIO (mismo truco que mapCapasEspeciales.js:
    //    hermano de overlayPane para no desfasarse al rotar el mapa)
    //    Solo para las FORMAS del NOTAM (polígonos, líneas, círculo de
    //    radio): al ser trazos vectoriales, rotan solos junto con el pane.
    //    Los PINES (L.marker) NO usan este pane -- ver sección 4, van en
    //    el markerPane estándar (sin rotación), igual que los aviones y
    //    el ícono del usuario.
    // -------------------------------------------------------
    const contenedorPanesRotables = window.map.getPane('overlayPane').parentNode;
    const paneNotams = window.map.getPane('paneNotams') || window.map.createPane('paneNotams', contenedorPanesRotables);
    paneNotams.style.zIndex = 410; // por encima de vialidades destacadas (400)

    window.capaNotams = window.capaNotams || L.layerGroup();
    let notamsSinUbicacion = [];
    let frameRotacionNotams = null;

    // -------------------------------------------------------
    // 1. ÍNDICES CLIENTE: código de texto -> feature real
    //    (los mismos recursos que ya usan mapProhibidos.js /
    //    mapCapasEspeciales.js / routeEngine.js)
    // -------------------------------------------------------
    const indicePista = new Map();       // "05R/23L" -> feature
    const indiceRodaje = new Map();      // "A5" -> [features]
    const indicePosicion = new Map();    // "POSICION 81" -> feature
    const indicePlataforma = new Map();  // "PLATAFORMA CENTRAL" -> feature

    let centroAerodromo = null; // fallback para NOTAMs que no se pudieron ubicar

    function normalizar(texto) {
        return String(texto || '')
            .toUpperCase()
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .trim();
    }

    function indexarPistas(geojson) {
        if (!geojson) return;
        turf.featureEach(geojson, feature => {
            const nombre = feature.properties && (feature.properties.nombre || feature.properties.name);
            if (nombre) indicePista.set(normalizar(nombre), feature);
        });
    }

    function indexarRodajes(geojson) {
        if (!geojson) return;
        turf.featureEach(geojson, feature => {
            const ref = feature.properties && feature.properties.ref;
            if (!ref) return;
            const clave = normalizar(ref);
            if (!indiceRodaje.has(clave)) indiceRodaje.set(clave, []);
            indiceRodaje.get(clave).push(feature);
        });
    }

    function indexarPorNombre(geojson, mapaDestino) {
        if (!geojson) return;
        turf.featureEach(geojson, feature => {
            const nombre = feature.properties && feature.properties.name;
            if (nombre) mapaDestino.set(normalizar(nombre), feature);
        });
    }

    function featuresParaUbicacion(ubicacion) {
        const clave = normalizar(ubicacion.codigo);
        switch (ubicacion.tipo) {
            case 'pista': return indicePista.has(clave) ? [indicePista.get(clave)] : [];
            case 'rodaje': return indiceRodaje.get(clave) || [];
            case 'posicion': return indicePosicion.has(clave) ? [indicePosicion.get(clave)] : [];
            case 'plataforma': return indicePlataforma.has(clave) ? [indicePlataforma.get(clave)] : [];
            default: return [];
        }
    }

    // -------------------------------------------------------
    // 1b. RECORTE DEL TRAMO CERRADO (no la vialidad completa)
    // -------------------------------------------------------
    // A partir de notam.limites ({desde, hasta}, ver notamParser.js),
    // se buscan los puntos donde el rodaje/pista principal cruza (o
    // pasa más cerca de) cada límite, y se recorta solo la porción
    // entre esos dos puntos con turf.lineSlice. Si no se puede acotar
    // con confianza, se devuelve null y el llamador dibuja la vialidad
    // completa tal como antes (repliegue seguro).

    // Tolerancia única para "esto es la misma intersección/límite" cuando
    // las geometrías no se tocan exactamente. Se calibró con casos reales
    // del propio aeródromo: cruces rodaje-rodaje digitalizados por separado
    // (p. ej. D con B, ~50m de separación) y límites de posición/plataforma,
    // que son polígonos que pasan a cierta distancia del eje de la calle de
    // rodaje contigua (p. ej. POSICION 68, ~120m). 150m cubre ambos casos
    // sin ser tan amplia como para "pescar" un cruce equivocado con otro
    // tramo lejano del mismo ref.
    const TOLERANCIA_LIMITE_METROS = 150;

    function primerPuntoInterseccion(lineaPrincipal, featuresLimite) {
        let mejorPuntoGlobal = null;
        let mejorDistanciaGlobal = TOLERANCIA_LIMITE_METROS;

        for (const featureLimite of featuresLimite) {
            try {
                // 1. INTERSECCIÓN MATEMÁTICA REAL (máxima confianza): si de
                // verdad se cruzan -- aunque no compartan un nodo digitalizado
                // en ese punto exacto -- se usa ese cruce de inmediato, sin
                // seguir buscando en el resto de features límite.
                if (featureLimite.geometry && featureLimite.geometry.type !== 'Point') {
                    const interseccion = turf.lineIntersect(lineaPrincipal, featureLimite);
                    if (interseccion.features.length > 0) return interseccion.features[0];
                }

                // 2. VÉRTICE MÁS CERCANO DENTRO DE TOLERANCIA: cubre tanto
                // nodos topológicos compartidos (distancia ~0, siempre gana)
                // como cruces/límites que no se tocan exactamente por cómo
                // se digitalizó cada recurso por separado (rodaje-rodaje,
                // rodaje-posición, rodaje-plataforma...). Se compara contra
                // TODOS los features límite y se conserva el mejor de todos,
                // no el primero que pase la tolerancia, para no preferir un
                // punto peor solo por venir del primer feature de la lista.
                for (const verticeLimite of turf.coordAll(featureLimite)) {
                    const cercano = turf.nearestPointOnLine(lineaPrincipal, turf.point(verticeLimite), { units: 'meters' });
                    if (cercano && cercano.properties.dist < mejorDistanciaGlobal) {
                        mejorDistanciaGlobal = cercano.properties.dist;
                        mejorPuntoGlobal = cercano;
                    }
                }
            } catch (error) { /* geometría incompatible o malformada: se prueba el siguiente feature límite */ }
        }
        return mejorPuntoGlobal;
    }

    // Algunos rodajes están partidos en varios "ways" de OSM que se
    // conectan por sus extremos. Se unen en una sola LineString continua
    // (solo si de verdad conectan) para poder recortar aunque el cierre
    // cruce más de un segmento fuente.
    function unirSegmentosConectados(features) {
        if (features.length === 1) return features[0];

        const TOLERANCIA = 1e-7;
        const mismoParaje = (a, b) => Math.abs(a[0] - b[0]) < TOLERANCIA && Math.abs(a[1] - b[1]) < TOLERANCIA;

        const restantes = features.slice(1);
        let coords = features[0].geometry.coordinates.slice();
        let progreso = true;

        while (restantes.length && progreso) {
            progreso = false;
            for (let i = 0; i < restantes.length; i++) {
                const candidato = restantes[i].geometry.coordinates;
                const inicio = coords[0];
                const fin = coords[coords.length - 1];

                if (mismoParaje(fin, candidato[0])) coords = coords.concat(candidato.slice(1));
                else if (mismoParaje(fin, candidato[candidato.length - 1])) coords = coords.concat(candidato.slice(0, -1).reverse());
                else if (mismoParaje(inicio, candidato[candidato.length - 1])) coords = candidato.slice(0, -1).concat(coords);
                else if (mismoParaje(inicio, candidato[0])) coords = candidato.slice(1).reverse().concat(coords);
                else continue;

                restantes.splice(i, 1);
                progreso = true;
                break;
            }
        }

        if (restantes.length) return null; // quedaron huecos: no son realmente continuos, no se inventa la unión
        return turf.lineString(coords);
    }

    function recortarPorLimites(segmentosPrincipales, limites) {
        if (!limites) return null;

        const featuresDesde = featuresParaUbicacion(limites.desde);
        const featuresHasta = featuresParaUbicacion(limites.hasta);
        if (!featuresDesde.length || !featuresHasta.length) return null;

        // Caso simple: un solo segmento fuente ya contiene los dos límites.
        for (const segmento of segmentosPrincipales) {
            if (!segmento.geometry || segmento.geometry.type !== 'LineString') continue;
            const puntoDesde = primerPuntoInterseccion(segmento, featuresDesde);
            const puntoHasta = primerPuntoInterseccion(segmento, featuresHasta);
            if (puntoDesde && puntoHasta) {
                try { return turf.lineSlice(puntoDesde, puntoHasta, segmento); } catch (error) { /* se intenta lo siguiente */ }
            }
        }

        // El cierre cruza más de un segmento fuente del mismo ref: se
        // intentan unir en una sola línea continua y recortar sobre esa.
        if (segmentosPrincipales.length > 1) {
            const unida = unirSegmentosConectados(segmentosPrincipales);
            if (unida) {
                const puntoDesde = primerPuntoInterseccion(unida, featuresDesde);
                const puntoHasta = primerPuntoInterseccion(unida, featuresHasta);
                if (puntoDesde && puntoHasta) {
                    try { return turf.lineSlice(puntoDesde, puntoHasta, unida); } catch (error) { /* no se pudo */ }
                }
            }
        }

        return null; // no se pudo acotar con confianza: mejor repliegue que un recorte adivinado
    }

    // -------------------------------------------------------
    // 2. ESTILO SEGÚN ESTADO DE VIGENCIA
    // -------------------------------------------------------
    function estiloParaEstado(estado, vigenciaDetalle) {
        if (estado === 'VIGENTE') {
            if (vigenciaDetalle === 'VIGENTE_INACTIVO') {
                // Dentro del rango B)-C), pero fuera de la ventana horaria
                // del campo D): ahora mismo no está bloqueando de verdad.
                // Línea y relleno en naranja (no amarillo): el amarillo se
                // confundía con el color de las aeronaves en tierra sobre
                // el mapa. Mismo tono que el marcador
                // (.notam-pulso-vigente-inactivo en style.css) y el badge
                // del popup (bg-notam-naranja).
                return { color: '#f97316', weight: 3, fillColor: '#f97316', fillOpacity: 0.18, dashArray: '4,5' };
            }
            // Vigente y activo (dentro de la ventana horaria real, o sin
            // horario D restringido): rojo, como cualquier cierre real.
            return { color: '#dc2626', weight: 4, fillColor: '#dc2626', fillOpacity: 0.35, dashArray: '8,6' };
        }
        if (estado === 'PROGRAMADO') {
            return { color: '#d97706', weight: 3, fillColor: '#f59e0b', fillOpacity: 0.22, dashArray: '2,7' };
        }
        return { color: '#6b7280', weight: 2, fillColor: '#9ca3af', fillOpacity: 0.12, dashArray: '1,7' }; // VENCIDO/DESCONOCIDO
    }

    // Estilo para NOTAMs que NO son cierre (luces, frecuencias, avisos
    // varios...): mismo color siempre, sin importar el estado, porque
    // aquí no aplica la semántica de "riesgo de cierre" -- solo informa.
    const ESTILO_INFO = { color: '#0891b2', weight: 2, fillColor: '#0891b2', fillOpacity: 0.12, dashArray: '3,5' };

    // Opciones del globo de cada NOTAM. El ancho real lo controla el CSS
    // (.notam-popup) para que en pantallas chicas nunca se salga del recuadro;
    // autoPan lo acomoda dentro de la vista sin taparse con la barra superior.
    const OPCIONES_POPUP_NOTAM = {
        maxWidth: 320,
        minWidth: 0,
        className: 'notam-popup-leaflet',
        autoPanPaddingTopLeft: [12, 80],
        autoPanPaddingBottomRight: [12, 12]
    };

    function escaparHTML(texto) {
        const div = document.createElement('div');
        div.textContent = String(texto || '');
        return div.innerHTML;
    }

    function formatearFecha(iso) {
        if (!iso) return '—';
        const fecha = new Date(iso);
        if (Number.isNaN(fecha.getTime())) return '—';
        return fecha.toLocaleString('es-MX', { timeZone: 'UTC', hour12: false }) + ' UTC';
    }

    // Etiqueta visible del estado: cuando está VIGENTE, se distingue si
    // además está dentro de la ventana horaria del campo D) (ACTIVO) o
    // fuera de ella (INACTIVO, aunque sigue dentro de B)-C).
    function etiquetaEstado(notam) {
        if (notam.estado === 'VIGENTE' && notam.vigenciaDetalle === 'VIGENTE_INACTIVO') return 'VIGENTE (INACTIVO)';
        if (notam.estado === 'VIGENTE' && notam.vigenciaDetalle === 'VIGENTE_ACTIVO') return 'VIGENTE (ACTIVO)';
        return notam.estado;
    }

    function construirPopupHTML(notam) {
        // "warning" de Bootstrap es amarillo puro: para VIGENTE_INACTIVO se
        // usa una clase propia (bg-notam-naranja, definida en style.css)
        // para no confundirse con el amarillo de las aeronaves en tierra.
        const colorBadge = notam.vigenciaDetalle === 'VIGENTE_INACTIVO'
            ? 'notam-naranja'
            : ({ VIGENTE: 'danger', PROGRAMADO: 'warning', VENCIDO: 'secondary' }[notam.estado] || 'dark');
        const avisoInformativo = !notam.esCierre
            ? '<div class="text-info small mb-1">ℹ NOTAM informativo (no representa un cierre)</div>'
            : '';
        const avisoHorario = notam.horario && notam.horario.crudo
            ? `<div class="small text-muted mb-1">Horario (D): ${escaparHTML(notam.horario.crudo)}</div>`
            : '';
        return `
            <div class="notam-popup">
                <div class="d-flex justify-content-between align-items-center mb-1">
                    <strong>${escaparHTML(notam.idNotam)}</strong>
                    <span class="badge bg-${colorBadge}">${escaparHTML(etiquetaEstado(notam))}</span>
                </div>
                <div class="small text-muted mb-2">${formatearFecha(notam.fechaInicio)}<br>→ ${formatearFecha(notam.fechaFin)}</div>
                ${avisoHorario}
                ${avisoInformativo}
                <div class="mb-2"><strong>Contenido:</strong> ${escaparHTML(notam.contenido)}</div>
                <details>
                    <summary class="small text-primary" style="cursor:pointer;">Ver traducción completa</summary>
                    <div class="small mt-1" style="white-space:pre-wrap;">${escaparHTML(notam.traduccion)}</div>
                </details>
            </div>
        `;
    }

    // -------------------------------------------------------
    // 2b. SEPARACIÓN DE MARCADORES SUPERPUESTOS
    //
    //    Cuando dos o más NOTAM caen sobre el mismo rodaje, vialidad o
    //    pista, su punto "centro" (bounds/centroide del mismo recurso) es
    //    idéntico y los pines terminaban exactamente encima uno del otro.
    //    Aquí se detecta esa colisión y se separa el marcador en espiral
    //    alrededor del punto real -- lo suficiente para que no se encimen,
    //    pero se mantienen cerca del lugar real que representan. Solo se
    //    mueve el PIN; el polígono/línea resaltada del cierre y el círculo
    //    de radio (si lo hay) siguen dibujándose en su posición real.
    // -------------------------------------------------------
    const SEPARACION_MINIMA_METROS = 14;
    const PASO_SEPARACION_METROS = 12;

    function desplazarPunto(latlng, metros, anguloRad) {
        const radioTierra = 6378137;
        const dLat = (metros * Math.cos(anguloRad)) / radioTierra;
        const dLng = (metros * Math.sin(anguloRad)) / (radioTierra * Math.cos(latlng.lat * Math.PI / 180));
        return L.latLng(
            latlng.lat + (dLat * 180 / Math.PI),
            latlng.lng + (dLng * 180 / Math.PI)
        );
    }

    function separarSiSeEncima(centro, puntosOcupados) {
        let punto = centro;
        let intento = 0;
        while (
            puntosOcupados.some(p => p.distanceTo(punto) < SEPARACION_MINIMA_METROS) &&
            intento < 10
        ) {
            intento++;
            const angulo = intento * 137.508 * Math.PI / 180; // ángulo dorado: reparte bien alrededor
            const radio = PASO_SEPARACION_METROS * Math.sqrt(intento); // crece en espiral
            punto = desplazarPunto(centro, radio, angulo);
        }
        puntosOcupados.push(punto);
        return punto;
    }

    function tieneUbicacionValida(notam) {
        const tieneCoordenadas = notam.coordenadas
            && Number.isFinite(notam.coordenadas.lat)
            && Number.isFinite(notam.coordenadas.lon);
        const tieneRecurso = (notam.ubicaciones || []).some(ubicacion => featuresParaUbicacion(ubicacion).length > 0);
        return tieneCoordenadas || tieneRecurso;
    }

    function actualizarListadoNotamsSinUbicacion(lista) {
        notamsSinUbicacion = (lista || []).filter(notam => !tieneUbicacionValida(notam));
        const boton = document.getElementById('btnNotamsSinUbicacion');
        if (!boton) return;
        const contador = document.getElementById('contadorNotamsSinUbicacion');
        if (contador) contador.textContent = String(notamsSinUbicacion.length);
        boton.title = `NOTAMs sin ubicación (${notamsSinUbicacion.length})`;
        boton.setAttribute('aria-label', `Abrir NOTAMs sin ubicación (${notamsSinUbicacion.length})`);
        boton.disabled = notamsSinUbicacion.length === 0;
    }

    function renderizarNotamsSinUbicacion() {
        const contenedor = document.getElementById('listaNotamsSinUbicacion');
        if (!contenedor) return;
        if (!notamsSinUbicacion.length) {
            contenedor.innerHTML = '<p class="text-muted mb-0">No hay NOTAMs sin ubicación válida.</p>';
            return;
        }
        contenedor.innerHTML = notamsSinUbicacion.map(notam => `
            <article class="notam-tarjeta border rounded-3 p-3 mb-2">
                <div class="d-flex justify-content-between gap-2 align-items-start">
                    <strong>${escaparHTML(notam.idNotam)}</strong>
                    <span class="badge bg-secondary">${escaparHTML(etiquetaEstado(notam))}</span>
                </div>
                <div class="small text-muted mt-1">${formatearFecha(notam.fechaInicio)}<br>→ ${formatearFecha(notam.fechaFin)}</div>
                <div class="mt-2"><strong>Contenido:</strong> ${escaparHTML(notam.contenido)}</div>
                <details class="mt-2">
                    <summary class="small text-primary" style="cursor:pointer;">Ver traducción completa</summary>
                    <div class="small mt-1" style="white-space:pre-wrap;">${escaparHTML(notam.traduccion)}</div>
                </details>
            </article>
        `).join('');
    }

    // -------------------------------------------------------
    // 3. DIBUJADO (se vuelve a llamar en cada refresco/socket)
    // -------------------------------------------------------
    function dibujarNotams(lista) {
        window.capaNotams.clearLayers();
        actualizarListadoNotamsSinUbicacion(lista);

        // Puntos ya ocupados por un pin en este redibujado, para separar los
        // que caigan encima uno de otro (ver sección 2b).
        const puntosOcupados = [];

        // Antes solo se dibujaban los cierres reales (esCierre). Ahora
        // también se muestran los NOTAM informativos (luces, frecuencias,
        // avisos varios...), pero en su propio estilo/ícono -- ver
        // ESTILO_INFO y el branching de "esCierre" más abajo.
        const notamsAMostrar = lista || [];

        notamsAMostrar.forEach(notam => {
          try {
            const esCierre = !!notam.esCierre;
            const featuresYaDibujadas = new Set();
            let centro = null;
            const estilo = esCierre ? estiloParaEstado(notam.estado, notam.vigenciaDetalle) : ESTILO_INFO;
            const popupHTML = construirPopupHTML(notam);

            (notam.ubicaciones || []).forEach(ubicacion => {
                const segmentos = featuresParaUbicacion(ubicacion).filter(f => !featuresYaDibujadas.has(f));
                if (!segmentos.length) return;
                segmentos.forEach(f => featuresYaDibujadas.add(f));

                // Por defecto se dibuja cada segmento completo (comportamiento
                // previo). Si es un rodaje y el NOTAM trae "entre X y Y", se
                // intenta recortar solo el tramo real dentro de esa vialidad;
                // si no se puede acotar con confianza, se deja el repliegue.
                let geometriasADibujar = segmentos;
                if (ubicacion.tipo === 'rodaje' && notam.limites) {
                    const recorte = recortarPorLimites(segmentos, notam.limites);
                    if (recorte) geometriasADibujar = [recorte];
                }

                geometriasADibujar.forEach(geometria => {
                    if (esCierre) {
                        // Cierre real: sí se resalta la vialidad/tramo completo,
                        // porque físicamente representa una zona no transitable.
                        const capa = L.geoJSON(geometria, {
                            pane: 'paneNotams',
                            style: () => estilo
                        }).addTo(window.capaNotams);
                        capa.bindPopup(popupHTML, OPCIONES_POPUP_NOTAM);

                        if (!centro) {
                            try { centro = capa.getBounds().getCenter(); } catch (error) { /* geometría sin bounds válidos */ }
                        }
                    } else if (!centro) {
                        // Informativo: NO se resalta la vialidad completa (sería
                        // engañoso -- ej. una luz fundida no es un cierre), solo
                        // se usa la geometría para ubicar el punto del marcador.
                        try {
                            const [lng, lat] = turf.centroid(geometria).geometry.coordinates;
                            centro = L.latLng(lat, lng);
                        } catch (error) { /* geometría sin centroide calculable */ }
                    }
                });
            });

            // Un marcador "pulsante" único por NOTAM, para que sea clicable
            // aunque el zoom esté alejado y el polígono/línea se vea muy chico.
            if (centro) {
                // Separamos el PIN si cae encima de otro ya colocado (mismo
                // rodaje/vialidad/pista con varios NOTAM); el resaltado del
                // tramo/polígono ya se dibujó arriba en su posición real.
                const puntoMarcador = separarSiSeEncima(centro, puntosOcupados);
                // "vigente" + inactivo por horario D) usa su propia clase
                // (ámbar fijo, sin animación de alerta) en vez de la del
                // vigente activo (rojo pulsante) -- ver estilos/style.css.
                const claveEstadoIcono = notam.estado === 'VIGENTE' && notam.vigenciaDetalle === 'VIGENTE_INACTIVO'
                    ? 'vigente-inactivo'
                    : notam.estado.toLowerCase();
                const iconoHTML = esCierre
                    ? `<div class="notam-pulso notam-pulso-${claveEstadoIcono}"></div>`
                    : `<div class="notam-pulso notam-pulso-info">ℹ</div>`;
                const marcador = L.marker(puntoMarcador, {
                    // Sin "pane" -> usa el markerPane estándar de Leaflet,
                    // el mismo pane sin rotación donde viven los aviones y
                    // el ícono del usuario. leaflet-rotate recalcula su
                    // posición en pantalla en cada evento "rotate" para que
                    // el pin se quede clavado en su coordenada real. Si se
                    // deja en paneNotams (un pane que SÍ rota junto con el
                    // mapa), la corrección de rotación se aplica dos veces
                    // y el punto termina "flotando" fuera de su lugar.
                    icon: L.divIcon({
                        className: 'notam-icono-contenedor',
                        html: iconoHTML,
                        iconSize: [20, 20],
                        iconAnchor: [10, 10]
                    })
                }).addTo(window.capaNotams);
                marcador.bindPopup(popupHTML, OPCIONES_POPUP_NOTAM);
            } else if (notam.coordenadas && Number.isFinite(notam.coordenadas.lat) && Number.isFinite(notam.coordenadas.lon)) {
                // No hay pista/rodaje/posición/plataforma que dibujar, pero el
                // propio NOTAM trae coordenadas reales (obstáculos, luces,
                // torres...: ver campo "Coordenadas del centro del área
                // afectada" o, como último repliegue, la línea Q). Se ubica
                // ahí en vez de caer al centro genérico del aeródromo.
                const puntoCoordenadaReal = L.latLng(notam.coordenadas.lat, notam.coordenadas.lon);
                // El círculo de radio (si lo hay) representa el área real
                // afectada y se dibuja en la coordenada real, sin desplazar;
                // solo el PIN se separa si cae encima de otro.
                const puntoCoordenada = separarSiSeEncima(puntoCoordenadaReal, puntosOcupados);
                const marcador = L.marker(puntoCoordenada, {
                    // Mismo motivo que el marcador anterior: sin pane
                    // propio, usa el markerPane sin rotación para no
                    // desplazarse al girar el mapa.
                    icon: L.divIcon({
                        className: 'notam-icono-contenedor',
                        html: `<div class="notam-pulso notam-pulso-coordenada">◎</div>`,
                        iconSize: [22, 22],
                        iconAnchor: [11, 11]
                    })
                }).addTo(window.capaNotams);

                if (notam.coordenadas.radioNm) {
                    L.circle(puntoCoordenadaReal, {
                        pane: 'paneNotams',
                        radius: notam.coordenadas.radioNm * 1852, // millas náuticas -> metros
                        color: estilo.color,
                        weight: 1,
                        dashArray: '4,6',
                        fillOpacity: 0.05
                    }).addTo(window.capaNotams);
                }

                marcador.bindPopup(popupHTML.replace(
                    '<strong>Contenido:</strong>',
                    '<div class="text-primary small mb-1">◎ Ubicado por coordenadas del NOTAM (sin recurso catalogado en el mapa)</div><strong>Contenido:</strong>'
                ), OPCIONES_POPUP_NOTAM);
            }
          } catch (error) {
              // CLAVE: un NOTAM con datos raros (geometría inválida, coordenadas
              // corruptas, etc.) ya NO tumba el dibujado de todos los NOTAMs que
              // venían después de él en la lista -- solo se salta este y sigue.
              console.error(`No se pudo dibujar el NOTAM ${notam && notam.idNotam}:`, error);
          }
        });
    }

    window.actualizarNotams = dibujarNotams; // por si otro módulo necesita forzar un refresco

    // -------------------------------------------------------
    // 4. CARGA EN DOS TIEMPOS
    //
    //    Los recursos geográficos (/resources/*.geojson) son públicos y se
    //    cargan de inmediato. Los NOTAMs NO: /api/notams exige sesión.
    //
    //    Antes todo se pedía de un solo golpe al cargar la página, o sea
    //    ANTES del login: el servidor respondía 401, la respuesta se
    //    descartaba en silencio y nunca se reintentaba. Por eso los NOTAMs
    //    solo aparecían si recargabas la página ya con la sesión abierta.
    //
    //    Ahora esperamos el evento 'gps:sesion-lista' que dispara auth.js
    //    y pedimos los NOTAMs en ese momento, sin recargar nada.
    // -------------------------------------------------------
    let recursosListos = false;
    let cargaPendiente = false;

    async function cargarNotamsDelServidor() {
        // Si el mapa todavía no terminó de indexar pistas/rodajes, anotamos
        // la intención y la resolvemos en cuanto los recursos estén listos.
        if (!recursosListos) { cargaPendiente = true; return; }

        try {
            const respuesta = await fetch('/api/notams', {
                headers: { Accept: 'application/json' },
                cache: 'no-store'
            });

            // Sin sesión todavía: no es un error, solo aún no toca.
            if (respuesta.status === 401 || respuesta.status === 403) return;
            if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);

            const datos = await respuesta.json();
            if (datos && datos.ok) {
                dibujarNotams(datos.notams);
            }
        } catch (error) {
            console.error('No se pudieron cargar los NOTAMs:', error.message);
        }
    }

    // Por si otro módulo necesita forzar una recarga desde el servidor.
    window.recargarNotams = cargarNotamsDelServidor;

    function limpiarNotams() {
        window.capaNotams.clearLayers();
        notamsSinUbicacion = [];
        actualizarListadoNotamsSinUbicacion(notamsSinUbicacion);
    }

    Promise.all([
        fetch('/resources/pistas.geojson').then(r => r.json()).catch(() => null),
        fetch('/resources/red_vascular_unida_con_peso.geojson').then(r => r.json()).catch(() => null),
        fetch('/resources/posiciones.geojson').then(r => r.json()).catch(() => null),
        fetch('/resources/plataformas.geojson').then(r => r.json()).catch(() => null),
        fetch('/resources/zona_principal.geojson').then(r => r.json()).catch(() => null)
    ]).then(([dataPistas, dataRodajes, dataPosiciones, dataPlataformas, dataZonaPrincipal]) => {

        indexarPistas(dataPistas);
        indexarRodajes(dataRodajes);
        indexarPorNombre(dataPosiciones, indicePosicion);
        indexarPorNombre(dataPlataformas, indicePlataforma);

        if (dataZonaPrincipal) {
            try {
                const centro = turf.centroid(dataZonaPrincipal).geometry.coordinates; // [lng, lat]
                centroAerodromo = L.latLng(centro[1], centro[0]);
            } catch (error) { console.warn('No se pudo calcular el centro del aeródromo:', error.message); }
        }

        // Visible por defecto (checkbox "Ver NOTAMs" viene marcado en el HTML)
        window.capaNotams.addTo(window.map);

        recursosListos = true;

        // -------------------------------------------------------
        // 5. TIEMPO REAL: mismo socket compartido que mapAeronaves.js
        // -------------------------------------------------------
        const socket = window.gpsSocket || io({ transports: ['websocket', 'polling'] });
        window.gpsSocket = socket;

        socket.emit('notams:suscribir');
        socket.on('notams:actualizar', payload => {
            dibujarNotams(payload && payload.notams);
        });
        socket.on('connect', () => socket.emit('notams:suscribir'));

        // Si la sesión ya estaba abierta (o el evento llegó primero), vamos.
        if (cargaPendiente || window.usuarioActual) {
            cargaPendiente = false;
            cargarNotamsDelServidor();
        }
    }).catch(err => console.error('Error preparando la capa de NOTAMs:', err))
      .finally(() => {
          if (typeof window.notificarModuloMapaListo === 'function') {
              window.notificarModuloMapaListo('notams');
          }
      });

    // Al iniciar sesión (o al cambiar de usuario) pedimos los NOTAMs.
    // No usamos { once: true }: si alguien cierra sesión y entra otro
    // usuario, hay que volver a pedirlos.
    window.addEventListener('gps:sesion-lista', cargarNotamsDelServidor);

    // Al cerrar sesión el mapa no debe conservar NOTAMs del usuario anterior.
    window.addEventListener('gps:sesion-cerrada', limpiarNotams);

    // -------------------------------------------------------
    // 6. FILTRO (checkbox del panel de control)
    // -------------------------------------------------------
    document.addEventListener('DOMContentLoaded', () => {
        const chk = document.getElementById('chkNotams');
        actualizarListadoNotamsSinUbicacion(notamsSinUbicacion);
        if (chk) {
            chk.addEventListener('change', function (e) {
                if (e.target.checked) window.capaNotams.addTo(window.map);
                else window.map.removeLayer(window.capaNotams);
            });
        }

        const boton = document.getElementById('btnNotamsSinUbicacion');
        if (boton) {
            boton.addEventListener('click', () => {
                renderizarNotamsSinUbicacion();
                const modal = bootstrap.Modal.getOrCreateInstance(document.getElementById('modalNotamsSinUbicacion'));
                modal.show();
            });
        }
    });

    // -------------------------------------------------------
    // 7. SINCRONIZAR PINS AL ROTAR EL MAPA
    // -------------------------------------------------------
    // Los pines de NOTAM (L.marker, sin "pane" propio) viven en el mismo
    // markerPane sin rotación que usan los aviones y el ícono del usuario.
    // Igual que en mapAeronaves.js, forzamos su update() en cada frame de
    // rotación para que se recalcule su posición en pantalla y no se
    // queden pegados a su lugar anterior mientras el mapa gira.
    window.map.on('rotate', () => {
        if (frameRotacionNotams !== null) return;
        frameRotacionNotams = requestAnimationFrame(() => {
            window.capaNotams.eachLayer(capa => {
                if (typeof capa.update === 'function') capa.update();
            });
            frameRotacionNotams = null;
        });
    });

})();