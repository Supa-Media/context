"use strict";
/**
 * Context's tool catalog as Tex reads it: the snapshot `scripts/tex-tool-catalog.mjs` writes from the gateway's
 * registry (`toolCatalog.generated.json`), and the pure readings over it Tex's turn takes (which tools write, the
 * scope sets, an alias's canonical name, one shape of a listed set).
 *
 * Nothing here decides authority. The gateway's dispatcher validates, canonicalises and refuses every call Tex makes,
 * as it does for any MCP client, and what a person is offered is their own `tools/list`. A tool the snapshot names
 * that the gateway has since removed is refused at the door; one the gateway added that the snapshot lacks is only
 * not known here by name.
 */

const SNAPSHOT = require("./toolCatalog.generated.json");

const { toolsOfShapeBy } = require("./toolShapes.cjs");

/** The readings over one catalog (`definitions`, the scope sets as arrays, `aliases` as an object). */
function catalogOf(data) {
  const definitions = Object.freeze(data.definitions.map((tool) => Object.freeze(tool)));
  const byName = new Map(definitions.map((tool) => [tool.name, tool]));
  const aliases = new Map(Object.entries(data.aliases ?? {}));
  const PRIVATE_TIER_ONLY_TOOLS = new Set(data.privateTierOnly);
  const STAFF_ONLY_TOOLS = new Set(data.staffOnly);
  const UNLISTED_TOOLS = new Set(data.unlisted);
  const V2_TOOLS = new Set(data.v2);
  const V2_ONLY_TOOLS = new Set(data.v2Only);
  return {
    PRIVATE_TIER_ONLY_TOOLS,
    STAFF_ONLY_TOOLS,
    UNLISTED_TOOLS,
    V2_TOOLS,
    V2_ONLY_TOOLS,
    /** Every definition, each a fresh copy as the registry's own `toolDefinitions()` hands them out. */
    toolDefinitions: () => structuredClone(definitions),
    /** The definition a name (alias resolved) has, or null. Not a copy: read it, never change it. */
    definitionOf: (name) => byName.get(aliases.get(name) ?? name) ?? null,
    /** The name a tool is known by: an alias resolved, any other name unchanged. */
    canonicalToolName: (name) => aliases.get(name) ?? name,
    /** An unknown tool counts as writing, as the registry's own check does: a gate never fails open on a name. */
    toolIsWriting: (name) => byName.get(name)?.annotations?.readOnlyHint !== true,
    /** One shape of a listed set, as the gateway reads it (`tools/advertised.js` `toolsOfShape`). */
    toolsOfShape: (all, shape) => toolsOfShapeBy({ unlisted: UNLISTED_TOOLS, v2: V2_TOOLS, v2Only: V2_ONLY_TOOLS }, all, shape),
  };
}

/** The catalog Tex carries. */
const toolCatalog = catalogOf(SNAPSHOT);

module.exports = { catalogOf, toolCatalog, toolsOfShapeBy };
