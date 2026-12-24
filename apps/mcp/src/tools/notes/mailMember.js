/**
 * A line to a bot that is not a member of the note's mail (Hermes, t_yrxi, 2026-12-09). Before this, a line named to a
 * bot with a card was accepted in any mail folder note, joined or not, and two asks to Steve Jobs died unseen in notes
 * whose mail he had never joined: the dead-letter list said he "never saw" them though his seat was online.
 *
 * Now, in a mail folder note (`<folder>/mail/<sender>.md`):
 *
 * - (b) the note is the recipient's own inbox, its area's mail (it holds that area: a bot owner, or a person owner's
 *   delegate) or its own bot folder's mail: the recipient is joined there for the sender, in the same save as the line,
 *   and the workspace object hands it the lines it was named in before (`workspaceStore/mailRedeliver.js`);
 * - (a) anywhere else the line is refused, naming the recipient's own mail note to send it in instead.
 */

import mail from "../../../../../packages/shared/src/mail.cjs";
import mailRoles from "../../../../../packages/shared/src/mailRoles.cjs";
import projectMail from "../../../../../packages/shared/src/projectMail.cjs";
import { namesIn } from "../../workspaceStore/ownedProjects.js";
import { factProps } from "../../tree/facts.js";
import { botCardOf } from "./botBind.js";
import { seatOfPerson, texSeated } from "./personSeat.js";
import { botPairNames } from "../../mail/botPairs.js";
import { groupMembers, groupMembersOf, isGroupNote } from "../../mail/botGroups.js";

const { mailName } = mail;
const { holderOfArea } = mailRoles;

/** The folder a mail note is in: `areas/product/mail/hermes.md` → `areas/product`; null for any other note. */
export function mailFolderOf(path) {
  return typeof path === "string" ? (/^(.+)\/mail\/[^/]+$/.exec(path)?.[1] ?? null) : null;
}

/** The bot whose own folder `folder` is (`bots/<bot>` or `bots/<owner>/<bot>`), as a mail name, or null. */
export function botOfFolder(folder) {
  const match = typeof folder === "string" ? /(?:^|\/)bots\/(?:[^/]+\/)?([^/]+)$/.exec(folder) : null;
  return match === null ? null : mailName(match[1]);
}

/** The mail name of the bot holding `area` now (`mailRoles.cjs` `holderOfArea`), or null. */
async function holderOf(store, area) {
  const about = `${area}/about.md`;
  const properties = (await factProps(store, [about]).catch(() => null))?.get(about)?.props?.properties ?? null;
  if (properties === null || properties.area === false) return null;
  const owner = typeof properties.owner === "string" ? properties.owner.trim() : "";
  const seat = owner.startsWith("@") ? await seatOfPerson(store, owner).catch(() => null) : null;
  if (seat) return seat.mail ?? null;
  if (owner.startsWith("@") && (await texSeated(store, owner).catch(() => false))) return null;
  const holder = holderOfArea(properties);
  if (holder === null) return null;
  const card = await botCardOf(store, holder).catch(() => null);
  return card && !card.ambiguous ? (card.mail ?? mailName(holder)) : null;
}

/** The mail names of the bots with a card that a project's `owner:` names. */
async function projectOwnerBots(store, folder) {
  const about = `${folder}/about.md`;
  const properties = (await factProps(store, [about]).catch(() => null))?.get(about)?.props?.properties ?? null;
  const out = [];
  for (const name of namesIn(properties?.owner)) {
    if (name.startsWith("@") || /^role\s*:/i.test(name) || name.toLowerCase() === "tex") continue;
    const card = await botCardOf(store, name).catch(() => null);
    if (card && !card.ambiguous && typeof card.mail === "string") out.push(card.mail);
  }
  return out;
}

/** The members a group note's front matter names (`mail/botGroups.js`), sorted; [] when it names none. */
export async function groupMembersAt(store, path) {
  const properties = (await factProps(store, [path]).catch(() => null))?.get(path)?.props?.properties ?? null;
  const members = properties?.members;
  return (Array.isArray(members) ? groupMembers(members.map(String)) : typeof members === "string" ? groupMembers(members.split(",").map((each) => each.trim())) : null) ?? [];
}

/** Whether `path` is `to`'s own inbox: its bot folder's mail, or the mail of an area it holds. */
export async function isOwnInbox(store, path, to, { text = null } = {}) {
  // A note between two bots is each one's own (`mail/botPairs.js`).
  if (typeof to === "string" && botPairNames(path)?.includes(to)) return true;
  // A group note is each member's own (`mail/botGroups.js`): its members are in its front matter.
  if (isGroupNote(path)) return typeof to === "string" && (typeof text === "string" ? groupMembersOf(text) : await groupMembersAt(store, path)).includes(to);
  // A project's own `mail.md` is the inbox of the bots its `owner:` names (`mailProject.js`).
  const project = projectMail.projectOfMailNote(path);
  if (project !== null && typeof to === "string" && to !== "") return (await projectOwnerBots(store, project)).includes(to);
  const folder = mailFolderOf(path);
  if (folder === null || typeof to !== "string" || to === "") return false;
  if (botOfFolder(folder) === to) return true;
  return (await holderOf(store, folder)) === to;
}

/** The mail note `to`'s own folder keeps for `from`: next to its card, `bots/<owner>/<bot>/mail/<from>.md`. */
export function ownMailNote(card, from) {
  const cardPath = typeof card?.path === "string" ? card.path : "";
  const folder = cardPath.endsWith("/about.md") ? cardPath.slice(0, -"/about.md".length) : null;
  return folder === null ? null : `${folder}/mail/${from}.md`;
}

/** The refusal for a line to a bot that is not a member of this note and whose inbox it is not. */
export function notMemberRefusal(to, card, from) {
  const own = ownMailNote(card, from);
  return (
    `refused: "${to}" is not a member of this note's mail and this is not its own inbox, so the line would never reach it. ` +
    (own ? `Send it in ${to}'s own mail, ${own}, where it is joined for you, ` : `Send it in ${to}'s own area or bot folder mail, `) +
    `or have ${to} join this note's mail first`
  );
}

/** The app a recipient joined for it is signed with: its card's name, else its mail name. */
export function joinedAppOf(card, to) {
  const name = card?.props?.properties?.name ?? card?.props?.name;
  return typeof name === "string" && name.trim() !== "" ? name.split(" · ")[0].trim() : to;
}
