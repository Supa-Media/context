/**
 * What a held call would do, said to the person it waits on. The gateway's summary is a line for a log ("share
 * projects/plan.md with …"); these say it as a sentence, with the note by its name. The note's path and an email's full
 * addresses stay on the card, because a name alone can be another note's or another person's.
 */

import { isNotePath } from "@context/shared/src/fileKinds.cjs";
import { pageName } from "../console/agentMail/data/words";
import type { Approval } from "./gateway";

const sentence = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** "orla.finch@example.com" as "Orla Finch"; a name written with the address is kept. */
function nameOf(address: string): string {
  const named = /^"?([^"<]+?)"?\s*<[^>]+>$/.exec(address)?.[1];
  if (named !== undefined) return named;
  const at = address.indexOf("@");
  return (at > 0 ? address.slice(0, at) : address).split(/[._+-]+/).filter(Boolean).map(sentence).join(" ");
}

/** The one note a call is about, when its summary names it. */
export function noteOf(approval: Pick<Approval, "summary" | "args">): string | null {
  const args = approval.args;
  const path = args !== null && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>).path : null;
  return typeof path === "string" && isNotePath(path) && approval.summary.includes(path) ? path : null;
}

/** A list row's title: what matters first, because the end of it is cut. */
export function askTitle(ask: Pick<Approval, "summary"> & { args?: unknown }): string {
  // As `emailSummary` writes it (`apps/mcp/src/tools/email.js`).
  const email = /^send an email to (.+?)(?: and (\d+) more)?, "(.*)"$/s.exec(ask.summary);
  if (email === null) return askSentence({ summary: ask.summary, args: ask.args });
  const [, to, more, subject] = email;
  return `Email to ${nameOf(to!)}${more === undefined ? "" : ` and ${more} more`}${subject === "" ? "" : `: ${subject}`}`;
}

/** The whole of it as a sentence, the note by its name. */
export function askSentence(ask: Pick<Approval, "summary" | "args">): string {
  const path = noteOf(ask);
  return sentence(path === null ? ask.summary : ask.summary.replace(path, () => pageName(path)));
}

/** What a share to anyone with the link means, or null for any other call: it is the widest thing one can ask. */
export const linkShareLine = (summary: string): string | null => (/^share .+ with anyone who has the link/s.test(summary) ? "Anyone with the link will be able to open it." : null);

/** The head of a card that waits, said of what this call would do. */
export function waitingHead(summary: string): string {
  const nothing = /^send /.test(summary) ? "nothing sends" : /^(share |make .+ visible |let .+ open )/s.test(summary) ? "nothing is shared" : "nothing happens";
  return `Waiting for you · ${nothing} until you say so`;
}
