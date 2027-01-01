/**
 * Photograph one published website page at phone, tablet and desktop widths,
 * and measure what a picture alone cannot show: horizontal overflow, whether
 * the bottom of the page can be scrolled to, boxes that clip their content,
 * pictures that did not load, and errors the page threw.
 *
 * Kept apart from `./index.ts` so the entry module exports only its handler
 * (workerd refuses an entry module with any other export), and so the tests
 * can drive it with a fake browser: there is no Browser Rendering in node.
 */

/** The three widths an agent asks for, by name, and the viewport each opens with. */
export const SIZES = {
  phone: { width: 390, height: 844 },
  tablet: { width: 820, height: 1180 },
  desktop: { width: 1280, height: 800 },
} as const;

export type SizeName = keyof typeof SIZES;

/** The tallest picture taken; a longer page is cut here and says so. */
export const MAX_SHOT_HEIGHT = 5_000;
/** The picture of one section: a few screens from its heading down, so what it shows is still readable. */
export const SECTION_SHOT_HEIGHT = 2_000;
export const MAX_SECTION_CHARS = 200;
/** The most parts of one page photographed in one request, and the largest page handed over as HTML. */
export const MAX_SECTIONS = 3;
export const MAX_HTML_CHARS = 16_000_000;
/**
 * How long a page may keep loading before it is photographed as it stands. Tex stops waiting for a call after 20
 * seconds: on 2026-12-31 three widths loaded one after another took 19 to 39, and it asked again and again.
 */
export const LOAD_TIMEOUT_MS = 10_000;
/** How long a page that has loaded may take to draw something, and one that ran out of time to load. */
const DRAWN_TIMEOUT_MS = 8_000;
const SLOW_DRAWN_TIMEOUT_MS = 1_000;
/** A site draws into `.ctx-site`; the default look into the app's own page. */
const DRAWN = ".ctx-site, main, h1";

export interface ShootRequest {
  url: string;
  sizes: SizeName[];
  /** A heading, or other words on the page: the picture starts there, not at the top. */
  section?: string;
  /**
   * The page itself, for one that is saved and not published: drawn at `url` in place of what is served there, so
   * nobody else can open it (`apps/convex/functions/lib/websites/siteDraftPicture.ts`).
   */
  html?: string;
  /** Parts to photograph one by one, "" for the top; a heading the page does not show is answered with its top. */
  sections?: string[];
}

export interface Measurements {
  /** How far the widest thing reaches past the right edge, in CSS pixels. */
  overflowX: number;
  /** The elements reaching furthest past it: `tag.class` and by how much. */
  wide: Array<{ element: string; by: number }>;
  /** Can the last pixel of the page be scrolled into view? */
  bottomReachable: boolean;
  scrollHeight: number;
  viewportHeight: number;
  /** Boxes that hide content taller than themselves. */
  clipped: Array<{ element: string; hidden: number }>;
  /** Pictures that did not load, by alt text. */
  brokenImages: string[];
  /** The page's outline: h1–h3 in order. */
  headings: string[];
  /** Characters of visible text, so an empty page is plain. */
  textLength: number;
}

export interface Shot {
  size: SizeName;
  /** Which of `sections` this is, when they were asked for; "" for the top. */
  section?: string;
  /** The page does not show that heading, so this is its top instead. */
  missed?: true;
  width: number;
  height: number;
  truncated: boolean;
  /** How much of the page is below the picture, in CSS pixels. */
  below: number;
  /** JPEG, base64. */
  jpeg: string;
  measurements: Measurements;
  errors: string[];
}

export interface ShootResult {
  /** Set when the pictures are of the page handed over, never of what the address serves. */
  drawn?: true;
  shots: Shot[];
  failures: Array<{ size: SizeName; section?: string; reason: string }>;
}

/** What `./index.ts` hands us: the parts of puppeteer this file uses. */
export interface PageLike {
  setViewport(viewport: { width: number; height: number; deviceScaleFactor?: number; isMobile?: boolean; hasTouch?: boolean }): Promise<void>;
  goto(url: string, options: { waitUntil: "networkidle0" | "networkidle2" | "load"; timeout: number }): Promise<unknown>;
  waitForSelector(selector: string, options: { timeout: number }): Promise<unknown>;
  evaluate<T>(source: string): Promise<T>;
  screenshot(options: { type: "jpeg"; quality: number; encoding: "base64"; fullPage: boolean }): Promise<string | Uint8Array>;
  on(event: "pageerror" | "console" | "request", handler: (value: unknown) => void): unknown;
  close(): Promise<void>;
  setRequestInterception?(on: boolean): Promise<void>;
  /** Shows this page's tab: a hidden one eases nothing in. */
  bringToFront?(): Promise<void>;
  /** Every frame in the page, the top one included, as Puppeteer lists them (`./read.ts` reads their words). */
  frames?(): FrameLike[];
  mainFrame?(): FrameLike;
}

/** One request a page makes, held until it is answered or let go (Puppeteer's `HTTPRequest`). */
export interface RequestLike {
  isNavigationRequest(): boolean;
  frame(): unknown;
  respond(answer: { status: number; contentType: string; body: string }): Promise<unknown>;
  continue(): Promise<unknown>;
  abort(): Promise<unknown>;
}

/** One document in a page: where it was loaded from, and a script run inside it. */
export interface FrameLike {
  url(): string;
  evaluate<T>(source: string): Promise<T>;
}

export interface BrowserLike {
  newPage(): Promise<PageLike>;
  close(): Promise<void>;
}

/**
 * An https address on a public host, normalized, or null. Shared by every
 * route here: no credentials, no port, no bare IP, no local or internal name.
 */
export function publicHttpsUrl(url: unknown): string | null {
  if (typeof url !== "string" || url.length > 2_000) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  // A trailing dot is the same name to a resolver — `localhost.` resolves
  // exactly where `localhost` does — so it comes off before the rules below
  // rather than after. Left on, that one character walks a local name past
  // every test here at once: `host === "localhost"` stops matching, `.local`,
  // `.internal` and `.localhost` stop being suffixes, and the dot itself
  // satisfies the `includes(".")` that otherwise refuses a single-label host.
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (
    parsed.protocol !== "https:" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.port !== "" ||
    !host.includes(".") ||
    /^[\d.]+$/.test(host) ||
    host.startsWith("[") ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".internal") ||
    host.endsWith(".local")
  ) {
    return null;
  }
  return parsed.toString();
}

/**
 * The address must be an https page on a public host. The gateway only ever
 * sends the site's own address, built by the control plane, and nothing else
 * can reach this Worker; this is the second lock, so a mistake upstream can
 * never point a browser at a private network.
 */
export function parseShootRequest(body: unknown): ShootRequest | null {
  if (!body || typeof body !== "object") return null;
  const { url, sizes, section, sections, html } = body as Record<"url" | "sizes" | "section" | "sections" | "html", unknown>;
  if (section !== undefined && (typeof section !== "string" || section.trim() === "" || section.length > MAX_SECTION_CHARS)) return null;
  if (html !== undefined && (typeof html !== "string" || html === "" || html.length > MAX_HTML_CHARS)) return null;
  if (
    sections !== undefined &&
    (!Array.isArray(sections) ||
      sections.length === 0 ||
      sections.length > MAX_SECTIONS ||
      !sections.every((one) => typeof one === "string" && one.length <= MAX_SECTION_CHARS))
  ) {
    return null;
  }
  const parsed = publicHttpsUrl(url);
  if (parsed === null) return null;
  const wanted = Array.isArray(sizes) ? sizes : Object.keys(SIZES);
  const valid = [...new Set(wanted)].filter((size): size is SizeName => typeof size === "string" && size in SIZES);
  if (valid.length === 0) return null;
  return {
    url: parsed,
    sizes: valid,
    ...(typeof section === "string" ? { section: section.trim() } : {}),
    ...(typeof html === "string" ? { html } : {}),
    ...(Array.isArray(sections) ? { sections: sections as string[] } : {}),
  };
}

/**
 * Run in the page as a string, never a function: Wrangler's bundler adds
 * `__name()` calls to named functions, and a function serialized into the
 * page would call a helper that only exists in the Worker.
 */
export const MEASURE_SOURCE = `(() => {
  const vw = window.innerWidth;
  const describe = (el) => {
    const cls = typeof el.className === "string" ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2).join(".") : "";
    return el.tagName.toLowerCase() + (cls ? "." + cls : "");
  };
  const root = document.querySelector(".ctx-site") || document.body;
  const scroller = document.querySelector('[data-testid="site-scroll"]') || document.scrollingElement || document.documentElement;
  const scrollHeight = scroller.scrollHeight;
  const viewportHeight = scroller.clientHeight;
  scroller.scrollTop = scrollHeight;
  const bottomReachable = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
  scroller.scrollTop = 0;
  const wide = [];
  let overflowX = Math.max(0, document.documentElement.scrollWidth - vw, root.scrollWidth - root.clientWidth);
  const clipped = [];
  for (const el of root.querySelectorAll("*")) {
    const box = el.getBoundingClientRect();
    if (box.width > 0 && box.right > vw + 1) {
      const by = Math.round(box.right - vw);
      overflowX = Math.max(overflowX, by);
      wide.push({ element: describe(el), by });
    }
    if (el === scroller || el.contains(scroller)) continue;
    const style = getComputedStyle(el);
    if ((style.overflowY === "hidden" || style.overflowY === "clip") && el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 4) {
      clipped.push({ element: describe(el), hidden: el.scrollHeight - el.clientHeight });
    }
  }
  wide.sort((a, b) => b.by - a.by);
  clipped.sort((a, b) => b.hidden - a.hidden);
  const brokenImages = [...root.querySelectorAll("img")]
    .filter((img) => img.complete && img.naturalWidth === 0)
    .map((img) => img.getAttribute("alt") || "(no alt text)");
  const headings = [...root.querySelectorAll("h1, h2, h3")]
    .slice(0, 20)
    .map((h) => h.tagName.toLowerCase() + " " + (h.textContent || "").trim().slice(0, 80));
  return {
    overflowX: Math.round(overflowX),
    wide: wide.slice(0, 5),
    bottomReachable,
    scrollHeight,
    viewportHeight,
    clipped: clipped.slice(0, 5),
    brokenImages: brokenImages.slice(0, 10),
    headings,
    textLength: (root.innerText || "").trim().length,
  };
})()`;

/**
 * How many pixels of the page are still out of sight below the screen: the
 * document's own overflow, or the tallest scroll box that fills most of the
 * screen (a designed site scrolls in its own box; the app's pages scroll in
 * theirs). The full-length picture grows the screen by this much rather than
 * restyling the page: the app lays itself out to the screen's height, so
 * forcing its boxes open collapses it to nothing.
 */
export const HIDDEN_HEIGHT_SOURCE = `(() => {
  const screen = window.innerHeight;
  let hidden = document.documentElement.scrollHeight - screen;
  for (const el of document.querySelectorAll("body *")) {
    if (el.clientHeight < screen / 2) continue;
    const overflowY = getComputedStyle(el).overflowY;
    if (overflowY !== "auto" && overflowY !== "scroll") continue;
    hidden = Math.max(hidden, el.scrollHeight - el.clientHeight);
  }
  return Math.max(0, Math.round(hidden));
})()`;

/** Lets the page finish easing in, and lay itself out again after the screen grows. */
const SETTLE_SOURCE = "new Promise((resolve) => setTimeout(resolve, 600))";

/**
 * Scrolls to the first heading holding these words, else the innermost element or picture that does, waits for the
 * pictures then on screen (a lazy one loads only once it is near; a second and a half at most, for each width), and answers how much of the page is still below.
 * -1 when nothing on the page says them.
 */
export const sectionSource = (section: string) => `(async () => {
  const plain = (text) => (text || "").replace(/\\s+/g, " ").trim().toLowerCase();
  const wanted = plain(${JSON.stringify(section)});
  const root = document.querySelector(".ctx-site") || document.body;
  const says = (el) => plain(el.tagName === "IMG" ? el.getAttribute("alt") : el.textContent).includes(wanted);
  const shown = (el) => el.getClientRects().length > 0 && !["SCRIPT", "STYLE"].includes(el.tagName);
  let found = [...root.querySelectorAll("h1, h2, h3, h4, h5, h6")].find((el) => shown(el) && says(el));
  if (!found) {
    const all = [...root.querySelectorAll("*")].filter((el) => shown(el) && says(el));
    const inner = all.filter((el) => !all.some((other) => other !== el && el.contains(other)));
    // A menu says the same words as the part it leads to.
    found = inner.find((el) => !el.closest('nav, header, a[href*="#"]')) || inner[0];
  }
  if (!found) return -1;
  found.style.scrollMarginTop = "80px";
  const go = () => found.scrollIntoView({ block: "start", behavior: "instant" });
  go();
  const near = () => [...root.querySelectorAll("img")].filter((img) => {
    const box = img.getBoundingClientRect();
    // One to the side in a row that swipes never starts loading, so it is not waited for.
    return box.bottom > 0 && box.top < window.innerHeight && box.right > 0 && box.left < window.innerWidth && !img.complete;
  });
  for (let tries = 0; tries < 7 && (tries < 3 || near().length > 0); tries += 1) await new Promise((resolve) => setTimeout(resolve, 200));
  go();
  const boxes = [document.scrollingElement || document.documentElement];
  for (let el = found.parentElement; el; el = el.parentElement) if (["auto", "scroll"].includes(getComputedStyle(el).overflowY)) boxes.push(el);
  return Math.max(0, ...boxes.map((el) => Math.round(el.scrollHeight - el.clientHeight - el.scrollTop)));
})()`;

function base64(data: string | Uint8Array): string {
  if (typeof data === "string") return data;
  let binary = "";
  for (let offset = 0; offset < data.length; offset += 0x8000) {
    binary += String.fromCharCode(...data.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function errorText(value: unknown): string {
  const text = value instanceof Error ? value.message : String(value);
  return text.slice(0, 300);
}

interface Opened {
  page: PageLike;
  errors: string[];
}

const viewportOf = (size: SizeName, height: number = SIZES[size].height) => ({
  width: SIZES[size].width,
  height,
  deviceScaleFactor: 1,
  isMobile: size === "phone",
  hasTouch: size !== "desktop",
});

/**
 * Draws `html` at the page's own address instead of asking for what is served there. The page is the first thing the
 * tab opens; what it loads goes out as usual, and the tab can go nowhere else.
 */
async function drawInstead(page: PageLike, html: string): Promise<void> {
  if (page.setRequestInterception === undefined) throw new Error("this browser cannot draw a page that is not published");
  let drawn = false;
  page.on("request", (value) => {
    const request = value as RequestLike;
    const top = request.isNavigationRequest() && request.frame() === page.mainFrame?.();
    const answer = !top ? request.continue() : drawn ? request.abort() : request.respond({ status: 200, contentType: "text/html; charset=utf-8", body: html });
    if (top) drawn = true;
    answer.catch(() => undefined);
  });
  await page.setRequestInterception(true);
}

/** The page loaded at one width. One that never falls quiet, a slow picture or a player, is used once it has drawn. */
async function open(browser: BrowserLike, url: string, size: SizeName, html?: string): Promise<Opened> {
  const page = await browser.newPage();
  const errors: string[] = [];
  try {
    page.on("pageerror", (error) => {
      if (errors.length < 5) errors.push(errorText(error));
    });
    page.on("console", (message) => {
      const entry = message as { type?: () => string; text?: () => string };
      if (entry.type?.() === "error" && errors.length < 5) errors.push(`console: ${errorText(entry.text?.())}`);
    });
    await page.setViewport(viewportOf(size));
    if (html !== undefined) await drawInstead(page, html);
    const slow = await page.goto(url, { waitUntil: "networkidle0", timeout: LOAD_TIMEOUT_MS }).then(
      () => null,
      (error: unknown) => {
        if (/timeout/i.test(errorText(error))) return error;
        throw error;
      },
    );
    const drawn = await page.waitForSelector(DRAWN, { timeout: slow === null ? DRAWN_TIMEOUT_MS : SLOW_DRAWN_TIMEOUT_MS }).then(
      () => true,
      () => false,
    );
    if (slow !== null && !drawn) throw slow;
    if (slow !== null) errors.push(`still loading after ${LOAD_TIMEOUT_MS / 1000} seconds, so shown as it stood then`);
    return { page, errors };
  } catch (error) {
    await page.close().catch(() => undefined);
    throw error;
  }
}

async function photographPage({ page, errors }: Opened, size: SizeName, section?: string, orTop = false): Promise<Shot> {
  const viewport = SIZES[size];
  try {
    await page.bringToFront?.();
    // Pages ease in (`Reveal`); let them finish before anything is measured.
    await page.evaluate(SETTLE_SOURCE);
    const measurements = await page.evaluate<Measurements>(MEASURE_SOURCE);
    // Grow the screen until nothing is hidden below it, or the cap: a page
    // that lays out to the screen's height may reveal more as it grows.
    let height: number = viewport.height;
    let below = 0;
    let missed = false;
    if (section !== undefined) {
      height = SECTION_SHOT_HEIGHT;
      await page.setViewport(viewportOf(size, height));
      await page.evaluate(SETTLE_SOURCE);
      below = await page.evaluate<number>(sectionSource(section));
      missed = below < 0 && orTop;
      if (missed) below = Math.max(0, measurements.scrollHeight - height);
      else if (below < 0) throw new Error(`nothing on the page says "${section}". Its headings: ${measurements.headings.join(" · ") || "none"}`);
    }
    for (let round = 0; section === undefined && round < 3; round += 1) {
      const hidden = await page.evaluate<number>(HIDDEN_HEIGHT_SOURCE);
      if (hidden <= 0) break;
      if (height >= MAX_SHOT_HEIGHT) {
        below = hidden;
        break;
      }
      height = Math.min(height + hidden, MAX_SHOT_HEIGHT);
      await page.setViewport(viewportOf(size, height));
      await page.evaluate(SETTLE_SOURCE);
    }
    const jpeg = base64(await page.screenshot({ type: "jpeg", quality: 60, encoding: "base64", fullPage: false }));
    return { size, width: viewport.width, height, truncated: below > 0, below, jpeg, measurements, errors, ...(missed ? { missed: true as const } : {}) };
  } finally {
    await page.close().catch(() => undefined);
  }
}

/**
 * Every requested width in one browser: loaded together, which is most of the time, then measured and photographed one
 * at a time with its own tab in front. A width that fails says why.
 */
export async function shoot(browser: BrowserLike, request: ShootRequest): Promise<ShootResult> {
  const shots: Shot[] = [];
  const failures: ShootResult["failures"] = [];
  try {
    const wanted = request.sizes.flatMap((size): Array<{ size: SizeName; part: { section?: string } }> =>
      request.sections === undefined ? [{ size, part: {} }] : request.sections.map((section) => ({ size, part: { section } })),
    );
    const opened = await Promise.allSettled(wanted.map(({ size }) => open(browser, request.url, size, request.html)));
    for (const [index, { size, part }] of wanted.entries()) {
      const one = opened[index]!;
      try {
        if (one.status === "rejected") throw one.reason;
        const section = part.section ?? request.section;
        const shot = await photographPage(one.value, size, section === "" ? undefined : section, part.section !== undefined);
        shots.push({ ...shot, ...part });
      } catch (error) {
        failures.push({ size, ...part, reason: errorText(error) });
      }
    }
  } finally {
    await browser.close().catch(() => undefined);
  }
  return { shots, failures, ...(request.html === undefined ? {} : { drawn: true as const }) };
}
