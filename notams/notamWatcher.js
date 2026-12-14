'use strict';

// =======================================================
// notamWatcher.js - Detecta cambios en Registro_Notams
// =======================================================
// SQL Server no nos avisa solo cuando cambia una tabla (a menos que
// actives Change Tracking / Service Broker, que requiere permisos a
// nivel servidor). La solución robusta y simple para este caso es un
// sondeo (polling) barato: cada POLL_MS se relee la tabla, se calcula
// un hash del listado y solo si cambió se emite por socket.io.
//
// Si más adelante habilitas SQL Server Change Tracking sobre
// Registro_Notams, este archivo es el único lugar que habría que
// tocar: en vez de "setInterval + hash" escucharías el cambio real y
// llamarías a notificarCambio() de inmediato.

const store = require('./notamStore');

const POLL_MS = Number(process.env.NOTAMS_POLL_MS) || 20000; // 20s por defecto
const SALA = 'notams-clientes';

let ultimoHash = null;

function iniciarVigilanciaNotams(io) {
    async function revisar() {
        try {
            const notams = await store.listar({ soloVigentes: true });
            const hashActual = store.calcularHashListado(notams);

            if (hashActual !== ultimoHash) {
                ultimoHash = hashActual;
                io.to(SALA).emit('notams:actualizar', { notams });
            }
        } catch (error) {
            console.error('Error revisando cambios en Registro_Notams:', error.message);
        }
    }

    // Primera lectura inmediata y luego cada POLL_MS
    revisar();
    setInterval(revisar, POLL_MS);
}

module.exports = { iniciarVigilanciaNotams };
