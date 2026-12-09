/**
 * A site page that reads its address's query (`?months=2027-01,2027-02`),
 * with no site script (`docs/decisions/websites/url-params.md`).
 *
 * Two attributes, both written by the site's owner in its HTML:
 *
 * - `data-context-if="months=2027-01 !months"` shows the element only when one
 *   of its space-separated tests holds: `name` (the parameter is there),
 *   `!name` (it is not), `name=value` (its comma-separated list holds value).
 *   A hidden element's fields are disabled, so a form never sends them and a
 *   `required` field there never blocks Send.
 * - `data-context-param="name"` on a form field fills it from the parameter: a
 *   text field takes the value, a box or radio is ticked when the list holds
 *   its own value, and a menu picks the option whose value matches.
 *
 * A parameter only chooses among, or fills in, what the owner wrote: it never
 * puts text of its own on the page outside a field, so a crafted link cannot
 * make a site say something its owner did not.
 */

const PARAM_NAME = /^[a-z][a-z0-9_-]{0,31}$/;
const MAX_VALUE = 500;

export const SITE_IF_ATTRIBUTE = "data-context-if";
export const SITE_PARAM_ATTRIBUTE = "data-context-param";

/** The page's query, by lower-cased name; names a site could not write are dropped. */
export function siteParams(search: string): Map<string, string> {
  const params = new Map<string, string>();
  for (const [rawName, rawValue] of new URLSearchParams(search)) {
    const name = rawName.trim().toLowerCase();
    if (!PARAM_NAME.test(name) || params.has(name)) continue;
    params.set(name, rawValue.trim().slice(0, MAX_VALUE));
  }
  return params;
}

const listOf = (value: string) =>
  value
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item !== "");

/** Whether one test of `data-context-if` holds. A test that cannot be read never holds. */
function holds(test: string, params: Map<string, string>): boolean {
  const negated = test.startsWith("!");
  const body = negated ? test.slice(1) : test;
  const equals = body.indexOf("=");
  const name = (equals === -1 ? body : body.slice(0, equals)).toLowerCase();
  if (!PARAM_NAME.test(name)) return false;
  const value = params.get(name) ?? "";
  if (equals === -1) return negated ? value === "" : value !== "";
  if (negated) return false;
  const wanted = body.slice(equals + 1).trim().toLowerCase();
  return wanted !== "" && listOf(value).includes(wanted);
}

/** Whether an element with this `data-context-if` is shown: any one test holding is enough. */
export function siteConditionHolds(condition: string, params: Map<string, string>): boolean {
  const tests = condition.split(/\s+/).filter((test) => test !== "");
  return tests.some((test) => holds(test, params));
}

const FIELDS = "input, select, textarea, button";

function hide(element: HTMLElement): () => void {
  const fields = [element, ...element.querySelectorAll<HTMLElement>(FIELDS)].filter((node) => node.matches(FIELDS)) as HTMLInputElement[];
  const wasDisabled = fields.map((field) => field.disabled);
  const display = element.style.getPropertyValue("display");
  const priority = element.style.getPropertyPriority("display");
  const wasHidden = element.hidden;
  element.hidden = true;
  // Inline and important, because a site's own `display` rule wins over `hidden`.
  element.style.setProperty("display", "none", "important");
  for (const field of fields) field.disabled = true;
  return () => {
    element.hidden = wasHidden;
    if (display === "") element.style.removeProperty("display");
    else element.style.setProperty("display", display, priority);
    fields.forEach((field, index) => (field.disabled = wasDisabled[index]!));
  };
}

function fill(field: HTMLElement, value: string, list: string[]): () => void {
  if (field instanceof HTMLInputElement) {
    const type = field.type.toLowerCase();
    if (type === "checkbox" || type === "radio") {
      const was = field.checked;
      field.checked = list.includes(field.value.trim().toLowerCase());
      return () => (field.checked = was);
    }
    if (type === "submit" || type === "button" || type === "hidden" || type === "file") return () => {};
    const was = field.value;
    field.value = value;
    return () => (field.value = was);
  }
  if (field instanceof HTMLTextAreaElement) {
    const was = field.value;
    field.value = value;
    return () => (field.value = was);
  }
  if (field instanceof HTMLSelectElement) {
    const was = field.value;
    const option = [...field.options].find((item) => list.includes(item.value.trim().toLowerCase()));
    if (option !== undefined) field.value = option.value;
    return () => (field.value = was);
  }
  return () => {};
}

/** Apply the query to everything in `root` that asks for it; returns what undoes it. */
export function applySiteParams(root: HTMLElement, search: string): () => void {
  const params = siteParams(search);
  const undo: Array<() => void> = [];
  for (const field of root.querySelectorAll<HTMLElement>(`[${SITE_PARAM_ATTRIBUTE}]`)) {
    const name = (field.getAttribute(SITE_PARAM_ATTRIBUTE) ?? "").trim().toLowerCase();
    const value = params.get(name);
    if (value === undefined || value === "") continue;
    undo.push(fill(field, value, listOf(value)));
  }
  // Hidden last, so a filled field inside a hidden element is disabled too.
  for (const element of root.querySelectorAll<HTMLElement>(`[${SITE_IF_ATTRIBUTE}]`)) {
    if (!siteConditionHolds(element.getAttribute(SITE_IF_ATTRIBUTE) ?? "", params)) undo.push(hide(element));
  }
  return () => undo.reverse().forEach((step) => step());
}
