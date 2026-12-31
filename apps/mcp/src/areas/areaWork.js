/**
 * What `orient { area }` and `orient { for }` say about an area's routines and its bot's budget there
 * (`docs/decisions/app-and-console/area-routines.md`, the owner, 2026-11-25: routines are the area's and Context runs
 * them; a bot's weekly usage is capped per area).
 *
 * Read at the connection's own clearance: routines and cards it cannot see are never named, and runs and budgets come
 * from the workspace object at that same clearance (`store/objectBots.js`), or are left unsaid where it can't answer.
 */

import areaRoutines from "../../../../packages/shared/src/areaRoutines.cjs";
import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import { botOfSeat } from "./rules.js";
import { factProps } from "../tree/facts.js";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { lookUpBot } from "../tools/notes/botCards.js";

const { areaRoutineOf, botCapIn, botCardPaths, parseWorksIn } = areaRoutines;
const { mailJoinName } = areaBots;
const { cardMailName } = botFolders;

const when = (ms) => (typeof ms === "number" ? new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z") : null);

/** The bot's card and the mail name it signs with, `{card, mail}`, found as `botCards.js` finds it. */
async function cardOfBot(store, areasRoot, bot) {
  const looked = await lookUpBot(store, bot).catch(() => null);
  const card = looked?.card ?? null;
  return { card, mail: card === null ? mailJoinName(bot) : cardMailName(card) };
}

/** The bot's card's `works_in`, read at this clearance: `[{area, cap}]`, or null when it lists none (or is unseen). */
async function worksInOf(store, areasRoot, bot) {
  const { card } = await cardOfBot(store, areasRoot, bot);
  if (card !== null) return parseWorksIn(card.props.works_in);
  const paths = botCardPaths(areasRoot, bot);
  const facts = await factProps(store, paths);
  for (const path of paths) {
    const props = facts?.get(path)?.props?.properties;
    if (props) return parseWorksIn(props.works_in);
  }
  return null;
}

function outcomeWords(routine) {
  if (!routine?.lastAt) return "not run yet";
  const at = when(routine.lastAt);
  switch (routine.outcome) {
    case "sent": {
      const took = routine.deliveredStatus ? ` (its webhook answered ${routine.deliveredStatus})` : "";
      if (routine.answeredAt) return `sent ${at}${took}, answered ${when(routine.answeredAt)}`;
      if (routine.missed) return `missed: sent ${at}${took}, no answer from ${routine.bot ?? "its bot"} after an hour (answer in ${routine.answerIn ?? "the routine's own note"})`;
      return `sent ${at}${took}, not answered yet`;
    }
    case "held":
      return `held ${at}: this area's share of its bot's week was spent`;
    case "no_bot":
      return `not sent ${at}: no bot holds this area`;
    default: {
      const why = routine.deliveredStatus === 0 ? ": no webhook took it" : routine.deliveredStatus ? `: its webhook answered ${routine.deliveredStatus}` : "";
      return `didn't reach its bot ${at}${why}${routine.answeredAt ? `, answered ${when(routine.answeredAt)}` : ""}`;
    }
  }
}

/**
 * `## Routines` and `## Budget` for one area: each routine note under `<area>/routines/` with when it next runs and
 * how its last run went, then the area's bot's cap and use this week.
 */
export async function areaWorkSections(store, entries, area, areasRoot, properties, state) {
  const parts = [];
  const routines = entries
    .map(({ key }) => key)
    .filter((key) => key.startsWith(`${area}/routines/`))
    .map((path) => ({ path, routine: areaRoutineOf(path, areasRoot) }))
    .filter(({ routine }) => routine !== null && routine.area === area);
  const held = new Map((state?.routines ?? []).map((row) => [row.path, row]));
  const lines = routines.map(({ path, routine }) => {
    const row = held.get(path);
    if (routine.cadence === null) return `- ${path} — won't run: "${routine.folder}" isn't a schedule`;
    const next = row?.nextAt ? `next ${when(row.nextAt)}` : row?.problem ? `won't run: ${row.problem}` : routine.folder;
    return `- ${path} — ${next}; ${outcomeWords(row)}`;
  });
  parts.push(
    "## Routines\n" +
      (lines.length ? lines.join("\n") : "None yet.") +
      `\nA routine is a note in \`${area}/routines/<how often>/<name>.md\` (daily, weekly, monthly, every-2-weeks…; \`at:\`, \`on:\` and \`timezone:\` in its front matter, the job in its body). ` +
      "Context runs it on time and sends it to this area's bot, which answers in the routine's own note; a bot never sets up its own.",
  );
  const bot = botOfSeat(properties);
  if (bot !== null) {
    const cap = botCapIn(await worksInOf(store, areasRoot, bot), area);
    const { mail } = await cardOfBot(store, areasRoot, bot);
    const used = (state?.usage ?? []).filter((row) => row.bot === mail && row.area === area).reduce((sum, row) => sum + row.used, 0);
    const week = state?.week ? ` (week of ${state.week})` : "";
    parts.push(
      "## Budget\n" +
        (cap === null
          ? `No cap: ${bot} may spend any share of its week here. ${state ? `It has said it used ${used}% here this week${week}.` : ""}`.trim()
          : `${bot} may spend ${cap}% of its weekly usage here; it has said it used ${used}%${week}. ${used >= cap ? "That share is spent: routines and mail pings here wait until Monday." : `${cap - used}% is left.`}`) +
        '\nSay what each answer used with write { action: "mail", ..., args: { text, reply_to: "<thread>" or topic, used: <whole percent> } }.',
    );
  }
  return parts;
}

/** What `orient { for }` adds for one area: its routines waiting for the bot, and its budget, as short lines. */
export function holderWorkLines(area, state, cap) {
  const lines = [];
  const waiting = (state?.routines ?? []).filter((row) => row.area === area && (row.outcome === "sent" || row.outcome === "failed") && !row.answeredAt);
  for (const row of waiting) lines.push(`- ${row.missed ? "Missed" : "Waiting for your answer"}: ${row.path} (sent ${when(row.lastAt)}; answer in ${row.answerIn ?? "the routine's own note"})`);
  if (typeof cap === "number") {
    const used = (state?.usage ?? []).filter((row) => row.area === area).reduce((sum, row) => sum + row.used, 0);
    lines.push(`- Budget: ${cap}% of your week; ${used}% used this week`);
  }
  return lines;
}

/** The caps a bot's card gives each area it works in: a Map of area → cap (null for none), or null for no list. */
export async function capsFor(store, areasRoot, bot) {
  const works = await worksInOf(store, areasRoot, bot);
  return works === null ? null : new Map(works.map((entry) => [entry.area.toLowerCase(), entry.cap]));
}
