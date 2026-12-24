/**
 * The markup of a still preview, with everything that can reach an address
 * taken out of it.
 *
 * The frame's `sandbox` stops code and its CSP stops a fetch, and neither stops
 * everything a page can do towards another host while it is only being drawn: a
 * nested frame or a `<link>` hint can open a connection the policy never sees.
 * So a still preview keeps the elements that draw and loses the rest.
 *
 * **A list of what stays, not of what goes.** An element this file has never
 * heard of is replaced by its own contents, so a new way to load something is
 * out until somebody adds it here.
 *
 * **Parsed by the browser, never by a pattern,** and read back until a second
 * reading takes nothing more out: markup can mean one thing the first time it is
 * parsed and another when what was written back is parsed again. Markup that
 * never settles is not drawn.
 *
 * **Read through the prototypes (`own`), never off the element.** A form's field
 * hides the form's property of the same name, and a named element does it to the
 * document, so `form.attributes` can be an input the page chose. Whatever still
 * goes wrong leaves this one preview blank: it is called while the editor draws,
 * where a throw would take the whole note with it.
 */

const HTML = "http://www.w3.org/1999/xhtml";
const SVG = "http://www.w3.org/2000/svg";
const MATH = "http://www.w3.org/1998/Math/MathML";

const words = (list: string): ReadonlySet<string> => new Set(list.trim().split(/\s+/));

/** HTML that draws. A custom element (a name with a hyphen) stays too: with no script it is a plain box. */
const HTML_KEPT = words(`
  html head body style
  address article aside blockquote center dd details dialog div dl dt fieldset figcaption figure footer form
  h1 h2 h3 h4 h5 h6 header hgroup hr legend li main menu nav ol p pre search section summary ul
  a abbr acronym b bdi bdo big br cite code data del dfn em font i ins kbd label mark nobr q rp rt ruby
  s samp small span strike strong sub sup time tt u var wbr
  button datalist input meter optgroup option output progress select textarea
  caption col colgroup table tbody td tfoot th thead tr
  canvas img map area marquee picture
`);

const SVG_KEPT = words(`
  svg g defs symbol use desc style switch animate animateMotion animateTransform mpath
  path rect circle ellipse line polyline polygon text tspan textPath image foreignObject
  linearGradient radialGradient stop pattern clipPath mask marker filter
  feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting feDisplacementMap
  feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur feMerge feMergeNode
  feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTile feTurbulence
`);

/** The maths a browser lays out; `annotation` and `annotation-xml` are another copy of it, or another document. */
const MATH_KEPT = words(`
  math mrow mi mn mo ms mspace mtext mfrac msqrt mroot mstyle merror mpadded mphantom
  msub msup msubsup munder mover munderover mmultiscripts mprescripts mtable mtr mtd semantics
`);

/** Dropped with what is in them, which is a script, a file or another document and never the page's own words. */
const WITH_CONTENTS = words(`
  script template iframe frame frameset noframes object embed applet portal fencedframe noembed
  link meta base title audio video track source param annotation annotation-xml
`);

/** Attributes that name one address, kept only where it is inside the page or carries its own bytes. */
const ONE_ADDRESS = words("href xlink:href src usemap");
const INSIDE = /^\s*(?:#|data:)/i;
/** Attributes that name addresses and draw nothing a still page needs. */
const ADDRESSES = words("srcset imagesrcset poster data action formaction ping background longdesc cite manifest codebase archive classid profile");

/** What the browser itself says `name` is on `node`, whatever the page has called its elements. */
function own<T extends Node, K extends keyof T & string>(proto: T, node: T, name: K): T[K] {
  return Reflect.get(proto, name, node) as T[K];
}

const localName = (element: Element): string => own(Element.prototype, element, "localName");

function kept(element: Element): boolean {
  const name = localName(element);
  const space = own(Element.prototype, element, "namespaceURI");
  if (space === HTML) return HTML_KEPT.has(name) || name.includes("-");
  if (space === MATH) return MATH_KEPT.has(name);
  // An animation may move a shape; one that names an address could put back what `strip` took off.
  return space === SVG && SVG_KEPT.has(name) && !ONE_ADDRESS.has((Element.prototype.getAttribute.call(element, "attributeName") ?? "").trim().toLowerCase());
}

function clean(root: Element): void {
  // Taken as a list first: the tree changes under the walk, and an unwrapped element's children are in the list already.
  for (const element of [...root.querySelectorAll("*")]) {
    if (WITH_CONTENTS.has(localName(element).toLowerCase())) Element.prototype.remove.call(element);
    else if (!kept(element)) Element.prototype.replaceWith.call(element, ...own(Node.prototype, element, "childNodes"));
    else strip(element);
  }
  strip(root);
}

function strip(element: Element): void {
  // A link to elsewhere points nowhere, not at nothing: without an address it is no longer drawn as a link.
  const link = localName(element) === "a" && own(Element.prototype, element, "namespaceURI") === HTML;
  for (const { name, value } of [...own(Element.prototype, element, "attributes")]) {
    const plain = name.toLowerCase();
    if (plain.startsWith("on") || ADDRESSES.has(plain) || (ONE_ADDRESS.has(plain) && !INSIDE.test(value))) {
      if (link && plain === "href") Element.prototype.setAttribute.call(element, name, "#");
      else Element.prototype.removeAttribute.call(element, name);
    }
  }
}

/** One reading: the whole document, as the frame will parse it, cleaned and written back. */
function reading(html: string): string {
  const page = new DOMParser().parseFromString(`<!doctype html>${html}`, "text/html");
  const root = own(Document.prototype, page, "documentElement");
  clean(root);
  return root.outerHTML;
}

const READINGS = 6;

/** `html` as a still preview may draw it, or nothing where it never settles, can't be read, or there is no parser to read it with. */
export function stillMarkup(html: string): string {
  if (typeof DOMParser === "undefined") return "";
  try {
    return settled(html);
  } catch {
    return "";
  }
}

function settled(html: string): string {
  let last = reading(html);
  for (let turn = 1; turn < READINGS; turn += 1) {
    const next = reading(last);
    if (next === last) return last;
    last = next;
  }
  return "";
}
