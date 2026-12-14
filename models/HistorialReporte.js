const { DataTypes } = require('sequelize');
const db = require('../config/db');

const HistorialReporte = db.define('HistorialReporte', {
    Id: {
        type: DataTypes.INTEGER,
        autoIncrement: true,
        primaryKey: true
    },
    TipoEvento: {
        type: DataTypes.STRING(50),
        allowNull: false
    },
    Fecha: {
        type: DataTypes.DATE,
        allowNull: false
    },
    Detalle: DataTypes.STRING(255)
}, {
    tableName: 'Historial_Reporte',
    timestamps: false
});

module.exports = HistorialReporte;