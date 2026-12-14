// config/dbClima.js
const { Sequelize } = require('sequelize');
require('dotenv').config();

// Conexión SEPARADA de config/db.js y de config/dbNotams.js: aunque la
// vista ClimaMMMX vive en el mismo servidor/base que los NOTAM
// (DB_ParteNovedades), usa su propio usuario de solo lectura, distinto
// del de NOTAMs (permisos por objeto en SQL Server). Por eso nunca se
// llama aquí a .sync() ni se hace INSERT/UPDATE/DELETE.
const dbClima = new Sequelize(
    process.env.CLIMA_DB_NAME,
    process.env.CLIMA_DB_USER,
    process.env.CLIMA_DB_PASSWORD,
    {
        host: process.env.CLIMA_DB_SERVER,
        port: Number(process.env.CLIMA_DB_PORT) || 1433,
        dialect: 'mssql',
        dialectOptions: {
            options: {
                encrypt: false,
                trustServerCertificate: true,
                connectTimeout: (Number(process.env.CLIMA_DB_TIMEOUT) || 30) * 1000
            }
        },
        timezone: '-06:00',
        logging: false
    }
);

module.exports = dbClima;