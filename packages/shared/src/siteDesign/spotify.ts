/**
 * The one frame a site may draw: Spotify's own player
 * (`docs/decisions/websites/spotify-player.md`).
 *
 * A person pastes the code Spotify's Share menu gives. Nothing of it is passed
 * through: the kind, the id, the dark theme and the height are read out of it,
 * and the frame is written again from those.
 */

const PLAYER =
  /^https:\/\/open\.spotify\.com\/embed\/(track|album|artist|playlist|episode|show)\/([A-Za-z0-9]{22})(\/video)?\/?(?:\?([A-Za-z0-9_=&.%-]{0,300}))?$/;

/** One row, Spotify's shortest player, up to a list of about a dozen songs. */
const MIN_HEIGHT = 80;
const MAX_HEIGHT = 1000;
const DEFAULT_HEIGHT = "352";

/** The height as whole pixels between the two bounds, or Spotify's own when it is not a plain number. */
function playerHeight(height: string | undefined): string {
  if (height === undefined || !/^[0-9]{1,6}$/.test(height)) return DEFAULT_HEIGHT;
  return String(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Number(height))));
}

export interface SpotifyPlayer {
  src: string;
  height: string;
}

/** The player an `<iframe>`'s `src` and `height` name, or null for any other address. */
export function spotifyPlayer(src: string, height?: string): SpotifyPlayer | null {
  const match = PLAYER.exec(src);
  if (match === null) return null;
  const dark = (match[4] ?? "").split("&").includes("theme=0");
  return {
    src: `https://open.spotify.com/embed/${match[1]}/${match[2]}${match[3] ?? ""}${dark ? "?theme=0" : ""}`,
    height: playerHeight(height),
  };
}

/** Where the same thing opens in Spotify, for a reader that draws no frames. */
export function spotifyPlayerLink(player: SpotifyPlayer): string {
  return player.src.replace("/embed/", "/").replace(/(?:\/video)?(?:\?.*)?$/, "");
}

/** A line that is only Spotify's embed code, or null. */
export function spotifyPlayerLine(line: string): SpotifyPlayer | null {
  const tag = /^\s*<iframe\s([^<>]{1,2000})>\s*<\/iframe>\s*$/i.exec(line);
  if (tag === null) return null;
  const attribute = (name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`, "i").exec(tag[1]!)?.[1];
  return spotifyPlayer((attribute("src") ?? "").replace(/&amp;/g, "&"), attribute("height"));
}

/**
 * The frame itself. Every attribute is ours. The sandbox leaves out
 * `allow-top-navigation`, so the player opens Spotify in a tab of its own and
 * can never take the page a visitor is on.
 */
export function spotifyPlayerHtml(player: SpotifyPlayer): string {
  return (
    `<iframe class="spotify-player" src="${player.src}" title="Spotify player" width="100%" height="${player.height}" frameborder="0" loading="lazy" ` +
    'referrerpolicy="strict-origin-when-cross-origin" ' +
    'allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" ' +
    'sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"></iframe>'
  );
}
