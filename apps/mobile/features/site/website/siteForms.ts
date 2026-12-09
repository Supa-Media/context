/**
 * A form a site drew itself, sent through its collect link (forms cut C;
 * `docs/decisions/websites/site-forms.md`).
 *
 * A site may draw a form in any HTML and CSS, but only as
 * `<form data-context-form="@handle/link">`: the sanitizer keeps no `action`,
 * `method` or `target` (`packages/shared/src/siteDesign/html.ts`), so the
 * browser never posts it anywhere. This file is the page's half: it reads the
 * named fields, runs the human check, and sends the answer through
 * `submitThroughLink`, the one write a collect link has. The link names the
 * form; the form's own block names the fields and the answers sheet, and the
 * server checks every value against it. So a site can choose how a form looks,
 * never where its answers go or what they may hold, and taking the link back
 * stops the site's form too.
 *
 * Everything a site wrote is read through `Element.prototype`, never through
 * the form element itself: a field named `submit` or `querySelectorAll` would
 * otherwise stand in for the method of that name.
 */

import { SITE_FORM_ATTRIBUTE, SITE_FORM_DONE_ATTRIBUTE } from "@context/shared";
import { shareTokenFromSegment } from "../../share/share";
import { refusalText } from "../../share/collectForm";
import { lightColors } from "../../design/tokens";

/** How a site form's collect link is sent on the wire. */
export type SiteFormAddress = { token: string } | { handle: string; slug: string };

/** `submitThroughLink`, as the page hands it in. */
export type SiteFormSubmit = (args: SiteFormAddress & {
  values: { field: string; value: string }[];
  challenge: string;
}) => Promise<unknown>;

/** The human check: a widget drawn in `slot` that reports a token, or null when none can run. */
export type SiteFormCheck = (slot: HTMLElement, onToken: (token: string | null) => void) => (() => void) | null;

const SHORT_HANDLE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const SHORT_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;

/**
 * The collect link a site form names, or null. `@handle/link`, `/s/<token>`,
 * or either as a context.lc address; nothing else becomes a request.
 */
export function siteFormAddress(raw: string | null): SiteFormAddress | null {
  if (raw === null) return null;
  let path = raw.trim().replace(/^https:\/\/(?:www\.)?context\.lc(?=\/)/i, "").replace(/^context\.lc(?=\/)/i, "");
  path = path.replace(/[?#].*$/, "").replace(/\/+$/, "");
  const short = /^\/?@([^/]+)\/([^/]+)$/.exec(path);
  if (short !== null) {
    const handle = short[1]!.toLowerCase();
    const slug = short[2]!.toLowerCase();
    return SHORT_HANDLE.test(handle) && SHORT_SLUG.test(slug) ? { handle, slug } : null;
  }
  const long = /^\/?s\/([^/]+)$/.exec(path);
  const token = long === null ? null : shareTokenFromSegment(long[1]!);
  return token === null ? null : { token };
}

const call = <T>(method: (...args: never[]) => T, target: Element, ...args: unknown[]): T =>
  (method as (...args: unknown[]) => T).apply(target, args);
const attr = (element: Element, name: string) => call(Element.prototype.getAttribute, element, name);
const all = (root: Element, selector: string) => [...call(Element.prototype.querySelectorAll, root, selector)] as HTMLElement[];

const MESSAGE = "data-ctx-form-message";
const CHECK = "data-ctx-form-check";

/**
 * Whether `control` belongs to the human check, not the site: Turnstile draws a
 * hidden `cf-turnstile-response` input into the check's slot. Its value is the
 * token, sent as `challenge`; as a field the server would refuse the form.
 */
function partOfCheck(control: HTMLElement, name: string): boolean {
  return name.startsWith("cf-turnstile") || control.closest(`[${CHECK}]`) !== null;
}

/**
 * The answers in `form`, by field name. A ticked box is `yes` and an unticked
 * one `no`; boxes and lines that share a name are joined with ", ", so a group
 * of day boxes can fill one text field. The server checks each against the block.
 * The human check's own inputs are never answers.
 */
export function siteFormValues(form: HTMLFormElement): { field: string; value: string }[] {
  const found = new Map<string, string[]>();
  const add = (name: string, value: string) => found.set(name, [...(found.get(name) ?? []), value]);
  for (const control of all(form, "input[name], select[name], textarea[name]")) {
    const name = attr(control, "name") ?? "";
    if (name === "" || (control as HTMLInputElement).disabled || partOfCheck(control, name)) continue;
    const type = control.tagName === "INPUT" ? (attr(control, "type") ?? "text").toLowerCase() : "";
    if (type === "checkbox") {
      const own = attr(control, "value");
      const checked = (control as HTMLInputElement).checked;
      if (own === null || own === "on") add(name, checked ? "yes" : "no");
      else if (checked) add(name, own);
      else if (!found.has(name)) found.set(name, []);
      continue;
    }
    if (type === "radio") {
      if ((control as HTMLInputElement).checked) add(name, (control as HTMLInputElement).value);
      else if (!found.has(name)) found.set(name, []);
      continue;
    }
    add(name, (control as HTMLInputElement).value);
  }
  return [...found].map(([field, values]) => ({ field, value: values.filter((value) => value !== "").join(", ") }));
}

function say(form: HTMLFormElement, text: string | null) {
  for (const old of all(form, `[${MESSAGE}]`)) old.remove();
  if (text === null) return;
  const line = document.createElement("p");
  line.setAttribute(MESSAGE, "");
  line.setAttribute("role", "alert");
  line.textContent = text;
  // A site may style `[data-ctx-form-message]` itself; this is only where it starts.
  Object.assign(line.style, { margin: "12px 0", padding: "10px 12px", borderRadius: "10px", background: lightColors.critWash, color: lightColors.critText });
  const button = all(form, "button, input[type=submit]").at(-1);
  if (button?.parentNode) button.parentNode.insertBefore(line, button);
  else form.appendChild(line);
}

function buttons(form: HTMLFormElement, busy: boolean) {
  for (const button of all(form, "button")) {
    (button as HTMLButtonElement).disabled = busy;
    if (busy) button.setAttribute("aria-busy", "true");
    else button.removeAttribute("aria-busy");
  }
  form.classList.toggle("ctx-form-sending", busy);
}

/**
 * Hide or show an element a site styled. Inline `display`, because a site's own
 * `display` rule wins over the `hidden` attribute (`.field { display: block }`).
 */
function shown(element: HTMLElement, visible: boolean) {
  element.hidden = !visible;
  if (visible) element.style.removeProperty("display");
  else element.style.setProperty("display", "none", "important");
}

/** The site's own thank-you element, or a plain line, in the form's place. */
function done(form: HTMLFormElement) {
  const own = all(form, `[${SITE_FORM_DONE_ATTRIBUTE}]`)[0];
  const children = Object.getOwnPropertyDescriptor(Element.prototype, "children")!.get!.call(form) as HTMLCollection;
  for (const child of [...children] as HTMLElement[]) {
    if (own !== undefined && (child === own || child.contains(own))) continue;
    shown(child, false);
  }
  let thanks: HTMLElement;
  if (own !== undefined) {
    for (let node: HTMLElement | null = own; node !== null && node !== form; node = node.parentElement) shown(node, true);
    thanks = own;
  } else {
    thanks = document.createElement("p");
    thanks.textContent = "Thanks, your answers were sent.";
    form.appendChild(thanks);
  }
  thanks.setAttribute("role", "status");
  thanks.setAttribute("tabindex", "-1");
  thanks.focus?.();
  form.classList.add("ctx-form-sent");
}

/** Whether this page is drawn where people are signed in to Context. */
function signedInOrigin(): boolean {
  const host = typeof window === "undefined" ? "" : window.location.hostname;
  return host === "context.lc" || host.endsWith(".context.lc") || host === "localhost";
}

/**
 * On context.lc a site's form sits on the origin people sign in on, so Context
 * says under it, in its own words, whose form it is: a site can style a form to
 * look like anything, Context's sign-in included.
 */
function ownerNotice(form: HTMLFormElement): HTMLElement {
  const line = document.createElement("small");
  line.setAttribute("data-ctx-form-notice", "");
  // Inline and important, so no rule in the site's own sheet can hide it.
  for (const [property, value] of [["display", "block"], ["visibility", "visible"], ["opacity", "0.7"], ["margin-top", "12px"], ["position", "static"], ["clip-path", "none"], ["transform", "none"], ["font-size", "max(12px, 0.8em)"]] as const) {
    line.style.setProperty(property, value, "important");
  }
  line.textContent = "Answers go to this site's owner. Context never asks for your password in a site's form.";
  form.appendChild(line);
  return line;
}

/**
 * Wire every Context form in `root`; returns what undoes it. A form whose link
 * cannot be read, or with no human check to run, says it is not taking answers
 * and its buttons stay off, before anybody types.
 */
export function wireSiteForms(root: HTMLElement, { submit, check }: { submit: SiteFormSubmit | undefined; check: SiteFormCheck }): () => void {
  const undo: Array<() => void> = [];
  for (const form of all(root, `form[${SITE_FORM_ATTRIBUTE}]`) as HTMLFormElement[]) {
    const address = siteFormAddress(attr(form, SITE_FORM_ATTRIBUTE));
    for (const thanks of all(form, `[${SITE_FORM_DONE_ATTRIBUTE}]`)) shown(thanks, false);
    let token: string | null = null;
    let release: (() => void) | null = null;
    const slot = document.createElement("div");
    slot.setAttribute(CHECK, "");
    slot.style.margin = "12px 0";
    const lastButton = all(form, "button").at(-1);
    if (lastButton?.parentNode) lastButton.parentNode.insertBefore(slot, lastButton);
    else form.appendChild(slot);
    const mount = () => {
      release?.();
      token = null;
      release = check(slot, (next) => {
        token = next;
      });
      return release !== null;
    };
    const notice = signedInOrigin() ? ownerNotice(form) : null;
    const ready = address !== null && submit !== undefined && mount();
    if (!ready) {
      say(form, "This form isn't taking answers right now.");
      buttons(form, true);
    }
    const onSubmit = async (event: Event) => {
      event.preventDefault();
      if (!ready || address === null || submit === undefined) return;
      if (token === null) {
        say(form, "Complete the check above Send, then send.");
        return;
      }
      say(form, null);
      buttons(form, true);
      try {
        await submit({ ...address, values: siteFormValues(form), challenge: token });
        release?.();
        release = null;
        slot.remove();
        buttons(form, false);
        done(form);
      } catch (thrown: unknown) {
        const data = (thrown as { data?: { code?: string; message?: string } })?.data;
        say(form, refusalText(data?.code ?? null, data?.message ?? ""));
        buttons(form, false);
        // The token is spent either way, so the check is drawn again for the next try.
        mount();
      }
    };
    form.addEventListener("submit", onSubmit);
    undo.push(() => {
      form.removeEventListener("submit", onSubmit);
      release?.();
      slot.remove();
      notice?.remove();
    });
  }
  return () => undo.forEach((step) => step());
}
