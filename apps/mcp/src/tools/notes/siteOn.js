/**
 * `write_note` `site: { action: "on", form }` — an owner's or editor's agent
 * turning the website on so one form it built is live (forms cut B2; Sayo's
 * yes, 2026-12-04, `projects/forms-and-tables/b-security-review.md`).
 *
 * Off unless the deployment sets `CONTEXT_FORMS_SITE_SWITCH = "on"`
 * (`http/routing.js` marks the store). The gateway's half is the form: the
 * page has to be one this caller can read, under `website/`, carrying a form
 * block. Who may, and whether the website folder holds anything beside the
 * form, the control plane decides (`apps/convex/functions/lib/websites/agentSiteOn.ts`).
 * It widens, so the sharing judge reads the person's own words first
 * (`privacy/widening.js`).
 */

import { canSee } from "../../privacy/engine.js";
import { parseFormBlocks } from "../../forms.js";
import { openStoredNote } from "../../notes/sealing.js";
import { normalizePath } from "../../notes/paths.js";
import { probeWithLegacyFallback } from "../../notes/storage.js";
import { getWithLegacyFallback } from "../../storageLayout.js";
import { toolError, toolText } from "../results.js";

/** A form's page, as the site names it. */
const FORM_PAGE = /^website\/[^\0]{1,300}\.md$/;

export const SWITCH_OFF =
  "an agent can't turn the website on here: only the workspace's owner can, in the app's Website settings.";

/** The form's page, read as this caller, or the refusal that says why it can't be the site's start. */
export async function formPageFor(store, form, { scope, rules, overrides }) {
  const path = typeof form === "string" ? normalizePath(form) : null;
  if (!path || !FORM_PAGE.test(path)) {
    return { refusal: toolError('form names the form\'s page under website/, e.g. form: "website/sign-up.md"') };
  }
  const missing = { refusal: toolError(`there is no page at ${path} you can read: write the form there first, then turn the site on`) };
  if (!canSee(path, scope, rules, overrides) || !(await probeWithLegacyFallback(store, path))) return missing;
  const object = await getWithLegacyFallback(store, path);
  if (!object) return missing;
  const opened = await openStoredNote(store, await object.text());
  if (!opened.ok) return { refusal: toolError(`${path} is encrypted, so it can't be the website's page`) };
  if (!parseFormBlocks(opened.text).some((block) => block.config)) {
    return { refusal: toolError(`${path} carries no form, and this turns the site on only for a form; add the form block first`) };
  }
  return { path };
}

/** The control plane's answer to `on`, in words. */
export function describeOn(answer) {
  if (answer.already) {
    return toolText(`the website is already on${answer.addresses.length ? `: ${answer.addresses.join(", ")}` : ""}. Publish the form with site: { action: "status" }, then publish.`);
  }
  if (!answer.turnedOn) {
    return toolError(`${answer.message ?? "the website was not turned on."}${answer.settingsUrl ? ` Website settings: ${answer.settingsUrl}` : ""}`);
  }
  const lines = [
    `the website is on${answer.addresses.length ? `: ${answer.addresses.join(", ")}` : ""}. It holds only the form's page, and it is published now.`,
    "Tell the person the address, and that saying \"take the site down\" turns it off (the owner does that in the app's Website settings).",
  ];
  if (answer.settingsUrl) lines.push(`website settings: ${answer.settingsUrl}`);
  return toolText(lines.join("\n"));
}
