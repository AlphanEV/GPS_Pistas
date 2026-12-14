const { DataTypes } = require('sequelize');
const db = require('../config/db');

const Reporte = db.define('Reporte', {
    Id: {
        type: DataTypes.UUID,
        primaryKey: true
    },
    Folio: {
        type: DataTypes.STRING(20),
        unique: true,
        allowNull: false
    },
    Nombre: {
        type: DataTypes.STRING(150),
        allowNull: true
    },
    Categoria: {
        type: DataTypes.STRING(30),
        allowNull: false,
        defaultValue: 'OTRO'
    },
    CategoriaOtro: {
        type: DataTypes.STRING(60),
        allowNull: true
    },
    Prioridad: {
        type: DataTypes.STRING(20),
        allowNull: false,
        defaultValue: 'NORMAL'
    },
    Estado: {
        type: DataTypes.STRING(50)
    },
    FechaReporte: DataTypes.DATE,
    FechaProgramada: DataTypes.DATEONLY,
    FechaAtendido: DataTypes.DATE,
    Latitud: DataTypes.DECIMAL(11, 8),
    Longitud: DataTypes.DECIMAL(11, 8),
    Via: DataTypes.STRING(100),
    ObservacionesReporte: DataTypes.TEXT,
    ObservacionesProgramacion: DataTypes.TEXT,
    ObservacionesAtencion: DataTypes.TEXT,
    RadioDuplicadoMetros: DataTypes.INTEGER,
    PinVisible: {
        type: DataTypes.BOOLEAN,
        defaultValue: true
    }
}, {
    tableName: 'Reportes',
    timestamps: false
});

module.exports = Reporte;