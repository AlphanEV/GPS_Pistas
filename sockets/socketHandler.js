const presencia = require('../presencia/presenciaStore');

const SALA_ADMINS = 'presencia-admins';
const INTERVALO_DIFUSION_MS = 1000;      // agrupa cambios: máx. 1 envío por segundo
const INTERVALO_POSICION_MS = 1000;      // máx. 1 posición por segundo por conexión
const INTERVALO_REVISION_MS = 60 * 1000; // revalida que las conexiones admin sigan siendo admin

// La sesión de Express se comparte con Socket.IO (ver index.js). Se vuelve
// a leer del almacén en cada acción sensible porque el socket suele
// conectarse ANTES de que la persona inicie sesión, y para enterarse de
// cierres de sesión o cambios de rol.
function leerUsuarioDeSesion(socket) {
    return new Promise((resolve) => {
        const sesion = socket.request && socket.request.session;
        if (!sesion || typeof sesion.reload !== 'function') return resolve(null);
        sesion.reload((error) => {
            resolve(error || !sesion.usuario ? null : sesion.usuario);
        });
    });
}

module.exports = (io, radarStore) => {
    let temporizadorDifusion = null;

    function enviarListaAdmins() {
        io.in(SALA_ADMINS).fetchSockets().then((sockets) => {
            for (const s of sockets) {
                // Cada administrador recibe a todos menos a su propia conexión.
                s.emit('presencia:lista', presencia.listar({ excluirSocketId: s.id }));
            }
        }).catch(() => {});
    }

    function programarDifusion() {
        if (temporizadorDifusion) return;
        temporizadorDifusion = setTimeout(() => {
            temporizadorDifusion = null;
            enviarListaAdmins();
        }, INTERVALO_DIFUSION_MS);
    }

    // Si a alguien le quitan el permiso (o cierra sesión en otra pestaña)
    // deja de recibir la lista sin esperar a que reconecte.
    const revision = setInterval(async () => {
        try {
            const sockets = await io.in(SALA_ADMINS).fetchSockets();
            for (const s of sockets) {
                const usuario = await leerUsuarioDeSesion(s);
                
                // --- INICIO DE NUEVA LÓGICA DINÁMICA ---
                const config = usuario?.configuracion || {};
                const filtros = config.filtros || [];
                const puedeVer = usuario && (usuario.rol === 'admin' || filtros.includes('chkUsuariosConectados'));
                // --- FIN DE NUEVA LÓGICA DINÁMICA ---

                if (!puedeVer) {
                    s.leave(SALA_ADMINS);
                    s.emit('presencia:lista', []);
                }
            }
        } catch (_) {}
    }, INTERVALO_REVISION_MS);
    if (revision.unref) revision.unref();

    io.on('connection', (socket) => {
        let ultimaPosicionEn = 0;

        socket.on('radar:suscribir', () => {
            socket.join('radar-clientes');
            socket.emit('radar:estado', radarStore.estado());
        });

        socket.on('radar:desuscribir', () => {
            socket.leave('radar-clientes');
        });

        socket.on('notams:suscribir', () => {
            socket.join('notams-clientes');
        });

        socket.on('notams:desuscribir', () => {
            socket.leave('notams-clientes');
        });

        // ---------------------------------------------------------------
        // Presencia: qué usuarios están conectados y dónde (solo admin).
        // ---------------------------------------------------------------
        // Responde con un acuse { ok }. Si la sesión que trae ESTA conexión no
        // corresponde a un usuario (p. ej. la página se abrió antes de iniciar
        // sesión, así que el handshake no llevaba la cookie), ok es false y el
        // cliente se reconecta una vez para que el servidor pueda identificarlo.
        socket.on('presencia:iniciar', async (acuse) => {
            const responder = (ok) => { if (typeof acuse === 'function') acuse({ ok }); };
            const usuario = await leerUsuarioDeSesion(socket);
            if (!usuario) {
                if (presencia.quitarSocket(socket.id)) programarDifusion();
                return responder(false);
            }
            presencia.registrar(socket.id, usuario);
            programarDifusion();
            responder(true);
        });

        socket.on('presencia:posicion', (datos) => {
            const ahora = Date.now();
            if (ahora - ultimaPosicionEn < INTERVALO_POSICION_MS) return;
            if (!datos || typeof datos !== 'object') return;
            const aceptada = presencia.actualizarPosicion(socket.id, {
                lat: datos.lat,
                lng: datos.lng,
                precision: datos.precision,
                rumbo: datos.rumbo
            }, ahora);
            if (!aceptada) return;
            ultimaPosicionEn = ahora;
            programarDifusion();
        });

        socket.on('presencia:detener', () => {
            socket.leave(SALA_ADMINS);
            if (presencia.quitarSocket(socket.id)) programarDifusion();
        });

        socket.on('presencia:suscribir', async () => {
            const usuario = await leerUsuarioDeSesion(socket);
            const config = usuario?.configuracion || {};
            const filtros = config.filtros || [];
            const puedeVer = usuario && (usuario.rol === 'admin' || filtros.includes('chkUsuariosConectados'));
            if (!puedeVer) {
                socket.leave(SALA_ADMINS);
                return;
            }
            socket.join(SALA_ADMINS);
            socket.emit('presencia:lista', presencia.listar({ excluirSocketId: socket.id }));
        });

        socket.on('presencia:desuscribir', () => {
            socket.leave(SALA_ADMINS);
        });

        socket.on('disconnect', () => {
            if (presencia.quitarSocket(socket.id)) programarDifusion();
        }); 
    });
};
