#!/usr/bin/env node
/**
 * Plays one person's whole path through their asks on a preview, signed in, on made-up mail (SUPA-292):
 *
 *   node packages/sandbox/src/mail-story.mjs --owner ALPHA.json [--other BETA.json] [--phone] [--only WORDS] [--shots DIR]
 *
 * ALPHA.json and BETA.json are sign-ins from `agent-sign-in.mjs open`. Run `mail-shape-seed.mjs` first: the story uses
 * its people and its bots, and its times mean something only with that much mail there. Each step prints PASS, FAIL or
 * WAIT, WAIT being a part of the product that preview does not have yet; the run fails when a step does.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { connect, NotBuilt, openMail, persona, wait } from "./mail-story-hands.mjs";
import { STEPS } from "./mail-story-steps.mjs";

const SLUG = "lumio";
/** What a step may take before it reads as slow, in milliseconds. */
export const BUDGET = Object.freeze({ "first list": 3_000, "open a chat": 200, "close one ask": 1_500, "close 15 asks": 1_000, "close 50 asks": 1_500, "reopen an ask": 1_500, "answer an ask": 200, "the server has the answer": 1_500, "undo a close of 3": 2_500 });

/** `{ name, state, words }` for one step. */
export async function play(step, stage) {
  const start = Date.now();
  try {
    const words = await step.run(stage);
    return { name: step.name, state: "PASS", words: words ?? "", ms: Date.now() - start };
  } catch (error) {
    const words = String(error?.message ?? error).split("\n")[0].slice(0, 300);
    return { name: step.name, state: error instanceof NotBuilt ? "WAIT" : "FAIL", words, ms: Date.now() - start };
  }
}

/** The lines a run ends with: how far the story got, then each time against its budget. */
export function report(results, times) {
  const of = (state) => results.filter((each) => each.state === state).length;
  const slow = Object.entries(times).map(([name, ms]) => `${ms > (BUDGET[name] ?? Infinity) ? "SLOW" : "TIME"} ${name}: ${(ms / 1000).toFixed(1)} s${BUDGET[name] === undefined ? "" : ` (budget ${(BUDGET[name] / 1000).toFixed(1)})`}`);
  return [...slow, `${of("PASS")} passed, ${of("FAIL")} failed, ${of("WAIT")} not built yet.`];
}

/** The workspace made ready: built-in folders by their plain names and shared, and the org chart published. */
async function ready(owner, app) {
  for (const { path } of await owner.root()) {
    const plain = path.replace(/^\d+-/, "");
    if (plain !== path && ["inbox", "projects", "areas", "resources", "archive"].includes(plain)) await owner.move(path, plain);
  }
  for (const { path, visibility } of await owner.root()) if (["inbox", "projects", "areas", "resources", "organization"].includes(path) && visibility !== "team") await owner.share(path);
  const said = await app.manage("project_authority", { action: "chart" });
  const { version, chart } = JSON.parse(said.text.split("\n").find((line) => line.startsWith("{")));
  const linked = (chart?.links ?? []).some((link) => link.from === "pos-5" && link.powers?.includes("obligations"));
  if (version > 0 && linked) return;
  // Pip acts for the owner, as an executive assistant does.
  const links = [{ from: "pos-5", to: "pos-1", areas: [], actions: [], exclusions: [], expiresAt: null, powers: ["mail", "obligations"], grantedBy: "pos-1" }];
  const published = await app.manage("project_authority", { action: "configure", expectedVersion: version, chart: { links, authorizedHumans: {}, rules: [] } });
  if (!published.ok) throw new Error(`The org chart did not publish: ${published.text.slice(0, 200)}`);
}

async function main(args) {
  const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
  const owner = await persona(flag("--owner"), SLUG);
  const other = flag("--other") === null ? null : await persona(flag("--other"), SLUG);
  const shots = flag("--shots");
  if (shots !== null) mkdirSync(shots, { recursive: true });
  const phone = args.includes("--phone");
  let mail = await openMail(owner, SLUG, { phone });
  const app = await connect(owner, mail.gateway, SLUG, { name: "Owner's app" });
  await ready(owner, app);
  const bots = {};
  const bot = async (name) => (bots[name] ??= await connect(owner, mail.gateway, SLUG, { name: `${name} at work`, bot: name }));
  const times = { "first list": mail.firstList };
  const stage = {
    owner, other, phone, bot, app, times, SLUG, NotBuilt,
    /** Names this run's asks apart from every other run's. */
    tag: Date.now().toString(36).slice(-5),
    get mail() { return mail; },
    again: async () => {
      await mail.close();
      mail = await openMail(owner, SLUG, { phone });
      return mail;
    },
    openAs: (who, how = {}) => openMail(who, SLUG, { phone, ...how }),
    timed: async (name, act) => {
      const start = Date.now();
      const got = await act();
      times[name] = Date.now() - start;
      return got;
    },
  };
  const only = flag("--only");
  const results = [];
  for (const step of STEPS.filter((each) => only === null || each.always || each.name.includes(only))) {
    const result = await play(step, stage);
    results.push(result);
    console.log(`${result.state} ${result.name}${result.words === "" ? "" : `: ${result.words}`} [${(result.ms / 1000).toFixed(1)} s]`);
    if (shots !== null) await mail.page.screenshot({ path: join(shots, `${String(results.length).padStart(2, "0")}-${result.state}${phone ? "-phone" : ""}.png`) }).catch(() => {});
    await wait(200);
  }
  await mail.close();
  // A workspace holds 200 bot logins and never lets go of an old one by itself, so this run's are given back.
  await Promise.all(Object.values(bots).map(async (each) => (await each).manage("area", { unbind_bot: true }).catch(() => {})));
  for (const line of report(results, times)) console.log(line);
  if (results.some((each) => each.state === "FAIL")) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`mail-story: ${error.message}`);
    process.exitCode = 1;
  });
}
