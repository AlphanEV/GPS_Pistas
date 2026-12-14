(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.RouteEngine = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';

    class MinHeap {
        constructor() {
            this.data = [];
        }

        push(value, score, cost) {
            this.data.push({ value, score, cost });
            this._up(this.data.length - 1);
        }

        pop() {
            if (this.data.length === 0) return null;
            const top = this.data[0];
            const bottom = this.data.pop();
            if (this.data.length > 0) {
                this.data[0] = bottom;
                this._down(0);
            }
            return top;
        }

        _up(index) {
            while (index > 0) {
                const parent = (index - 1) >> 1;
                if (this.data[parent].score <= this.data[index].score) break;
                [this.data[parent], this.data[index]] = [this.data[index], this.data[parent]];
                index = parent;
            }
        }

        _down(index) {
            const length = this.data.length;
            while ((index << 1) + 1 < length) {
                const left = (index << 1) + 1;
                const right = left + 1;
                const smallest = right < length && this.data[right].score < this.data[left].score
                    ? right
                    : left;
                if (this.data[index].score <= this.data[smallest].score) break;
                [this.data[index], this.data[smallest]] = [this.data[smallest], this.data[index]];
                index = smallest;
            }
        }

        get length() {
            return this.data.length;
        }
    }

    function coordenadasNodo(id) {
        const [lng, lat] = String(id).split(',').map(Number);
        return { lat, lng };
    }

    function distanciaHaversine(idA, idB) {
        const a = coordenadasNodo(idA);
        const b = coordenadasNodo(idB);
        const rad = Math.PI / 180;
        const dLat = (b.lat - a.lat) * rad;
        const dLng = (b.lng - a.lng) * rad;
        const lat1 = a.lat * rad;
        const lat2 = b.lat * rad;
        const senoLat = Math.sin(dLat / 2);
        const senoLng = Math.sin(dLng / 2);
        const h = senoLat * senoLat + Math.cos(lat1) * Math.cos(lat2) * senoLng * senoLng;
        return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
    }

    function claveArista(a, b) {
        return a < b ? `${a}|${b}` : `${b}|${a}`;
    }

    function reconstruirCamino(parents, parentEdges, startId, endId, costoTotal) {
        const ids = [];
        const edges = [];
        let current = endId;

        while (current) {
            ids.push(current);
            if (current === startId) break;
            const edge = parentEdges.get(current);
            if (!edge) return null;
            edges.push(edge);
            current = parents.get(current);
        }

        ids.reverse();
        edges.reverse();
        return { ids, edges, costoTotal };
    }

    function buscarRuta(grafo, startId, endId, opciones = {}) {
        if (!grafo || !grafo.has(startId) || !grafo.has(endId)) return null;
        if (startId === endId) return { ids: [startId], edges: [], costoTotal: 0 };

        const heuristic = opciones.heuristic || distanciaHaversine;
        const edgeAllowed = opciones.edgeAllowed || (() => true);
        const edgeCost = opciones.edgeCost || (edge => edge.cost);
        const open = new MinHeap();
        const gScores = new Map([[startId, 0]]);
        const parents = new Map();
        const parentEdges = new Map();

        open.push(startId, heuristic(startId, endId), 0);

        while (open.length > 0) {
            const current = open.pop();
            if (current.cost > (gScores.get(current.value) ?? Infinity)) continue;
            if (current.value === endId) {
                return reconstruirCamino(parents, parentEdges, startId, endId, current.cost);
            }

            for (const edge of grafo.get(current.value) || []) {
                if (!edgeAllowed(edge, current.value)) continue;
                const stepCost = Number(edgeCost(edge, current.value));
                if (!Number.isFinite(stepCost) || stepCost < 0) continue;

                const candidate = current.cost + stepCost;
                if (candidate >= (gScores.get(edge.target) ?? Infinity)) continue;

                gScores.set(edge.target, candidate);
                parents.set(edge.target, current.value);
                parentEdges.set(edge.target, { ...edge, source: current.value });
                open.push(edge.target, candidate + heuristic(edge.target, endId), candidate);
            }
        }

        return null;
    }

    function conjuntoAristas(ruta) {
        return new Set((ruta && ruta.ids ? ruta.ids : []).slice(0, -1).map((id, index) => {
            return claveArista(id, ruta.ids[index + 1]);
        }));
    }

    function similitudAristas(rutaA, rutaB) {
        const a = conjuntoAristas(rutaA);
        const b = conjuntoAristas(rutaB);
        if (a.size === 0 && b.size === 0) return 1;
        let interseccion = 0;
        for (const edge of a) if (b.has(edge)) interseccion++;
        const union = a.size + b.size - interseccion;
        return union === 0 ? 1 : interseccion / union;
    }

    return {
        buscarRuta,
        claveArista,
        conjuntoAristas,
        coordenadasNodo,
        distanciaHaversine,
        similitudAristas
    };
});

(function (engine) {
    'use strict';

    const RAD = Math.PI / 180;
    const R = 6371000;

    const acotar = (n, a, b) => Math.max(a, Math.min(b, n));
    const distancia = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
    const rumbo = (a, b) => Math.atan2(b.x - a.x, b.y - a.y) / RAD;
    const diferencia = (a, b) => ((a - b + 540) % 360) - 180;
    const clave = p => `${p.lng},${p.lat}`;

    engine.crearSeguimiento = function (coords, idsRed = []) {
        if (!coords || coords.length < 2) return null;

        const origen = coords[0];
        const escalaX = R * RAD * Math.cos(origen.lat * RAD);

        const proyectar = p => ({
            x: (p.lng - origen.lng) * escalaX,
            y: (p.lat - origen.lat) * R * RAD
        });

        const desproyectar = p => ({
            lat: origen.lat + p.y / (R * RAD),
            lng: origen.lng + p.x / escalaX
        });

        const red = new Set(idsRed);
        const puntos = [];

        for (const p of coords) {
            if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) {
                return null;
            }

            const q = { ...proyectar(p), ...p };

            if (
                !puntos.length
                || distancia(q, puntos[puntos.length - 1]) > 0.05
            ) {
                puntos.push(q);
            }
        }

        if (puntos.length < 2) return null;

        const segmentos = [];
        let total = 0;

        for (let i = 0; i < puntos.length - 1; i++) {
            const a = puntos[i];
            const b = puntos[i + 1];
            const largo = distancia(a, b);

            segmentos.push({
                a,
                b,
                largo,
                inicio: total,
                i,
                esRed: red.has(clave(a)) && red.has(clave(b))
            });

            total += largo;
        }

        function sobreSegmento(s, t) {
            return {
                x: s.a.x + (s.b.x - s.a.x) * t,
                y: s.a.y + (s.b.y - s.a.y) * t
            };
        }

        function puntoEn(metros) {
            const m = acotar(metros, 0, total);

            const s = segmentos.find(
                segmento => segmento.inicio + segmento.largo >= m
            ) || segmentos[segmentos.length - 1];

            return sobreSegmento(
                s,
                acotar((m - s.inicio) / s.largo, 0, 1)
            );
        }

        function candidatos(p) {
            return segmentos.map(s => {
                const dx = s.b.x - s.a.x;
                const dy = s.b.y - s.a.y;

                const t = acotar(
                    (
                        (p.x - s.a.x) * dx
                        + (p.y - s.a.y) * dy
                    ) / (s.largo * s.largo),
                    0,
                    1
                );

                const q = sobreSegmento(s, t);

                return {
                    ...s,
                    q,
                    metros: s.inicio + t * s.largo,
                    distancia: distancia(p, q),
                    rumbo: rumbo(s.a, s.b)
                };
            });
        }

        // Los giros se obtienen de la geometría de la ruta.
        // No dependen de hacia dónde apunta el teléfono.
        const giros = [];
        let ultimoCandidato = -Infinity;

        for (let i = 1; i < segmentos.length; i++) {
            if (!segmentos[i - 1].esRed || !segmentos[i].esRed) {
                continue;
            }

            const m = segmentos[i].inicio;

            const angulo = diferencia(
                rumbo(puntoEn(m), puntoEn(m + 12)),
                rumbo(puntoEn(m - 12), puntoEn(m))
            );

            if (Math.abs(angulo) < 35) continue;

            const anterior = giros[giros.length - 1];

            if (
                anterior
                && m - ultimoCandidato < 18
                && Math.sign(angulo) === Math.sign(anterior.angulo)
            ) {
                if (Math.abs(angulo) > Math.abs(anterior.angulo)) {
                    Object.assign(anterior, {
                        metros: m,
                        angulo
                    });
                }
            } else {
                giros.push({
                    metros: m,
                    angulo
                });
            }

            ultimoCandidato = m;
        }

        let progreso = 0;
        let confirmado = false;
        let buenas = 0;
        let fuera = 0;
        let fueraDesde = 0;

        let ultimaMarca = 0;
        let ultimaAceptada = 0;
        let ultimoIntento = -Infinity;

        let anterior = null;
        let ancla = null;
        let rumboMovimiento = null;
        let rumboEn = 0;
        let propuesta = null;
        let resultado = null;

        const primeraRed = segmentos.find(s => s.esRed);

        const limiteInicial = Math.max(
            50,
            2 * (primeraRed ? primeraRed.inicio : 0) + 30
        );

        function actualizar(fix, ahora = Date.now()) {
            const raw = {
                lat: fix.lat,
                lng: fix.lng
            };

            const p = proyectar(raw);
            const precision = fix.accuracy;
            const marca = fix.timestamp;

            const base = {
                punto: raw,
                ajustado: false,
                fiable: false,
                progreso,
                restante: total - progreso,
                recalcular: false,
                llegada: false
            };

            function terminar(aviso) {
                resultado = {
                    ...base,
                    aviso
                };

                return resultado;
            }

            if (
                !Number.isFinite(marca)
                || ahora - marca > 10000
                || marca > ahora + 2000
            ) {
                buenas = 0;
                fuera = 0;

                return terminar('Esperando una lectura GPS reciente');
            }

            if (marca <= ultimaMarca) {
                return {
                    ...(resultado || terminar('Esperando GPS')),
                    recalcular: false
                };
            }

            ultimaMarca = marca;

            if (
                !Number.isFinite(precision)
                || precision <= 0
                || precision > 20
            ) {
                buenas = 0;
                fuera = 0;
                ancla = null;

                return terminar('GPS impreciso: sin ajuste a la ruta');
            }

            const dt = anterior
                ? (marca - anterior.marca) / 1000
                : 0;

            const movimiento = anterior
                ? distancia(p, anterior.p)
                : 0;

            if (
                anterior
                && dt > 0
                && dt < 10
                && movimiento > 30 + dt * 35
            ) {
                buenas = 0;
                fuera = 0;

                return terminar('Salto de GPS: verificando posición');
            }

            anterior = { p, marca };

            if (dt > 15) {
                buenas = 0;
                fuera = 0;
                ancla = null;
                rumboMovimiento = null;
            }

            if (
                Number.isFinite(fix.heading)
                && Number.isFinite(fix.speed)
                && fix.speed >= 1.2
            ) {
                rumboMovimiento = fix.heading;
                rumboEn = marca;
            } else if (
                ancla
                && marca - ancla.marca <= 20000
                && distancia(p, ancla.p)
                    >= Math.max(8, precision, ancla.precision)
            ) {
                rumboMovimiento = rumbo(ancla.p, p);
                rumboEn = marca;
                ancla = null;
            }

            if (!ancla || marca - ancla.marca > 20000) {
                ancla = {
                    p,
                    marca,
                    precision
                };
            }

            const direccion = marca - rumboEn <= 10000
                ? rumboMovimiento
                : null;

            const todos = candidatos(p);

            const distanciaRed = Math.min(
                ...todos.map(c => c.distancia)
            );

            // Recalcular solo ante un desvío sostenido:
            // tres lecturas, al menos dos segundos y precisión suficiente.
            if (distanciaRed > Math.max(25, precision * 2)) {
                if (fuera === 0) fueraDesde = marca;

                fuera++;
                buenas = 0;

                if (
                    fuera >= 3
                    && marca - fueraDesde >= 2000
                    && ahora - ultimoIntento >= 10000
                ) {
                    base.recalcular = true;
                    ultimoIntento = ahora;
                }

                return terminar(
                    'Fuera del trazado: comprobando desvío'
                );
            }

            fuera = 0;

            const desdeAceptada = (marca - ultimaAceptada) / 1000;
            const recuperar = confirmado && desdeAceptada > 15;

            const avanceMaximo = Math.max(
                35,
                movimiento * 1.8 + 15,
                (Number.isFinite(fix.speed) ? fix.speed : 8)
                    * Math.min(desdeAceptada, 15) * 1.8 + 15
            );

            let cercanos = todos.filter(c =>
                c.distancia <= Math.min(12, Math.max(6, precision))
                && (
                    !confirmado
                        ? c.metros <= limiteInicial
                        : recuperar || (
                            c.metros >= progreso - 12
                            && c.metros <= progreso + avanceMaximo
                        )
                )
            );

            const candidatosGeometricos = cercanos;

            if (direccion !== null) {
                cercanos = cercanos.filter(c =>
                    Math.abs(diferencia(c.rumbo, direccion)) <= 70
                );
            }

            cercanos.sort((a, b) =>
                (a.distancia + (a.esRed ? 0 : 3))
                - (b.distancia + (b.esRed ? 0 : 3))
            );

            const mejor = cercanos[0];

            if (!mejor) {
                buenas = 0;

                return terminar(
                    'Comprueba posición y sentido de marcha'
                );
            }

            const ambiguo = candidatosGeometricos.some(c =>
                c.esRed === mejor.esRed
                && Math.abs(c.metros - mejor.metros) > 25
                && Math.abs(c.distancia - mejor.distancia)
                    < Math.max(3, precision / 2)
            );

            if (ambiguo) {
                buenas = 0;

                return terminar(
                    'Cruce ambiguo: verificando posición'
                );
            }

            if (
                propuesta === null
                || Math.abs(mejor.metros - propuesta)
                    <= Math.max(35, movimiento * 2 + 15)
            ) {
                buenas++;
            } else {
                buenas = 1;
            }

            propuesta = mejor.metros;

            if (buenas < 3) {
                return terminar('Verificando posición en la ruta');
            }

            if (recuperar && buenas === 3) {
                progreso = mejor.metros;
            } else {
                progreso = Math.max(progreso, mejor.metros);
            }

            progreso = acotar(progreso, 0, total);
            confirmado = true;
            ultimaAceptada = marca;

            base.fiable = true;
            base.progreso = progreso;
            base.restante = total - progreso;

            // El ajuste es visual y conservador.
            // No ajustar conectores artificiales ni rumbo desconocido.
            base.ajustado = mejor.esRed
                && precision <= 15
                && mejor.distancia <= 8
                && direccion !== null;

            if (base.ajustado) {
                base.punto = desproyectar(mejor.q);
            }

            base.llegada = base.restante <= 12
                && precision <= 15
                && distancia(p, puntos[puntos.length - 1]) <= 12;

            return terminar(
                mejor.esRed
                    ? ''
                    : 'Enlace aproximado fuera de la red; comprueba el acceso'
            );
        }

        function instruccion() {
            const r = resultado;

            if (!r || !r.fiable) {
                return {
                    texto: r ? r.aviso : 'Esperando GPS',
                    detalle: 'Se conserva la posición GPS real',
                    icono: 'bi-geo-alt'
                };
            }

            if (r.llegada) {
                return {
                    texto: 'Has llegado a tu destino',
                    detalle: '',
                    icono: 'bi-flag-fill'
                };
            }

            const giro = giros.find(g => g.metros >= progreso - 5);

            let texto = 'Continúa por el trazado';
            let icono = 'bi-arrow-up';
            let detalle = `${Math.round(total - progreso)} m restantes`;

            if (giro) {
                const metros = Math.max(
                    0,
                    Math.round(giro.metros - progreso)
                );

                const accion = Math.abs(giro.angulo) >= 150
                    ? 'cambia de sentido'
                    : `gira a la ${
                        giro.angulo > 0 ? 'derecha' : 'izquierda'
                    }`;

                icono = Math.abs(giro.angulo) >= 150
                    ? 'bi-arrow-return-left'
                    : giro.angulo > 0
                        ? 'bi-arrow-right'
                        : 'bi-arrow-left';

                texto = metros <= 8
                    ? accion
                    : metros <= 60
                        ? `En ${metros} m, ${accion}`
                        : 'Continúa por el trazado';

                if (metros > 60) {
                    detalle = `En ${metros} m, ${accion} · ${detalle}`;
                    icono = 'bi-arrow-up';
                }
            } else {
                texto = 'Continúa hacia el destino';
            }

            if (r.aviso) {
                texto = r.aviso;
                icono = 'bi-info-circle';
            }

            return {
                texto,
                detalle,
                icono
            };
        }

        function pendientes() {
            const s = segmentos.find(
                segmento => segmento.inicio + segmento.largo > progreso
            );

            if (!s) {
                const fin = desproyectar(puntoEn(total));
                return [fin, fin];
            }

            return [
                desproyectar(puntoEn(progreso)),
                ...puntos.slice(s.i + 1).map(p => ({
                    lat: p.lat,
                    lng: p.lng
                }))
            ];
        }

        return {
            actualizar,
            instruccion,
            pendientes,
            total,
            giros
        };
    };
})(
    typeof window !== 'undefined'
        ? window.RouteEngine
        : module.exports
);