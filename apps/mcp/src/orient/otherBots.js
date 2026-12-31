/**
 * The other bots a bot may talk to, as `orient { for }` and the roster say them, and the workspace object's word on each
 * (`docs/decisions/app-and-console/area-routines.md`, the owner, 2026-11-25: bots talk to each other only in Context mail).
 * Bots', with or without areas here: which areas each one holds is handed in.
 *
 * Read at the connection's own clearance: a card it cannot see is never named.
 */

import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import areaRoutines from "../../../../packages/shared/src/areaRoutines.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import botPresence from "../../../../packages/shared/src/botPresence.cjs";
import { isBotProps, speakersOf } from "../tools/notes/botCards.js";
import { factProps } from "../tree/facts.js";

const { PEOPLE_FOLDER, botsHome, cardSlug, isBotCardPath, mailOnlyText } = areaRoutines;
const { mailJoinName } = areaBots;
const { botCardsOf, botOwnerLine, cardMailName, cardOwner, findBotCard, nameShared } = botFolders;
const { backupOf, botRuntime, cadenceWords, checkMinutes, managedBatchOf, presenceOf } = botPresence;

/** Bots an `orient` names in "Other bots here". */
const BOTS_SHOWN = 30;

const word = (value) => (typeof value === "string" ? value.trim() : Array.isArray(value) ? String(value[0] ?? "").trim() : "");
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
