/**
 * The frames a site may draw. Spotify's player and an Instagram post are written
 * out from an id; any other https embed is drawn inside a frame of ours (`./embed.ts`).
 */

import { boxedEmbed, embedAddress, quotedEmbed, siteEmbed, siteEmbedHtml, siteEmbedLink, embedHost, type SiteEmbed } from "./embed.ts";
import { decodeEntities } from "./entities.ts";
import { instagramPost, instagramPostHtml, instagramPostLink, instagramQuoted, type InstagramPost } from "./instagram.ts";
import { spotifyPlayer, spotifyPlayerHtml, spotifyPlayerLink, type SpotifyPlayer } from "./spotify.ts";

export type SitePlayer = ({ service: "spotify" } & SpotifyPlayer) | ({ service: "instagram" } & InstagramPost) | ({ service: "embed" } & SiteEmbed);

/** The player an `<iframe>`'s attributes name, or null for an address a page may not show. */
export function sitePlayer(src: string, height?: string, width?: string, style?: string): SitePlayer | null {
  const spotify = spotifyPlayer(src, height);
  if (spotify !== null) return { service: "spotify", ...spotify };
  const instagram = instagramPost(src);
  if (instagram !== null) return { service: "instagram", ...instagram };
  const embed = siteEmbed(src, width, height, style);
  return embed === null ? null : { service: "embed", ...embed };
}

/** Services whose copied code ends in a script, or is a quote their script replaces. */
const SCRIPT = /^<script\s(?:[^<>"]|"[^<>"]{0,200}"){0,40}>\s*<\/script>/i;
const SCRIPT_FROM = /\ssrc="(?:https?:)?\/\/(?:www\.instagram\.com\/embed\.js|www\.tiktok\.com\/embed\.js|platform\.(?:twitter|x)\.com\/widgets\.js|player\.vimeo\.com\/api\/player\.js|assets\.calendly\.com\/assets\/external\/widget\.js|fast\.wistia\.(?:com|net)\/[\w./-]{1,100}\.js)"/i;

/** The text after a service's own script, when it starts with one. Nothing of the script is drawn or run. */
function afterScript(text: string): string {
  const tag = SCRIPT.exec(text)?.[0];
  return tag !== undefined && SCRIPT_FROM.test(tag) ? text.slice(tag.length).trim() : text;
}

/** A line that is only a service's embed script: nothing to draw, and never words. */
export function isEmbedScriptLine(line: string): boolean {
  const text = line.trim();
  return text.length < 600 && text !== "" && (afterScript(text) === "" || /^<!-- Calendly [a-z ]{1,40} -->$/i.test(text));
}

const FRAME = /^<iframe\s([^<>]{1,4000})>[^<>]{0,500}<\/iframe>/i;
/** The box some services wrap their frame in, to give it a shape. */
const BOX = /^<(?:div|p|center)(?:\s[^<>]{0,1000})?>/i;
/** The links some services add under their frame, crediting themselves. Words with any other link in them are the writer's. */
const CREDIT = /^<(?:div|p|a)\s?[^<>]{0,1000}>(?:[^<>]{0,300}<\/?(?:a|b|i|em|strong|p|div|br)(?:\s[^<>]{0,1000})?>){1,20}[^<>]{0,300}$/i;
function isCredit(text: string, player: SitePlayer): boolean {
  if (player.service !== "embed" || text.length > 3_000 || !CREDIT.test(text)) return false;
  const own = embedHost(player.src).split(".").slice(-2).join(".");
  const links = [...text.matchAll(/<a\s[^<>]*?href="([^"]*)"/gi)].map((link) => embedAddress(link[1]!));
  return links.length > 0 && links.every((link) => link !== null && `.${embedHost(link)}`.endsWith(`.${own}`));
}

const BOX_END = /^<\/(?:div|p|center)>/i;

/** A line that is only one service's embed code, or null. */
export function sitePlayerLine(line: string): SitePlayer | null {
  let text = line.trim();
  if (text[0] !== "<" || text.length > MAX_CODE) return null;
  const quote = /^<blockquote\s([^<>]{1,4000})>/i.exec(text);
  if (quote !== null) {
    const close = text.search(/<\/blockquote>/i);
    if (close < 0 || afterScript(text.slice(close + "</blockquote>".length).trim()) !== "") return null;
    const instagram = instagramQuoted(quote[1]!);
    if (instagram !== null) return { service: "instagram", ...instagram };
    const embed = quotedEmbed(quote[1]!, text.slice(0, close));
    return embed === null ? null : { service: "embed", ...embed };
  }
  const empty = /^<div\s([^<>]{1,2000})>\s*<\/div>/i.exec(text);
  if (empty !== null) {
    const embed = afterScript(text.slice(empty[0].length).trim()) === "" ? boxedEmbed(empty[1]!) : null;
    return embed === null ? null : { service: "embed", ...embed };
  }
  let boxes = 0;
  let boxed = "";
  for (let box = BOX.exec(text); box !== null && boxes < 3; box = BOX.exec(text)) {
    boxed += box[0];
    text = text.slice(box[0].length).trim();
    boxes += 1;
  }
  const tag = FRAME.exec(text);
  if (tag === null) return null;
  text = afterScript(text.slice(tag[0].length).trim());
  for (; boxes > 0 && BOX_END.test(text); boxes -= 1) text = text.replace(BOX_END, "").trim();
  text = afterScript(text);
  if (boxes > 0) return null;
  const credited = (player: SitePlayer | null) => (player === null || text === "" || isCredit(text, player) ? player : null);
  const attribute = (name: string) => {
    const found = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag[1]!);
    return found === null ? undefined : (found[1] ?? found[2]);
  };
  const src = decodeEntities(attribute("src") ?? "");
  // A shape given to the box is the frame's: as tall as this share of the width.
  const share = Number(/padding(?:-top|-bottom)?:\s*([0-9.]{1,8})%/i.exec(boxed)?.[1]);
  if (!(share >= 20 && share <= 400)) return credited(sitePlayer(src, attribute("height"), attribute("width")));
  const width = share < 65 ? 1_000 : share <= 110 ? 600 : 400;
  return credited(sitePlayer(src, String(Math.round((width * share) / 100)), String(width)));
}

const MAX_CODE = 12_000;
const MAX_CODE_LINES = 30;
const CODE_OPENS = /^\s*<(?:iframe(?:\s|$)|blockquote\s[^<>]{0,500}class="(?:instagram-media|tiktok-embed|twitter-)|(?:div|p|center)[\s>])/i;

/**
 * Embed code starting at line `at`, which some services copy over several
 * lines, and the line after it. Null when these lines are not embed code.
 */
export function sitePlayerAt(lines: readonly string[], at: number): { player: SitePlayer; next: number } | null {
  const first = lines[at]!;
  if (first.length > MAX_CODE || !/^\s{0,20}</.test(first)) return null;
  const found = (player: SitePlayer, next: number) => ({ player, next: isCredit(lines[next]?.trim() ?? "", player) ? next + 1 : next });
  const one = sitePlayerLine(first);
  if (one !== null) return found(one, at + 1);
  if (!CODE_OPENS.test(first)) return null;
  let code = first;
  for (let next = at + 1; next < lines.length && next - at < MAX_CODE_LINES; next += 1) {
    const line = lines[next]!.trim();
    if (line === "") return null;
    code += ` ${line}`;
    if (code.length > MAX_CODE) return null;
    if (!line.endsWith(">") || !/<\/(?:iframe|blockquote|div)>/i.test(code)) continue;
    const player = sitePlayerLine(code);
    if (player !== null) return found(player, next + 1);
  }
  return null;
}

export function sitePlayerHtml(player: SitePlayer): string {
  if (player.service === "embed") return siteEmbedHtml(player);
  return player.service === "spotify" ? spotifyPlayerHtml(player) : instagramPostHtml(player);
}

/** The link a reader that draws no frames shows instead. */
export function sitePlayerLink(player: SitePlayer): { text: string; href: string } {
  if (player.service === "embed") return { text: `Open on ${embedHost(player.src)}`, href: siteEmbedLink(player) };
  return player.service === "spotify"
    ? { text: "Open in Spotify", href: spotifyPlayerLink(player) }
    : { text: "Open on Instagram", href: instagramPostLink(player) };
}
