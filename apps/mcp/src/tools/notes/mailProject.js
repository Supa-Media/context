/**
 * Project mail (Dev2, 2026-12-16: "it makes sense to colocate mail with the project"): every project has one mail
 * note, `mail.md` in its own folder (`projects/<slug>/mail.md`, nested project folders alike;
 * `packages/shared/src/projectMail.cjs`), and mail about the project goes there instead of a mail folder somewhere else.
 *
 * - `write mail { to: "project:SUPA-12", text, topic }` finds the project by its id (`projectPathForId`, wherever it sits
 *   now, so a moved project keeps its address), writes in its `mail.md` (made on the first line, with the project
 *   folder's visibility, `mailNoteMade.js`) and addresses the line to the project's **owner position**.
 * - A fresh line written straight into a project's `mail.md` with no reader named goes to the owner position the same
 *   way: the owner answers anything nobody else picks up. A line that names its reader (`to: "hermes"`,
 *   `to: "role:pos-3"`, `to: "everyone"` for an FYI) goes where it says, and a reply follows its thread as before.
 *
 * The owner position is read from the project's front note on every send: `owner_position:` when it names one
 * (`pos-5` or a position's slug), else the first name in `owner:` that is a position in the org chart (by id or
 * slug) or the one position a bot named there holds; else that bot by its card. Addressed as `role:<pos-N>`, the line is
 * ordinary role mail: the chart decides who handles it (the holder, an assistant with the person's `mail` power, or the
 * manager for a vacancy), and an ask opens one obligation in the unified inbox (`workspaceStore/positionMail.js`).
 * Nothing here decides access: the line is written by `write mail` like any other, under the caller's own grant.
 */
import mail from "../../../../../packages/shared/src/mail.cjs";
import projectMail from "../../../../../packages/shared/src/projectMail.cjs";
import { factProps } from "../../tree/facts.js";
import { normalizePath } from "../../notes/paths.js";
import { frontNoteCandidates, projectHome } from "../../projects/projectPaths.js";
import { projectPathForId } from "../../projects/projectIds.js";
import { namesIn } from "../../workspaceStore/ownedProjects.js";
import { boundBotsOf } from "../../mail/boundBot.js";
import { botCardOf } from "./botBind.js";
import { toolError } from "../results.js";

const { EVERYONE, mailName } = mail;
const { projectAddressOf, projectMailPath, projectOfMailNote } = projectMail;

/** The keys a `mail` request carries when it is something other than a fresh line (a join, a close, a memo switch…). */
const NOT_A_LINE = ["join", "leave", "close", "rename", "read_only", "feedback", "kudos", "critique"];

/** Whether this `write mail` call is project mail: a line to `project:<id>`, or a fresh unaddressed line in a project's mail. */
export function isProjectMail(args) {
  const request = args?.mail;
  if (!request || typeof request !== "object" || Array.isArray(request)) return false;
  if (typeof request.to === "string" && /^\s*project\s*:/i.test(request.to)) return true;
  return freshUnaddressed(request) && projectOfMailNote(normalizePath(args.path) ?? args.path) !== null;
}

function freshUnaddressed(request) {
  if (request.to !== undefined || (request.reply_to !== undefined && request.reply_to !== null)) return false;
  if (typeof request.text !== "string") return false;
  if (request.kind === "ack") return false;
  return !NOT_A_LINE.some((key) => request[key] !== undefined && request[key] !== false);
}

/** The project's front note's properties, read from the facts; null when the folder has none the caller may see. */
async function frontProps(store, folder) {
  const candidates = frontNoteCandidates(folder);
  const found = await factProps(store, candidates).catch(() => null);
  for (const path of candidates) {
    const props = found?.get?.(path)?.props?.properties;
    if (props && typeof props === "object") return { path, props };
  }
  return null;
}

const lower = (value) => String(value ?? "").trim().toLowerCase();

/** The org chart's positions, or [] when it cannot be read from this connection. */
async function chartPositions(store) {
  if (typeof store?.mailPositionChart !== "function") return [];
  try {
    const view = await store.mailPositionChart(undefined);
    return Array.isArray(view?.chart?.positions) ? view.chart.positions : [];
  } catch {
    return [];
  }
}

/**
 * Who answers the project kept in `folder`: `{to, label, actor}` (`to` is `role:<id>` or a bot's mail name), or
 * `{error}`. Read on every send, so a new owner, a new holder or an edited position note takes effect at once.
 */
export async function projectOwner(store, folder) {
  const front = await frontProps(store, folder);
  if (front === null) return { error: `refused: ${folder} has no project note you can read (about.md), so it has no owner to mail` };
  const { props } = front;
  const positions = await chartPositions(store);
  const byId = (word) => {
    const id = lower(word).replace(/^role\s*:\s*/, "");
    if (id === "") return null;
    return positions.find((p) => lower(p.id) === id) ?? positions.find((p) => (p.aliases ?? []).some((alias) => lower(alias) === id)) ?? null;
  };
  const position = (seat) => ({ to: `role:${seat.id}`, label: `position ${seat.id}${seat.title ? ` (${seat.title})` : ""}`, actor: seat.actor ?? null });
  // `owner_position:` names the position outright.
  const named = typeof props.owner_position === "string" ? props.owner_position : null;
  if (named !== null && named.trim() !== "") {
    const seat = byId(named);
    if (seat === null) return { error: `refused: ${front.path} names owner_position "${named.trim()}", which is no position in the org chart; fix it, or add that position note` };
    return position(seat);
  }
  const names = namesIn(props.owner);
  if (names.length === 0) return { error: `refused: ${front.path} names no owner, so nobody answers this project's mail; set owner: (or owner_position:) first` };
  for (const name of names) {
    // A position by its id or slug (`role:pos-5`, `pos-5`, `cto`).
    const seat = byId(name);
    if (seat !== null) return position(seat);
    // The one position a bot named here holds.
    const held = positions.filter((p) => p.kind === "bot" && typeof p.actor === "string" && p.actor === mailName(name));
    if (held.length === 1) return position(held[0]);
  }
  for (const name of names) {
    if (name.toLowerCase() === "tex") continue;
    const card = await botCardOf(store, name).catch(() => null);
    if (card && !card.ambiguous && typeof card.mail === "string") return { to: card.mail, label: `bot ${card.mail}`, actor: card.mail };
  }
  return {
    error: `refused: ${front.path}'s owner (${names.join(", ")}) holds no position in the org chart and is no bot here; set owner_position: to the position that answers this project, or name a bot in owner:`,
  };
}

/** The mail names this connection writes as: its helper's, else its bound bots'. */
async function senderNames(store) {
  const helper = store.actor?.helper ?? null;
  if (helper) return [helper.mail];
  return (await boundBotsOf(store).catch(() => [])).map((each) => each.bot);
}

/**
 * Before `write mail` runs: `{args}` (the project's mail note and the owner as the reader), `{result}` for a refusal,
 * and `line`, said after the send. A fresh line in a project's mail whose owner cannot be found, or that its owner
 * writes, is sent as written (`args` unchanged): only an explicit `project:` address is refused.
 */
export async function prepareProjectMail(store, args) {
  const request = args.mail;
  const id = projectAddressOf(request.to);
  const given = typeof args.path === "string" && args.path.trim() !== "" ? (normalizePath(args.path) ?? args.path) : null;
  let folder;
  if (typeof request.to === "string" && /^\s*project\s*:/i.test(request.to)) {
    if (id === null) return { result: toolError(`mail to a project is to: "project:<its id>", such as "project:SUPA-12"; "${request.to}" names no id`) };
    const about = await projectPathForId(store, id);
    if (about === null) return { result: toolError(`refused: no project with id ${id} that you can see here. Check the id on its about.md`) };
    folder = projectHome(about);
    if (folder === about) return { result: toolError(`refused: project ${id} is one note (${about}), not a folder, so it has no mail.md; move it into a folder of its own first`) };
    // The project's id as the path (the six tools' `write mail` fills it in for a path left out) is no path.
    if (given !== null && given.toUpperCase() !== id && given !== projectMailPath(folder)) return { result: toolError(`project ${id}'s mail is ${projectMailPath(folder)}; leave path out, or pass that one`) };
  } else {
    folder = projectOfMailNote(given);
  }
  const path = projectMailPath(folder);
  const owner = await projectOwner(store, folder);
  if (owner.error) return id === null ? { args: { ...args, path } } : { result: toolError(owner.error) };
  // The owner's own line is to the project's readers, not to itself.
  const mine = (await senderNames(store)).some((name) => name === owner.actor || `role:${name}` === owner.to);
  // With other positions named (`also`), the owner's line goes to them instead of everyone.
  const others = Array.isArray(request.also) ? request.also.filter((each) => each !== owner.to) : [];
  if (mine && others.length) return { args: { ...args, path, mail: { ...request, to: others[0], also: others.slice(1) } }, line: `mail: you answer ${id ?? folder} yourself, so this went to ${others.join(", ")}` };
  if (mine) return { args: { ...args, path, mail: { ...request, to: EVERYONE } }, line: `mail: you answer ${id ?? folder} yourself, so this went to everyone in its mail` };
  return {
    args: { ...args, path, mail: { ...request, to: owner.to } },
    line: `mail: ${path} is ${id ?? folder}'s mail; its owner is ${owner.label}, so this went to ${owner.to}`,
  };
}

/** `write mail` for project mail: prepared, then sent through `send` (the ordinary mail path, with the project's note). */
export async function sendProjectMail(store, args, send) {
  const prepared = await prepareProjectMail(store, args);
  if (prepared.result) return prepared.result;
  const sent = await send(prepared.args);
  if (!prepared.line || !sent || sent.isError || !Array.isArray(sent.content) || typeof sent.content[0]?.text !== "string") return sent;
  return { ...sent, content: [{ ...sent.content[0], text: `${sent.content[0].text}\n${prepared.line}` }, ...sent.content.slice(1)] };
}
