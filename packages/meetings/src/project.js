// Which project a meeting belongs to: the project's own ID, in one `project:` line of the note's front matter.
//
// The ID and nothing else, so a renamed or moved project keeps its meetings, and Meetings needs to know nothing about
// Projects: with no such app here, it is a property like any other. Written only when a meeting has one.

import { indexSections, yamlScalar, yamlValue } from "./noteMarkdown.js";

/** @typedef {import("./protocol.js").MeetingSession} MeetingSession */

const KEY = "project";

/**
 * An ID as somebody gave it, or null for anything that is not one.
 *
 * @param {unknown} value
 * @returns {string|null}
 */
export function normalizeProject(value) {
  const id = typeof value === "string" ? value.trim() : "";
  return /^[A-Za-z][A-Za-z0-9-]{0,63}-\d{1,9}$/.test(id) ? id : null;
}

/**
 * The front matter line for a session, as the renderer adds it.
 *
 * @param {Pick<MeetingSession, "project">} session
 * @returns {string[]}
 */
export function projectLines(session) {
  const id = normalizeProject(session.project);
  return id === null ? [] : [`${KEY}: ${yamlScalar(id)}`];
}

/**
 * The note with its project set, or with none. The rest of it stays byte for byte.
 *
 * @param {string} markdown
 * @param {string|null|undefined} project
 * @returns {string}
 */
export function withProject(markdown, project) {
  return withLines(markdown, projectLines({ project }));
}

/**
 * A meeting's note written whole, over the note already there. A finished note keeps the project it has, whatever
 * form somebody gave it. One still being recorded takes the meeting's own, and keeps its line where the meeting says
 * nothing. Another meeting's note, or one that can't be read, gives nothing.
 *
 * @param {string} markdown
 * @param {string|null|undefined} previous
 * @param {string|null|undefined} [project] The meeting's own: null once somebody took it off.
 * @returns {string}
 */
export function keepProject(markdown, previous, project) {
  if (typeof previous !== "string") return markdown;
  const meeting = property(markdown, "meeting-id");
  if (meeting === null || property(previous, "meeting-id") !== meeting) return markdown;
  if (isLive(previous) && project !== undefined) return markdown;
  const { lines, at, count } = blockOf(previous);
  return isSet(previous) ? withLines(markdown, lines.slice(at, at + count)) : markdown;
}

/**
 * A meeting's project, set or changed since its note was first saved, written as the note is finished. One set in the
 * note itself in the meantime stays, and a note already finished keeps what it says.
 *
 * @param {string} markdown The note about to be written.
 * @param {string} found The note as it was read.
 * @param {string|null|undefined} wrote The project the note was first saved with.
 * @param {string|null|undefined} project The meeting's own now.
 * @returns {string}
 */
export function projectSince(markdown, found, wrote, project) {
  if (!isLive(found) || (wrote ?? null) === (project ?? null)) return markdown;
  const untouched = wrote ? blockOf(found).count === 1 && property(found, KEY) === wrote : !isSet(found);
  return untouched ? withProject(markdown, project) : markdown;
}

/** Where the note's `project` is: its line, and the lines under it that belong to it. @param {string} markdown */
function blockOf(markdown) {
  const { frontmatterEnd: end, lines } = indexSections(markdown);
  const at = lines.findIndex((line, index) => index > 0 && index < end && line.startsWith(`${KEY}:`));
  let count = at === -1 ? 0 : 1;
  // Blank lines and comments belong to it only where more of its value follows them.
  for (let next = at + 1; count > 0 && next < end && /^(\s|- |#|$)/.test(lines[next]); next += 1) {
    if (/^(\s+[^\s#]|- )/.test(lines[next])) count = next - at + 1;
  }
  return { lines, end, at, count };
}

/** Whether somebody gave the note a project, in any form. @param {string} markdown */
function isSet(markdown) {
  const { lines, at, count } = blockOf(markdown);
  return count > 1 || (count === 1 && !/^\s*(""|''|\[\s*\]|null|~)?\s*$/.test(lines[at].slice(KEY.length + 1)));
}

/** @param {string} markdown @param {string[]} block */
function withLines(markdown, block) {
  const { lines, end, at, count } = blockOf(markdown);
  if (end <= 0 || (count === 0 && block.length === 0)) return markdown;
  const out = [...lines];
  out.splice(count === 0 ? end : at, count, ...block);
  return out.join("\n");
}

/** @param {string} markdown */
function isLive(markdown) {
  return ["recording", "paused"].includes(property(markdown, "status") ?? "") && property(markdown, "ended") === null;
}

/** @param {string} markdown @param {string} key */
function property(markdown, key) {
  const { frontmatterEnd, lines } = indexSections(markdown);
  const line = lines.slice(1, Math.max(1, frontmatterEnd)).find((each) => each.startsWith(`${key}:`));
  const value = line === undefined ? null : yamlValue(line.slice(key.length + 1));
  return typeof value === "string" && value !== "" ? value : null;
}
