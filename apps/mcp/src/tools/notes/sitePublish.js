/**
 * Publish in one call (Dev, 2026-12-11: "publishing should be as easy as
 * editing, just a tool call"). An agent used to ask for the status, then a
 * check, then publish with the 16-character draft it was given. Here the
 * gateway does the first step itself: it reads the status, refuses only on
 * what stops Publish, and publishes exactly the draft it read, so a save that
 * lands in between is never released unseen. A conflict reads the status
 * again, once.
 *
 * Whether the caller may publish is still the control plane's alone
 * (`publishWebsiteAs`, owners and editors), as for the app's button.
 */

import { ControlPlaneError } from "../../controlPlane.js";
import { toolError, toolText } from "../results.js";

const ATTEMPTS = 2;

const page = (entry) => entry.address ?? entry.path;

/** HTML in a page's note, which visitors read as words: said wherever a page is about to be called done. */
export function shownAsTextLines(pages) {
  const found = pages.filter((entry) => (entry.shownAsText ?? []).length > 0);
  if (found.length === 0) return [];
  return [
    `NOT WORKING YET: these pages show code to visitors as words, so what it was meant to draw isn't there (${found.length}):`,
    ...found.map((entry) => `- ${entry.path}${entry.address ? ` → ${entry.address}` : ""}: ${entry.shownAsText.join(" · ")}`),
    "A page's note draws no HTML but a service's embed code (an https iframe) on lines of its own. Use Markdown, or put other HTML in a layout.",
  ];
}

async function ask(store, request) {
  try {
    return { answer: await store.site(request) };
  } catch (error) {
    if (error instanceof ControlPlaneError && error.reason === "timed out") {
      return {
        error: toolError(
          request.action === "publish"
            ? 'the website took too long to answer, so this publish may or may not have landed. Check with manage { action: "website", args: { action: "history" } } before publishing again.'
            : "the website took too long to answer, and nothing was published. Try again in a minute.",
        ),
      };
    }
    throw error;
  }
}

/**
 * `refused` is the one sentence for every refusal; `off` says the site is off.
 */
export async function publishNow(store, { refused, off }) {
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const read = await ask(store, { action: "status" });
    if (read.error) return read.error;
    const status = read.answer;
    if (status === null) return toolError(refused);
    if (!status.enabled) return toolError(status.settingsUrl ? `${off} Send them this to turn it on: ${status.settingsUrl}` : off);
    const problems = status.pages.filter((entry) => entry.problems.length > 0);
    if (problems.length > 0) {
      return toolError(
        ["not published. Fix these pages, then publish again:", ...problems.map((entry) => `- ${entry.path}: ${entry.problems.join(" ")}`)].join("\n"),
      );
    }
    const changed = status.pages.filter((entry) => entry.changed);
    if (changed.length === 0 && status.removed.length === 0 && status.publishedRevision !== null) {
      return toolText(
        [`nothing to publish: visitors already see every saved page (revision ${status.publishedRevision}).`, ...shownAsTextLines(status.pages), `live at: ${status.addresses.join(", ")}`].join("\n"),
      );
    }
    const sent = await ask(store, { action: "publish", draft: status.draft });
    if (sent.error) return sent.error;
    const result = sent.answer;
    if (result === null) return toolError(refused);
    if (result.message) return toolError(result.message);
    if (result.conflict) continue;
    if (!result.published) {
      if (result.problems.length === 0) return toolError("not published: saves kept landing while publishing; try again.");
      return toolError(["not published. Fix these pages, then publish again:", ...result.problems.map((p) => `- ${p.path}: ${p.message}`)].join("\n"));
    }
    const went = changed;
    const lines = [`published revision ${result.revision ?? "?"}.`];
    if (went.length > 0) lines.push(`now live (${went.length}): ${went.map(page).join(", ")}`);
    if (status.removed.length > 0) lines.push(`taken down (${status.removed.length}): ${status.removed.map(page).join(", ")}`);
    lines.push(...shownAsTextLines(status.pages));
    const addresses = result.addresses.length > 0 ? result.addresses : status.addresses;
    if (addresses.length > 0) lines.push(`live at: ${addresses.join(", ")}`);
    lines.push('to see it as visitors do: manage { action: "website", args: { action: "screenshot", page: "/" } }');
    return toolText(lines.join("\n"));
  }
  return toolError("not published: the website kept changing while publishing; try again in a moment.");
}
