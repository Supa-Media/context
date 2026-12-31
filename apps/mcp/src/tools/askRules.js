/**
 * `manage asks` ops `rules` and `teach` (SUPA-292): someone's standing rules for asks. The owner, 2026-12-22: "teach it
 * how to resolve feature similarly shaped asks".
 *
 *   { op: "rules", for? }                      their rules, what is wrong with any that can't be read, and how often each
 *                                              was reopened; with the asks nobody answers that close by age (`unanswered`)
 *   { op: "teach", for?, rule?, name, from, … } a new rule, or with `rule` a change to one; answers the open asks it
 *                                              fits now
 *
 * A rule is a note (`asks/ruleNote.js`) and is saved by the same act as any note (`toolWriteNote`), so who may write
 * one is what `organization/positionMemory.js` says of a position's records, and its history, undo and audit are a note's.
 * Taking a rule away is archiving its note, or `on: false`.
 */

import { shapeOf, usable, plain, writeRule } from "../asks/ruleNote.js";
import { canSee } from "../privacy/engine.js";
import { toolError, toolText } from "./results.js";
import { toolWriteNote } from "./notes/write.js";

const SETTINGS = ["name", "from", "about", "source", "quiet_days", "overdue", "unless", "then", "say"];
export const RULE_TAKES = { rules: ["for"], teach: ["for", "rule", "said", "on", ...SETTINGS] };

const BUSY = "The workspace could not answer just now. Nothing was changed. Ask again in a moment.";
const NOBODY = 'No person here goes by that name: pass for as "@handle" or a position a person holds ("pos-1"). Without for, the rules are yours.';
const NO_POSITION = "They hold no position in the org chart, and a rule is kept with one. An owner can put them on the chart first.";

/** A rule as an agent reads it. */
const shown = ({ id, note, name, on, problems, reopened, position, from, about, source, quiet, overdue, unless, then, say }) => ({
  id, name, note, position, on,
  ...(problems.length > 0
    ? { problems }
    : { from: from ?? "anyone", about, ...(source === null ? {} : { source }), ...(quiet === null ? {} : { quiet_days: quiet }), ...(overdue ? { overdue } : {}), unless, then: then === "ask_me" ? "ask me" : then, say }),
  reopened,
});

/** The rules of whoever `for` names, or `{ refused }`. */
async function rulesNamed({ reader, who, scope, rules, overrides, store }, whose) {
  const answer = await reader.client.mailRows.rules({ ...(whose === undefined ? {} : { for: whose }), ...who }).catch(() => null);
  if (answer === null || reader.settledBehind(answer) || answer.served !== true) return { refused: BUSY };
  if (answer.error !== undefined) return { refused: answer.error === "nobody" ? NOBODY : BUSY };
  // Judged again by the rules this session reads, as every answer of the object's is.
  if (![...answer.rules, ...(answer.unanswered ? [answer.unanswered, ...answer.unanswered.asks] : [])].every(({ note }) => canSee(note, scope, rules, overrides, store.objectReading?.names))) return { refused: BUSY };
  return answer;
}

/** The settings a rule has now, as `writeRule` takes them. */
const settingsOf = (rule) => ({
  name: rule.name,
  rule: rule.on ? "on" : "off",
  from: rule.from === null ? ["anyone"] : (rule.from ?? []),
  about: rule.about ?? "",
  source: rule.source ?? "",
  quiet_days: rule.quiet ?? "",
  overdue: rule.overdue ? "yes" : "",
  unless: rule.unless ?? "",
  then: rule.then === "ask_me" ? "ask me" : (rule.then ?? ""),
  say: rule.say ?? "",
});

/** What the call says over what the rule says now. */
function saidOf(args, kept) {
  const said = { ...(kept === null ? { rule: "on" } : settingsOf(kept)) };
  for (const key of SETTINGS) if (args[key] !== undefined) said[key] = args[key];
  if (args.quiet_days === 0) said.quiet_days = "";
  if (args.overdue !== undefined) said.overdue = args.overdue ? "yes" : "";
  if (args.on !== undefined) said.rule = args.on ? "on" : "off";
  if (args.said !== undefined) said.said = args.said;
  return said;
}

const fileFor = (name) => plain(name).normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "") || "rule";

async function teach(ctx, args) {
  const { store, scope, rules: access, overrides, reader, who } = ctx;
  const there = await rulesNamed(ctx, args.for);
  if (there.refused) return toolError(there.refused);
  let kept = null;
  if (args.rule !== undefined) {
    const named = there.rules.filter((rule) => rule.id === args.rule || rule.note === args.rule || plain(rule.name) === plain(args.rule));
    if (named.length !== 1) return toolError(named.length === 0 ? "They have no rule by that name: op rules lists them." : "Two of their rules go by that name: pass rule as the id op rules answers.");
    kept = named[0];
  } else if (there.folders.length !== 1) {
    if (there.folders.length === 0) return toolError(NO_POSITION);
    return toolError(`They hold ${there.folders.length} positions: pass for as the one the rule is for, ${there.folders.map(({ position }) => position).join(" or ")}.`);
  }
  const said = saidOf(args, kept);
  const taken = (name) => there.rules.some((rule) => rule.id !== kept?.id && plain(rule.name) === plain(name));
  if (typeof said.name === "string" && taken(said.name)) return toolError("They already have a rule by that name: pass it as rule to change it, or give this one another name.");
  let path = kept?.note;
  if (path === undefined) {
    const base = `${there.folders[0].folder}/${fileFor(said.name)}`;
    // A path in use by a note that is no rule of theirs is told by the save itself (`mustCreate`).
    const used = new Set(there.rules.map(({ note }) => note));
    path = `${base}.md`;
    for (let n = 2; used.has(path); n += 1) path = `${base}-${n}.md`;
  }
  const now = kept === null ? null : await store.get(path);
  if (kept !== null && now === null) return toolError(BUSY);
  const made = writeRule(said, { kept: now === null ? null : await now.text(), path });
  if (made.problems) return toolError(`Nothing was saved: ${made.problems.join("; ")}.`);
  const twin = there.rules.find((rule) => rule.id !== kept?.id && usable(rule) && usable(made.rule) && shapeOf(rule) === shapeOf(made.rule));
  if (twin) return toolError(`Nothing was saved: "${twin.name}" already says exactly that.`);
  const saved = await toolWriteNote(store, scope, access, overrides, { path, content: made.text, ...(now === null ? {} : { expected_etag: now.etag }) }, { mustCreate: kept === null });
  if (saved?.isError === true) return saved;

  const after = await rulesNamed(ctx, args.for);
  const rule = after.refused ? undefined : after.rules.find(({ note }) => note === path);
  const answer = { saved: true, note: path, ...(rule === undefined ? {} : { rule: shown(rule) }) };
  const asks = rule === undefined ? null : await reader.client.asks.list({ ...(args.for === undefined ? {} : { for: args.for }), ...who }).catch(() => null);
  // The rule is saved whatever this read does; without it the answer says nothing of what it fits.
  if (asks?.ok !== true || reader.settledBehind(asks) || !Object.values(asks.notes ?? {}).every((each) => canSee(each, scope, access, overrides, store.objectReading?.names))) return toolText(JSON.stringify(answer));
  const names = (each) => each.rule !== undefined && [each.rule.rule, ...(each.rule.conflict ?? [])].some(({ id }) => id === rule.id);
  const fits = asks.you.filter(names).map(({ ask, topic, from, rule: found }) => ({ ask, topic, from, then: found.then === "ask_me" ? "ask me" : found.then, ...(found.conflict === undefined ? {} : { conflict: found.conflict.map(({ name }) => name) }), ...(found.fought ? { fought: true } : {}) }));
  return toolText(JSON.stringify({ ...answer, fits_now: fits, of: asks.you.length, ...(asks.next === null ? {} : { more: true }) }));
}

/**
 * A rule whose closes kept being reopened, turned off in its own note with a line saying why. Whether it was saved: a
 * session that may not write the note leaves it, and the rule goes on settling nothing (`asks/ruleMatch.js`).
 */
export async function stopRule({ store, scope, rules, overrides }, rule, { now = Date.now() } = {}) {
  const held = await store.get(rule.note);
  if (held === null) return false;
  const kept = await held.text();
  const made = writeRule({ ...settingsOf(rule), rule: "off", also: `Turned off on ${new Date(now).toISOString().slice(0, 10)}: asks it closed were reopened ${rule.reopened} times. Change it, then turn it on again.` }, { kept, path: rule.note });
  if (made.problems) return false;
  const saved = await toolWriteNote(store, scope, rules, overrides, { path: rule.note, content: made.text, expected_etag: held.etag });
  return saved?.isError !== true;
}

/** `ctx` is what `toolAsks` has already settled: the store, this session's access and who is asking. */
export async function toolAskRules(ctx, args) {
  if (args.op === "teach") return await teach(ctx, args);
  const answer = await rulesNamed(ctx, args.for);
  if (answer.refused) return toolError(answer.refused);
  ctx.onUnread?.(answer.unread);
  return toolText(JSON.stringify({ rules: answer.rules.map(shown), folders: answer.folders, ...(answer.unanswered === undefined ? {} : { unanswered: answer.unanswered }) }));
}
