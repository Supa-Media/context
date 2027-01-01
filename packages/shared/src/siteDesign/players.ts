/**
 * The frames a site may draw, and no other: Spotify's player and an Instagram
 * post. Each service has its own exact addresses and its own written-out frame.
 */

import { instagramPost, instagramPostHtml, instagramPostLink, instagramQuoteLine, type InstagramPost } from "./instagram";
import { spotifyPlayer, spotifyPlayerHtml, spotifyPlayerLink, type SpotifyPlayer } from "./spotify";

export type SitePlayer = ({ service: "spotify" } & SpotifyPlayer) | ({ service: "instagram" } & InstagramPost);

/** The player an `<iframe>`'s `src` and `height` name, or null for any other address. */
export function sitePlayer(src: string, height?: string): SitePlayer | null {
  const spotify = spotifyPlayer(src, height);
  if (spotify !== null) return { service: "spotify", ...spotify };
  const instagram = instagramPost(src);
  return instagram === null ? null : { service: "instagram", ...instagram };
}

/** A line that is only one service's embed code, or null. */
export function sitePlayerLine(line: string): SitePlayer | null {
  const tag = /^\s*<iframe\s([^<>]{1,2000})>\s*<\/iframe>\s*$/i.exec(line);
  if (tag !== null) {
    const attribute = (name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`, "i").exec(tag[1]!)?.[1];
    return sitePlayer((attribute("src") ?? "").replace(/&amp;/g, "&"), attribute("height"));
  }
  const quoted = instagramQuoteLine(line);
  return quoted === null ? null : { service: "instagram", ...quoted };
}

export function sitePlayerHtml(player: SitePlayer): string {
  return player.service === "spotify" ? spotifyPlayerHtml(player) : instagramPostHtml(player);
}

/** The link a reader that draws no frames shows instead. */
export function sitePlayerLink(player: SitePlayer): { text: string; href: string } {
  return player.service === "spotify"
    ? { text: "Open in Spotify", href: spotifyPlayerLink(player) }
    : { text: "Open on Instagram", href: instagramPostLink(player) };
}
