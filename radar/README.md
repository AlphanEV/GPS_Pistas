# Radar local

El servidor GPS Pistas puede consultar directamente una fuente local de aeronaves, sin Render ni un puente externo.

Configura estas variables antes de iniciar Node:

```env
LOCAL_RADAR_API_URL=http://127.0.0.1:3002/api/vuelos-live
LOCAL_RADAR_INTERVAL_MS=5000
```

La URL debe responder JSON en uno de estos formatos:

```json
[
  { "id": "ABC123", "callsign": "AMX100", "lat": 19.4361, "lng": -99.0702, "track": 92, "alt": 12000, "speed": 210 }
]
```

También se acepta:

```json
{ "vuelos": [ ... ] }
```

Además de esos campos, cada aeronave puede incluir estos opcionales para
mostrarse en el popup del mapa (si la fuente no los envía, se muestran como
"--"): `matricula`, `posicion`, `escala`, `equipo`, `programado`,
`aterrizajeReal`, `pista`, `operacion` ("A" = llegada, "D" = salida).

El sondeo local normaliza y valida los vuelos mediante `radarStore`, emite los cambios por Socket.IO y los sirve mediante `/api/vuelos-live`. Si `LOCAL_RADAR_API_URL` no está definida, el radar local queda desactivado y no se realizan conexiones externas.

## Arranque local

En una terminal inicia la fuente local:

```bash
npm run radar:local
```

En otra terminal inicia GPS Pistas:

```bash
npm start
```

La fuente local escucha en el puerto `3002` y GPS Pistas en el puerto `3001`. El mapa se abre en `http://127.0.0.1:3001`.

El servicio local usa OpenSky como fuente por defecto. Para usar un receptor ADS-B local, cambia `OPENSKY_URL` por la URL de `readsb` o `dump1090` y adapta el conversor si la respuesta no usa el formato de OpenSky.
