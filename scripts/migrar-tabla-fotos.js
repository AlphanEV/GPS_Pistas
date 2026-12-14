'use strict';

// -----------------------------------------------------------------------
// Migración de un solo uso: crea la tabla Fotos_Reporte si todavía no
// existe en la base de datos (por ejemplo, si el db.sync() del arranque
// normal del servidor no llegó a crearla).
//
// NO toca ninguna tabla existente (Reportes, Historial_Reporte, Usuarios,
// etc.): solo hace CREATE TABLE IF NOT EXISTS para Fotos_Reporte.
//
// Uso (desde la raíz del proyecto, con el .env presente):
//   node scripts/migrar-tabla-fotos.js
// -----------------------------------------------------------------------

const db = require('../config/db');
const FotoReporte = require('../models/FotoReporte');
// Necesario para que la asociación con Reporte quede registrada antes del
// sync (aunque para esta tabla en particular no es estrictamente
// obligatorio, mantiene todo consistente con el resto del proyecto).
require('../models/Reporte');

(async () => {
    try {
        await db.authenticate();
        console.log('Conexión a SQL Server establecida correctamente.');

        await FotoReporte.sync();
        console.log('Tabla "Fotos_Reporte" verificada/creada correctamente.');

        process.exit(0);
    } catch (error) {
        console.error('No se pudo crear la tabla "Fotos_Reporte":', error.message);
        console.error(error);
        process.exit(1);
    }
})();
