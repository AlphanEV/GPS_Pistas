-- Bitácora de GPS Pistas. Ejecutar en la base de datos de la aplicación (SSMS).
-- Es opcional: al arrancar, el servidor la crea solo (db.sync) si el usuario
-- SQL de la app tiene permiso de CREATE TABLE. Úsalo si ese usuario no lo tiene.
IF OBJECT_ID('dbo.Bitacora', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.Bitacora (
        Id          BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        Fecha       DATETIMEOFFSET NOT NULL,
        Tipo        NVARCHAR(30)  NOT NULL,
        UsuarioId   NVARCHAR(40)  NULL,
        Usuario     NVARCHAR(100) NULL,
        Nombre      NVARCHAR(100) NULL,
        Rol         NVARCHAR(50)  NULL,
        ReporteId   NVARCHAR(40)  NULL,
        Folio       NVARCHAR(20)  NULL,
        Detalle     NVARCHAR(500) NULL,
        Ip          NVARCHAR(64)  NULL,
        Dispositivo NVARCHAR(255) NULL
    );
    CREATE INDEX IX_Bitacora_Fecha ON dbo.Bitacora (Fecha);
    CREATE INDEX IX_Bitacora_Tipo_Fecha ON dbo.Bitacora (Tipo, Fecha);
    CREATE INDEX IX_Bitacora_Usuario_Fecha ON dbo.Bitacora (Usuario, Fecha);
END
GO
-- Consulta de ejemplo: quién entró hoy
-- SELECT Fecha, Tipo, Usuario, Rol, Ip FROM dbo.Bitacora
-- WHERE Tipo IN ('LOGIN','ACCESO') AND Fecha >= CAST(GETDATE() AS date) ORDER BY Fecha DESC;
