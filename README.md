# GPS Pistas

Aplicación web de navegación GPS en tiempo real para un entorno aeroportuario. Permite al personal operativo ubicarse en el mapa, calcular rutas por rodajes y vialidades, reportar incidencias y consultar aeronaves, NOTAMs y clima en vivo, con vistas y permisos según el rol de cada usuario.

> **Versión de muestra.** Este repositorio es una versión pública del proyecto que desarrollé durante mi servicio social. Se eliminaron credenciales, direcciones internas, imágenes y fotografías reales. El mapa incluido es **ficticio** (un campo de aviación inventado con dos pistas, rodajes, una terminal y posiciones de estacionamiento) y no representa ninguna instalación real.

## Qué hace

- **Mapa en tiempo real** con capas de pistas, rodajes, vialidades, plataformas, posiciones, zonas de interés, zonas prohibidas y zonas de peligro, cada una con su propio filtro.
- **Posición y navegación giro a giro.** Calcula rutas con el algoritmo **A\*** sobre el grafo de vialidades, con exclusión de pistas, preferencia por vialidades destacadas, límite de velocidad y aviso cuando el usuario se desvía de la ruta.
- **Roles y permisos configurables.** Inicio de sesión con roles (administrador, reporteador y monitoreo) y roles personalizados que el administrador crea y edita desde la propia aplicación, con filtros y botones disponibles según el rol.
- **Reportes de incidencias** (por ejemplo baches o fugas) con categoría, prioridad, ubicación, fotografías guardadas en una carpeta del servidor, historial de cambios y estados atendido, programado u oculto.
- **Aeronaves en vivo** consumidas desde una API externa configurable, con popup de datos del vuelo.
- **NOTAMs.** Lee los NOTAMs de una base de datos, identifica los que representan cierres, ubica las vialidades y rodajes que mencionan y dibuja solo el tramo afectado. Distingue vigencia activa e inactiva según el horario del NOTAM.
- **Clima** y flechas que indican la configuración de pistas en uso (05 o 23).
- **Modo monitor** de un clic, que deja solo el mapa y los filtros para quien supervisa.
- **Exportación a CSV** de reportes y NOTAMs por día, semana, mes o seis meses.
- **Presencia de usuarios** en el mapa para administradores, mediante WebSockets.
- **Aplicación instalable (PWA)** con *service worker* para uso con conexión limitada.

## Tecnologías

| Área | Herramientas |
| --- | --- |
| Frontend | JavaScript, HTML5, CSS3, Leaflet.js, leaflet-rotate, Turf.js, Bootstrap |
| Backend | Node.js, Express, Socket.io, express-session, Helmet, express-rate-limit |
| Base de datos | SQL Server (Sequelize y Tedious) |
| Seguridad | bcrypt para contraseñas, sesiones con cookies `httpOnly`, límite de peticiones |
| Despliegue | Docker |

## Estructura

```
index.js          Servidor Express y arranque
rutas/            Endpoints de la API (autenticación, reportes, roles, NOTAMs, clima, radar)
models/           Modelos de Sequelize
reportes/         Lógica de reportes, catálogos y fotografías
notams/           Lectura, análisis e identificación de NOTAMs
radar/            Cliente de la fuente de aeronaves y servidor local de pruebas
clima/            Lectura y traducción de datos meteorológicos
usuarios/         Usuarios y roles
sockets/          WebSockets y presencia
js/               Lógica del mapa y la interfaz
resources/        Capas GeoJSON del mapa (ficticias en esta muestra)
vistas/           Página principal
test/             Pruebas
```

## Cómo ejecutarlo

Requiere Node.js 20 o superior y una instancia de SQL Server.

```bash
npm install
cp .env.example .env     # completa tus datos de conexión y un SESSION_SECRET largo y aleatorio
npm start
```

Abre `http://localhost:3001`. La primera vez se crea el usuario `admin`: usa la contraseña de `ADMIN_PASSWORD_INICIAL` o, si la dejaste vacía, la que se imprime en la consola.

Para ver aeronaves de prueba sin una fuente real:

```bash
npm run radar:local
```

También puede ejecutarse con Docker: `docker build -t gps-pistas .`

## Notas sobre esta muestra

- Las bases de datos de NOTAMs y clima son externas y de solo lectura, así que sin ellas esos módulos no muestran datos. El resto funciona con la base principal.
- Los íconos de aeronaves y de la aplicación son genéricos y de elaboración propia.
- Algunas pruebas necesitan una base de datos disponible para arrancar el servidor.
- El mapa base de calles proviene de un servicio de teselas en línea.
