'use strict';

// -----------------------------------------------------------------------
// Tipos de reporte y prioridades que acepta el servidor.
//
// Esta es la lista "oficial": la API rechaza cualquier valor que no esté
// aquí. Si agregas, quitas o renombras una opción, cambia también las
// <option> de los selectores #categoriaReporte y #prioridadReporte en
// vistas/index.html (el texto que ve la persona vive allá). El test
// test/reportesCatalogos.test.js avisa si las dos listas se desalinean.
// -----------------------------------------------------------------------

const CATEGORIAS = new Set([
    'BACHE',
    'FUGA',
    'GRIETA',
    'DRENAJE',
    'ILUMINACION',
    'SENALIZACION',
    'OBJETO_EXTRANO',
    'OBSTRUCCION',
    'OTRO'
]);

const CATEGORIA_OTRO = 'OTRO';
const MAXIMO_CATEGORIA_OTRO = 60;

// De la más a la menos importante.
const PRIORIDADES = new Set(['URGENTE', 'PRIORITARIO', 'NORMAL', 'BAJA']);
const PRIORIDAD_POR_DEFECTO = 'NORMAL';

module.exports = {
    CATEGORIAS,
    CATEGORIA_OTRO,
    MAXIMO_CATEGORIA_OTRO,
    PRIORIDADES,
    PRIORIDAD_POR_DEFECTO
};
