// =======================================================
// simularPosicion.js - Herramienta de PRUEBA (opt-in)
// =======================================================
// Solo se activa si la URL trae ?simular=1. Permite colocar un marcador
// arrastrable en el mapa y usarlo como "mi posición" para la función de
// usuarios conectados, sin necesidad de GPS ni de moverse. Es útil para
// verificar la presencia con varias personas/dispositivos de prueba.
//
// Solo cambia la posición que se ENVÍA al servidor para la presencia: no
// toca el resto de la app (la ruta, el destino y el marcador de GPS real
// siguen usando el GPS del dispositivo). Se usa un marcador arrastrable en
// vez de un clic porque el clic del mapa ya lo usa main.js para elegir destinos.
(function iniciarSimulacion() {
    'use strict';

    if (!/[?&]simular=1(&|$)/.test(window.location.search)) return;

    const original = window.obtenerUbicacionUsuarioActual;
    let activo = false;
    let simulada = null;      // { lat, lng }
    let marcador = null;
    let caja = null;

    function crearCaja() {
        caja = document.createElement('label');
        caja.id = 'simularPosicionControl';
        caja.hidden = true;
        Object.assign(caja.style, {
            position: 'fixed', left: '10px', bottom: '96px', zIndex: '1000',
            display: 'flex', gap: '8px', alignItems: 'center', maxWidth: '260px',
            padding: '8px 12px', borderRadius: '12px', background: 'rgba(255,255,255,.96)',
            boxShadow: '0 2px 10px rgba(0,0,0,.3)', font: '600 13px system-ui, sans-serif',
            color: '#0f172a', cursor: 'pointer'
        });

        const interruptor = document.createElement('input');
        interruptor.type = 'checkbox';
        interruptor.style.cssText = 'width:18px;height:18px;flex:0 0 auto';
        interruptor.addEventListener('change', () => alternar(interruptor.checked));

        const texto = document.createElement('span');
        texto.textContent = 'Simular mi posición (arrastra el marcador naranja)';

        caja.append(interruptor, texto);
        document.body.appendChild(caja);
    }

    function alternar(encendido) {
        activo = encendido;
        if (!activo) {
            if (marcador) { window.map.removeLayer(marcador); marcador = null; }
            simulada = null;
            return;
        }
        const centro = window.map.getCenter();
        simulada = { lat: centro.lat, lng: centro.lng };
        marcador = L.marker([simulada.lat, simulada.lng], {
            draggable: true,
            zIndexOffset: 900,
            icon: L.divIcon({
                className: '',
                html: '<div style="width:22px;height:22px;border-radius:50%;background:#f97316;border:3px solid #fff;box-shadow:0 0 0 2px #f97316,0 2px 6px rgba(0,0,0,.4)"></div>',
                iconSize: [22, 22],
                iconAnchor: [11, 11]
            })
        }).addTo(window.map);
        marcador.bindTooltip('Posición simulada', { direction: 'top' });
        marcador.on('drag dragend', () => {
            const p = marcador.getLatLng();
            simulada = { lat: p.lat, lng: p.lng };
        });
    }

    // Solo cambia lo que devuelve la ubicación cuando la simulación está activa.
    window.obtenerUbicacionUsuarioActual = function () {
        if (activo && simulada) {
            return { lat: simulada.lat, lng: simulada.lng, accuracy: 5, timestamp: Date.now() };
        }
        return typeof original === 'function' ? original.apply(this, arguments) : null;
    };

    function iniciar() {
        crearCaja();
        window.addEventListener('gps:sesion-lista', () => { caja.hidden = false; });
        window.addEventListener('gps:sesion-cerrada', () => {
            caja.hidden = true;
            caja.querySelector('input').checked = false;
            alternar(false);
        });
        if (window.usuarioActual) caja.hidden = false;
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
    else iniciar();
})();
