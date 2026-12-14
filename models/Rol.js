const { DataTypes } = require('sequelize');
const db = require('../config/db');

const Rol = db.define('Rol', {
    Clave: {
        // Ej: 'admin', 'supervisor_noche', 'monitoreo'
        type: DataTypes.STRING(50),
        primaryKey: true,
        allowNull: false
    },
    Nombre: {
        type: DataTypes.STRING(100),
        allowNull: false
    },
    Configuracion: {
        // Aquí guardaremos un JSON stringificado con los botones y filtros permitidos
        type: DataTypes.TEXT,
        allowNull: false,
        defaultValue: '{}'
    },
    Protegido: {
        // true para 'admin', 'reporteador', 'monitoreo' para evitar que se eliminen los roles del sistema base
        type: DataTypes.BOOLEAN,
        defaultValue: false
    }
}, {
    tableName: 'Roles',
    timestamps: false
});

module.exports = Rol;