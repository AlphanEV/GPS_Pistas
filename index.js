const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit'); // Cambiado a camelCase por convención
const compression = require('compression');
const session = require('express-session');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const radarStore = require('./radar/radarStore');
const { iniciarRadarLocal } = require('./radar/localRadar');
const usuarioStore = require('./usuarios/usuarioStore');
const rolStore = require('./usuarios/rolStore')

const db = require('./config/db'); 
const dbNotams = require('./config/dbNotams'); 
const dbClima = require('./config/dbClima'); 
const { Usuario, Reporte, HistorialReporte } = require('./models');
const { asegurarEsquema } = require('./reportes/esquema');

const { router: rutasRouter } = require('./rutas/rutas');
const activarSockets = require('./sockets/socketHandler');
const { iniciarVigilanciaNotams } = require('./notams/notamWatcher');
const { iniciarServicioLocalNotams, detenerServicioLocalNotams } = require('./notams/notamIALocalProceso');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
let detenerRadarLocal = () => {};
app.set('io', io);
app.set('radarStore', radarStore);

if (process.env.NODE_ENV === 'production') {
    app.set('trust proxy', 1);
}

// =======================================================
// INICIO BLOQUE DE SEGURIDAD (Helmet y Rate Limit)
// =======================================================

// 1. Activar cabeceras de seguridad HTTP
app.use(helmet({
    contentSecurityPolicy: false // Desactivado temporalmente para no bloquear Leaflet ni mapas externos
}));

// 2. Limitar peticiones generales (evitar DDoS básico)
const limitadorGeneral = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutos
    max: 500, // Límite por IP
    message: { ok: false, error: 'Demasiadas peticiones desde esta IP, intenta de nuevo más tarde.' }
});
app.use('/api/', limitadorGeneral);

// 3. Limitador estricto para el login (evitar fuerza bruta)
const limitadorLogin = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutos
    max: 10, // Máximo 10 intentos
    message: { ok: false, error: 'Demasiados intentos de inicio de sesión fallidos.' }
});
app.use('/api/auth/login', limitadorLogin);

// =======================================================
// FIN BLOQUE DE SEGURIDAD
// =======================================================

app.use(compression());

const sessionMiddleware = session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 12 * 60 * 60 * 1000 
    }
});
app.use(sessionMiddleware);
io.engine.use(sessionMiddleware);

// Middlewares estáticos
app.use('/js', express.static(path.join(__dirname, 'js')));
app.use('/estilos', express.static(path.join(__dirname, 'estilos')));
app.use('/resources', express.static(path.join(__dirname, 'resources')));
app.use('/vendor', express.static(path.join(__dirname, 'vendor'), {
    immutable: true,
    maxAge: '30d'
}));

app.get('/service-worker.js', (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.sendFile(path.join(__dirname, 'service-worker.js'));
});
app.get('/manifest.webmanifest', (req, res) => {
    res.sendFile(path.join(__dirname, 'manifest.webmanifest'));
});

// 2. MONTAJE CORREGIDO
app.use('/', rutasRouter);

// Inicializar Sockets
activarSockets(io, radarStore); 

const PUERTO = Number(process.env.PORT) || 3001;

const iniciarServidor = async () => {
    detenerRadarLocal = iniciarRadarLocal(io, radarStore);

    server.listen(PUERTO, () => {
        console.log(`Servidor GPS Pistas disponible en el puerto ${PUERTO}`);
    });

    try {
        await db.authenticate();
        console.log('Conexión a SQL Server establecida correctamente.');
        await db.sync();
        console.log('Modelos validados contra la base de datos.');
        await asegurarEsquema();
        console.log('Esquema de reportes verificado (columnas al día).');
        await rolStore.asegurarRolesBase();
        await usuarioStore.crearUsuarioSemillaSiHaceFalta();
    } catch (error) {
        console.error('No se pudo inicializar la base de datos de GPS Pistas:', error.message);
    }

    try {
        await dbNotams.authenticate();
        console.log('Conexión a la base de NOTAMs establecida correctamente.');
    } catch (errorNotams) {
        console.error('No se pudo conectar a la base de NOTAMs:', errorNotams.message);
    }

    try {
        await dbClima.authenticate();
        console.log('Conexión a la base de Clima establecida correctamente.');
    } catch (errorClima) {
        console.error('No se pudo conectar a la base de Clima:', errorClima.message);
    }

    try {
        await iniciarServicioLocalNotams();
        iniciarVigilanciaNotams(io);
    } catch (error) {
        console.error('No se pudo iniciar la vigilancia de NOTAMs:', error.message);
    }
};

iniciarServidor();

process.on('SIGINT', () => { detenerRadarLocal(); detenerServicioLocalNotams(); process.exit(0); });
process.on('SIGTERM', () => { detenerRadarLocal(); detenerServicioLocalNotams(); process.exit(0); });