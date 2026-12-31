/** Projects' sections of orient's health. The host reads what each is given, as the caller. */
import { noInboxWords } from "./object/lifecycleAsks.js";

const SHOWN = 40;

/** `found` is `[{path, missing}]`: projects the caller may see that leave out owner, priority or builder (SUPA-191, `lifecycleWork.js`). */
export function missingFieldsSection(found) {
  if (found.length === 0) return null;
  const lines = found.slice(0, SHOWN).map(({ path, missing }) => `- ${path}: no ${missing.join(", ")}`);
  if (found.length > SHOWN) lines.push(`- (+${found.length - SHOWN} more projects)`);
  return (
    "## Projects missing owner, priority or builder\n" +
    "Every project names an owner, a priority (P0 to P4) and a builder in its front matter. These leave one out:\n" +
    lines.join("\n")
  );
}

/** `found` is `[{path, stepName, name}]`: open lifecycle steps that wait on a name with no inbox, in sheets the caller may open. */
export function noInboxSection(found) {
  if (found.length === 0) return null;
  const lines = found.slice(0, SHOWN).map(({ path, stepName, name }) => `- ${path}, step ${JSON.stringify(stepName)}: ${noInboxWords(name)}`);
  if (found.length > SHOWN) lines.push(`- (+${found.length - SHOWN} more)`);
  return (
    "## Lifecycle steps nobody receives\n" +
    "An open step reaches its owner and approvers through their inboxes: a bot by its card, a person through their executive assistant. These names reach none, so fix the name in the sheet or give the person a card whose delegate: line names their executive assistant:\n" +
    lines.join("\n")
  );
}
