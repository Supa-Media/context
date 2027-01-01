/**
 * Any other service's embed on a site: an https `<iframe>`, drawn in a frame of ours
 * (`docs/decisions/websites/embeds.md`).
 *
 * Spotify and Instagram are written out from an id. Here the address is the
 * author's, so the page never frames it. It frames `EMBED_FRAME`, a page of
 * ours on the sites domain, which frames the address (`infra/router/src/embedFrame.ts`).
 * So the signed-in app's own policy still names no outside host, and the
 * embed's parent is never the app.
 *
 * Plain string work and no `URL`: the phone app reads notes with this too.
 */

/** On a label nobody can claim (`reservedNames.generated.ts`), under the path every policy of ours already allows. */
export const EMBED_FRAME = "https://page.ctxlc.site/_page/embed?src=";

/** https, one public name, no port, no sign-in, and nothing that could end an attribute. */
const ADDRESS = /^https:\/\/((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){1,8}[a-z][a-z0-9-]{0,61}[a-z0-9])((?:[/?#][A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%|]*)?)$/;
const MAX_ADDRESS = 2_000;
/** Our own hosts, which a page may not show inside itself, and names that are nobody's on the internet. */
const NOT_EMBEDDED = /(?:^|\.)(?:context\.lc|ctxlc\.site|tex\.lc|localhost|local|internal|test|invalid|example|onion|arpa)$/;
/**
 * Services whose embed is drawn at once. Any other address first shows a button
 * naming it (`infra/router/src/embedFrame.ts`): the visitor sees context.lc in
 * the address bar, and a page's own CSS could crop a line that only said whose it is.
 * None of these can be made to look like a page of ours, which is why `fast.wistia.net`
 * is not one: its address can name a script of the author's own. The desktop app lets
 * the same ones through (`FRAME_EMBEDS` in `desktop-tauri/crates/bridge/src/origin.rs`).
 */
const KNOWN = [
  /^www\.youtube(?:-nocookie)?\.com\/embed\//, /^player\.vimeo\.com\//, /^www\.tiktok\.com\/embed\//, /^platform\.twitter\.com\/embed\//,
  /^w\.soundcloud\.com\/player/, /^embed\.(?:music|podcasts)\.apple\.com\//, /^bandcamp\.com\/EmbeddedPlayer\//, /^player\.twitch\.tv\//,
  /^www\.loom\.com\/embed\//, /^fast\.wistia\.com\/embed\//, /^www\.dailymotion\.com\/embed\//, /^streamable\.com\/[eo]\//,
  /^www\.google\.com\/maps[/?]/, /^maps\.google\.com\/maps\?/, /^www\.openstreetmap\.org\/export\/embed\.html/,
  /^docs\.google\.com\/forms\//, /^calendar\.google\.com\/calendar\//,
  /^calendly\.com\//, /^www\.facebook\.com\/plugins\//,
];

const MIN_SIDE = 80;
const MAX_SIDE = 2_000;
const DEFAULT_HEIGHT = 480;

export interface SiteEmbed {
  src: string;
  /** In pixels, or null where the code said none or a share of the page. */
  width: number | null;
  height: number | null;
  /** The author's own box gives it its shape: it fills that box. */
  fills?: true;
}

/** An embed's address as it may be framed, or null. Used on both sides of the frame. */
export function embedAddress(raw: string): string | null {
  const typed = raw.trim().replace(/^(?:http:)?\/\//i, "https://");
  if (typed.length > MAX_ADDRESS) return null;
  const host = /^https:\/\/[^/?#]*/i.exec(typed)?.[0];
  if (host === undefined) return null;
  const src = host.toLowerCase() + typed.slice(host.length);
  const match = ADDRESS.exec(src);
  // `/maps/../url` is another page by the time a browser asks for it.
  const path = match?.[2]!.replace(/[?#].*$/, "").replace(/%2e/gi, ".");
  return match === null || NOT_EMBEDDED.test(match[1]!) || /\/\.{1,2}(?:\/|$)/.test(path!) ? null : src;
}

/** `www.youtube.com/embed/x` is `youtube.com` to a reader. */
export function embedHost(src: string): string {
  return ADDRESS.exec(src)![1]!.replace(/^www\./, "");
}

export const embedIsKnown = (src: string): boolean => KNOWN.some((service) => service.test(src.slice("https://".length)));

function side(value: string | undefined): number | null {
  const given = /^\s*([0-9]{1,6})(?:px)?\s*$/.exec(value ?? "");
  return given === null ? null : Math.min(MAX_SIDE, Math.max(MIN_SIDE, Number(given[1])));
}

/** The embed an `<iframe>` names, or null for an address a page may not show. */
export function siteEmbed(src: string, width?: string, height?: string, style?: string): SiteEmbed | null {
  // A page is cleaned more than once, and the second time the frame is already ours.
  let asked = src;
  if (src.startsWith(EMBED_FRAME)) {
    try {
      asked = decodeURIComponent(src.slice(EMBED_FRAME.length));
    } catch {
      return null;
    }
  }
  const address = embedAddress(asked);
  return address === null ? null : { src: address, width: side(width), height: side(height), ...(/(?:^|;)\s*position:\s*absolute\b/i.test(style ?? "") ? { fills: true as const } : {}) };
}

/** Where the same thing opens, for a reader that draws no frames. YouTube's embed page plays nothing on its own. */
export function siteEmbedLink(embed: SiteEmbed): string {
  const video = /^https:\/\/www\.youtube(?:-nocookie)?\.com\/embed\/([A-Za-z0-9_-]{11})(?:[?#]|$)/.exec(embed.src);
  return video === null ? embed.src : `https://www.youtube.com/watch?v=${video[1]}`;
}

/**
 * How big it is drawn. A video's shape (both sides given, 16:10 or wider) is
 * kept and fills the column; anything else keeps its height and is never wider
 * than it asked to be. A video whose code gives no size has a video's shape.
 */
function styleOf({ src, width, height, fills }: SiteEmbed): string {
  if (fills) return "position:absolute;top:0;left:0;width:100%;height:100%;margin:0";
  const column = "width:100%;margin:0 0 1em;";
  const video = /^https:\/\/(?:www\.youtube(?:-nocookie)?\.com|player\.vimeo\.com|www\.loom\.com|fast\.wistia\.(?:net|com))\//.test(src);
  if (width !== null && height !== null && width >= 300 && width / height >= 1.6 && width / height <= 2.4) {
    return `${column}height:auto;aspect-ratio:${width}/${height}`;
  }
  if (video && height === null) return `${column}height:auto;aspect-ratio:16/9`;
  return `${column}${width === null ? "" : `max-width:${width}px;`}height:${height ?? DEFAULT_HEIGHT}px`;
}

/** The sandbox and permissions of both frames: an embed can never move the page a visitor is on, save a file, or ask for a camera. */
export const EMBED_SANDBOX = "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation";
export const EMBED_ALLOW = "autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture; web-share";

/** Every attribute is ours. One element, as a page is cleaned more than once and each pass writes it again. */
export function siteEmbedHtml(embed: SiteEmbed): string {
  const attribute = (name: string, value: number | null) => (value === null ? "" : ` ${name}="${value}"`);
  return (
    `<iframe class="site-embed" src="${EMBED_FRAME}${encodeURIComponent(embed.src).replace(/'/g, "%27")}" title="From ${embedHost(embed.src)}"` +
    `${attribute("width", embed.width)}${attribute("height", embed.height)} frameborder="0" loading="lazy" ` +
    `style="${styleOf(embed)};display:block;border:0;border-radius:8px" ` +
    `referrerpolicy="strict-origin-when-cross-origin" allow="${EMBED_ALLOW}" sandbox="${EMBED_SANDBOX}"></iframe>`
  );
}

/** TikTok's and X's copied code: a quote naming the post, then a script that never runs on a page. */
export function quotedEmbed(open: string, inside: string): SiteEmbed | null {
  if (/(?:^|\s)class="tiktok-embed"/i.test(open)) {
    const id = /(?:^|\s)data-video-id="([0-9]{5,25})"/i.exec(open)?.[1];
    return id === undefined ? null : { src: `https://www.tiktok.com/embed/v2/${id}`, width: 340, height: 740 };
  }
  if (/(?:^|\s)class="twitter-(?:tweet|video)"/i.test(open)) {
    const links = [...inside.matchAll(/href="https:\/\/(?:twitter|x)\.com\/[A-Za-z0-9_]{1,20}\/status\/([0-9]{5,25})[^"]{0,200}"/gi)];
    const id = links.at(-1)?.[1];
    return id === undefined ? null : { src: `https://platform.twitter.com/embed/Tweet.html?id=${id}`, width: 550, height: 600 };
  }
  return null;
}

/** Calendly's copied code is an empty box naming the calendar, then its script. */
export function boxedEmbed(attributes: string): SiteEmbed | null {
  if (!/(?:^|\s)class="calendly-inline-widget"/i.test(attributes)) return null;
  const src = embedAddress((/(?:^|\s)data-url="([^"]*)"/i.exec(attributes)?.[1] ?? "").replace(/&amp;/g, "&"));
  return src === null || !src.startsWith("https://calendly.com/") ? null : { src, width: null, height: 700 };
}
