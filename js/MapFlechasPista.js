// =======================================================
// mapFlechasPista.js - Flechas de configuración de pistas (05 / 23)
// =======================================================
// Dibuja, a lo largo de TODA la longitud de cada pista, una hilera de
// flechas que apuntan en el sentido de operación de la configuración
// vigente (estimada del METAR en climaTraductor.js: "05" o "23").
//
// - Las flechas son polígonos geográficos dentro del contenedor que rota
//   con leaflet-rotate, así que siempre apuntan al rumbo real aunque el
//   usuario gire el mapa.
// - Su tamaño se calcula en píxeles y se regenera en cada zoom: se ven
//   igual de claras de lejos que de cerca.
// - El eje de cada pista se obtiene de la geometría de pistas.geojson
//   (no hay ángulos escritos a mano).
// - Se actualizan solas: al iniciar sesión y cada pocos minutos, sin
//   depender de que se abra el panel de clima.
(function () {
    'use strict';

    const URL_PISTAS = '/resources/pistas.geojson';
    const URL_CLIMA = '/api/clima/mmmx';
    const REFRESCO_MS = 5 * 60 * 1000;

    // Rumbo de operación (hacia donde avanzan las aeronaves) por configuración.
    const RUMBO_CONFIGURACION = { '05': 50, '23': 230 };

    // Tamaño de cada flecha, en píxeles de pantalla.
    const PX_SEPARACION = 90;
    const PX_LARGO = 30;
    const PX_ANCHO = 26;

    const NOMBRE_PANE = 'flechasPista';
    const METROS_POR_GRADO_LAT = 111320;

    let ejesPistas = null;      // geometría de cada pista (sin sentido aún)
    let promesaEjes = null;
    let configuracion = null;   // '05' | '23' | null (sin dato → sin flechas)
    let capa = null;
    let renderer = null;
    let temporizador = null;
    let zoomEnlazado = false;
    let numeroDibujo = 0;       // descarta dibujos viejos si llegan fuera de orden

    // ---------------------------------------------------
    // Geometría
    // ---------------------------------------------------

    // Eje principal de la pista (PCA sobre los vértices del polígono):
    // funciona aunque el polígono tenga más de 4 vértices.
    function calcularEje(feature) {
        const geom = feature && feature.geometry;
        if (!geom || geom.type !== 'Polygon') return null;

        let anillo = geom.coordinates[0].slice();
        const primero = anillo[0];
        const ultimo = anillo[anillo.length - 1];
        if (primero[0] === ultimo[0] && primero[1] === ultimo[1]) anillo.pop();
        if (anillo.length < 3) return null;

        const lat0 = anillo.reduce((a, p) => a + p[1], 0) / anillo.length;
        const lng0 = anillo.reduce((a, p) => a + p[0], 0) / anillo.length;
        const mPorGradoLng = METROS_POR_GRADO_LAT * Math.cos(lat0 * Math.PI / 180);

        // x = este, y = norte (metros respecto al centro de la pista)
        const puntos = anillo.map(p => ({
            x: (p[0] - lng0) * mPorGradoLng,
            y: (p[1] - lat0) * METROS_POR_GRADO_LAT
        }));

        let sxx = 0, syy = 0, sxy = 0;
        for (const p of puntos) {
            sxx += p.x * p.x;
            syy += p.y * p.y;
            sxy += p.x * p.y;
        }
        const angulo = 0.5 * Math.atan2(2 * sxy, sxx - syy);
        const ux = Math.cos(angulo);
        const uy = Math.sin(angulo);

        let minS = Infinity, maxS = -Infinity;
        for (const p of puntos) {
            const s = p.x * ux + p.y * uy;
            if (s < minS) minS = s;
            if (s > maxS) maxS = s;
        }

        return {
            nombre: feature.properties && feature.properties.nombre,
            lat0, lng0, mPorGradoLng, ux, uy, minS, maxS
        };
    }

    function diferenciaAngular(a, b) {
        const d = Math.abs(a - b) % 360;
        return d > 180 ? 360 - d : d;
    }

    // Orienta el eje hacia el rumbo de la configuración (05 → ~050°, 23 → ~230°).
    function orientarEje(eje, rumboObjetivo) {
        const rumboEje = (Math.atan2(eje.ux, eje.uy) * 180 / Math.PI + 360) % 360;
        if (diferenciaAngular(rumboEje, rumboObjetivo) <= 90) return eje;
        return Object.assign({}, eje, {
            ux: -eje.ux,
            uy: -eje.uy,
            minS: -eje.maxS,
            maxS: -eje.minS
        });
    }

    // Convierte (s, t) en el marco de la pista a [lat, lng]:
    // s = metros a lo largo del eje, t = metros hacia la derecha del eje.
    function aLatLng(eje, s, t) {
        const x = s * eje.ux + t * eje.uy;
        const y = s * eje.uy - t * eje.ux;
        return [
            eje.lat0 + y / METROS_POR_GRADO_LAT,
            eje.lng0 + x / eje.mPorGradoLng
        ];
    }

    function contornoFlecha(eje, s, largo, ancho) {
        const mitad = ancho / 2;
        return [
            aLatLng(eje, s + largo, 0),             // punta
            aLatLng(eje, s, mitad),                 // esquina trasera derecha
            aLatLng(eje, s + largo * 0.3, 0),       // muesca central
            aLatLng(eje, s, -mitad)                 // esquina trasera izquierda
        ];
    }

    // ---------------------------------------------------
    // Capa del mapa
    // ---------------------------------------------------

    function asegurarCapa() {
        const mapa = window.map;
        if (!mapa || typeof L === 'undefined') return false;
        if (capa) return true;

        let pane = mapa.getPane(NOMBRE_PANE);
        if (!pane) {
            // Mismo contenedor que rota con leaflet-rotate (ver mapConfig.js).
            pane = mapa.createPane(NOMBRE_PANE, mapa.getPane('overlayPane').parentNode);
        }
        pane.style.zIndex = '440';   // sobre la red vial base, bajo las rutas
        pane.style.pointerEvents = 'none';

        renderer = L.svg({ pane: NOMBRE_PANE, padding: 0.5 });
        capa = L.layerGroup().addTo(mapa);

        if (!zoomEnlazado) {
            zoomEnlazado = true;
            mapa.on('zoomend', () => { dibujar(); });
        }
        return true;
    }

    function cargarEjes() {
        if (ejesPistas) return Promise.resolve(ejesPistas);
        if (!promesaEjes) {
            promesaEjes = fetch(URL_PISTAS)
                .then(r => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))))
                .then(geojson => {
                    ejesPistas = (geojson.features || []).map(calcularEje).filter(Boolean);
                    return ejesPistas;
                })
                .catch(error => {
                    console.error('No se pudo leer pistas.geojson para las flechas:', error);
                    promesaEjes = null;
                    return null;
                });
        }
        return promesaEjes;
    }

    async function dibujar() {
        if (!asegurarCapa()) return;
        const mio = ++numeroDibujo;

        capa.clearLayers();
        if (!configuracion) return;

        const ejes = await cargarEjes();
        // Si mientras esperábamos cambió la configuración o hubo otro dibujo, este ya no aplica.
        if (!ejes || mio !== numeroDibujo || !configuracion) return;

        const mapa = window.map;
        const zoom = mapa.getZoom();
        const rumbo = RUMBO_CONFIGURACION[configuracion];

        for (const ejeBase of ejes) {
            const eje = orientarEje(ejeBase, rumbo);
            const metrosPorPx = 156543.03392 * Math.cos(eje.lat0 * Math.PI / 180) / Math.pow(2, zoom);
            const separacion = PX_SEPARACION * metrosPorPx;
            const largo = PX_LARGO * metrosPorPx;
            const ancho = PX_ANCHO * metrosPorPx;

            // Se ancla al inicio de la pista: al hacer pan las flechas no "saltan".
            let k = 0;
            for (let s = eje.minS + largo * 0.5; s + largo <= eje.maxS; s += separacion, k++) {
                const poligono = L.polygon(contornoFlecha(eje, s, largo, ancho), {
                    renderer,
                    interactive: false,
                    className: 'flecha-pista',
                    stroke: true,
                    color: '#ffffff',
                    weight: 1.2,
                    fillColor: '#28a745',
                    fillOpacity: 0.95
                }).addTo(capa);

                // Retraso escalonado: el pulso "viaja" en el sentido de la configuración.
                const elemento = poligono.getElement && poligono.getElement();
                if (elemento) elemento.style.animationDelay = `-${((k * 0.12) % 2.4).toFixed(2)}s`;
            }
        }
    }

    // ---------------------------------------------------
    // Configuración vigente (desde el clima)
    // ---------------------------------------------------

    function aplicarPistaEnUso(pista) {
        let conf = null;
        if (pista && pista.disponible) {
            conf = pista.configuracion;
            if (!conf && pista.texto) {
                const m = String(pista.texto).match(/\b(05|23)\b/);
                conf = m && m[1];
            }
        }
        const nueva = (conf && RUMBO_CONFIGURACION[conf] != null) ? conf : null;
        if (nueva === configuracion && capa && capa.getLayers().length) return Promise.resolve();
        configuracion = nueva;
        return dibujar();
    }

    async function consultarClima() {
        try {
            const respuesta = await fetch(URL_CLIMA, { credentials: 'same-origin' });
            if (respuesta.status === 401 || respuesta.status === 403) {
                limpiar();
                return;
            }
            const datos = await respuesta.json().catch(() => null);
            if (!respuesta.ok || !datos || !datos.ok || !datos.clima) return;
            await aplicarPistaEnUso(datos.clima.pistaEnUso);
        } catch (error) {
            // Sin red: se conservan las flechas actuales hasta el siguiente intento.
            console.warn('No se pudo actualizar la configuración de pistas:', error.message);
        }
    }

    function iniciar() {
        detener();
        consultarClima();
        temporizador = setInterval(() => {
            if (document.visibilityState === 'visible') consultarClima();
        }, REFRESCO_MS);
    }

    function detener() {
        if (temporizador) clearInterval(temporizador);
        temporizador = null;
    }

    function limpiar() {
        detener();
        configuracion = null;
        numeroDibujo++;
        if (capa) capa.clearLayers();
    }

    window.addEventListener('gps:sesion-lista', iniciar);
    window.addEventListener('gps:sesion-cerrada', limpiar);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && temporizador) consultarClima();
    });
    if (window.usuarioActual) iniciar();

    // Para que el panel de clima sincronice las flechas con lo que muestra.
    window.flechasPista = { aplicar: aplicarPistaEnUso, refrescar: consultarClima };
})();