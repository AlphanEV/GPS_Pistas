'use strict';

// -----------------------------------------------------------------------
// Exportación de reportes y NOTAMs a CSV.
//
// Este módulo es PURO (no toca la base de datos ni Express): recibe los
// registros ya formateados por reporteStore.js / notamStore.js y devuelve
// las columnas y filas listas para mostrarse en pantalla (vista previa) o
// convertirse en CSV. Así se puede probar sin base de datos
// (test/exportacion.test.js) y rutas.js solo se encarga de pedir los datos
// y responder.
//
// Periodos (todos terminan "ahora"; el rango exacto se muestra en pantalla):
//   dia    -> últimas 24 horas
//   semana -> últimos 7 días
//   mes    -> el mismo día del mes anterior hasta ahora
//   6meses -> el mismo día de hace 6 meses hasta ahora
// -----------------------------------------------------------------------

const ZONA_HORARIA = 'America/Mexico_City';
const MAXIMO_FILAS_VISTA_PREVIA = 200;
const MAXIMO_TEXTO_VISTA_PREVIA = 140;

const PERIODOS = {
    dia: { etiqueta: 'Último día' },
    semana: { etiqueta: 'Última semana' },
    mes: { etiqueta: 'Último mes' },
    '6meses': { etiqueta: 'Últimos 6 meses' }
};

const ETIQUETAS_CATEGORIA = {
    BACHE: 'Bache',
    FUGA: 'Fuga',
    GRIETA: 'Grieta',
    DRENAJE: 'Drenaje',
    ILUMINACION: 'Iluminación',
    SENALIZACION: 'Señalización',
    OBJETO_EXTRANO: 'Objeto extraño',
    OBSTRUCCION: 'Obstrucción',
    OTRO: 'Otro'
};

const ETIQUETAS_PRIORIDAD = {
    URGENTE: 'Urgente',
    PRIORITARIO: 'Prioritario',
    NORMAL: 'Normal',
    BAJA: 'Baja'
};

const ETIQUETAS_ESTADO_REPORTE = {
    REPORTADO: 'Reportado',
    PROGRAMADO: 'Programado',
    ATENDIDO: 'Atendido'
};

const ETIQUETAS_ESTADO_NOTAM = {
    VIGENTE: 'Vigente',
    PROGRAMADO: 'Programado',
    VENCIDO: 'Vencido',
    DESCONOCIDO: 'Desconocido'
};

const ETIQUETAS_VIGENCIA_NOTAM = {
    VIGENTE_ACTIVO: 'Activo',
    VIGENTE_INACTIVO: 'Inactivo'
};

const CRITERIOS_NOTAM = {
    registro: 'Registrados en el periodo',
    vigencia: 'Vigentes en algún momento del periodo'
};

// -----------------------------------------------------------------------
// Fechas
// -----------------------------------------------------------------------

function restarMeses(fecha, meses) {
    // Se resta en UTC y se limita el día al último del mes de destino
    // (31 de marzo - 1 mes = 28/29 de febrero, no 3 de marzo).
    const resultado = new Date(fecha.getTime());
    const dia = resultado.getUTCDate();
    resultado.setUTCDate(1);
    resultado.setUTCMonth(resultado.getUTCMonth() - meses);
    const ultimoDia = new Date(Date.UTC(resultado.getUTCFullYear(), resultado.getUTCMonth() + 1, 0)).getUTCDate();
    resultado.setUTCDate(Math.min(dia, ultimoDia));
    return resultado;
}

function calcularRango(clave, ahora = new Date()) {
    if (!Object.prototype.hasOwnProperty.call(PERIODOS, clave)) return null;
    const hasta = new Date(ahora.getTime());
    let desde;
    if (clave === 'dia') desde = new Date(hasta.getTime() - 24 * 60 * 60 * 1000);
    else if (clave === 'semana') desde = new Date(hasta.getTime() - 7 * 24 * 60 * 60 * 1000);
    else if (clave === 'mes') desde = restarMeses(hasta, 1);
    else desde = restarMeses(hasta, 6);
    return { clave, etiqueta: PERIODOS[clave].etiqueta, desde, hasta };
}

const formateadorFechaHora = new Intl.DateTimeFormat('sv-SE', {
    timeZone: ZONA_HORARIA,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23'
});

const formateadorFecha = new Intl.DateTimeFormat('sv-SE', {
    timeZone: ZONA_HORARIA,
    year: 'numeric', month: '2-digit', day: '2-digit'
});

function aFecha(valor) {
    if (valor === null || valor === undefined || valor === '') return null;
    const fecha = valor instanceof Date ? valor : new Date(valor);
    return Number.isNaN(fecha.getTime()) ? null : fecha;
}

// "2026-10-17 22:02:00" en hora de la Ciudad de México.
function formatearFechaHora(valor) {
    const fecha = aFecha(valor);
    return fecha ? formateadorFechaHora.format(fecha) : '';
}

// Fecha sin hora. Los campos DATEONLY de Sequelize ya llegan como
// "YYYY-MM-DD" y se dejan tal cual (convertirlos a Date los movería un día
// por la zona horaria).
function formatearSoloFecha(valor) {
    if (typeof valor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(valor)) return valor;
    const fecha = aFecha(valor);
    return fecha ? formateadorFecha.format(fecha) : '';
}

function dentroDelRango(valor, rango) {
    const fecha = aFecha(valor);
    if (!fecha) return false;
    const t = fecha.getTime();
    return t >= rango.desde.getTime() && t <= rango.hasta.getTime();
}

// -----------------------------------------------------------------------
// CSV
// -----------------------------------------------------------------------

const PARECE_NUMERO = /^-?\d+(\.\d+)?$/;

function celdaCsv(valor) {
    let texto = valor === null || valor === undefined ? '' : String(valor);
    // Una celda que empieza con = + - @ (o tabulador / retorno) la
    // interpretan Excel y LibreOffice como FÓRMULA. Los textos vienen de
    // personas (observaciones, nombres...), así que se neutralizan con un
    // apóstrofo. Los números reales (p. ej. longitud -99.07) no se tocan.
    if (typeof valor !== 'number' && /^[=+\-@\t\r]/.test(texto) && !PARECE_NUMERO.test(texto)) {
        texto = `'${texto}`;
    }
    return `"${texto.replace(/"/g, '""')}"`;
}

// BOM UTF-8 al inicio: sin él Excel abre el archivo con acentos rotos.
function aCsv(titulos, filas) {
    const lineas = [titulos.map(celdaCsv).join(',')];
    for (const fila of filas) lineas.push(fila.map(celdaCsv).join(','));
    return '\uFEFF' + lineas.join('\r\n') + '\r\n';
}

function recortar(texto, maximo = MAXIMO_TEXTO_VISTA_PREVIA) {
    const limpio = String(texto === null || texto === undefined ? '' : texto).replace(/\s+/g, ' ').trim();
    return limpio.length > maximo ? `${limpio.slice(0, maximo - 1)}…` : limpio;
}

// -----------------------------------------------------------------------
// Reportes
// -----------------------------------------------------------------------

// Columnas del CSV de reportes. "vista: true" marca las que también salen en
// la vista previa de la pantalla (el CSV siempre lleva todas).
const COLUMNAS_REPORTES = [
    { titulo: 'Folio', vista: true, valor: r => r.folio },
    { titulo: 'Nombre', valor: r => r.nombre },
    { titulo: 'Fecha del reporte', vista: true, valor: r => formatearFechaHora(r.fechaReporte) },
    { titulo: 'Categoría', vista: true, valor: r => ETIQUETAS_CATEGORIA[r.categoria] || r.categoria },
    { titulo: 'Categoría (otro)', valor: r => r.categoriaOtro },
    { titulo: 'Prioridad', vista: true, valor: r => ETIQUETAS_PRIORIDAD[r.prioridad] || r.prioridad },
    { titulo: 'Estado', vista: true, valor: r => ETIQUETAS_ESTADO_REPORTE[r.estado] || r.estado },
    { titulo: 'Fecha programada', valor: r => formatearSoloFecha(r.fechaProgramada) },
    { titulo: 'Fecha de atención', valor: r => formatearFechaHora(r.fechaAtendido) },
    { titulo: 'Vía / ubicación', vista: true, valor: r => r.via },
    { titulo: 'Latitud', valor: r => (r.ubicacion && Number.isFinite(r.ubicacion.lat) ? r.ubicacion.lat : '') },
    { titulo: 'Longitud', valor: r => (r.ubicacion && Number.isFinite(r.ubicacion.lng) ? r.ubicacion.lng : '') },
    { titulo: 'Observaciones del reporte', vista: true, valor: r => r.observacionesReporte },
    { titulo: 'Observaciones de programación', valor: r => r.observacionesProgramacion },
    { titulo: 'Observaciones de atención', valor: r => r.observacionesAtencion },
    { titulo: 'Fotos del reporte', valor: r => (r.fotosReporteUrls || []).length },
    { titulo: 'Fotos de atención', valor: r => (r.fotosAtendidoUrls || []).length },
    { titulo: 'Pin visible en el mapa', valor: r => (r.pinVisible === false ? 'No' : 'Sí') }
];

/**
 * @param {Array} reportes  salida de reporteStore.listar()
 * @param {string} clavePeriodo  dia | semana | mes | 6meses
 * @param {{ estado?: string, ahora?: Date }} opciones
 */
function armarReportes(reportes, clavePeriodo, opciones = {}) {
    const rango = calcularRango(clavePeriodo, opciones.ahora);
    if (!rango) return null;

    const filtrados = (reportes || [])
        .filter(r => dentroDelRango(r.fechaReporte, rango))
        .filter(r => !opciones.estado || r.estado === opciones.estado)
        .sort((a, b) => aFecha(b.fechaReporte) - aFecha(a.fechaReporte));

    return armarResultado(rango, COLUMNAS_REPORTES, filtrados, { estado: opciones.estado || null });
}

// -----------------------------------------------------------------------
// NOTAMs
// -----------------------------------------------------------------------

function ubicacionesTexto(notam) {
    return (notam.ubicaciones || []).map(u => `${u.tipo} ${u.codigo}`).join('; ');
}

function tramoTexto(notam) {
    const l = notam.limites;
    return l && l.desde && l.hasta ? `Desde ${l.desde.codigo} hasta ${l.hasta.codigo}` : '';
}

const COLUMNAS_NOTAMS = [
    { titulo: 'ID NOTAM', vista: true, valor: n => n.idNotam },
    { titulo: 'Fecha de registro', vista: true, valor: n => formatearFechaHora(n.fechaRegistro) },
    { titulo: 'Estado', vista: true, valor: n => ETIQUETAS_ESTADO_NOTAM[n.estado] || n.estado },
    { titulo: 'Vigencia (horario D)', vista: true, valor: n => ETIQUETAS_VIGENCIA_NOTAM[n.vigenciaDetalle] || '' },
    { titulo: '¿Es cierre?', vista: true, valor: n => (n.esCierre ? 'Sí' : 'No') },
    { titulo: 'Ubicaciones afectadas', vista: true, valor: n => ubicacionesTexto(n) },
    { titulo: 'Tramo afectado', valor: n => tramoTexto(n) },
    { titulo: 'Inicio (B)', valor: n => formatearFechaHora(n.fechaInicio) },
    { titulo: 'Fin (C)', valor: n => formatearFechaHora(n.fechaFin) },
    { titulo: 'Horario (D)', valor: n => (n.horario && n.horario.crudo) || '' },
    { titulo: 'Aeropuerto', valor: n => n.aeropuerto },
    { titulo: 'Descripción', vista: true, valor: n => n.descripcion },
    { titulo: 'Latitud', valor: n => (n.coordenadas && Number.isFinite(n.coordenadas.lat) ? n.coordenadas.lat : '') },
    { titulo: 'Longitud', valor: n => (n.coordenadas && Number.isFinite(n.coordenadas.lon) ? n.coordenadas.lon : '') },
    { titulo: 'Radio (NM)', valor: n => (n.coordenadas && Number.isFinite(n.coordenadas.radioNm) ? n.coordenadas.radioNm : '') },
    { titulo: 'Contenido original (OACI)', valor: n => n.contenido },
    { titulo: 'Traducción', valor: n => n.traduccion }
];

// Fecha con la que se ordena y se compara el NOTAM por "registro": cuando se
// guardó en la base; si ese dato falta, el inicio de su vigencia.
function fechaDeReferencia(notam) {
    return aFecha(notam.fechaRegistro) || aFecha(notam.fechaInicio);
}

function notamEnPeriodo(notam, rango, criterio) {
    if (criterio === 'vigencia') {
        const inicio = aFecha(notam.fechaInicio);
        const fin = aFecha(notam.fechaFin);
        if (inicio && fin) {
            return inicio.getTime() <= rango.hasta.getTime() && fin.getTime() >= rango.desde.getTime();
        }
        // Sin fechas B)/C) legibles no se puede saber su vigencia: se cae
        // al criterio de registro para no perder el NOTAM en silencio.
    }
    const referencia = fechaDeReferencia(notam);
    return Boolean(referencia) && dentroDelRango(referencia, rango);
}

/**
 * @param {Array} notams  salida de notamStore.listar({ soloVigentes: false })
 * @param {string} clavePeriodo  dia | semana | mes | 6meses
 * @param {{ criterio?: 'registro'|'vigencia', ahora?: Date }} opciones
 */
function armarNotams(notams, clavePeriodo, opciones = {}) {
    const rango = calcularRango(clavePeriodo, opciones.ahora);
    if (!rango) return null;
    const criterio = opciones.criterio === 'vigencia' ? 'vigencia' : 'registro';

    const filtrados = (notams || [])
        .filter(n => notamEnPeriodo(n, rango, criterio))
        .sort((a, b) => {
            const diferencia = (fechaDeReferencia(b) || 0) - (fechaDeReferencia(a) || 0);
            return diferencia || String(b.idNotam).localeCompare(String(a.idNotam));
        });

    return armarResultado(rango, COLUMNAS_NOTAMS, filtrados, {
        criterio,
        criterioEtiqueta: CRITERIOS_NOTAM[criterio]
    });
}

// -----------------------------------------------------------------------
// Resultado común
// -----------------------------------------------------------------------

function armarResultado(rango, columnas, registros, extra) {
    const titulosCsv = columnas.map(c => c.titulo);
    const filasCsv = registros.map(registro => columnas.map(c => c.valor(registro)));

    const columnasVista = columnas.filter(c => c.vista);
    const filasVista = registros
        .slice(0, MAXIMO_FILAS_VISTA_PREVIA)
        .map(registro => columnasVista.map(c => recortar(c.valor(registro))));

    return {
        rango,
        total: registros.length,
        extra,
        csv: { titulos: titulosCsv, filas: filasCsv },
        vista: {
            titulos: columnasVista.map(c => c.titulo),
            filas: filasVista,
            truncada: registros.length > filasVista.length,
            maximoFilas: MAXIMO_FILAS_VISTA_PREVIA
        }
    };
}

// Cuerpo JSON para la pantalla (vista previa), sin el CSV completo.
function aRespuestaJson(resultado) {
    return {
        periodo: {
            clave: resultado.rango.clave,
            etiqueta: resultado.rango.etiqueta,
            desde: resultado.rango.desde.toISOString(),
            hasta: resultado.rango.hasta.toISOString(),
            desdeTexto: formatearFechaHora(resultado.rango.desde),
            hastaTexto: formatearFechaHora(resultado.rango.hasta)
        },
        total: resultado.total,
        ...resultado.extra,
        vista: resultado.vista
    };
}

function nombreArchivo(tipo, resultado) {
    return `${tipo}_${resultado.rango.clave}_${formatearSoloFecha(resultado.rango.hasta)}.csv`;
}

module.exports = {
    ZONA_HORARIA,
    PERIODOS,
    CRITERIOS_NOTAM,
    MAXIMO_FILAS_VISTA_PREVIA,
    calcularRango,
    formatearFechaHora,
    formatearSoloFecha,
    celdaCsv,
    aCsv,
    armarReportes,
    armarNotams,
    aRespuestaJson,
    nombreArchivo
};
