/**
 * Whether a note's mocks are always drawn still: a note that was received, not
 * written by somebody in the workspace. A capture of an email is the one that
 * matters, and any other note marked as holding outside words is treated the
 * same.
 *
 * Any one mark is enough: the front matter's `trust: untrusted`, which
 * every note Context makes from mail, chat or a calendar carries
 * (`infra/email-worker/src/note.ts`, `packages/communications/src/note.js` and
 * its `calendar/render.js`), and
 * the marker those notes put around the outside words, which stays when the
 * front matter is edited away or not shown. A form's answers, which anybody with
 * its link may send, carry a line of their own (`apps/mcp/src/forms/render.js`)
 * and count the same. A sender who writes a mark
 * themselves only makes their own note still.
 */

import { frontmatterRange } from "../livePreview/frontmatter";

/** What every one of their markers starts with, so a new kind of received note is still from its first day. */
export const RECEIVED_MARKER = "context:untrusted-";

/** The line over a form's answers, looked for as loosely as it can be: only its start decides. */
const FORM_ANSWERS = /^<!--\s*context:form responses\b/m;

const UNTRUSTED = /^trust:[ \t]*(["']?)untrusted\1[ \t]*$/im;

export function drawnStill(text: string): boolean {
  if (text.includes(RECEIVED_MARKER) || FORM_ANSWERS.test(text)) return true;
  const front = frontmatterRange(text);
  return front !== null && UNTRUSTED.test(text.slice(0, front.to));
}
