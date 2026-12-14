// =======================================================
// mapClima.js - Panel de clima (METAR/TAF) y pista en uso de MMMX
// =======================================================
// Consume GET /api/clima/mmmx, que ya devuelve el METAR/TAF TRADUCIDO
// al español (ver clima/climaTraductor.js en el servidor). Este
// archivo solo arma el HTML del panel; no vuelve a interpretar el
// clima crudo.
(function () {
    'use strict';

    function escaparHTML(texto) {
        const div = document.createElement('div');
        div.textContent = texto == null ? '' : String(texto);
        return div.innerHTML;
    }

    function fila(etiqueta, valor) {
        if (!valor) return '';
        return `
            <div class="clima-fila">
                <span class="clima-etiqueta">${escaparHTML(etiqueta)}</span>
                <span class="clima-valor">${escaparHTML(valor)}</span>
            </div>`;
    }

    function bloqueTextoOriginal(texto) {
        if (!texto) return '';
        return `
            <details class="clima-original">
                <summary>Ver texto original</summary>
                <code>${escaparHTML(texto)}</code>
            </details>`;
    }

    function renderizarPistaEnUso(pista) {
        if (!pista) return '';
        if (!pista.disponible) {
            return `
                <div class="clima-pista clima-pista-sindato">
                    <i class="bi bi-signpost-2"></i>
                    <span>Pista en uso: no se pudo estimar (${escaparHTML(pista.motivo || 'sin datos suficientes')})</span>
                </div>`;
        }
        return `
            <div class="clima-pista">
                <i class="bi bi-signpost-2"></i>
                <span><strong>Pista en uso:</strong> ${escaparHTML(pista.texto)}</span>
            </div>
            <p class="clima-pista-nota">
                Estimado a partir del viento del METAR más reciente (rumbo ${escaparHTML(pista.rumboVientoGrados)}°${pista.origenViento === 'texto-original' ? ', leído del texto original' : ''}).
            </p>`;
    }

    function renderizarMetar(metar) {
        if (!metar) return '<p class="text-muted mb-0">Sin datos de METAR.</p>';
        return `
            <h6 class="clima-seccion-titulo">Condiciones actuales (METAR)</h6>
            ${fila('Observado', metar.observadoEn)}
            ${fila('Temperatura', metar.temperaturaC ? `${metar.temperaturaC}°C` : null)}
            ${fila('Punto de rocío', metar.puntoRocio && metar.puntoRocio.texto)}
            ${fila('Presión', metar.presion)}
            ${fila('Viento', metar.viento)}
            ${fila('Visibilidad', metar.visibilidad)}
            ${fila('Nubes', metar.nubes)}
            ${fila('Fenómenos', metar.fenomenos)}
            ${fila('Techo de nubes', metar.techoNubes)}
            ${fila('Sin traducir', metar.sinTraducir)}
            ${bloqueTextoOriginal(metar.textoOriginal)}`;
    }

    function renderizarPeriodoTaf(periodo, indice) {
        return `
            <div class="clima-periodo-taf">
                <p class="clima-periodo-titulo">Periodo ${indice + 1}${periodo.tipo ? ` · ${escaparHTML(periodo.tipo)}` : ''}</p>
                ${fila('Vigencia', periodo.periodo)}
                ${fila('Viento', periodo.viento)}
                ${fila('Visibilidad', periodo.visibilidad)}
                ${fila('Nubes', periodo.nubes)}
                ${fila('Fenómenos', periodo.fenomenos)}
                ${fila('Sin traducir', periodo.sinTraducir)}
                ${bloqueTextoOriginal(periodo.textoOriginal)}
            </div>`;
    }

    function renderizarTaf(taf) {
        if (!taf || !taf.periodos || !taf.periodos.length) {
            return '<h6 class="clima-seccion-titulo">Pronóstico (TAF)</h6><p class="text-muted mb-0">Sin periodos de pronóstico disponibles.</p>';
        }
        return `
            <h6 class="clima-seccion-titulo">Pronóstico (TAF)</h6>
            ${taf.periodos.map(renderizarPeriodoTaf).join('')}`;
    }

    function renderizarClima(clima) {
        const encabezado = `
            <div class="clima-encabezado">
                <strong>${escaparHTML(clima.aeropuertoNombre || clima.aeropuertoICAO)}</strong>
                <span class="text-muted">
                    ${escaparHTML(clima.aeropuertoICAO)}${clima.aeropuertoIATA ? ` / ${escaparHTML(clima.aeropuertoIATA)}` : ''}
                </span>
            </div>`;

        return `
            ${encabezado}
            ${renderizarPistaEnUso(clima.pistaEnUso)}
            <hr>
            ${renderizarMetar(clima.metar)}
            <hr>
            ${renderizarTaf(clima.taf)}`;
    }

    async function cargarClima() {
        const contenedor = document.getElementById('cuerpoClimaMMMX');
        if (!contenedor) return;

        contenedor.innerHTML = '<p class="text-muted mb-0">Cargando clima...</p>';
        try {
            const respuesta = await fetch('/api/clima/mmmx', { credentials: 'same-origin' });
            const datos = await respuesta.json().catch(() => null);

            if (!respuesta.ok || !datos || !datos.ok) {
                const mensaje = (datos && datos.error) || 'No se pudo obtener el clima.';
                contenedor.innerHTML = `<p class="text-danger mb-0">${escaparHTML(mensaje)}</p>`;
                return;
            }

            contenedor.innerHTML = renderizarClima(datos.clima);

            // Las flechas de las pistas se sincronizan con lo que muestra el panel
            // (también se limpian si ya no hay configuración estimable).
            if (window.flechasPista && datos.clima) {
                window.flechasPista.aplicar(datos.clima.pistaEnUso);
            }

        } catch (error) {
            console.error('Error cargando el clima de MMMX:', error);
            contenedor.innerHTML = '<p class="text-danger mb-0">Error de conexión al obtener el clima.</p>';
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        const boton = document.getElementById('btnClimaMMMX');
        if (!boton) return;

        boton.addEventListener('click', () => {
            cargarClima();
            const modal = bootstrap.Modal.getOrCreateInstance(document.getElementById('modalClimaMMMX'));
            modal.show();
        });
    });
})();