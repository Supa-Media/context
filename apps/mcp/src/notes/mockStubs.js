/**
 * How `read_note` tells an agent about the live mocks a note carries, in the header and never in the body
 * (`docs/decisions/app-and-console/live-mocks.md`). Kept apart from `embeds.js`, which other embed kinds share.
 *
 * One line per mock: its name, its size, its title and the words a reader would see, never a line of its script.
 * An inline ```` ```html-preview ```` fence is still in the body below, since it is the note's own text and a
 * client that edits and writes the note back must keep it; the line says what it shows. A `![[name.html]]` file is
 * read only for this line, and only when this reader may open it: one they may not, and one that is not there, are
 * the same words, "embed not read: name", so the header is no oracle for a file held back. Each embed is looked up
 * the same way whatever the answer (a tree lookup), and only a file that passed both questions is read, the posture
 * `toolReadNote` takes for the note itself.
 */

import { canSee } from "../privacy/engine.js";
import { getWithLegacyFallback } from "../storageLayout.js";
import { probeWithLegacyFallback } from "./storage.js";
import mocks from "../../../../packages/shared/src/htmlMocks.cjs";
import pins from "../../../../packages/shared/src/mockPins.cjs";

/** The most embeds one read looks up; past it, each is named as not read. */
export const MOCK_EMBEDS_READ_MAX = 10;
/** A file embed bigger than this is named with its size and not described. */
const DESCRIBE_MAX_BYTES = 2 * 1024 * 1024;

const kb = (bytes) => `${bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`}`;
const quoted = (text) => JSON.stringify(text);

function described(html) {
  const { title, text } = mocks.describeHtml(html);
  return `${title ? `, title ${quoted(title)}` : ""}${text ? `, text ${quoted(text)}` : ", no visible text"}`;
}

/**
 * The pinned comments on one mock (`mockPins.cjs`), one indented line each under its stub. `html` is the mock as
 * this reader read it, or null when it was not read: then no pin says whether the mock changed, so the line is no
 * oracle for a file held back. The comments themselves are the note's own text, which the reader already has.
 */
function pinLines(text, embed, html) {
  const current = typeof html === "string" ? pins.mockHash(html) : null;
  return pins.pinsOn(text, embed).map((pin) => {
    const first = pin.thread.events.find((event) => event.kind === "comment");
    const said = first ? ` by ${first.author}: ${quoted(first.text.length > 140 ? `${first.text.slice(0, 140)}…` : first.text)}` : "";
    const changed = current !== null && current !== pin.hash ? "; mock changed since" : "";
    return `\n  pin ${pin.number} (thread ${pin.thread.id}, ${pin.thread.status}) at x ${pin.x}, y ${pin.y}${pin.viewport === "mobile" ? " on mobile" : ""}${said}${changed}`;
  }).join("");
}

async function present(view, path) {
  if (typeof view.noteAt === "function") return (await view.noteAt(path).catch(() => null)) !== null;
  return Boolean(await probeWithLegacyFallback(view, path).catch(() => null));
}

/**
 * The header lines for `text` read at `notePath`, each starting with a newline, or `""` when the note has none.
 *
 * @param {object} view the read's store view
 * @param {{ text: string, notePath: string, scope: string, rules: unknown, overrides: unknown }} note
 */
export async function mockEmbedLines(view, { text, notePath, scope, rules, overrides }) {
  if (typeof text !== "string" || !/html/i.test(text)) return "";
  const lines = [];
  for (const fence of mocks.htmlFences(text)) {
    if (!fence.closed) continue;
    const embed = `inline:${fence.index}`;
    lines.push(`mock: inline #${fence.index} (line ${fence.line}, pins name it ${embed}), ${kb(fence.bytes)}${described(fence.body)}${pinLines(text, embed, fence.body)}`);
  }
  const embeds = mocks.htmlEmbeds(text);
  const looked = await Promise.all(
    embeds.slice(0, MOCK_EMBEDS_READ_MAX).map(async ({ name }) => {
      const gap = `embed not read: ${name}${pinLines(text, name, null)}`;
      const path = mocks.embedPath(notePath, name);
      if (path === null) return gap;
      const seen = canSee(path, scope, rules, overrides);
      const there = await present(view, path);
      if (!seen || !there) return gap;
      const object = await getWithLegacyFallback(view, path).catch(() => null);
      if (!object) return gap;
      const size = Number.isFinite(object.size) ? object.size : null;
      if (size !== null && size > DESCRIBE_MAX_BYTES) return `mock: ${name} (${path}), ${kb(size)}; read it whole with read_note${pinLines(text, name, null)}`;
      const html = await object.text();
      return `mock: ${name} (${path}), ${kb(mocks.utf8Bytes(html))}${described(html)}; read it whole with read_note${pinLines(text, name, html)}`;
    }),
  );
  lines.push(...looked);
  for (const { name } of embeds.slice(MOCK_EMBEDS_READ_MAX)) lines.push(`embed not read: ${name}${pinLines(text, name, null)}`);
  return lines.length ? `\n${lines.join("\n")}` : "";
}
