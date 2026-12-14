const assert = require('node:assert/strict');
const RouteEngine = require('../js/routeEngine');

function addEdge(graph, source, target, cost, metadata = {}) {
    if (!graph.has(source)) graph.set(source, []);
    if (!graph.has(target)) graph.set(target, []);
    graph.get(source).push({ target, cost, ...metadata });
    graph.get(target).push({ target: source, cost, ...metadata });
}

const graph = new Map();
const A = '-99.0000,19.0000';
const B = '-99.0000,19.0100';
const C = '-98.9900,19.0000';
const D = '-98.9900,19.0100';

addEdge(graph, A, B, 2, { esDestacada: true, esRodaje: false, peso: 1 });
addEdge(graph, B, D, 2, { esDestacada: true, esRodaje: false, peso: 1 });
addEdge(graph, A, C, 1, { esDestacada: false, esRodaje: true, peso: 1 });
addEdge(graph, C, D, 1, { esDestacada: false, esRodaje: true, peso: 1 });

const shortest = RouteEngine.buscarRuta(graph, A, D, {
    heuristic: () => 0,
    edgeCost: edge => edge.cost
});
assert.deepEqual(shortest.ids, [A, C, D], 'la ruta corta debe poder utilizar rodajes');

const principal = RouteEngine.buscarRuta(graph, A, D, {
    heuristic: () => 0,
    edgeCost: edge => edge.cost * (edge.esDestacada ? 1 : 3)
});
assert.deepEqual(principal.ids, [A, B, D], 'el perfil principal debe seguir siendo una preferencia, no un bloqueo');

const penalized = RouteEngine.conjuntoAristas(shortest);
const alternative = RouteEngine.buscarRuta(graph, A, D, {
    heuristic: () => 0,
    edgeCost: (edge, source) => edge.cost * (penalized.has(RouteEngine.claveArista(source, edge.target)) ? 4 : 1)
});
assert.deepEqual(alternative.ids, [A, B, D], 'la penalización debe producir una alternativa distinta');
assert(RouteEngine.similitudAristas(shortest, alternative) < 0.1);

console.log('routeEngine: rutas corta, principal y alternativa verificadas');
