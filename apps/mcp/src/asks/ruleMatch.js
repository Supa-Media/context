/**
 * Which standing rule settles an ask (`ruleNote.js` says what a rule is). Pure.
 *
 * An ask here is `{ source, names, topic, words, position, since, lastAt, overdue, reopened, fixed }`: `names` is every
 * way whoever asked is called, `words` what the ask says (null where it can't be read), `position` the one it is owed
 * by, and `fixed` an ask no rule may settle (a review, a lifecycle step, a project assignment).
 */

import { plain, usable } from "./ruleNote.js";

const DAY = 86_400_000;
/** Reopened this many times since it last changed, a rule stops closing until someone edits it. */
export const FOUGHT = 3;

/** Whether `text` holds `term` as whole words. */
const holds = (text, term) => ` ${plain(text)} `.includes(` ${plain(term)} `);

/** Whether one rule's shape fits one ask at `now`. */
export function fits(rule, ask, now) {
  if (!usable(rule) || ask.fixed || ask.reopened) return false;
  if (rule.position !== undefined && ask.position !== null && ask.position !== rule.position) return false;
  if (rule.source !== null && rule.source !== ask.source) return false;
  if (rule.from !== null && !rule.from.some((name) => ask.names.some((each) => plain(each) === plain(name)))) return false;
  if (rule.about.length > 0 && !rule.about.some((term) => holds(ask.topic ?? "", term))) return false;
  if (rule.overdue && !ask.overdue) return false;
  if (rule.quiet !== null && now - Math.max(ask.since, ask.lastAt ?? 0) < rule.quiet * DAY) return false;
  if (rule.unless.length > 0) {
    // What stops a rule can't be ruled out in words nobody could read. An `ask me` rule keeps the ask all the same.
    if (ask.words === null) return rule.then === "ask_me";
    if (rule.unless.some((term) => holds(ask.topic ?? "", term) || holds(ask.words, term))) return false;
  }
  return true;
}

/**
 * What the rules say of one ask, or null where none fits:
 *
 *   { then: "close",  rule, say }          that rule closes it
 *   { then: "ask_me", rule }               a rule keeps it for the person, whatever another says
 *   { then: "ask_me", rule, conflict }     two rules would answer differently, so neither does
 *   { then: "ask_me", rule, fought: true } the rule was reopened too often to go on closing
 */
export function settle(rules, ask, now) {
  const found = rules.filter((rule) => fits(rule, ask, now)).sort((a, b) => (a.note < b.note ? -1 : 1));
  if (found.length === 0) return null;
  const keep = found.find((rule) => rule.then === "ask_me");
  if (keep !== undefined) return { then: "ask_me", rule: keep };
  const closing = found.filter((rule) => rule.reopened < FOUGHT);
  if (closing.length === 0) return { then: "ask_me", rule: found[0], fought: true };
  if (new Set(closing.map((rule) => rule.say)).size > 1) return { then: "ask_me", rule: closing[0], conflict: closing };
  return { then: "close", rule: closing[0], say: closing[0].say };
}
