/**
 * Every setting that changes what Tex does, once (Dev2, 2026-11-12; `docs/decisions/texting-assistant/settings-by-text.md`),
 * as data: where it applies, whether Tex changes it from a text and with which `send` action, or where in the app it
 * changes. The app's settings page has a switch for each `setting` row. The rows are `texSettings.generated.json`,
 * written by `scripts/tex-contract/snapshot.mjs`; Tex's own copy, with each row's title and line, is
 * Tex's copy in Supa-Media/tex.
 */
"use strict";

const SNAPSHOT = require("./texSettings.generated.json");

/** Where a setting applies: a person's own chat with Tex, and a group chat. */
const WHERE = Object.freeze([...SNAPSHOT.where]);

const TEX_SETTINGS = Object.freeze(SNAPSHOT.settings.map((row) => Object.freeze({ ...row, where: Object.freeze([...row.where]) })));

/** The row for a key, or null. */
function texSetting(key) {
  return TEX_SETTINGS.find((row) => row.key === key) ?? null;
}

module.exports = { TEX_SETTINGS, WHERE, texSetting };
