// config/dbNotams.js
const { Sequelize } = require('sequelize');
require('dotenv').config();

// Conexión SEPARADA de config/db.js: los NOTAM viven en otro servidor
// SQL Server, con un usuario de solo lectura. Por eso
// nunca llamamos aquí a .sync() ni hacemos INSERT/UPDATE/DELETE: ese
// usuario probablemente ni siquiera tiene permisos de escritura.
const dbNotams = new Sequelize(
    process.env.NOTAMS_DB_NAME,
    process.env.NOTAMS_DB_USER,
    process.env.NOTAMS_DB_PASSWORD,
    {
        host: process.env.NOTAMS_DB_SERVER,
        port: Number(process.env.NOTAMS_DB_PORT) || 1433,
        dialect: 'mssql',
        dialectOptions: {
            options: {
                encrypt: false,
                trustServerCertificate: true,
                connectTimeout: (Number(process.env.NOTAMS_DB_TIMEOUT) || 30) * 1000
            }
        },
        timezone: '-06:00',
        logging: false
    }
);

module.exports = dbNotams;
