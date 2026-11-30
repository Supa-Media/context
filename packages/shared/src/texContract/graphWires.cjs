/**
 * What a wire between two steps may be, for the schema (Tex's code, which checks a config
 * against it) and the runner (`texGraph.cjs`, which runs Tex's graph and the gateway's search graph).
 */

/** Every wire mode the runner knows. */
const MODES = Object.freeze(["wait", "uses", "background", "job", "loop", "provisional", "generator"]);
/** What a provisional run may do before its go: reads only, or reads and writes that can be undone (the default). */
const ALLOW = Object.freeze(["read", "revertible"]);
/**
 * Bursts a provisional wire may name in `unless`. `firstLook`: a chat Tex is not set up in. `sms`: an SMS.
 * `unpaired`: the worker has only one of the workflow (`startTurn`) and answer-first. The texting Worker and the Lab
 * both read the list (`texGraph.cjs` `provisionalHeld`). A missing list holds nothing there; the config check below
 * is what refuses a wire that drops a required hold.
 */
const START_FACTS = Object.freeze(["firstLook", "sms", "unpaired"]);

module.exports = { MODES, ALLOW, START_FACTS };
