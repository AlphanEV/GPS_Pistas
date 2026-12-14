const { DataTypes } = require('sequelize');
const db = require('../config/db');

// Bitácora de auditoría: quién entra a la web y quién crea, programa o
// atiende reportes. Solo se INSERTA; la aplicación nunca edita ni borra filas.
const Bitacora = db.define('Bitacora', {
    Id: {
        type: DataTypes.BIGINT,
        autoIncrement: true,
        primaryKey: true
    },
    Fecha: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW
    },
    // ACCESO, LOGIN, LOGIN_FALLIDO, LOGOUT, REPORTE_CREADO,
    // REPORTE_PROGRAMADO, REPORTE_ATENDIDO, REPORTE_OCULTADO
    Tipo: { type: DataTypes.STRING(30), allowNull: false },
    UsuarioId: { type: DataTypes.STRING(40), allowNull: true },
    Usuario: { type: DataTypes.STRING(100), allowNull: true },
    Nombre: { type: DataTypes.STRING(100), allowNull: true },
    Rol: { type: DataTypes.STRING(50), allowNull: true },
    ReporteId: { type: DataTypes.STRING(40), allowNull: true },
    Folio: { type: DataTypes.STRING(20), allowNull: true },
    Detalle: { type: DataTypes.STRING(500), allowNull: true },
    Ip: { type: DataTypes.STRING(64), allowNull: true },
    Dispositivo: { type: DataTypes.STRING(255), allowNull: true }
}, {
    tableName: 'Bitacora',
    timestamps: false,
    indexes: [
        { fields: ['Fecha'] },
        { fields: ['Tipo', 'Fecha'] },
        { fields: ['Usuario', 'Fecha'] }
    ]
});

module.exports = Bitacora;
