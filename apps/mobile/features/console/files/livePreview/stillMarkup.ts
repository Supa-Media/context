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
 */

const HTML = "http://www.w3.org/1999/xhtml";
const SVG = "http://www.w3.org/2000/svg";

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

/** Dropped with what is in them, which is a script, a file or another document and never the page's own words. */
const WITH_CONTENTS = words(`
  script template iframe frame frameset noframes object embed applet portal fencedframe noembed
  link meta base title audio video track source param
`);

/** Attributes that name one address, kept only where it is inside the page or carries its own bytes. */
const ONE_ADDRESS = words("href xlink:href src usemap");
const INSIDE = /^\s*(?:#|data:)/i;
/** Attributes that name addresses and draw nothing a still page needs. */
const ADDRESSES = words("srcset imagesrcset poster data action formaction ping background longdesc cite manifest codebase archive classid profile");

function kept(element: Element): boolean {
  if (element.namespaceURI === HTML) return HTML_KEPT.has(element.localName) || element.localName.includes("-");
  // An animation may move a shape; one that names an address could put back what `strip` took off.
  return element.namespaceURI === SVG && SVG_KEPT.has(element.localName) && !ONE_ADDRESS.has((element.getAttribute("attributeName") ?? "").trim().toLowerCase());
}

function clean(root: Element): void {
  // Taken as a list first: the tree changes under the walk, and an unwrapped element's children are in the list already.
  for (const element of [...root.querySelectorAll("*")]) {
    if (WITH_CONTENTS.has(element.localName.toLowerCase())) element.remove();
    else if (!kept(element)) element.replaceWith(...element.childNodes);
    else strip(element);
  }
  strip(root);
}

function strip(element: Element): void {
  for (const { name, value } of [...element.attributes]) {
    const plain = name.toLowerCase();
    if (plain.startsWith("on") || ADDRESSES.has(plain) || (ONE_ADDRESS.has(plain) && !INSIDE.test(value))) element.removeAttribute(name);
  }
}

/** One reading: the whole document, as the frame will parse it, cleaned and written back. */
function reading(html: string): string {
  const parsed = new DOMParser().parseFromString(`<!doctype html>${html}`, "text/html").documentElement;
  clean(parsed);
  return parsed.outerHTML;
}

const READINGS = 6;

/** `html` as a still preview may draw it, or nothing where it never settles or there is no parser to read it with. */
export function stillMarkup(html: string): string {
  if (typeof DOMParser === "undefined") return "";
  let last = reading(html);
  for (let turn = 1; turn < READINGS; turn += 1) {
    const next = reading(last);
    if (next === last) return last;
    last = next;
  }
  return "";
}
