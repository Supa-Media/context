/**
 * The website HTML sanitizer: `layout.html.md`, named layouts and HTML pages.
 *
 * Site HTML is drawn inside the app on context.lc, where people are signed
 * in, so no markup a site writes is ever passed through. It is tokenized, and
 * a new document is written from the tokens that survive:
 *
 * - **Elements** come from a closed list of layout and text tags. Scripts,
 *   frames, SVG, MathML, `<template>` and every raw-text element are dropped
 *   with their content; any other unknown tag is dropped and its text kept.
 *   A frame is never passed through: a service's embed is written again, with
 *   every attribute ours (`./players.ts`).
 * - **Forms** are drawn only as a Context form: `<form data-context-form>`
 *   naming a form's collect link, with its fields inside it
 *   (`docs/decisions/websites/site-forms.md`). It keeps no `action` or `target`
 *   and is written with `method="dialog"`, so the browser never posts it: the
 *   page's own script sends it through the collect link. A `<form>` without
 *   that attribute is dropped with its fields kept as text, and a field outside
 *   one is dropped. `<style>` is lifted out for `./css.ts`, and a Google Fonts `<link>`
 *   for the page to load.
 * - **Attributes** come from a closed list per element. No event handler, no
 *   `srcset`, no `name`. Every value is decoded, checked and written back
 *   escaped and double-quoted, so the output has one parse in every browser.
 * - **Links** keep `http`, `https`, `mailto`, `tel`, in-page and relative
 *   addresses; any other scheme drops the attribute. `target` is `_blank` or
 *   nothing, and always carries `rel="noopener noreferrer"`.
 * - **Pictures** never load from anywhere: `src` must name a picture stored in
 *   the workspace, which the caller hands back as a `data:` URL.
 * - **IDs** are prefixed (`site-`), with the `#fragment` links and CSS that
 *   name them, so no element can clobber a global the app reads.
 *
 * The output is balanced: every element written is closed, and a stray end
 * tag is dropped, so a layout cannot close the container it is drawn in.
 * Sanitizing the output again returns it unchanged.
 */

import { decodeEntities, escapeHtml } from "./entities.ts";
import { SITE_ID_PREFIX, googleFontsUrl, isPictureData, sanitizeStyleAttribute, type SiteRemoval } from "./css.ts";
import { sitePlayer, sitePlayerHtml } from "./players.ts";

export interface SiteHtmlOptions {
  /** A relative picture name to a `data:image/…` URL, or null to drop it. */
  image?: (name: string) => string | null;
  /**
   * Keep a picture's own address (`SITE_PICTURE_ADDRESS`). Set only where a
   * page the router answered is drawn; a site's own code never may name one.
   */
  servedPictures?: boolean;
  /**
   * Told about everything the sanitizer leaves out, with where it started in
   * the input, so a site check can say what was removed and why. Reporting
   * never changes the output.
   */
  removed?: (removal: SiteRemoval) => void;
}


export interface SanitizedHtml {
  html: string;
  /** The text of every `<style>` element, for the stylesheet sanitizer. */
  styles: string[];
  /** Google Fonts stylesheets linked with `<link rel="stylesheet">`. */
  fonts: string[];
}

/** A site's code and words. The pictures drawn in them are bounded on their own, below. */
const MAX_HTML = 300_000;
/** Code, words and pictures together: past this the pictures go and the words stay. */
const MAX_HTML_WITH_PICTURES = 24_000_000;
/** What `isPictureData` accepts, wherever it stands. */
const PICTURE_DATA = /data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+=*/g;
const MAX_DEPTH = 200;

/**
 * A published page's picture at its own address on the page's own origin
 * (`infra/router/src/sitePictures.ts`): this path, a content hash, and
 * nothing that can name another host.
 */
export const SITE_PICTURE_ADDRESS =
  /^\/_site\/picture\/[a-z0-9][a-z0-9-]{0,62}\/[0-9a-f]{64}\.(?:png|jpg|gif|webp)\?path=[A-Za-z0-9%._~!*-]{1,9216}$/;

const VOID = new Set(["br", "hr", "img", "wbr", "col", "input"]);

const ELEMENTS = new Set([
  "a", "abbr", "address", "article", "aside", "b", "bdi", "bdo", "blockquote",
  "br", "caption", "cite", "code", "col", "colgroup", "data", "dd", "del",
  "details", "dfn", "div", "dl", "dt", "em", "figcaption", "figure", "footer",
  "h1", "h2", "h3", "h4", "h5", "h6", "header", "hgroup", "hr", "i", "img",
  "ins", "kbd", "li", "main", "mark", "nav", "ol", "p", "pre", "q", "rp", "rt",
  "ruby", "s", "samp", "section", "small", "span", "strong", "sub", "summary",
  "sup", "table", "tbody", "td", "tfoot", "th", "thead", "time", "tr", "u",
  "ul", "var", "wbr", "label", "fieldset", "legend",
]);

/**
 * The attribute that makes a `<form>` a Context form: the form's collect link,
 * as `@handle/slug`, `/s/<token>` or a context.lc URL of either. Read by the
 * page (`apps/mobile/features/site/website/siteForms.ts`), never by the browser.
 */
export const SITE_FORM_ATTRIBUTE = "data-context-form";
/** Inside a Context form: the element shown in its place once an answer is sent. */
export const SITE_FORM_DONE_ATTRIBUTE = "data-context-done";

const SITE_FORM_LINK = /^[A-Za-z0-9@/:._~?=&%-]{1,300}$/;

/** Drawn only inside a Context form; a field anywhere else is no field. */
const FORM_FIELDS = new Set(["input", "select", "option", "optgroup", "textarea", "button"]);

/** Dropped with everything inside them. */
const DROPPED_WITH_CONTENT = new Set([
  "script", "style", "title", "xmp", "iframe", "noembed",
  "noframes", "noscript", "template", "svg", "math", "object", "embed",
  "applet", "frameset", "frame", "audio", "video", "canvas", "plaintext",
]);

/** Outside a Context form these go with their content, as every other dropped element does. */
const FIELDS_DROPPED_WITH_CONTENT = new Set(["select", "textarea"]);

/** Elements whose content a browser reads as raw text, up to the end tag. */
const RAW_TEXT = new Set([
  "script", "style", "textarea", "title", "xmp", "iframe", "noembed",
  "noframes", "noscript", "plaintext",
]);

const GLOBAL_ATTRIBUTES = new Set(["id", "class", "title", "lang", "dir", "role", "hidden", "style"]);

const ELEMENT_ATTRIBUTES: Record<string, ReadonlySet<string>> = {
  a: new Set(["href", "target"]),
  img: new Set(["src", "alt", "width", "height", "loading", "decoding"]),
  td: new Set(["colspan", "rowspan"]),
  th: new Set(["colspan", "rowspan", "scope"]),
  col: new Set(["span"]),
  colgroup: new Set(["span"]),
  ol: new Set(["start", "reversed", "type"]),
  li: new Set(["value"]),
  time: new Set(["datetime"]),
  data: new Set(["value"]),
  details: new Set(["open"]),
  form: new Set([SITE_FORM_ATTRIBUTE, "novalidate"]),
  label: new Set(["for"]),
  fieldset: new Set(["disabled"]),
  input: new Set([
    "type", "name", "value", "placeholder", "required", "checked", "disabled", "readonly",
    "min", "max", "step", "minlength", "maxlength", "autocomplete", "inputmode", "size",
  ]),
  select: new Set(["name", "required", "disabled"]),
  option: new Set(["value", "selected", "disabled", "label"]),
  optgroup: new Set(["label", "disabled"]),
  textarea: new Set(["name", "placeholder", "required", "disabled", "readonly", "rows", "cols", "minlength", "maxlength"]),
  button: new Set(["type", "disabled"]),
};

/** A field's name: a form block's field name (`FIELD_NAME_RE` in `apps/mcp/src/forms/grammar.js`). */
const FIELD_NAME = /^[a-z][a-z0-9_]{0,31}$/;

/** Per element, where one attribute means different things on different elements. */
const FIELD_ENUMERATED: Record<string, Record<string, RegExp>> = {
  input: {
    type: /^(?:text|email|tel|number|date|checkbox|radio|url|search)$/i,
    inputmode: /^(?:none|text|decimal|numeric|tel|search|email|url)$/i,
  },
  button: { type: /^(?:submit|button|reset)$/i },
};

const AUTOCOMPLETE =
  /^(?:on|off|name|given-name|family-name|nickname|email|tel|organization|organization-title|street-address|address-level1|address-level2|postal-code|country-name)$/i;

const FIELD_NUMERIC = new Set(["minlength", "maxlength", "rows", "cols", "size"]);

/** Attributes that name other elements by id, prefixed like `id`. */
const ID_REFERENCES = new Set(["aria-labelledby", "aria-describedby", "aria-controls"]);

const NUMERIC = new Set(["width", "height", "colspan", "rowspan", "span", "start", "value"]);

const ENUMERATED: Record<string, RegExp> = {
  dir: /^(?:ltr|rtl|auto)$/i,
  loading: /^(?:lazy|eager)$/i,
  decoding: /^(?:sync|async|auto)$/i,
  scope: /^(?:row|col|rowgroup|colgroup)$/i,
  type: /^[1aAiI]$/,
  target: /^_blank$/i,
};

const BOOLEAN = new Set(["hidden", "reversed", "open", "novalidate", "disabled", "required", "checked", "readonly", "selected"]);

type Token =
  | { kind: "text"; text: string }
  | { kind: "start"; name: string; attributes: Array<[string, string]>; at: number }
  | { kind: "end"; name: string };

function isLetter(char: string | undefined): boolean {
  return char !== undefined && /[A-Za-z]/.test(char);
}

function isSpace(char: string | undefined): boolean {
  return char === " " || char === "\t" || char === "\n" || char === "\r" || char === "\f";
}

/** Tokenize `html`; raw-text elements arrive as one start token plus their text. */
function tokenize(html: string): { tokens: Token[]; raw: Map<number, string> } {
  const tokens: Token[] = [];
  const raw = new Map<number, string>();
  let index = 0;
  let text = "";
  const flush = () => {
    if (text !== "") tokens.push({ kind: "text", text: decodeEntities(text) });
    text = "";
  };
  while (index < html.length) {
    const char = html[index]!;
    if (char !== "<") {
      text += char;
      index += 1;
      continue;
    }
    if (html.startsWith("<!--", index)) {
      flush();
      const end = html.indexOf("-->", index + 4);
      index = end === -1 ? html.length : end + 3;
      continue;
    }
    if (html[index + 1] === "!" || html[index + 1] === "?") {
      flush();
      const end = html.indexOf(">", index + 2);
      index = end === -1 ? html.length : end + 1;
      continue;
    }
    if (html[index + 1] === "/") {
      if (!isLetter(html[index + 2])) {
        flush();
        const end = html.indexOf(">", index + 2);
        index = end === -1 ? html.length : end + 1;
        continue;
      }
      const tag = readTag(html, index + 2);
      if (tag === null) break;
      flush();
      tokens.push({ kind: "end", name: tag.name });
      index = tag.end;
      continue;
    }
    if (!isLetter(html[index + 1])) {
      text += char;
      index += 1;
      continue;
    }
    const tag = readTag(html, index + 1);
    // A tag cut off by the end of the document is dropped, as a browser drops it.
    if (tag === null) break;
    flush();
    tokens.push({ kind: "start", name: tag.name, attributes: tag.attributes, at: index });
    index = tag.end;
    if (RAW_TEXT.has(tag.name)) {
      if (tag.name === "plaintext") {
        raw.set(tokens.length - 1, html.slice(index));
        index = html.length;
        break;
      }
      const close = new RegExp(`</${tag.name}(?=[\\s/>])`, "i");
      const match = close.exec(html.slice(index));
      const end = match === null ? html.length : index + match.index;
      raw.set(tokens.length - 1, html.slice(index, end));
      index = end;
    }
  }
  flush();
  return { tokens, raw };
}

function readTag(
  html: string,
  start: number,
): { name: string; attributes: Array<[string, string]>; end: number } | null {
  let index = start;
  while (index < html.length && !isSpace(html[index]) && html[index] !== "/" && html[index] !== ">") index += 1;
  const name = html.slice(start, index).toLowerCase();
  const attributes: Array<[string, string]> = [];
  for (;;) {
    while (isSpace(html[index]) || html[index] === "/") index += 1;
    if (index >= html.length) return null;
    if (html[index] === ">") return { name, attributes, end: index + 1 };
    const nameStart = index;
    index += 1;
    while (index < html.length && !isSpace(html[index]) && html[index] !== "/" && html[index] !== ">" && html[index] !== "=") {
      index += 1;
    }
    const attribute = html.slice(nameStart, index).toLowerCase();
    while (isSpace(html[index])) index += 1;
    let value = "";
    if (html[index] === "=") {
      index += 1;
      while (isSpace(html[index])) index += 1;
      const quote = html[index];
      if (quote === '"' || quote === "'") {
        const end = html.indexOf(quote, index + 1);
        if (end === -1) return null;
        value = html.slice(index + 1, end);
        index = end + 1;
      } else {
        const valueStart = index;
        while (index < html.length && !isSpace(html[index]) && html[index] !== ">") index += 1;
        value = html.slice(valueStart, index);
      }
    }
    if (!attributes.some(([existing]) => existing === attribute)) {
      attributes.push([attribute, decodeEntities(value)]);
    }
  }
}

/** Remove what a browser removes from a URL before reading its scheme. */
function urlText(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000- \u007f]+$/g, "").replace(/^[\u0000- \u007f]+/g, "").replace(/[\t\n\r]/g, "");
}

/** A link a page may offer, or null. In-page anchors are prefixed like ids. */
export function safeSiteHref(raw: string): string | null {
  const value = urlText(raw);
  if (value === "" || value.length > 2_000) return null;
  if (value.startsWith("#")) return `#${SITE_ID_PREFIX}${value.slice(1)}`;
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(value);
  if (scheme !== null) {
    return /^(?:https?|mailto|tel)$/i.test(scheme[1]!) ? value : null;
  }
  // `\\host` and `/\host` are read as `//host`; a relative path is never one.
  if (value.includes("\\")) return null;
  return value;
}

function prefixIds(value: string): string {
  return value
    .split(/\s+/)
    .filter((id) => id !== "")
    .map((id) => `${SITE_ID_PREFIX}${id}`)
    .join(" ");
}

function attributeValue(
  element: string,
  name: string,
  value: string,
  options: SiteHtmlOptions,
): string | null {
  const field = fieldAttributeValue(element, name, value);
  if (field !== undefined) return field;
  if (name === "id") return /^[^\s]{1,100}$/.test(value) ? `${SITE_ID_PREFIX}${value}` : null;
  if (ID_REFERENCES.has(name)) return value.trim() === "" ? null : prefixIds(value);
  if (name === "style") return sanitizeStyleAttribute(value, options);
  if (name === "href") return safeSiteHref(value);
  if (name === "src") {
    if (isPictureData(value)) return value;
    if (options.servedPictures === true && SITE_PICTURE_ADDRESS.test(value)) return value;
    const pictureName = urlText(value).replace(/^\.\//, "").replace(/^\//, "");
    if (pictureName === "" || /^[a-z][a-z0-9+.-]*:/i.test(pictureName) || pictureName.startsWith("/") || /[\\"'<>\s]/.test(pictureName)) {
      return null;
    }
    const data = options.image?.(pictureName) ?? null;
    return data !== null && isPictureData(data) ? data : null;
  }
  if (NUMERIC.has(name)) return /^-?\d{1,6}$/.test(value.trim()) ? value.trim() : null;
  const pattern = ENUMERATED[name];
  if (pattern !== undefined) return pattern.test(value.trim()) ? value.trim().toLowerCase() : null;
  if (BOOLEAN.has(name)) return "";
  if (element === "time" && name === "datetime") return value.slice(0, 100);
  return value.slice(0, 1_000);
}

/**
 * A form's and its fields' own attributes, or `undefined` for one this does not
 * decide. `name` is only ever a form block's field name, so it can shadow
 * nothing on the page; `for` names an id, prefixed like `id`.
 */
function fieldAttributeValue(element: string, name: string, value: string): string | null | undefined {
  if (name === SITE_FORM_ATTRIBUTE) return element === "form" && SITE_FORM_LINK.test(value.trim()) ? value.trim() : null;
  if (name === "for") return /^[^\s]{1,100}$/.test(value) ? `${SITE_ID_PREFIX}${value}` : null;
  if (!FORM_FIELDS.has(element)) return undefined;
  if (name === "name") return FIELD_NAME.test(value) ? value : null;
  const pattern = FIELD_ENUMERATED[element]?.[name];
  if (pattern !== undefined) return pattern.test(value.trim()) ? value.trim().toLowerCase() : null;
  if (FIELD_NUMERIC.has(name)) return /^\d{1,6}$/.test(value.trim()) ? value.trim() : null;
  if (name === "min" || name === "max" || name === "step") return /^[0-9.:T-]{1,32}$|^any$/.test(value.trim()) ? value.trim() : null;
  // Only what a sign-up asks for: no card, password or one-time-code autofill on a page drawn where people sign in.
  if (name === "autocomplete") return AUTOCOMPLETE.test(value.trim()) ? value.trim().toLowerCase() : null;
  if (BOOLEAN.has(name)) return "";
  if (name === "value" || name === "placeholder" || name === "label") return value.slice(0, 1_000);
  return undefined;
}

function allowedAttribute(element: string, name: string): boolean {
  if (GLOBAL_ATTRIBUTES.has(name) || ID_REFERENCES.has(name)) return true;
  if (/^aria-[a-z]{1,30}$/.test(name)) return true;
  // `data-ctx-*` is the page's own: where its content and sections go.
  if (/^data-[a-z0-9-]{1,40}$/.test(name) && !name.startsWith("data-ctx")) return true;
  return ELEMENT_ATTRIBUTES[element]?.has(name) ?? false;
}

function writeStart(
  name: string,
  attributes: Array<[string, string]>,
  options: SiteHtmlOptions,
  at = 0,
): string {
  const report = options.removed;
  // A style attribute's own removals are reported where its tag starts.
  const valueOptions: SiteHtmlOptions =
    report === undefined ? options : { ...options, removed: (removal) => report({ ...removal, at }) };
  let out = `<${name}`;
  for (const [attribute, raw] of attributes) {
    if (!allowedAttribute(name, attribute)) {
      report?.({ what: `${attribute} on <${name}>`, why: attributeRefusal(name, attribute), at });
      continue;
    }
    const value = attributeValue(name, attribute, raw, valueOptions);
    if (value === null) {
      if (report !== undefined && attribute !== "style") {
        report({ what: `${attribute}="${raw.slice(0, 120)}" on <${name}>`, why: valueRefusal(attribute, raw), at });
      }
      continue;
    }
    out += value === "" && BOOLEAN.has(attribute) ? ` ${attribute}` : ` ${attribute}="${escapeHtml(value)}"`;
  }
  if (name === "a" && attributes.some(([attribute, value]) => attribute === "target" && ENUMERATED.target!.test(value.trim()))) {
    out += ' rel="noopener noreferrer"';
  }
  return `${out}>`;
}

function attributeRefusal(element: string, attribute: string): string {
  if (/^on/.test(attribute)) return "event handlers never run on a site";
  if (attribute === "srcset") return "a picture has one src, the name of a picture stored in this workspace";
  if (attribute.startsWith("data-ctx")) return "data-ctx-* attributes are Context's own";
  return `not an attribute a site can use on <${element}>`;
}

function valueRefusal(attribute: string, raw: string): string {
  if (attribute === "href") {
    return "a link may be http, https, mailto, tel, an in-page #anchor or a relative address";
  }
  if (attribute === "src") {
    const value = urlText(raw);
    if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith("//")) {
      return "pictures load only from this workspace: attach it with write_note images and use the name it was stored as";
    }
    return `no picture called "${value.replace(/^\.?\//, "")}" is stored in this workspace, under that exact name`;
  }
  if (attribute === "id") return "an id is one word of up to 100 characters";
  return `"${raw.slice(0, 60)}" is not a value ${attribute} takes here`;
}

/** Rebuild `source` from the tokens that survive. */
export function sanitizeSiteHtml(source: string, options: SiteHtmlOptions = {}): SanitizedHtml {
  const styles: string[] = [];
  const fonts: string[] = [];
  const report = options.removed;
  // A picture is not code: one photo repeated by a layout's loop must not
  // count against the limit and empty the page.
  const words = source.length > MAX_HTML ? source.replace(PICTURE_DATA, "") : source;
  const html = source.length > MAX_HTML_WITH_PICTURES ? words : source;
  if (words.length > MAX_HTML) {
    report?.({
      what: "everything",
      why: `site code is at most ${MAX_HTML.toLocaleString("en-US")} characters, and this is ${words.length.toLocaleString("en-US")}`,
      at: 0,
    });
    return { html: "", styles, fonts };
  }
  const { tokens, raw } = tokenize(html);
  const open: string[] = [];
  /** How deep the open Context form is in `open`, or -1 outside one. */
  let formAt = -1;
  let out = "";
  /** Inside a dropped element: its name and nesting, until it closes. */
  let dropping: { name: string; depth: number } | null = null;

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (dropping !== null) {
      if (token.kind === "start" && token.name === dropping.name && !RAW_TEXT.has(token.name)) dropping.depth += 1;
      if (token.kind === "end" && token.name === dropping.name) {
        dropping.depth -= 1;
        if (dropping.depth === 0) dropping = null;
      }
      continue;
    }
    if (token.kind === "text") {
      out += escapeHtml(token.text);
      continue;
    }
    if (token.kind === "start") {
      if (token.name === "style") {
        const text = raw.get(index);
        if (text !== undefined) styles.push(text);
      }
      if (token.name === "link") {
        const rel = token.attributes.find(([name]) => name === "rel")?.[1].trim().toLowerCase();
        const href = token.attributes.find(([name]) => name === "href")?.[1];
        const font = rel === "stylesheet" && href !== undefined ? googleFontsUrl(href) : null;
        if (font === null) {
          report?.({ what: `<link${href === undefined ? "" : ` href="${href.slice(0, 120)}"`}>`, why: LINK_REFUSAL, at: token.at });
        } else if (!fonts.includes(font)) {
          if (fonts.length < 4) fonts.push(font);
          else report?.({ what: `<link href="${font}">`, why: "a site loads at most 4 Google Fonts stylesheets", at: token.at });
        }
        continue;
      }
      const inForm = formAt !== -1;
      if (token.name === "form") {
        const link = token.attributes.find(([name]) => name === SITE_FORM_ATTRIBUTE)?.[1].trim() ?? "";
        if (inForm || !SITE_FORM_LINK.test(link)) {
          report?.({ what: "<form>", why: inForm ? "a form cannot hold another form" : FORM_REFUSAL, at: token.at });
          continue;
        }
        if (open.length >= MAX_DEPTH) {
          report?.({ what: "<form>", why: `elements nest at most ${MAX_DEPTH} deep`, at: token.at });
          continue;
        }
        // `method="dialog"`: a submit the page's script does not take over goes nowhere, never to a URL with the answers in it.
        out += writeStart("form", token.attributes, options, token.at).replace(/^<form/, '<form method="dialog"');
        formAt = open.length;
        open.push("form");
        continue;
      }
      if (FORM_FIELDS.has(token.name) && !inForm) {
        if (FIELDS_DROPPED_WITH_CONTENT.has(token.name)) {
          report?.({ what: `<${token.name}> and everything inside it`, why: FIELD_REFUSAL, at: token.at });
          if (token.name === "select") dropping = { name: token.name, depth: 1 };
          else if (tokens[index + 1]?.kind === "end") index += 1;
          continue;
        }
        report?.({ what: `<${token.name}>`, why: FIELD_REFUSAL, at: token.at });
        continue;
      }
      if (token.name === "textarea") {
        if (open.length >= MAX_DEPTH) continue;
        // Its content is text the browser reads with entities decoded, so it is written back escaped, once.
        out += `${writeStart("textarea", token.attributes, options, token.at)}${escapeHtml(raw.get(index) === undefined ? "" : decodeEntities(raw.get(index)!))}</textarea>`;
        if (tokens[index + 1]?.kind === "end" && (tokens[index + 1] as { name: string }).name === "textarea") index += 1;
        continue;
      }
      if (FORM_FIELDS.has(token.name)) {
        if (open.length >= MAX_DEPTH) {
          report?.({ what: `<${token.name}>`, why: `elements nest at most ${MAX_DEPTH} deep`, at: token.at });
          continue;
        }
        out += writeStart(token.name, token.attributes, options, token.at);
        if (!VOID.has(token.name)) open.push(token.name);
        continue;
      }
      if (DROPPED_WITH_CONTENT.has(token.name)) {
        const given = (wanted: string) =>
          token.name === "iframe" ? token.attributes.find(([name]) => name === wanted)?.[1] : undefined;
        const player = sitePlayer(given("src") ?? "", given("height"), given("width"), given("style"));
        if (player !== null) {
          out += sitePlayerHtml(player);
          if (tokens[index + 1]?.kind !== "end") {
            report?.({ what: "everything after the player", why: "its <iframe> is never closed: end it with </iframe>", at: token.at });
          }
        } else if (token.name !== "style") {
          report?.({ what: `<${token.name}> and everything inside it`, why: droppedElementRefusal(token.name), at: token.at });
        }
        // A raw-text element's content was never tokenized; its end tag follows.
        dropping = { name: token.name, depth: 1 };
        continue;
      }
      if (!ELEMENTS.has(token.name)) {
        report?.({ what: `<${token.name}>`, why: "not an element a site can use; the text inside it is kept", at: token.at });
        continue;
      }
      if (open.length >= MAX_DEPTH) {
        report?.({ what: `<${token.name}>`, why: `elements nest at most ${MAX_DEPTH} deep`, at: token.at });
        continue;
      }
      out += writeStart(token.name, token.attributes, options, token.at);
      if (!VOID.has(token.name)) open.push(token.name);
      continue;
    }
    if (VOID.has(token.name) || !open.includes(token.name)) continue;
    while (open.length > 0) {
      const name = open.pop()!;
      out += `</${name}>`;
      if (open.length === formAt) formAt = -1;
      if (name === token.name) break;
    }
  }
  while (open.length > 0) out += `</${open.pop()!}>`;
  return { html: out, styles, fonts };
}

const FORM_REFUSAL =
  'a site draws a form only as a Context form: <form data-context-form="@handle/link">, naming the form\'s collect link; the text inside is kept';
const FIELD_REFUSAL = 'a field is drawn only inside <form data-context-form="…">';

const LINK_REFUSAL = "a site links only Google Fonts stylesheets; put other CSS in a stylesheet note or a <style> element";

function droppedElementRefusal(name: string): string {
  if (name === "script" || name === "noscript") return "scripts never run on a site";
  if (name === "svg" || name === "math") return "inline SVG and MathML can run code; attach the picture as a PNG, JPEG, GIF or WebP instead";
  if (name === "template") return "a <template> is never drawn, so nothing inside it shows";
  if (name === "iframe") return "a site embeds only a public https address, in <iframe src=\"https://…\"></iframe>: copy the service's own embed code. Its own pages, a local address or a port can't be embedded";
  if (name === "frame" || name === "frameset" || name === "object" || name === "embed" || name === "applet") {
    return "a site cannot embed another page or plugin";
  }
  if (name === "audio" || name === "video" || name === "canvas") return "sites do not play media or draw on a canvas yet";
  return "this element is removed with its content";
}
