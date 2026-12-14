'use strict';

// =======================================================
// notamIdentificador.js - Identificador de ubicaciones de NOTAMs
// =======================================================
// Port a Node de notams_ia_local/servidor.py (FastAPI + rapidfuzz). Hace lo
// mismo, pero DENTRO del proceso de Node: no necesita Python, ni pip, ni un
// servicio aparte, así que el sistema arranca igual en cualquier computadora
// que tenga Node. Sigue sin ser un LLM: es matching contra el catálogo real
// de pistas/rodajes/posiciones/plataformas (resources/*.geojson), de modo que
// nunca puede "inventar" una ubicación que no exista.

const fs = require('fs');
const path = require('path');

const CARPETA_RECURSOS = path.join(__dirname, '..', 'resources');

// Alfabeto fonético OACI -> letra real.
const FONETICO_A_LETRA = new Set([
    'ALFA', 'BRAVO', 'CHARLY', 'CHARLIE', 'DELTA', 'ECHO', 'FOX', 'FOXTROT',
    'GOLF', 'HOTEL', 'JULIET', 'JULIETT', 'KILO', 'LIMA'
]);

// Palabras que deben aparecer cerca de un código corto/ambiguo (una letra o
// su nombre fonético) para aceptarlo como rodaje real.
const CONTEXTO_RODAJE = ['RODAJE', 'RODAJES', 'TWY', 'TWYS', 'VIA', 'CALLE DE RODAJE'];
const VENTANA_CONTEXTO = 30;

const UMBRAL_FUZZY_MULTICARACTER = 88; // 0-100
const UMBRAL_FUZZY_FRASE = 85;

function normalizar(texto) {
    return String(texto || '')
        .toUpperCase()
        .normalize('NFD')
        .replace(/\p{Mn}/gu, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function escaparRegex(texto) {
    return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function leerGeojson(nombreArchivo) {
    try {
        return JSON.parse(fs.readFileSync(path.join(CARPETA_RECURSOS, nombreArchivo), 'utf8'));
    } catch (error) {
        console.warn(`[notams] No se pudo leer ${nombreArchivo}: ${error.message}`);
        return { type: 'FeatureCollection', features: [] };
    }
}

// -------------------------------------------------------
// Catálogo (se carga una vez, en el primer uso)
// -------------------------------------------------------
let catalogo = null;

function cargarCatalogo() {
    const nuevo = { pistas: new Map(), rodajes: new Map(), posiciones: new Map(), plataformas: new Map() };

    for (const feature of leerGeojson('pistas.geojson').features || []) {
        const props = feature.properties || {};
        const nombre = props.nombre || props.name;
        if (!nombre) continue;
        nuevo.pistas.set(normalizar(nombre), nombre);
        const cabeceras = Array.isArray(props.cabeceras) && props.cabeceras.length
            ? props.cabeceras
            : String(nombre).split('/');
        for (const cabecera of cabeceras) nuevo.pistas.set(normalizar(cabecera), nombre);
    }

    for (const feature of leerGeojson('red_vascular_unida_con_peso.geojson').features || []) {
        const props = feature.properties || {};
        const ref = props.ref;
        if (!ref) continue;
        nuevo.rodajes.set(normalizar(ref), ref);
        nuevo.rodajes.set(normalizar(`TWY ${ref}`), ref);
        if (props.name) nuevo.rodajes.set(normalizar(props.name), ref);
    }

    for (const [archivo, destino] of [['posiciones.geojson', nuevo.posiciones], ['plataformas.geojson', nuevo.plataformas]]) {
        for (const feature of leerGeojson(archivo).features || []) {
            const nombre = (feature.properties || {}).name;
            if (nombre) destino.set(normalizar(nombre), nombre);
        }
    }

    catalogo = nuevo;
    return nuevo;
}

function obtenerCatalogo() {
    return catalogo || cargarCatalogo();
}

// -------------------------------------------------------
// Similitud (equivale a rapidfuzz.fuzz.ratio: 0-100, basada en la
// subsecuencia común más larga)
// -------------------------------------------------------
function longitudSubsecuenciaComun(a, b) {
    if (!a.length || !b.length) return 0;
    let previa = new Array(b.length + 1).fill(0);
    let actual = new Array(b.length + 1).fill(0);
    for (let i = 1; i <= a.length; i++) {
        for (let j = 1; j <= b.length; j++) {
            actual[j] = a[i - 1] === b[j - 1]
                ? previa[j - 1] + 1
                : Math.max(previa[j], actual[j - 1]);
        }
        [previa, actual] = [actual, previa];
    }
    return previa[b.length];
}

function similitud(a, b) {
    const total = a.length + b.length;
    if (total === 0) return 100;
    return (200 * longitudSubsecuenciaComun(a, b)) / total;
}

// Mejor candidato con similitud >= umbral (el primero si hay empate).
function mejorCandidato(texto, candidatos, umbral) {
    let mejor = null;
    let mejorPuntaje = -1;
    for (const candidato of candidatos) {
        // Cota superior: aunque una cadena fuera subsecuencia de la otra, el
        // puntaje no pasa de 200*min/(la+lb). Si ya no alcanza, se salta.
        const cota = (200 * Math.min(texto.length, candidato.length)) / (texto.length + candidato.length);
        if (cota < umbral) continue;
        const puntaje = similitud(texto, candidato);
        if (puntaje >= umbral && puntaje > mejorPuntaje) {
            mejor = candidato;
            mejorPuntaje = puntaje;
        }
    }
    return mejor;
}

// -------------------------------------------------------
// Búsqueda
// -------------------------------------------------------
function tieneContextoDeRodaje(textoNormalizado, indice) {
    const fragmento = textoNormalizado.slice(Math.max(0, indice - VENTANA_CONTEXTO), indice);
    return CONTEXTO_RODAJE.some(palabra => fragmento.includes(palabra));
}

// Una sola letra o su nombre fonético es demasiado corto/común para aceptarse
// sin contexto cercano.
function esCodigoAmbiguo(alias) {
    return alias.length === 1 || FONETICO_A_LETRA.has(alias);
}

function buscarExactas(textoNormalizado, diccionario, tipo) {
    const encontrados = new Map();
    for (const [alias, codigoReal] of diccionario) {
        const patron = new RegExp(`(?:^|[^A-Z0-9])${escaparRegex(alias)}(?:[^A-Z0-9]|$)`, 'g');
        let coincidencia;
        while ((coincidencia = patron.exec(textoNormalizado)) !== null) {
            if (esCodigoAmbiguo(alias) && !tieneContextoDeRodaje(textoNormalizado, coincidencia.index)) continue;
            encontrados.set(`${tipo}|${codigoReal}`, { tipo, codigo: codigoReal });
            break;
        }
    }
    return [...encontrados.values()];
}

const digitosDe = texto => texto.match(/\d+/g) || [];
const mismosDigitos = (a, b) => {
    const da = digitosDe(a);
    const db = digitosDe(b);
    return da.length === db.length && da.every((d, i) => d === db[i]);
};

// Typos, espacios raros, etc. Los NÚMEROS nunca se comparan de forma difusa:
// "POSICION 81" y "POSICION 1" son lugares distintos aunque se parezcan.
function buscarDifusas(textoNormalizado, diccionario, tipo, umbral) {
    const candidatos = [...diccionario.keys()].filter(a => a.length >= 3 && !esCodigoAmbiguo(a));
    if (!candidatos.length) return [];

    const palabras = textoNormalizado.split(' ');
    const ventanas = new Set();
    for (const tam of [1, 2, 3]) {
        for (let i = 0; i + tam <= palabras.length; i++) ventanas.add(palabras.slice(i, i + tam).join(' '));
    }

    const encontrados = new Map();
    for (const ventana of ventanas) {
        const alias = mejorCandidato(ventana, candidatos, umbral);
        if (!alias || !mismosDigitos(alias, ventana)) continue;
        const codigoReal = diccionario.get(alias);
        encontrados.set(`${tipo}|${codigoReal}`, { tipo, codigo: codigoReal });
    }
    return [...encontrados.values()];
}

/**
 * @param {string} descripcion
 * @returns {Array<{tipo: string, codigo: string}>}
 */
function identificarUbicaciones(descripcion) {
    const texto = normalizar(descripcion);
    if (!texto) return [];

    const cat = obtenerCatalogo();
    const resultados = new Map();
    for (const [tipo, diccionario, umbral] of [
        ['pista', cat.pistas, UMBRAL_FUZZY_FRASE],
        ['rodaje', cat.rodajes, UMBRAL_FUZZY_MULTICARACTER],
        ['posicion', cat.posiciones, UMBRAL_FUZZY_FRASE],
        ['plataforma', cat.plataformas, UMBRAL_FUZZY_FRASE]
    ]) {
        for (const item of buscarExactas(texto, diccionario, tipo)) resultados.set(`${item.tipo}|${item.codigo}`, item);
        for (const item of buscarDifusas(texto, diccionario, tipo, umbral)) resultados.set(`${item.tipo}|${item.codigo}`, item);
    }
    return [...resultados.values()];
}

// Fragmentos A y B del patrón "entre A y B": suelen traer ruido, así que se
// extrae solo la ubicación real conocida de cada lado (la primera).
function desambiguarLimites(ladoA, ladoB) {
    const a = identificarUbicaciones(ladoA);
    const b = identificarUbicaciones(ladoB);
    return { desde: a[0] || null, hasta: b[0] || null };
}

module.exports = {
    normalizar,
    similitud,
    identificarUbicaciones,
    desambiguarLimites,
    recargarCatalogo: cargarCatalogo
};
