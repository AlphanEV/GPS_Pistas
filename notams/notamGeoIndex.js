'use strict';

// =======================================================
// notamGeoIndex.js - Índice de ubicaciones del aeropuerto
// =======================================================
// Este módulo NO inventa geometría nueva: solo lee los mismos
// GeoJSON que ya usa el mapa (resources/pistas.geojson,
// resources/red_vascular_unida_con_peso.geojson,
// resources/posiciones.geojson) y arma un diccionario
// "código de texto de NOTAM" -> "feature real del recurso".
//
// Es la pieza que resuelve la parte "difícil" que describes:
// obtener la posición correcta a partir de lo que dice el NOTAM,
// reutilizando el recurso que el frontend ya sabe dibujar.

const fs = require('fs');
const path = require('path');

const CARPETA_RECURSOS = path.join(__dirname, '..', 'resources');

function leerGeoJSON(nombreArchivo) {
    try {
        const contenido = fs.readFileSync(path.join(CARPETA_RECURSOS, nombreArchivo), 'utf8');
        return JSON.parse(contenido);
    } catch (error) {
        console.error(`No se pudo leer ${nombreArchivo} para el índice de NOTAMs:`, error.message);
        return { type: 'FeatureCollection', features: [] };
    }
}

// Quita ceros a la izquierda de un número de posición ("09" -> "9",
// "052A" -> "52A") para poder comparar el número tal como lo escribe un
// NOTAM (formato OACI, con cero a la izquierda: "STAND 09") contra el
// nombre real registrado en posiciones.geojson (sin cero: "POSICION 9").
// Se usa igual en ambos lados de la comparación (aquí, al construir el
// índice, y en notamParser.js, al leer el NOTAM) para que "09" y "9"
// terminen siendo la misma clave.
function normalizarNumeroPosicion(numero) {
    return String(numero || '').replace(/^0+(?=\d)/, '');
}

function normalizar(texto) {
    return String(texto || '')
        .toUpperCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // quita acentos
        .replace(/\s+/g, ' ')
        .trim();
}

// Escapa un token para usarlo dentro de una expresión regular
function escaparRegex(token) {
    return token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

let indiceCache = null;

/**
 * Construye (una sola vez, en memoria) el índice de ubicaciones.
 * Devuelve:
 *  - tokens: lista ordenada (más largo primero) de { patron, tipo, codigo }
 *    donde patron es el texto tal cual aparece en el NOTAM (ej. "05R", "A5", "POSICION 81")
 *  - porCodigo: Map "TIPO|CODIGO" -> feature(s) GeoJSON reales, listas para dibujar
 */
function construirIndice() {
    if (indiceCache) return indiceCache;

    const tokens = [];
    const porCodigo = new Map(); // clave: `${tipo}|${codigo}` -> array de features
    // numero (tal cual aparece en el nombre, ej. "68", "52A") -> nombre REAL
    // de la posición (el que de verdad quedó registrado en porCodigo). Se
    // resuelve por número porque el traductor de NOTAMs rara vez escribe
    // "POSICION N" tal cual -- ver notamParser.js:extraerPosicionesPorLista.
    const posicionPorNumero = new Map();

    function registrar(tipo, codigo, feature) {
        const clave = `${tipo}|${codigo}`;
        if (!porCodigo.has(clave)) porCodigo.set(clave, []);
        porCodigo.get(clave).push(feature);
    }

    function agregarToken(patron, tipo, codigo) {
        tokens.push({ patron: normalizar(patron), tipo, codigo });
    }

    // --- PISTAS (resources/pistas.geojson) ---
    // Requiere que cada feature tenga properties.nombre (ej. "05R/23L")
    // y opcionalmente properties.cabeceras (ej. ["05R","23L"]).
    const pistas = leerGeoJSON('pistas.geojson');
    for (const feature of pistas.features || []) {
        const props = feature.properties || {};
        const nombre = props.nombre || props.name;
        if (!nombre) continue; // pista sin identificar: no se puede casar contra el texto

        registrar('pista', nombre, feature);
        agregarToken(nombre, 'pista', nombre);                 // "05R/23L"
        agregarToken(nombre.replace('/', ' / '), 'pista', nombre);
        agregarToken(nombre.replace('/', '-'), 'pista', nombre); // por si el NOTAM usa guion

        const cabeceras = Array.isArray(props.cabeceras) && props.cabeceras.length
            ? props.cabeceras
            : nombre.split('/');
        for (const cabecera of cabeceras) {
            // Mención de una sola cabecera ("pista 05R", "cabecera 23L") también
            // resalta la pista completa, porque físicamente es la misma franja.
            registrar('pista', nombre, feature);
            agregarToken(cabecera, 'pista', nombre);
        }
    }

    // --- RODAJES / CALLES DE RODAJE (red vascular ya usada por el motor de rutas) ---
    // Usa la propiedad "ref" (A, A1, A5, B4, D, E1, ...), que es justo el código
    // que aparece en los NOTAM ("TWYS A5 y E1", "calle de rodaje D").
    // También trae "name" con el alias fonético OACI (Alfa, Bravo 4, Delta 1...),
    // por si el NOTAM lo redacta así en vez del código corto.
    const redVial = leerGeoJSON('red_vascular_unida_con_peso.geojson');
    const nombreFoneticoPorRef = new Map();
    for (const feature of redVial.features || []) {
        const props = feature.properties || {};
        const ref = props.ref;
        if (!ref) continue;
        registrar('rodaje', ref, feature);
        if (props.name && !nombreFoneticoPorRef.has(ref)) nombreFoneticoPorRef.set(ref, props.name);
    }
    // Un token por cada ref distinto (puede haber muchos segmentos con el mismo ref)
    const refsUnicos = new Set((redVial.features || []).map(f => (f.properties || {}).ref).filter(Boolean));
    for (const ref of refsUnicos) {
        agregarToken(ref, 'rodaje', ref);
        agregarToken(`TWY ${ref}`, 'rodaje', ref);
        agregarToken(`RODAJE ${ref}`, 'rodaje', ref);
        const fonetico = nombreFoneticoPorRef.get(ref);
        if (fonetico) agregarToken(fonetico, 'rodaje', ref); // "Alfa 5" / "Delta" -> A5 / D
    }

    // --- POSICIONES (plataformas de posicionamiento) ---
    const posiciones = leerGeoJSON('posiciones.geojson');
    for (const feature of posiciones.features || []) {
        const props = feature.properties || {};
        const nombre = props.name;
        if (!nombre) continue;
        registrar('posicion', nombre, feature);
        agregarToken(nombre, 'posicion', nombre); // "POSICION 81"

        // Número/código final del nombre (tolerante a "POSICION 58A" o a la
        // variante mal escrita "POSISICON 64"), para poder resolver listas
        // como "STANDS 1 y 20" o "aeronaves plataforma 68" contra el
        // nombre REAL registrado arriba, aunque el traductor nunca escriba
        // "POSICION N" tal cual (ver notamParser.js:extraerPosicionesPorLista).
        const numeroPosicion = /(\d+[A-Z]?)\s*$/.exec(normalizar(nombre));
        if (numeroPosicion) {
            const clave = normalizarNumeroPosicion(numeroPosicion[1]);
            if (!posicionPorNumero.has(clave)) posicionPorNumero.set(clave, nombre);
        }
    }

    // --- PLATAFORMAS (por si el NOTAM las menciona directamente) ---
    const plataformas = leerGeoJSON('plataformas.geojson');
    for (const feature of plataformas.features || []) {
        const props = feature.properties || {};
        const nombre = props.name;
        if (!nombre) continue;
        registrar('plataforma', nombre, feature);
        agregarToken(nombre, 'plataforma', nombre);
    }

    // Los tokens más largos van primero para que, al escanear, "POSICION 81"
    // se detecte como una unidad antes que cualquier coincidencia parcial.
    tokens.sort((a, b) => b.patron.length - a.patron.length);

    indiceCache = { tokens, porCodigo, posicionPorNumero };
    return indiceCache;
}

/** Fuerza reconstruir el índice (por si los .geojson cambian en caliente). */
function invalidarIndice() {
    indiceCache = null;
}

module.exports = { construirIndice, invalidarIndice, normalizar, escaparRegex, normalizarNumeroPosicion };
