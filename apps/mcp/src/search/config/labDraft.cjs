/**
 * SEARCH'S CONFIG IN A LAB DRAFT. A draft from the Lab (in Tex's own repository) holds every architecture in one
 * graph, search's steps tagged `graph: "search"`. This moves search's steps between that shape and search's own config
 * (`searchConfig.cjs`), so the try-out (`../../searchBench/tryout.js`) can run a draft. It reads only search's own
 * file: Context names no Lab code.
 */
"use strict";

const { SEARCH_CONFIG, NODE_KEYS, EDGE_KEYS } = require("./searchConfig.cjs");

const SEARCH_PAGE = "search";
const VERSION_KEY = "searchConfig";

// A JSON copy: these are plain data.
const copy = (x) => JSON.parse(JSON.stringify(x));
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));

const isSearchStep = (n) => Boolean(n) && n.graph === SEARCH_PAGE;

/** Search's config as a draft's steps and wires: each step tagged for the Search page. */
const labSearchGraph = (config = SEARCH_CONFIG) => ({
  nodes: config.nodes.map((n) => ({ ...copy(n), graph: SEARCH_PAGE })),
  edges: config.edges.map(copy),
});

/**
 * A step with every setting main's step has: a draft from a Lab built before a setting was added (Tex's Worker and the
 * gateway deploy on their own clocks) names none of it, and the step then reads main's value, as it did before the
 * setting existed. A setting the draft does name is kept as it is, and checked like any other.
 */
function withMainSettings(node) {
  const main = SEARCH_CONFIG.nodes.find((n) => n.id === node.id);
  if (!main?.settings) return node;
  return { ...node, settings: { ...copy(main.settings), ...(node.settings ?? {}) } };
}

/**
 * A draft's search steps as a search config, or null when the draft holds none (it then searches as main does). Only
 * the fields search's file keeps survive, so the Lab's own fields never reach it.
 */
function searchConfigFromDraft(graph) {
  const nodes = (Array.isArray(graph?.nodes) ? graph.nodes : []).filter(isSearchStep);
  if (nodes.length === 0) return null;
  const ids = new Set(nodes.map((n) => n.id));
  const edges = (Array.isArray(graph?.edges) ? graph.edges : []).filter((e) => e && ids.has(e.from) && ids.has(e.to));
  return {
    [VERSION_KEY]: SEARCH_CONFIG[VERSION_KEY],
    about: SEARCH_CONFIG.about,
    nodes: nodes.map((n) => withMainSettings(pick(n, NODE_KEYS))),
    edges: edges.map((e) => pick(e, EDGE_KEYS)),
  };
}

module.exports = { SEARCH_PAGE, isSearchStep, labSearchGraph, searchConfigFromDraft };
