/**
 * WHAT A PERSON CAN GET TEX TO DO, AS CONTEXT CHECKS IT (contract 0.3.0; Dev2, 2026-11-08, "One capability list
 * everywhere", and the agent-first rule in Context's CLAUDE.md: no feature is buttons-only).
 *
 * Each capability names the actions and app routes it covers, and what Tex can't do yet with the way around it (an
 * agent prompt, an app path, a vault entry, a link, or words). Context's CI checks every action and app route against
 * this list, so a feature added to Context without a line here fails there. The words Tex is told about each
 * capability are Tex's own (Tex's copy in Supa-Media/tex) and are not in the
 * contract.
 *
 * Data only, written by `scripts/tex-contract/snapshot.mjs` into `capabilities.generated.json`.
 */
"use strict";

const SNAPSHOT = require("./capabilities.generated.json");

const deepFreeze = (value) => {
  if (value && typeof value === "object") {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
};

/** Every capability, in the list's order. */
const CAPABILITIES = deepFreeze(SNAPSHOT.capabilities);
/** Where a can't holds. */
const CANT_WHERE = deepFreeze(SNAPSHOT.where);
/** The kinds of way around a can't. */
const WORKAROUND_KINDS = deepFreeze(SNAPSHOT.workaroundKinds);

/** Every action the list covers (`write.x`, `manage.x`, `send.x`, `command.x`, `words.x`). */
function coveredActions() {
  return new Set(CAPABILITIES.flatMap((entry) => entry.actions));
}

/** Every app route the list covers, with the capability that covers it. */
function coveredAppRoutes() {
  const covered = new Map();
  for (const entry of CAPABILITIES) {
    for (const route of entry.appRoutes ?? []) covered.set(route, entry.name);
    for (const cant of entry.cant) for (const route of cant.appRoutes ?? []) covered.set(route, `${entry.name} (can't)`);
  }
  return covered;
}

module.exports = { CAPABILITIES, CANT_WHERE, WORKAROUND_KINDS, coveredActions, coveredAppRoutes };
