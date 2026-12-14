const { DataTypes } = require('sequelize');
const db = require('../config/db');

const Usuario = db.define('Usuario', {
    Id: {
        type: DataTypes.UUID,
        primaryKey: true
    },
    Usuario: { // <-- El campo de login real
        type: DataTypes.STRING(100),
        allowNull: false,
        unique: true
    },
    Nombre: {
        type: DataTypes.STRING(100),
        allowNull: false
    },
    Rol: {
        type: DataTypes.STRING(50),
        allowNull: false,
        defaultValue: 'monitoreo'
    },
    Activo: {
        type: DataTypes.BOOLEAN,
        defaultValue: true
    },
    PasswordHash: {
        type: DataTypes.STRING(255),
        allowNull: false
    },
    // JSON con las preferencias de la persona (hoy: qué filtros del mapa
    // dejó encendidos o apagados). Se guarda en el servidor, no en el
    // navegador, para que sobreviva al cierre de sesión y siga a la persona
    // si entra desde otro equipo. Ver usuarios/usuarioStore.js.
    Preferencias: {
        type: DataTypes.TEXT,
        allowNull: true
    }
}, {
    tableName: 'Usuarios',
    timestamps: true,
    createdAt: 'FechaCreacion',
    updatedAt: false
});

module.exports = Usuario;