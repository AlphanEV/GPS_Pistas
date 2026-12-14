const { DataTypes } = require('sequelize');
const dbNotams = require('../config/dbNotams');

// Tabla real: [DB_ParteNovedades].[dbo].[Registro_Notams]
// (servidor y usuario de solo lectura configurados por variables de entorno).
// Este modelo SOLO LEE: nunca se sincroniza (no db.sync/alter) porque
// ni siquiera tenemos permisos de escritura en esa base.
const Notam = dbNotams.define('Notam', {
    ID_Notam: {
        type: DataTypes.STRING(50),
        primaryKey: true
    },
    Contenido: {
        type: DataTypes.TEXT,
        allowNull: true
    },
    FechaRegistro: {
        type: DataTypes.DATE,
        allowNull: true
    },
    Traduccion_Notam: {
        type: DataTypes.TEXT,
        allowNull: true
    }
}, {
    tableName: 'Registro_Notams',
    schema: 'dbo',
    timestamps: false,
    freezeTableName: true
});

module.exports = Notam;
