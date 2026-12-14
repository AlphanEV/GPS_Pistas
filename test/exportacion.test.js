'use strict';

// Pruebas del exportador CSV (exportacion/exportador.js). No necesitan base
// de datos: el módulo es puro y recibe los registros ya formateados.

const assert = require('node:assert/strict');
const exp = require('../exportacion/exportador');

const AHORA = new Date('2026-10-18T04:00:00.000Z'); // 17-oct-2026 22:00 en CDMX
const horas = h => new Date(AHORA.getTime() - h * 3600 * 1000);

// ---------------- Periodos ----------------
{
    const dia = exp.calcularRango('dia', AHORA);
    assert.equal(AHORA - dia.desde, 24 * 3600 * 1000);
    const semana = exp.calcularRango('semana', AHORA);
    assert.equal(AHORA - semana.desde, 7 * 24 * 3600 * 1000);
    assert.equal(exp.calcularRango('mes', AHORA).desde.toISOString(), '2026-09-18T04:00:00.000Z');
    assert.equal(exp.calcularRango('6meses', AHORA).desde.toISOString(), '2026-04-18T04:00:00.000Z');
    assert.equal(exp.calcularRango('anio', AHORA), null);
    assert.equal(exp.calcularRango('__proto__', AHORA), null);

    // 31 de marzo - 1 mes no debe desbordar a marzo (queda 28 de febrero)
    const fin = new Date('2026-03-31T12:00:00.000Z');
    assert.equal(exp.calcularRango('mes', fin).desde.toISOString(), '2026-02-28T12:00:00.000Z');
    // 31 de agosto - 6 meses = 28 de febrero
    assert.equal(exp.calcularRango('6meses', new Date('2026-08-31T12:00:00.000Z')).desde.toISOString(), '2026-02-28T12:00:00.000Z');
}

// ---------------- Fechas ----------------
assert.equal(exp.formatearFechaHora('2026-10-18T04:00:00.000Z'), '2026-10-17 22:00:00');
assert.equal(exp.formatearFechaHora(null), '');
assert.equal(exp.formatearFechaHora('no es fecha'), '');
assert.equal(exp.formatearSoloFecha('2026-10-20'), '2026-10-20'); // DATEONLY intacta

// ---------------- CSV ----------------
{
    assert.equal(exp.celdaCsv('hola'), '"hola"');
    assert.equal(exp.celdaCsv('dice "hola"'), '"dice ""hola"""');
    assert.equal(exp.celdaCsv('a,b\nc'), '"a,b\nc"');
    assert.equal(exp.celdaCsv(null), '""');
    // Inyección de fórmulas
    assert.equal(exp.celdaCsv('=1+1'), '"\'=1+1"');
    assert.equal(exp.celdaCsv('@SUMA(A1)'), '"\'@SUMA(A1)"');
    assert.equal(exp.celdaCsv('+52 55'), '"\'+52 55"');
    assert.equal(exp.celdaCsv('-cmd'), '"\'-cmd"');
    // Números reales no se alteran
    assert.equal(exp.celdaCsv(-99.0701), '"-99.0701"');
    assert.equal(exp.celdaCsv('-99.0701'), '"-99.0701"');

    const csv = exp.aCsv(['A', 'B'], [['1', 'x'], ['2', 'y']]);
    assert.ok(csv.startsWith('﻿"A","B"\r\n'), 'lleva BOM UTF-8 y encabezado');
    assert.equal(csv.split('\r\n').length, 4); // 3 líneas + final vacío
}

// ---------------- Reportes ----------------
const reportes = [
    { folio: 'R-00001', nombre: 'Viejo', categoria: 'BACHE', prioridad: 'NORMAL', estado: 'ATENDIDO',
      fechaReporte: horas(24 * 40), fechaProgramada: null, fechaAtendido: horas(24 * 30),
      ubicacion: { lat: 19.43, lng: -99.07 }, via: 'Rodaje A', observacionesReporte: 'viejo',
      fotosReporteUrls: ['a', 'b'], fotosAtendidoUrls: [], pinVisible: false },
    { folio: 'R-00002', nombre: 'De hoy', categoria: 'OTRO', categoriaOtro: 'Fauna', prioridad: 'URGENTE', estado: 'REPORTADO',
      fechaReporte: horas(2), fechaProgramada: '2026-10-20', fechaAtendido: null,
      ubicacion: { lat: 19.44, lng: -99.08 }, via: 'Vialidad "Norte"', observacionesReporte: '=HYPERLINK("x")',
      fotosReporteUrls: ['c'], fotosAtendidoUrls: [], pinVisible: true },
    { folio: 'R-00003', nombre: 'De esta semana', categoria: 'FUGA', prioridad: 'BAJA', estado: 'PROGRAMADO',
      fechaReporte: horas(24 * 3), ubicacion: { lat: 19.42, lng: -99.06 }, via: 'Plataforma 1',
      observacionesReporte: 'x', fotosReporteUrls: [], fotosAtendidoUrls: [] }
];

{
    const dia = exp.armarReportes(reportes, 'dia', { ahora: AHORA });
    assert.equal(dia.total, 1);
    assert.equal(dia.csv.filas[0][0], 'R-00002');

    const semana = exp.armarReportes(reportes, 'semana', { ahora: AHORA });
    assert.equal(semana.total, 2);
    assert.deepEqual(semana.csv.filas.map(f => f[0]), ['R-00002', 'R-00003'], 'más reciente primero');

    const mes = exp.armarReportes(reportes, 'mes', { ahora: AHORA });
    assert.equal(mes.total, 2, 'el reporte de hace 40 días queda fuera del mes');
    const seis = exp.armarReportes(reportes, '6meses', { ahora: AHORA });
    assert.equal(seis.total, 3);

    const soloAtendidos = exp.armarReportes(reportes, '6meses', { ahora: AHORA, estado: 'ATENDIDO' });
    assert.deepEqual(soloAtendidos.csv.filas.map(f => f[0]), ['R-00001']);

    assert.equal(exp.armarReportes(reportes, 'xx', { ahora: AHORA }), null);

    // Contenido de las columnas
    const titulos = dia.csv.titulos;
    const fila = dia.csv.filas[0];
    const col = nombre => fila[titulos.indexOf(nombre)];
    assert.equal(col('Categoría'), 'Otro');
    assert.equal(col('Categoría (otro)'), 'Fauna');
    assert.equal(col('Prioridad'), 'Urgente');
    assert.equal(col('Estado'), 'Reportado');
    assert.equal(col('Fecha programada'), '2026-10-20');
    assert.equal(col('Fecha del reporte'), '2026-10-17 20:00:00');
    assert.equal(col('Latitud'), 19.44);
    assert.equal(col('Longitud'), -99.08);
    assert.equal(col('Fotos del reporte'), 1);
    assert.equal(col('Pin visible en el mapa'), 'Sí');

    // El CSV completo neutraliza la fórmula y escapa las comillas
    const texto = exp.aCsv(dia.csv.titulos, dia.csv.filas);
    assert.ok(texto.includes('"\'=HYPERLINK(""x"")"'));
    assert.ok(texto.includes('"Vialidad ""Norte"""'));

    // Vista previa: solo columnas marcadas y mismas filas
    assert.equal(dia.vista.titulos.length, dia.vista.filas[0].length);
    assert.ok(dia.vista.titulos.includes('Folio'));
    assert.ok(!dia.vista.titulos.includes('Latitud'));
    assert.equal(dia.vista.truncada, false);

    const json = exp.aRespuestaJson(semana);
    assert.equal(json.periodo.clave, 'semana');
    assert.equal(json.total, 2);
    assert.equal(json.csv, undefined, 'la respuesta JSON no lleva el CSV completo');
    assert.equal(exp.nombreArchivo('reportes', semana), 'reportes_semana_2026-10-17.csv');
}

// Vista previa truncada a 200 filas, CSV completo
{
    const muchos = Array.from({ length: 450 }, (_, i) => ({
        folio: `R-${i}`, categoria: 'BACHE', prioridad: 'NORMAL', estado: 'REPORTADO',
        fechaReporte: horas(1 + (i % 20)), ubicacion: { lat: 19.4, lng: -99.0 }, via: 'x',
        observacionesReporte: 'y'.repeat(500), fotosReporteUrls: [], fotosAtendidoUrls: []
    }));
    const r = exp.armarReportes(muchos, 'dia', { ahora: AHORA });
    assert.equal(r.total, 450);
    assert.equal(r.csv.filas.length, 450);
    assert.equal(r.vista.filas.length, exp.MAXIMO_FILAS_VISTA_PREVIA);
    assert.equal(r.vista.truncada, true);
    const obs = r.vista.filas[0][r.vista.titulos.indexOf('Observaciones del reporte')];
    assert.ok(obs.length <= 140, 'la vista previa recorta textos largos');
    assert.equal(r.csv.filas[0][r.csv.titulos.indexOf('Observaciones del reporte')].length, 500, 'el CSV no recorta');
}

// ---------------- NOTAMs ----------------
const notams = [
    { idNotam: 'A0001/26', fechaRegistro: horas(24 * 60).toISOString(), fechaInicio: horas(24 * 61).toISOString(),
      fechaFin: new Date(AHORA.getTime() + 24 * 3600 * 1000).toISOString(),   // sigue vigente
      estado: 'VIGENTE', vigenciaDetalle: 'VIGENTE_INACTIVO', esCierre: true,
      ubicaciones: [{ tipo: 'rodaje', codigo: 'A' }], limites: { desde: { tipo: 'rodaje', codigo: 'B' }, hasta: { tipo: 'rodaje', codigo: 'C' } },
      horario: { crudo: 'MON-FRI 0800-1700' }, descripcion: 'RODAJE A CERRADO', contenido: 'raw', traduccion: 'tr' },
    { idNotam: 'A0002/26', fechaRegistro: horas(5).toISOString(), fechaInicio: horas(4).toISOString(),
      fechaFin: new Date(AHORA.getTime() + 3600 * 1000).toISOString(),
      estado: 'VIGENTE', vigenciaDetalle: 'VIGENTE_ACTIVO', esCierre: false,
      ubicaciones: [], coordenadas: { lat: 19.43, lon: -99.07, radioNm: 5 }, descripcion: 'OBSTACULO' },
    { idNotam: 'A0003/26', fechaRegistro: null, fechaInicio: horas(24 * 3).toISOString(),   // sin registro: usa inicio
      fechaFin: horas(24 * 2).toISOString(), estado: 'VENCIDO', esCierre: true, ubicaciones: [], descripcion: 'x' },
    { idNotam: 'A0004/26', fechaRegistro: null, fechaInicio: null, fechaFin: null, estado: 'DESCONOCIDO', descripcion: 'sin fechas' }
];

{
    const dia = exp.armarNotams(notams, 'dia', { ahora: AHORA });
    assert.deepEqual(dia.csv.filas.map(f => f[0]), ['A0002/26']);

    const semana = exp.armarNotams(notams, 'semana', { ahora: AHORA });
    assert.deepEqual(semana.csv.filas.map(f => f[0]), ['A0002/26', 'A0003/26'], 'sin FechaRegistro cae a la fecha de inicio');

    const seis = exp.armarNotams(notams, '6meses', { ahora: AHORA });
    assert.deepEqual(seis.csv.filas.map(f => f[0]), ['A0002/26', 'A0003/26', 'A0001/26'], 'el NOTAM sin ninguna fecha nunca entra');

    // Criterio de vigencia: A0001 sigue vigente aunque se registró hace 60 días
    const vigDia = exp.armarNotams(notams, 'dia', { ahora: AHORA, criterio: 'vigencia' });
    assert.deepEqual(vigDia.csv.filas.map(f => f[0]).sort(), ['A0001/26', 'A0002/26']);
    assert.equal(vigDia.extra.criterio, 'vigencia');
    const regDia = exp.armarNotams(notams, 'dia', { ahora: AHORA, criterio: 'raro' });
    assert.equal(regDia.extra.criterio, 'registro', 'un criterio desconocido usa registro');

    const t = seis.csv.titulos;
    const a1 = seis.csv.filas.find(f => f[0] === 'A0001/26');
    const c = nombre => a1[t.indexOf(nombre)];
    assert.equal(c('Estado'), 'Vigente');
    assert.equal(c('Vigencia (horario D)'), 'Inactivo');
    assert.equal(c('¿Es cierre?'), 'Sí');
    assert.equal(c('Ubicaciones afectadas'), 'rodaje A');
    assert.equal(c('Tramo afectado'), 'Desde B hasta C');
    assert.equal(c('Horario (D)'), 'MON-FRI 0800-1700');
    const a2 = seis.csv.filas.find(f => f[0] === 'A0002/26');
    assert.equal(a2[t.indexOf('Latitud')], 19.43);
    assert.equal(a2[t.indexOf('Radio (NM)')], 5);

    assert.equal(exp.armarNotams(notams, 'xx', { ahora: AHORA }), null);
    assert.equal(exp.nombreArchivo('notams', seis), 'notams_6meses_2026-10-17.csv');
}

console.log('exportacion.test.js: OK');
