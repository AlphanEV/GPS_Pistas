'use strict';

// =======================================================
// climaTraductor.js - METAR/TAF de [DB_ParteNovedades].[dbo].[ClimaMMMX]
// =======================================================
// La vista ya trae el METAR/TAF DECODIFICADO en inglés (p. ej.
// "from the E (100°) at 10 kt (5 m/s, 11.5 mph)", "broken clouds at
// 2,000 ft"). Este módulo NO vuelve a decodificar el texto crudo del
// METAR/TAF (eso ya lo hizo quien generó la vista); solo traduce esas
// frases en inglés, ya estructuradas, a español para mostrarlas en la
// app. Si algún patrón no se reconoce, se conserva el texto original
// en inglés en vez de mostrar algo incorrecto.

const DIRECCIONES = {
    N: 'N', NNE: 'NNE', NE: 'NE', ENE: 'ENE', E: 'E', ESE: 'ESE', SE: 'SE',
    SSE: 'SSE', S: 'S', SSW: 'SSO', SW: 'SO', WSW: 'OSO', W: 'O', WNW: 'ONO',
    NW: 'NO', NNW: 'NNO', VRB: 'variable'
};

const MESES = {
    Jan: 'ene', Feb: 'feb', Mar: 'mar', Apr: 'abr', May: 'may', Jun: 'jun',
    Jul: 'jul', Aug: 'ago', Sep: 'sep', Oct: 'oct', Nov: 'nov', Dec: 'dic'
};

const DIAS = {
    Mon: 'lun', Tue: 'mar', Wed: 'mié', Thu: 'jue', Fri: 'vie', Sat: 'sáb', Sun: 'dom'
};

// Frases de nubosidad que puede traer Clouds_METAR / Clouds_TAF_N.
const NUBES = [
    [/sky clear/gi, 'cielo despejado'],
    [/clear skies?/gi, 'cielo despejado'],
    [/few clouds/gi, 'pocas nubes (few)'],
    [/scattered clouds/gi, 'nubosidad dispersa (scattered)'],
    [/broken clouds/gi, 'nubosidad fragmentada (broken)'],
    [/overcast/gi, 'cielo cubierto (overcast)'],
    [/vertical visibility/gi, 'visibilidad vertical']
];

// Vocabulario de fenómenos usado en Weather_1, Weather_2... y en los
// Forecast_type_N (código Q de TAF ya decodificado a inglés).
const CLIMA_PALABRAS = [
    [/associated with/gi, 'asociada a'],
    [/light rain/gi, 'lluvia ligera'],
    [/moderate rain/gi, 'lluvia moderada'],
    [/heavy rain/gi, 'lluvia fuerte'],
    [/thunderstorm\(s\)/gi, 'tormentas eléctricas'],
    [/thunderstorm/gi, 'tormenta eléctrica'],
    [/light/gi, 'ligera'],
    [/heavy/gi, 'fuerte'],
    [/moderate/gi, 'moderada'],
    [/freezing/gi, 'helada'],
    [/showers?/gi, 'chubascos'],
    [/drizzle/gi, 'llovizna'],
    [/rain/gi, 'lluvia'],
    [/snow/gi, 'nieve'],
    [/fog/gi, 'niebla'],
    [/mist/gi, 'neblina'],
    [/haze/gi, 'calima'],
    [/blowing/gi, 'con viento arrastrando'],
    [/vicinity/gi, 'en las inmediaciones']
];

const TIPO_PRONOSTICO = [
    [/^FM:\s*/i, 'Desde esta hora (FM): '],
    [/^TEMPO:\s*/i, 'Temporal (TEMPO): '],
    [/^BECMG:\s*/i, 'Cambio gradual (BECMG): '],
    [/^PROB30:\s*/i, 'Probabilidad 30% (PROB30): '],
    [/^PROB40:\s*/i, 'Probabilidad 40% (PROB40): '],
    [/standard forecast or significant change/gi, 'pronóstico estándar o cambio significativo'],
    [/expected for less than half the time period/gi, 'se espera durante menos de la mitad del periodo'],
    [/gradual change expected/gi, 'se espera un cambio gradual']
];

function esVacio(valor) {
    if (valor === null || valor === undefined) return true;
    const texto = String(valor).trim();
    return texto === '' || texto.toUpperCase() === 'NULL';
}

// La vista deja pegada al valor la etiqueta original del texto decodificado
// (p. ej. "Visibility: 12.0 mi (19.3 km)", "Clouds: scattered clouds..."),
// así que se quita para que el panel no muestre "Visibility: 12.0 mi".
const PATRON_ETIQUETA = /^(?:TAF for|METAR for|Text|Conditions at|Forecast period|Forecast type|Winds|Visibility|Clouds|Ceiling|Weather)\s*:\s*/i;

function limpio(valor) {
    return esVacio(valor) ? null : String(valor).trim().replace(PATRON_ETIQUETA, '');
}

function reemplazarTodo(texto, tabla) {
    let resultado = texto;
    for (const [patron, reemplazo] of tabla) {
        resultado = resultado.replace(patron, reemplazo);
    }
    return resultado;
}

// "from the E (100°) at 10 kt (5 m/s, 11.5 mph)" -> "del E (100°) a 10 kt (19 km/h)"
// "variable at 20 kt (10 m/s, 23.0 mph)" -> "variable a 20 kt (37 km/h)"
function traducirViento(texto) {
    const original = limpio(texto);
    if (!original) return null;

    const conDireccion = original.match(
        /from the (\w+) \((\d{1,3})°\) at (\d+(?:\.\d+)?) kt/i
    );
    if (conDireccion) {
        const [, abrevIngles, grados, nudos] = conDireccion;
        const direccion = DIRECCIONES[abrevIngles.toUpperCase()] || abrevIngles;
        const kmh = Math.round(Number(nudos) * 1.852);
        return `del ${direccion} (${grados}°) a ${nudos} kt (${kmh} km/h)`;
    }

    const variable = original.match(/variable at (\d+(?:\.\d+)?) kt/i);
    if (variable) {
        const nudos = variable[1];
        const kmh = Math.round(Number(nudos) * 1.852);
        return `variable a ${nudos} kt (${kmh} km/h)`;
    }

    const calma = original.match(/calm/i);
    if (calma) return 'en calma';

    // Patrón no reconocido: se conserva el original para no inventar un dato.
    return original;
}

// "broken clouds at 2,000 ft, broken clouds at 22,000 ft" -> versión en español
function traducirNubes(texto) {
    const original = limpio(texto);
    if (!original) return null;
    const conFrases = reemplazarTodo(original, NUBES);
    return conFrases.replace(/ at (?=[\d,]+ ft)/gi, ' a ');
}

// "vicinity, thunderstorm" -> "en las inmediaciones, tormenta eléctrica"
function traducirFenomenos(texto) {
    const original = limpio(texto);
    if (!original) return null;
    return reemplazarTodo(original, CLIMA_PALABRAS);
}

function traducirTipoPronostico(texto) {
    const original = limpio(texto);
    if (!original) return null;
    return reemplazarTodo(original, TIPO_PRONOSTICO);
}

// "1950 UTC 28 Mon Sep 2026" -> "28 sep 2026, 19:50 UTC (lun)"
function traducirFechaHoraSimple(texto) {
    const original = limpio(texto);
    if (!original) return null;
    const m = original.match(/(\d{4}) UTC (\d{1,2}) (\w{3}) (\w{3}) (\d{4})/);
    if (!m) return original;
    const [, hhmm, dia, dow, mes, anio] = m;
    const hora = `${hhmm.slice(0, 2)}:${hhmm.slice(2)}`;
    const mesEs = MESES[mes] || mes;
    const diaEs = DIAS[dow] || dow;
    return `${dia} ${mesEs} ${anio}, ${hora} UTC (${diaEs})`;
}

// "1800 UTC 28 Mon Sep 2026 to 2200 UTC 28 Mon Sep 2026" ->
// "28 sep 2026 18:00 a 28 sep 2026 22:00 UTC"
function traducirPeriodo(texto) {
    const original = limpio(texto);
    if (!original) return null;
    const m = original.match(
        /(\d{4}) UTC (\d{1,2}) (\w{3}) (\w{3}) (\d{4}) to (\d{4}) UTC (\d{1,2}) (\w{3}) (\w{3}) (\d{4})/
    );
    if (!m) return original;
    const [, hhmm1, dia1, , mes1, anio1, hhmm2, dia2, , mes2, anio2] = m;
    const hora1 = `${hhmm1.slice(0, 2)}:${hhmm1.slice(2)}`;
    const hora2 = `${hhmm2.slice(0, 2)}:${hhmm2.slice(2)}`;
    const mesEs1 = MESES[mes1] || mes1;
    const mesEs2 = MESES[mes2] || mes2;
    const mismoDia = dia1 === dia2 && mesEs1 === mesEs2 && anio1 === anio2;
    const desde = `${dia1} ${mesEs1} ${anio1} ${hora1}`;
    const hasta = mismoDia ? hora2 : `${dia2} ${mesEs2} ${anio2} ${hora2}`;
    return `${desde} a ${hasta} UTC`;
}

// Temperature: "77.0°F (25.0°C)" -> solo se usa el valor en °C.
function extraerCelsius(texto) {
    const original = limpio(texto);
    if (!original) return null;
    const m = original.match(/\(([-\d.]+)°C\)/);
    return m ? m[1] : null;
}

// Dewpoint: "50.0°F (10.0°C) (RH 39%)" -> { celsius: '10.0', humedad: '39' }
function traducirPuntoRocio(texto) {
    const original = limpio(texto);
    if (!original) return null;
    const celsius = extraerCelsius(original);
    const rh = original.match(/RH (\d+)%/);
    return {
        texto: celsius
            ? `${celsius}°C${rh ? ` (humedad relativa ${rh[1]}%)` : ''}`
            : original,
        celsius,
        humedadRelativa: rh ? Number(rh[1]) : null
    };
}

// Pressure_altimeter: "30.20 inHg (1,022.80 hPa)" -> "1,022.80 hPa"
function traducirPresion(texto) {
    const original = limpio(texto);
    if (!original) return null;
    const m = original.match(/\(([\d,.]+) hPa\)/);
    return m ? `${m[1]} hPa` : original;
}

// Ceiling / Visibility ya vienen en un formato entendible (ft, mi, km);
// solo se limpia el valor "NULL".
function traducirDirecto(texto) {
    return limpio(texto);
}

// -------------------------------------------------------------------
// Pista en uso (ESTIMADA a partir del viento, no es información oficial
// de control de tránsito aéreo). MMMX tiene dos pistas paralelas con
// orientación 05/23 (05L/23R y 05R/23L): las aeronaves suelen operar
// hacia donde sopla el viento, así que se compara el rumbo del viento
// contra 050° y 230° y se reporta el lado más cercano.
// -------------------------------------------------------------------
const RUMBOS_PISTA = [
    { grados: 50, lado: '05', pistas: ['05L', '05R'] },
    { grados: 230, lado: '23', pistas: ['23L', '23R'] }
];

function diferenciaAngular(a, b) {
    const diff = Math.abs(a - b) % 360;
    return diff > 180 ? 360 - diff : diff;
}

// El rumbo se toma primero del viento que ya decodificó la vista. Si ese
// viento no trae dirección (o viene vacío), se usa como respaldo el viento
// del TEXTO ORIGINAL del METAR (p. ej. 16010G20KT). Si en ninguno de los
// dos hay dirección (VRB o calma), no se puede estimar.
function estimarPistaEnUso(windsMetarTexto, textoOriginalMetar) {
    const deLaVista = limpio(windsMetarTexto);
    const deTextoOriginal = decodificarTextoCrudo(textoOriginalMetar).viento;

    const regexRumbo = /\((\d{1,3})°\)/;
    let conDireccion = deLaVista && deLaVista.match(regexRumbo);
    let origenViento = 'vista';
    if (!conDireccion && deTextoOriginal) {
        conDireccion = deTextoOriginal.match(regexRumbo);
        if (conDireccion) origenViento = 'texto-original';
    }

    if (!conDireccion) {
        if (!deLaVista && !deTextoOriginal) {
            return { disponible: false, motivo: 'Sin dato de viento en el METAR más reciente.' };
        }
        return {
            disponible: false,
            motivo: 'Viento variable o sin dirección definida: no se puede estimar la pista en uso.'
        };
    }

    const rumboViento = Number(conDireccion[1]);
    let mejor = RUMBOS_PISTA[0];
    let mejorDiferencia = diferenciaAngular(rumboViento, mejor.grados);
    for (const opcion of RUMBOS_PISTA.slice(1)) {
        const diferencia = diferenciaAngular(rumboViento, opcion.grados);
        if (diferencia < mejorDiferencia) {
            mejor = opcion;
            mejorDiferencia = diferencia;
        }
    }

    return {
        disponible: true,
        rumboVientoGrados: rumboViento,
        origenViento,
        configuracion: mejor.lado,
        pistas: mejor.pistas,
        texto: `Configuración ${mejor.lado} (${mejor.pistas.join(' / ')})`,
        estimado: true
    };
}

// -------------------------------------------------------------------
// Decodificación del TEXTO ORIGINAL (METAR/TAF crudo) al español.
// La vista trunca el TAF (solo guarda 18 líneas), así que a veces faltan
// viento, visibilidad, nubes o fenómenos de algún periodo. Este bloque
// lee el texto original de ese periodo y solo COMPLETA lo que falta: lo
// que la vista sí trae decodificado nunca se sobrescribe (solo se le
// agregan las ráfagas, que la vista no incluye).
// -------------------------------------------------------------------
const PUNTOS_CARDINALES = [
    'N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
    'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'
];

const NUBES_CRUDO = {
    FEW: 'pocas nubes (few)',
    SCT: 'nubosidad dispersa (scattered)',
    BKN: 'nubosidad fragmentada (broken)',
    OVC: 'cielo cubierto (overcast)'
};

const DESCRIPTORES_WX = ['MI', 'BC', 'PR', 'DR', 'BL', 'SH', 'TS', 'FZ'];

// [texto, género] para concordar "ligera/ligero".
const FENOMENOS_WX = {
    DZ: ['llovizna', 'f'], RA: ['lluvia', 'f'], SN: ['nieve', 'f'],
    SG: ['gránulos de nieve', 'm'], IC: ['cristales de hielo', 'm'],
    PL: ['gránulos de hielo', 'm'], GR: ['granizo', 'm'], GS: ['granizo pequeño', 'm'],
    UP: ['precipitación desconocida', 'f'], BR: ['neblina', 'f'], FG: ['niebla', 'f'],
    FU: ['humo', 'm'], VA: ['ceniza volcánica', 'f'], DU: ['polvo', 'm'],
    SA: ['arena', 'f'], HZ: ['calima', 'f'], PY: ['rocío', 'm'],
    PO: ['remolinos de polvo', 'm'], SQ: ['turbonadas', 'f'],
    FC: ['nube en embudo (tornado o tromba marina)', 'f'],
    SS: ['tormenta de arena', 'f'], DS: ['tormenta de polvo', 'f']
};

const MARCADOR_CAMBIO = /^(TEMPO|BECMG|FM\d{6}|PROB\d{2})$/;

// Tokens del texto original que son estructura, no información nueva: el
// tipo de reporte, la hora de emisión, la vigencia (ya se muestra en
// "Vigencia"), temperaturas del METAR (ya se muestran arriba), altímetro,
// etc. Todo lo demás que no se reconozca se muestra tal cual en
// "Sin traducir".
const TOKEN_ESTRUCTURAL = [
    /^(TAF|METAR|SPECI|COR|AMD|CNL|NIL|AUTO|RTD|NOSIG|NSW|CCA|CCB)$/,
    /^\d{6}Z$/,               // hora de emisión: 282054Z
    /^\d{4}\/\d{4}$/,         // vigencia: 2818/2918
    /^T[XN]M?\d{2}\/\d{4}Z$/, // temperatura máx/mín del TAF
    /^M?\d{2}\/M?\d{2}$/,     // temperatura/punto de rocío del METAR
    /^[AQ]\d{4}$/,            // altímetro
    /^\d$/                    // entero de una visibilidad mixta ("1 1/2SM")
];

// El código ICAO (MMMX) solo se ignora si va al inicio del reporte, justo
// después de TAF/METAR/SPECI/COR/AMD; en otro lugar un grupo de 4 letras
// puede ser un fenómeno o remarca que sí hay que mostrar (p. ej. RETS).
function esTokenEstructural(token, indice, tokens) {
    if (/^[A-Z]{4}$/.test(token)
        && tokens.slice(0, indice).every((t) => /^(TAF|METAR|SPECI|COR|AMD)$/.test(t))) {
        return true;
    }
    return TOKEN_ESTRUCTURAL.some((patron) => patron.test(token));
}

function kmhDesdeNudos(nudos) {
    return Math.round(Number(nudos) * 1.852);
}

function direccionDesdeGrados(grados) {
    const abrev = PUNTOS_CARDINALES[Math.round(grados / 22.5) % 16];
    return DIRECCIONES[abrev] || abrev;
}

function formatearMillas(millas, esMas) {
    const km = millas * 1.609344;
    return esMas
        ? `${millas}+ mi (${Math.round(km)}+ km)`
        : `${millas.toFixed(1)} mi (${km.toFixed(1)} km)`;
}

function decodificarViento(token) {
    const m = token.match(/^(VRB|\d{3})(\d{2,3})(?:G(\d{2,3}))?KT$/);
    if (!m) return null;
    const [, dir, vel, racha] = m;
    const nudos = Number(vel);
    let texto;
    if (nudos === 0) {
        texto = 'en calma';
    } else if (dir === 'VRB') {
        texto = `variable a ${nudos} kt (${kmhDesdeNudos(nudos)} km/h)`;
    } else {
        const grados = Number(dir);
        texto = `del ${direccionDesdeGrados(grados)} (${grados}°) a ${nudos} kt (${kmhDesdeNudos(nudos)} km/h)`;
    }
    const rafaga = racha ? `ráfagas de ${Number(racha)} kt (${kmhDesdeNudos(racha)} km/h)` : null;
    return { texto, rafaga };
}

function decodificarVisibilidad(token, anterior) {
    let m = token.match(/^(P|M)?(\d+)SM$/);
    if (m) {
        const millas = Number(m[2]);
        return formatearMillas(millas, m[1] === 'P');
    }
    m = token.match(/^(P|M)?(\d+)\/(\d+)SM$/);
    if (m) {
        const entero = anterior && /^\d$/.test(anterior) ? Number(anterior) : 0;
        return formatearMillas(entero + Number(m[2]) / Number(m[3]), false);
    }
    if (/^\d{4}$/.test(token)) {
        const metros = Number(token);
        if (metros >= 9999) return formatearMillas(6, true);
        return formatearMillas(metros / 1609.344, false);
    }
    return null;
}

function decodificarNube(token) {
    let m = token.match(/^(FEW|SCT|BKN|OVC)(\d{3})(CB|TCU)?$/);
    if (m) {
        const altura = (Number(m[2]) * 100).toLocaleString('en-US');
        const tipo = m[3] === 'CB' ? ' con cumulonimbus (CB)'
            : m[3] === 'TCU' ? ' con cúmulos torreones (TCU)' : '';
        return `${NUBES_CRUDO[m[1]]} a ${altura} ft${tipo}`;
    }
    m = token.match(/^VV(\d{3})$/);
    if (m) return `visibilidad vertical a ${(Number(m[1]) * 100).toLocaleString('en-US')} ft`;
    if (token === 'SKC' || token === 'CLR') return 'cielo despejado';
    if (token === 'NSC' || token === 'NCD') return 'sin nubes significativas';
    return null;
}

function decodificarFenomeno(token) {
    const m = token.match(/^(\+|-|VC)?((?:[A-Z]{2})+)$/);
    if (!m) return null;
    const codigos = m[2].match(/.{2}/g);
    const validos = codigos.every((c) => DESCRIPTORES_WX.includes(c) || FENOMENOS_WX[c]);
    if (!validos) return null;

    const intensidad = m[1] === '+' || m[1] === '-' ? m[1] : null;
    const cerca = m[1] === 'VC';
    const descriptores = codigos.filter((c) => DESCRIPTORES_WX.includes(c));
    const fenomenos = codigos.filter((c) => FENOMENOS_WX[c]);
    const adjetivo = (genero) => {
        if (intensidad === '-') return genero === 'f' ? 'ligera' : 'ligero';
        if (intensidad === '+') return 'fuerte';
        return null;
    };

    const partes = fenomenos.map((c) => {
        const [nombre, genero] = FENOMENOS_WX[c];
        let texto = nombre;
        if (descriptores.includes('FZ')) texto += ' engelante';
        if (descriptores.includes('DR') || descriptores.includes('BL')) {
            texto += genero === 'f' ? ' arrastrada por el viento' : ' arrastrado por el viento';
        }
        if (descriptores.includes('MI')) texto += ' baja';
        if (descriptores.includes('BC')) texto += ' en bancos';
        if (descriptores.includes('PR')) texto += ' parcial';
        const adj = adjetivo(genero);
        if (adj) texto += ` ${adj}`;
        if (descriptores.includes('SH')) texto = `chubascos de ${texto}`;
        return texto;
    });

    let resultado;
    if (descriptores.includes('TS')) {
        resultado = partes.length
            ? `${partes.join(' y ')} con tormenta eléctrica`
            : `tormenta eléctrica${adjetivo('f') ? ` ${adjetivo('f')}` : ''}`;
    } else if (partes.length) {
        resultado = partes.join(' y ');
    } else if (descriptores.includes('SH')) {
        resultado = `chubascos${adjetivo('m') ? ` ${adjetivo('m')}s` : ''}`;
    } else {
        return null;
    }
    return cerca ? `${resultado} en las inmediaciones` : resultado;
}

// Lee los tokens de UN bloque (o del METAR) y devuelve lo que encuentre.
// Se detiene en RMK y en el siguiente marcador de cambio (TEMPO, BECMG,
// FMddhhmm, PROBnn) para no mezclar bloques si el texto trae varios.
function decodificarTextoCrudo(texto) {
    const original = limpio(texto);
    const vacio = { viento: null, rafaga: null, visibilidad: null, nubes: null, fenomenos: null, sinTraducir: null };
    if (!original) return vacio;

    const tokens = original.split(/\s+/);
    let viento = null;
    let visibilidad = null;
    let cielo = null;
    const capas = [];
    const fenomenos = [];
    const sinTraducir = [];
    let vistoCondicion = false;
    let enObservaciones = false;

    let cortado = false;
    tokens.forEach((token, i) => {
        if (cortado) return;
        if (enObservaciones) { sinTraducir.push(token); return; }
        if (token === 'RMK') { enObservaciones = true; sinTraducir.push(token); return; }
        if (MARCADOR_CAMBIO.test(token)) {
            if (vistoCondicion) cortado = true;
            return;
        }

        const v = decodificarViento(token);
        if (v) { if (!viento) viento = v; vistoCondicion = true; return; }

        if (token === 'CAVOK') {
            visibilidad = visibilidad || formatearMillas(6, true);
            cielo = cielo || 'sin nubes significativas (CAVOK)';
            vistoCondicion = true;
            return;
        }

        const vis = decodificarVisibilidad(token, tokens[i - 1]);
        if (vis) { if (!visibilidad) visibilidad = vis; vistoCondicion = true; return; }

        const nube = decodificarNube(token);
        if (nube) {
            if (/^(FEW|SCT|BKN|OVC|VV)/.test(token)) capas.push(nube); else cielo = cielo || nube;
            vistoCondicion = true;
            return;
        }

        const fen = decodificarFenomeno(token);
        if (fen) { fenomenos.push(fen); vistoCondicion = true; return; }

        if (!esTokenEstructural(token, i, tokens)) sinTraducir.push(token);
    });

    return {
        viento: viento ? viento.texto : null,
        rafaga: viento ? viento.rafaga : null,
        visibilidad,
        nubes: capas.length ? capas.join(', ') : cielo,
        fenomenos: fenomenos.length ? fenomenos.join('; ') : null,
        sinTraducir: sinTraducir.length ? sinTraducir.join(' ') : null
    };
}

// Completa lo que falte y agrega ráfagas al viento si la vista no las trae.
function completarDesdeTextoCrudo(objeto) {
    const d = decodificarTextoCrudo(objeto.textoOriginal);
    if (!objeto.viento && d.viento) objeto.viento = d.viento;
    if (objeto.viento && d.rafaga && !/ráfaga|gust/i.test(objeto.viento)) {
        objeto.viento = `${objeto.viento} con ${d.rafaga}`;
    }
    if (!objeto.visibilidad && d.visibilidad) objeto.visibilidad = d.visibilidad;
    if (!objeto.nubes && d.nubes) objeto.nubes = d.nubes;
    if (!objeto.fenomenos && d.fenomenos) objeto.fenomenos = d.fenomenos;
    objeto.sinTraducir = d.sinTraducir;
    return objeto;
}

function construirPeriodo(p) {
    return completarDesdeTextoCrudo({
        textoOriginal: limpio(p.texto),
        periodo: traducirPeriodo(p.periodo),
        tipo: traducirTipoPronostico(p.tipo),
        viento: traducirViento(p.viento),
        visibilidad: traducirDirecto(p.visibilidad),
        nubes: traducirNubes(p.nubes),
        fenomenos: traducirFenomenos(p.fenomenos)
    });
}

// -------------------------------------------------------------------
// TAF: la vista reparte las líneas del TAF decodificado en columnas
// Forecast_period_N / Winds_TAF_N / etc. que NO corresponden a su nombre
// (p. ej. el texto crudo cae en Forecast_type_1 y el viento del periodo 2
// en Forecast_type_2), y tampoco se puede confiar en el orden en que
// vienen las columnas. Lo único confiable es:
//   1) la etiqueta que trae cada valor ("Text:", "Forecast period:"...),
//   2) que las líneas se reparten de 3 en 3 en los grupos _1, _2, ... _6.
// Por eso se toman las celdas de cada grupo, se prueban sus posibles
// ordenes y se elige la secuencia que arma bloques válidos de TAF
// (Text -> periodo -> tipo -> viento -> visibilidad -> fenómenos ->
// nubes), prefiriendo bloques completos. Si la vista trae valores sin
// etiqueta (ya corregida), se usa el agrupamiento por columna de siempre.
// -------------------------------------------------------------------
const COLUMNAS_TAF = /^(TAF_Text|Forecast_period|Forecast_type|Winds_TAF|Visibility_TAF|Clouds_TAF|Weather)_(\d+)$/;

const CAMPO_POR_ETIQUETA = {
    'taf for': 'aeropuerto',
    'text': 'texto',
    'forecast period': 'periodo',
    'forecast type': 'tipo',
    'winds': 'viento',
    'visibility': 'visibilidad',
    'clouds': 'nubes',
    'weather': 'fenomenos'
};

// Orden en que aparecen las líneas dentro de un bloque del TAF decodificado.
const RANGO_CAMPO = { texto: 1, periodo: 2, tipo: 3, viento: 4, visibilidad: 5, fenomenos: 6, nubes: 7 };
const CAMPOS_OBLIGATORIOS = ['periodo', 'tipo', 'viento', 'visibilidad', 'nubes'];
const MAX_CANDIDATOS = 200;
const MAX_CELDAS_PERMUTABLES = 7;

function separarEtiqueta(valor) {
    if (esVacio(valor)) return null;
    const m = String(valor).trim().match(
        /^(TAF for|Text|Forecast period|Forecast type|Winds|Visibility|Clouds|Weather)\s*:\s*([\s\S]*)$/i
    );
    if (!m) return null;
    return { campo: CAMPO_POR_ETIQUETA[m[1].toLowerCase()], valor: m[2].trim() };
}

function permutaciones(items) {
    if (items.length <= 1) return [items.slice()];
    if (items.length > MAX_CELDAS_PERMUTABLES) return [items.slice()];
    const resultado = [];
    items.forEach((item, i) => {
        const resto = items.slice(0, i).concat(items.slice(i + 1));
        for (const p of permutaciones(resto)) resultado.push([item].concat(p));
    });
    return resultado;
}

function contarInversiones(celdas) {
    let n = 0;
    for (let i = 0; i < celdas.length; i++) {
        for (let j = i + 1; j < celdas.length; j++) {
            if (celdas[i].pos > celdas[j].pos) n++;
        }
    }
    return n;
}

// Arma bloques a partir de una secuencia de celdas. Devuelve null si la
// secuencia no es un TAF válido. El último bloque puede estar incompleto
// (la vista trunca el TAF); los demás se penalizan por cada campo faltante.
function armarBloques(secuencia) {
    const bloques = [];
    let actual = null;
    let ultimoRango = 0;
    let costo = 0;
    for (const celda of secuencia) {
        if (celda.campo === 'texto' || !actual) {
            actual = {};
            bloques.push(actual);
            ultimoRango = 0;
            if (celda.campo !== 'texto') costo += 3;
        }
        const rango = RANGO_CAMPO[celda.campo];
        if (rango <= ultimoRango) return null;
        actual[celda.campo] = celda.valor;
        ultimoRango = rango;
    }
    bloques.forEach((bloque, i) => {
        if (i === bloques.length - 1) return;
        for (const campo of CAMPOS_OBLIGATORIOS) {
            if (bloque[campo] === undefined) costo += 1;
        }
    });
    return { bloques, costo };
}

function ordenarGrupos(grupos) {
    let candidatos = [{ secuencia: [], inversiones: 0, costo: 0 }];
    for (const grupo of grupos) {
        const siguientes = [];
        for (const candidato of candidatos) {
            for (const orden of permutaciones(grupo)) {
                const secuencia = candidato.secuencia.concat(orden);
                const armado = armarBloques(secuencia);
                if (!armado) continue;
                const inversiones = candidato.inversiones + contarInversiones(orden);
                siguientes.push({ secuencia, inversiones, costo: armado.costo + inversiones * 0.01 });
            }
        }
        if (!siguientes.length) return null;
        siguientes.sort((a, b) => a.costo - b.costo);
        candidatos = siguientes.slice(0, MAX_CANDIDATOS);
    }
    const armado = armarBloques(candidatos[0].secuencia);
    return armado ? armado.bloques : null;
}

// Devuelve { aeropuerto, periodos } o null si la vista no trae etiquetas
// (o si no se pudo armar un TAF coherente).
function periodosTafPorEtiqueta(fila) {
    const grupos = new Map();
    let aeropuerto = null;
    let hayEtiquetas = false;
    let pos = 0;

    for (const clave of Object.keys(fila)) {
        const columna = clave.match(COLUMNAS_TAF);
        if (!columna) continue;
        const dato = separarEtiqueta(fila[clave]);
        if (!dato) continue;
        hayEtiquetas = true;
        if (dato.campo === 'aeropuerto') {
            aeropuerto = dato.valor;
            continue;
        }
        const n = Number(columna[2]);
        if (!grupos.has(n)) grupos.set(n, []);
        grupos.get(n).push({ campo: dato.campo, valor: dato.valor, pos: pos++ });
    }
    if (!hayEtiquetas) return null;

    const ordenados = [...grupos.keys()].sort((a, b) => a - b).map((n) => grupos.get(n));
    const bloques = ordenarGrupos(ordenados);
    if (!bloques) return null;

    return {
        aeropuerto,
        periodos: bloques.map(construirPeriodo)
    };
}

// -------------------------------------------------------------------
// Traduce el registro completo (fila cruda de la vista) a un objeto
// listo para mostrar en el panel del front-end.
// -------------------------------------------------------------------
function traducirRegistro(fila) {
    const metar = {
        textoOriginal: limpio(fila.METAR_Text),
        aeropuerto: limpio(fila.METAR_for),
        observadoEn: traducirFechaHoraSimple(fila.Conditions_at),
        temperaturaC: extraerCelsius(fila.Temperature),
        puntoRocio: traducirPuntoRocio(fila.Dewpoint),
        presion: traducirPresion(fila.Pressure_altimeter),
        viento: traducirViento(fila.Winds_METAR),
        visibilidad: traducirDirecto(fila.Visibility_METAR),
        nubes: traducirNubes(fila.Clouds_METAR),
        techoNubes: traducirDirecto(fila.Ceiling),
        fenomenos: null
    };
    completarDesdeTextoCrudo(metar);

    const tafPorEtiqueta = periodosTafPorEtiqueta(fila);
    const periodos = [];
    for (let i = 1; i <= 6 && !tafPorEtiqueta; i++) {
        const periodoTexto = fila[`Forecast_period_${i}`];
        const tipoTexto = fila[`Forecast_type_${i}`];
        const textoCrudo = fila[`TAF_Text_${i}`];
        if (esVacio(periodoTexto) && esVacio(tipoTexto) && esVacio(textoCrudo)) continue;

        periodos.push(construirPeriodo({
            texto: textoCrudo,
            periodo: periodoTexto,
            tipo: tipoTexto,
            viento: fila[`Winds_TAF_${i}`],
            visibilidad: fila[`Visibility_TAF_${i}`],
            nubes: fila[`Clouds_TAF_${i}`],
            fenomenos: fila[`Weather_${i}`]
        }));
    }

    return {
        aeropuertoICAO: limpio(fila.ICAO),
        aeropuertoIATA: limpio(fila.IATA),
        aeropuertoNombre: limpio(fila.Nombre),
        pais: limpio(fila.Pais),
        registradoEn: fila.RegistroFecha || null,
        metar,
        taf: {
            aeropuerto: (tafPorEtiqueta && tafPorEtiqueta.aeropuerto) || limpio(fila.TAF_for),
            periodos: tafPorEtiqueta ? tafPorEtiqueta.periodos : periodos
        },
        pistaEnUso: estimarPistaEnUso(fila.Winds_METAR, fila.METAR_Text)
    };
}

module.exports = {
    traducirRegistro,
    estimarPistaEnUso,
    traducirViento,
    traducirNubes,
    traducirFenomenos
};