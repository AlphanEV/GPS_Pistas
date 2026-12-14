const { DataTypes } = require('sequelize');
const db = require('../config/db');

// Las fotografías de los reportes se guardan como archivos sueltos en el
// disco (carpeta datos/reportes-fotos, ver reportes/fotoArchivos.js); en
// esta tabla solo vive el NOMBRE del archivo (columna Archivo) y su tipo
// MIME. Recuerda respaldar esa carpeta junto con la base de datos: una
// copia de la base sin la carpeta deja los reportes con fotos rotas.
//
// La columna Datos (binario) se conserva por compatibilidad con bases
// creadas cuando las fotos vivían dentro de SQL Server; ya no se llena en
// reportes nuevos. scripts/migrar-fotos-a-carpeta.js pasa a la carpeta las
// fotos antiguas que todavía solo tengan Datos.
const FotoReporte = db.define('FotoReporte', {
    Id: {
        type: DataTypes.UUID,
        primaryKey: true
    },
    ReporteId: {
        type: DataTypes.UUID,
        allowNull: false
    },
    Etapa: {
        // 'REPORTE'  -> fotos tomadas al levantar el reporte
        // 'ATENDIDO' -> fotos tomadas al atender el reporte
        type: DataTypes.STRING(20),
        allowNull: false
    },
    Orden: {
        // Posición dentro de esa etapa (1, 2 o 3) para conservar el orden
        // en el que se subieron.
        type: DataTypes.INTEGER,
        allowNull: false
    },
    MimeType: {
        type: DataTypes.STRING(50),
        allowNull: false
    },
    Archivo: {
        // Nombre del archivo dentro de la carpeta de fotos (uuid + extensión,
        // ver reportes/fotoArchivos.js NOMBRE_VALIDO).
        type: DataTypes.STRING(80),
        allowNull: true
    },
    Datos: {
        // VARBINARY(MAX) en SQL Server. Ya no se llena en reportes nuevos;
        // se conserva solo para bases antiguas pendientes de migrar.
        type: DataTypes.BLOB,
        allowNull: true
    },
    CreadoEn: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW
    }
}, {
    tableName: 'Fotos_Reporte',
    timestamps: false
});

module.exports = FotoReporte;
