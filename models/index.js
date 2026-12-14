const Usuario = require('./Usuario');
const Reporte = require('./Reporte');
const HistorialReporte = require('./HistorialReporte');
const FotoReporte = require('./FotoReporte');
const Notam = require('./Notam');
const Rol = require('./Rol'); // <-- NUEVO
const Bitacora = require('./Bitacora');

// Relación: Un Rol tiene muchos Usuarios
Rol.hasMany(Usuario, { foreignKey: 'Rol', as: 'Usuarios' });
Usuario.belongsTo(Rol, { foreignKey: 'Rol', as: 'DatosRol' });

// Relación: Un Reporte tiene mucho Historial (1:N)
Reporte.hasMany(HistorialReporte, { 
    foreignKey: 'ReporteId', 
    as: 'Historial',
    onDelete: 'CASCADE'
});
HistorialReporte.belongsTo(Reporte, { foreignKey: 'ReporteId' });

// Relación: Un Reporte tiene muchas Fotos (1:N), guardadas como archivos en
// la carpeta de fotos del servidor (ver reportes/fotoArchivos.js).
Reporte.hasMany(FotoReporte, {
    foreignKey: 'ReporteId',
    as: 'Fotos',
    onDelete: 'CASCADE'
});
FotoReporte.belongsTo(Reporte, { foreignKey: 'ReporteId' });

module.exports = {
    Usuario,
    Reporte,
    HistorialReporte,
    FotoReporte,
    Notam,
    Rol,
    Bitacora
};