/**
 * What `orient { area }` and `orient { for }` say about an area's routines, its bot's budget there, and the other bots
 * a bot may talk to (`docs/decisions/app-and-console/area-routines.md`, the owner, 2026-11-25: routines are the area's
 * and Context runs them; a bot's weekly usage is capped per area; bots talk to each other only in Context mail).
 *
 * Read at the connection's own clearance: routines and cards it cannot see are never named, and runs and budgets come
 * from the workspace object at that same clearance (`store/objectBots.js`), or are left unsaid where it can't answer.
 */

import areaRoutines from "../../../../packages/shared/src/areaRoutines.cjs";
import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import { factProps } from "../tree/facts.js";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { isBotProps, lookUpBot, speakersOf } from "../tools/notes/botCards.js";
import botPresence from "../../../../packages/shared/src/botPresence.cjs";

const { PEOPLE_FOLDER, areaRoutineOf, botCapIn, botCardPaths, botsHome, cardSlug, isBotCardPath, parseWorksIn, mailOnlyText } = areaRoutines;
const { mailJoinName } = areaBots;
const { botCardsOf, botOwnerLine, cardMailName, cardOwner, findBotCard, nameShared } = botFolders;
const { backupOf, botRuntime, cadenceWords, checkMinutes, managedBatchOf, presenceOf } = botPresence;

/** Bots an `orient` names in "Other bots here". */
const BOTS_SHOWN = 30;

const word = (value) => (typeof value === "string" ? value.trim() : Array.isArray(value) ? String(value[0] ?? "").trim() : "");
const isPerson = (value) => word(value).startsWith("@");
const when = (ms) => (typeof ms === "number" ? new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z") : null);

/**
 * When `bot` last checked in and how much waits for it (`workspaceStore/botInbox.js`), the same facts the app's bot
 * card shows (Dev, 2026-11-28: an agent reads bot health itself). "" where the object did not answer, so an unserved
 * read never says "never".
 */
function healthWords(state, mail, props = null, now = Date.now()) {
  if (state === null || typeof state !== "object" || !Array.isArray(state.checks)) return "";
  const name = mailJoinName(mail);
  const check = state.checks.find((row) => row?.bot === name);
  const row = Array.isArray(state.inbox) ? state.inbox.find((each) => each?.bot === name) : undefined;
  const waiting = Number(row?.count ?? 0);
  const checked = typeof check?.at === "number" ? `last check-in ${when(check.at)}` : "never checked in";
  // Every check is a heartbeat; three missed checks is offline, and a paused card is paused (agent mail v2, change 7).
  const unreadSince = typeof row?.unreadSince === "number" ? row.unreadSince : null;
  const presence = presenceOf({ props, checkedAt: check?.at ?? null, now, unreadSince });
  const offline = presence.managed === true ? `offline (mail unread since ${when(presence.overdueSince)}, no run picked it up), ` : `offline (missed ${presence.missed} checks), `;
  const is = presence.state === "paused" ? "paused, " : presence.state === "offline" ? offline : presence.state === "online" ? "online, " : "";
  return ` — ${is}${checked}${waiting > 0 ? `; ${waiting} ${waiting === 1 ? "ask" : "asks"} waiting for its answer` : ""}`;
}

/**
 * What a bot's card states (agent mail v2, change 7): its runtime, how often it checks, and its same-owner backup,
 * `; loop, checks every 15 min, backup Bug Basher`. A backup naming another person's bot is said refused, never used.
 */
function cardWords(cards, card) {
  const runtime = botRuntime(card.props, areaBots.reachKind(word(card.props.reach), word(card.props.bot)));
  if (managedBatchOf(card.props) !== null) {
    const managedBackup = backupOf(cards, card);
    const also = managedBackup === null ? "" : "card" in managedBackup ? `, backup ${managedBackup.name}` : `, backup ${managedBackup.name} refused (${managedBackup.refused})`;
    return `; Context managed, runs when mail arrives${also}`;
  }
  const cadence = runtime === "webhook" ? "woken by its webhook" : `checks every ${cadenceWords(checkMinutes(card.props))}`;
  const backup = backupOf(cards, card);
  const backed = backup === null ? "" : "card" in backup ? `, backup ${backup.name}` : `, backup ${backup.name} refused (${backup.refused})`;
  return `; ${runtime === "runner" ? "local runner" : runtime}, ${cadence}${backed}`;
}

/** The workspace object's routines and week for this reader, or null. */
export async function botsState(store) {
  try {
    return (await store?.objectBots?.state?.()) ?? null;
  } catch {
    return null;
  }
}

/** The bot an area sends work to: a bot owner, or a person owner's one delegate (never Tex); null otherwise. */
export function botOfSeat(properties) {
  const owner = word(properties?.owner);
  if (owner === "") return null;
  const bot = isPerson(owner) ? word(properties?.delegate) || word(properties?.helper) : owner;
  if (bot === "" || isPerson(bot) || bot.toLowerCase() === "tex") return null;
  return bot;
}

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

/**
 * `## Other bots here`: every bot card this connection can see, with whose it is and the areas it holds, and the
 * rule that bots talk only in Context mail. `held` maps a bot's name (lower-case) to the areas it holds.
 */
export async function otherBotsSection(store, entries, areasRoot, self, held, state = null) {
  const paths = entries
    .map(({ key }) => key)
    .filter((key) => {
      if (isBotCardPath(key, areasRoot)) return true;
      if (key.startsWith(`${areasRoot}/${PEOPLE_FOLDER}/`)) return !key.slice(areasRoot.length + PEOPLE_FOLDER.length + 2).includes("/") && !key.endsWith("/about.md");
      return false;
    });
  const facts = paths.length === 0 ? null : await factProps(store, paths);
  // A bot's card says `bot:` or `kind: agent`, as every other reader of cards takes it (`botCards.js`): Poke's said only
  // the second and was missing here (2026-11-29).
  const notes = paths.map((path) => ({ path, props: facts?.get(path)?.props?.properties })).filter((note) => note.props && isBotProps(note.props));
  // Two owners' bots may share a name (bots grouped by owner, 2026-11-28): each is its own line, "Shyoh's Muse".
  const cards = botCardsOf(notes, botsHome(areasRoot));
  const me = self ? findBotCard(cards, self, { speaker: speakersOf(store) })?.card ?? null : null;
  const seen = new Set();
  const lines = [];
  for (const card of cards) {
    const name = word(card.props.holder);
    const mail = cardMailName(card);
    if (name === "" || seen.has(mail) || card === me || (me === null && name.toLowerCase() === String(self ?? "").trim().toLowerCase())) continue;
    seen.add(mail);
    // An area's line names it `Muse`, or `Muse (@shyoh)` where the name is shared; a plain `Muse` line where two are
    // reaches the one whose mail name is the name's own, as the workspace object routes it (`botDirectory.js`).
    const plain = !nameShared(cards, card) || mail === mailJoinName(botFolders.shortName(name));
    const areas = [...(held.get(botOwnerLine(cards, card).toLowerCase()) ?? []), ...(plain && nameShared(cards, card) ? (held.get(botFolders.shortName(name).toLowerCase()) ?? []) : [])];
    if (!nameShared(cards, card)) areas.push(...(held.get(name.toLowerCase()) ?? []).filter((area) => !areas.includes(area)));
    const whose = word(card.props.belongs_to) || cardOwner(card);
    const shown = nameShared(cards, card) ? `${name} (${whose}'s, mail name ${mail})` : `${name}${whose ? ` (${whose}'s)` : ""}`;
    lines.push(`- ${shown}${areas.length ? ` — holds ${areas.map((area) => `\`${area}/\` (mail \`${area}/mail/\`)`).join(", ")}` : " — holds no area yet"}${cardWords(cards, card)}${healthWords(state, mail, card.props)}`);
    if (lines.length >= BOTS_SHOWN) break;
  }
  const ownFolder = me !== null ? me.folder : typeof self === "string" && self.trim() !== "" ? `${botsHome(areasRoot)}/${cardSlug(self)}` : null;
  const own = ownFolder !== null ? `\nMail written to you outside any area is in \`${ownFolder}/mail/\`, one note per sender: answer there the same way.` : "";
  return `## Other bots here\n${lines.length ? lines.join("\n") : "None this connection can see."}\n${mailOnlyText()}${own}`;
}
