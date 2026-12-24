#!/usr/bin/env node
/**
 * How well each bot is grounded, from 0 to 1 (Dev, 2026-12-23: do the agents "keep their notes properly, and read from
 * existing workspace practices and dont make stuff up"). That cannot be simulated honestly, so it is counted from what
 * real bots left behind and fed to the simulator:
 *
 *   pnpm sim:grounding <folder> [--json]      a table, or the file `pnpm sim:org --grounding <file>` takes
 *
 * `folder` holds copies of a workspace's notes: bots' session notes (`kind: bot-session`) and mail notes. It is only
 * ever read. Keep the folder and its numbers out of this repository: they name real bots.
 *
 * - read: of the runs that wrote anything, how many read or searched the notes first;
 * - kept: of the same runs, how many left a lesson, a memory or another note changed, not only mail and comments;
 * - proved: of a bot's replies and closes, how many carry a link, a pull request, the answer's note or quoted words.
 *
 * What it cannot see: a helper's own calls, since a session note holds only the bot's own loop; whether what was read
 * was the right note; and whether a link backs the claim beside it. A run that gave work to helpers and shows no read is
 * left out of `read`, and a rate seen on fewer than `ENOUGH` runs or messages is not measured.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import fileKinds from "../../../packages/shared/src/texShared/fileKinds.cjs";

export const RATES = Object.freeze(["read", "kept", "proved"]);
export const ENOUGH = 5;

const TOOL = /^- Used `(?:mcp__context__)?(\w+)`( \(failed\))?(?:: (.*))?$/i;
const READS = new Set(["fetch", "search"]);
const WRITES = new Set(["write", "manage", "send"]);
const MESSAGE = /^- \d{4}-\d\d-\d\dT\S+ ([a-z0-9-]+) .*?\[(?:re |close\])/;
const PROOF = /https?:\/\/|#\d{2,}|\(answer: |"[^"]{8,}"|“[^”]{8,}”|`[^`]{8,}`/;
/** What a write answered when it changed a note, rather than sending mail or a comment. */
const keptNote = (said) => /^remembered for /.test(said) || (/^written: (?!inbox\/)/.test(said) && !/ (?:comment|mail): (?:replied|started|resolved|sent)/.test(said));
const nameOf = (title) => title.trim().toLowerCase().replace(/\s+/g, "-");

/** One session note's run: `{ bot, wrote, read, kept }`; `read` and `kept` are null where the note cannot tell. */
export function runOf(note) {
  const bot = /^bot: "?([^"\n]+)"?$/m.exec(note)?.[1];
  if (!/^kind: bot-session$/m.test(note) || !bot) return null;
  const calls = note.split("\n").map((line) => TOOL.exec(line)).filter((call) => call && !call[2]).map(([, tool, , said]) => ({ tool: tool.toLowerCase(), said }));
  const first = calls.findIndex(({ tool, said }) => WRITES.has(tool) && !/^File created/.test(said ?? ""));
  if (first < 0) return { bot: nameOf(bot), wrote: false, read: null, kept: null };
  const read = calls.slice(0, first).some(({ tool }) => READS.has(tool));
  const helped = /^Helpers peaked .* [1-9]\d* started/m.test(note);
  const writes = calls.filter(({ tool, said }) => tool === "write" && said !== undefined);
  return { bot: nameOf(bot), wrote: true, read: read || !helped ? read : null, kept: writes.length > 0 ? writes.some(({ said }) => keptNote(said)) : null };
}

/** Every reply and close in a mail note: `[{ bot, proved }]`. */
export function messagesIn(note) {
  return note.split("\n").flatMap((line) => {
    const bot = MESSAGE.exec(line)?.[1];
    // Only what the message says counts, never the header that names whom it answers.
    return bot ? [{ bot, proved: PROOF.test(line.slice(line.indexOf("]: ") + 1)) }] : [];
  });
}

const rateOf = (list) => ({ yes: list.filter(Boolean).length, of: list.length, rate: list.length >= ENOUGH ? list.filter(Boolean).length / list.length : null });

/** bot → `{ read, kept, proved }`, each `{ yes, of, rate }`; a rate is null when too little was seen. */
export function countGrounding(notes) {
  const runs = notes.map(runOf).filter((run) => run?.wrote);
  const messages = notes.flatMap(messagesIn);
  const seen = (bot, rate) => runs.filter((run) => run.bot === bot && run[rate] !== null).map((run) => run[rate]);
  const bots = [...new Set([...runs, ...messages].map((each) => each.bot))].sort();
  return Object.fromEntries(bots.map((bot) => [bot, {
    read: rateOf(seen(bot, "read")), kept: rateOf(seen(bot, "kept")), proved: rateOf(messages.filter((each) => each.bot === bot).map((each) => each.proved)),
  }]));
}

function notesIn(folder) {
  return readdirSync(folder, { recursive: true, withFileTypes: true }).filter((each) => each.isFile() && fileKinds.isNotePath(each.name)).map((each) => readFileSync(join(each.parentPath, each.name), "utf8"));
}

const shown = ({ yes, of, rate }) => (rate === null ? `not measured (${of} seen)` : `${Math.round(rate * 100)}% of ${of}`);

function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { json: { type: "boolean" } } });
  if (positionals.length !== 1) throw new Error("name one folder of notes");
  const counted = countGrounding(notesIn(positionals[0]));
  if (values.json) return console.log(JSON.stringify(Object.fromEntries(Object.entries(counted).map(([bot, rates]) => [bot, Object.fromEntries(RATES.map((name) => [name, rates[name].rate]))])), null, 2));
  const row = (...cells) => cells.map((cell) => cell.padEnd(26)).join("").trimEnd();
  console.log([row("Bot", "Read before writing", "Kept its notes", "Claims with evidence"), ...Object.entries(counted).map(([bot, rates]) => row(bot, ...RATES.map((name) => shown(rates[name]))))].join("\n"));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
