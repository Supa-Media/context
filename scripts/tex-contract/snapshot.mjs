#!/usr/bin/env node
/**
 * THE SNAPSHOTS OF TEX THE CONTRACT CARRIES (contract 0.3.0, the clean split: Context keeps no import of Tex).
 *
 * Context reads a few facts about Tex that Tex's own source defines, and after the split Tex's source is not in this
 * repository. So the contract holds them as data, written by this script from a checkout of Tex:
 *
 *   texContract/texSteps.generated.json      Tex's model steps (every config node whose model is not "code") and the
 *                                            model each falls back to: the staff console's AI costs page groups spend
 *                                            by them.
 *   texContract/capabilities.generated.json  what a person can get Tex to do: each capability's name, the actions and
 *                                            app routes it covers, and what it can't do yet with the way around it.
 *                                            Context's agent-first rule (CLAUDE.md, "no feature is buttons-only") is
 *                                            checked against it. The words Tex is told are Tex's and stay out.
 *
 *   texContract/texSettings.generated.json   every setting that changes what Tex does, as data (key, section, where,
 *                                            byText, via, appPath), without its title and line: the app's settings
 *                                            page has a switch for each one Tex changes by text.
 *
 *   node scripts/tex-contract/snapshot.mjs                 write all three from this repository's packages/tex
 *   node scripts/tex-contract/snapshot.mjs --tex DIR       write all three from a Tex checkout at DIR (Supa-Media/tex)
 *   node scripts/tex-contract/snapshot.mjs --check [--tex DIR]   fail when one is stale
 *
 * A change to one of them is a contract change: bump scripts/tex-contract/package.json and run
 * node scripts/tex-contract.mjs --write.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = join(ROOT, "packages/shared/src/texContract");

/** Tex's steps and fallbacks, from its config. */
export function stepsOf(config) {
  const steps = config.nodes.filter((node) => node.model !== "code").map((node) => ({ id: node.id, label: node.label, model: node.model, on: node.on === true }));
  const fallbacks = config.nodes.filter((node) => node.on === true && typeof node.fallback === "string").map((node) => [node.id, node.fallback]);
  return { steps, fallbacks };
}

/** The capability list without the words Tex is told: names, what each covers, and each can't with its way around. */
export function capabilitiesOf(capabilities, { CANT_WHERE, WORKAROUND_KINDS }) {
  return {
    where: CANT_WHERE,
    workaroundKinds: WORKAROUND_KINDS,
    capabilities: capabilities.map((entry) => ({
      name: entry.name,
      actions: [...entry.actions],
      ...(entry.appRoutes?.length ? { appRoutes: [...entry.appRoutes] } : {}),
      ...(entry.shelf === true ? { shelf: true } : {}),
      cant: (entry.cant ?? []).map((cant) => ({
        where: cant.where,
        what: cant.what,
        ...(cant.appRoutes?.length ? { appRoutes: [...cant.appRoutes] } : {}),
        workaround: { kind: cant.workaround.kind, text: cant.workaround.text },
      })),
    })),
  };
}

/** Tex's settings rows as data: the keys Context reads, never the title or line. */
export const SETTING_KEYS = ["key", "section", "where", "byText", "via", "appPath"];
export function settingsOf({ TEX_SETTINGS, WHERE }) {
  return { where: [...WHERE], settings: TEX_SETTINGS.map((row) => Object.fromEntries(SETTING_KEYS.filter((key) => row[key] !== undefined).map((key) => [key, row[key]]))) };
}

async function snapshots(tex) {
  const require = createRequire(join(tex, "packages/tex/src/"));
  const { TEX_CONFIG } = require("./texConfig.cjs");
  const caps = await import(pathToFileURL(join(tex, "packages/tex/gateway/agent/capabilities.js")).href);
  return {
    "texSteps.generated.json": stepsOf(TEX_CONFIG),
    "capabilities.generated.json": capabilitiesOf(caps.CAPABILITIES, caps),
    "texSettings.generated.json": settingsOf(require("./texSettings.cjs")),
  };
}

/** Pretty at the top, one entry per line below it, so a diff shows which entry changed and the file stays short. */
const text = (value) => {
  const parts = Object.entries(value).map(([key, inner]) => {
    const body = Array.isArray(inner) ? `[\n${inner.map((entry) => `    ${JSON.stringify(entry)}`).join(",\n")}\n  ]` : JSON.stringify(inner);
    return `  ${JSON.stringify(key)}: ${body}`;
  });
  return `{\n${parts.join(",\n")}\n}\n`;
};

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = process.argv.indexOf("--tex");
  const tex = at > 0 ? resolve(process.argv[at + 1]) : ROOT;
  const check = process.argv.includes("--check");
  let stale = 0;
  for (const [name, value] of Object.entries(await snapshots(tex))) {
    const path = join(OUT, name);
    let now = "";
    try {
      now = readFileSync(path, "utf8");
    } catch {}
    if (now === text(value)) continue;
    if (check) {
      console.error(`texContract/${name} is stale: run node scripts/tex-contract/snapshot.mjs${at > 0 ? " --tex <tex checkout>" : ""}.`);
      stale += 1;
    } else {
      writeFileSync(path, text(value));
      console.log(`wrote texContract/${name}`);
    }
  }
  if (stale) process.exit(1);
  if (check) console.log("tex-contract snapshots: up to date.");
}
