/**
 * An Instagram post or reel on a site, in Instagram's own frame
 * (`docs/decisions/websites/instagram-posts.md`).
 *
 * As with Spotify's player, nothing of the pasted code is passed through: the
 * post's id is read out of it and the frame is written again from that.
 */

const POST =
  /^https:\/\/(?:www\.)?instagram\.com\/(?:[A-Za-z0-9_.]{1,30}\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]{5,64})(?:\/embed(?:\/captioned)?)?\/?(?:\?[A-Za-z0-9_=&.%-]{0,300})?$/;

export interface InstagramPost {
  kind: "p" | "reel" | "tv";
  id: string;
}

/** The post an address names, as a link or as its embed, or null for any other address. */
export function instagramPost(src: string): InstagramPost | null {
  const match = POST.exec(src);
  if (match === null) return null;
  return { kind: match[1] === "reels" ? "reel" : (match[1] as InstagramPost["kind"]), id: match[2]! };
}

/** Where the same post opens on Instagram, for a reader that draws no frames. */
export function instagramPostLink(post: InstagramPost): string {
  return `https://www.instagram.com/${post.kind}/${post.id}/`;
}

/** The post Instagram's own "Copy embed code" names, from the attributes of its quote. */
export function instagramQuoted(attributes: string): InstagramPost | null {
  if (!/(?:^|\s)class="instagram-media"/i.test(attributes)) return null;
  const address = /(?:^|\s)data-instgrm-permalink="([^"]*)"/i.exec(attributes)?.[1] ?? "";
  return instagramPost(address.replace(/&amp;/g, "&"));
}

/**
 * The frame itself. Every attribute is ours, and the sandbox leaves out
 * `allow-top-navigation`, so a tap opens Instagram in a tab of its own.
 *
 * Instagram's frame can't say its height without a script on our page, so the
 * frame keeps the shape a reel has on a phone, 358 by 656 (measured), and is
 * never wider than 400 pixels. A photo that isn't tall leaves white below it.
 * The styles are written on the element because a site can switch the base
 * sheet off. It is one element, as a page is cleaned more than once and each
 * pass writes the frame again.
 */
export function instagramPostHtml(post: InstagramPost): string {
  return (
    `<iframe class="instagram-post" src="${instagramPostLink(post)}embed/" title="Instagram post" width="400" height="733" frameborder="0" loading="lazy" ` +
    'style="display:block;width:100%;max-width:400px;height:auto;aspect-ratio:358/656;margin:0 0 1em;border:0;border-radius:8px;background:#fff" ' +
    'referrerpolicy="strict-origin-when-cross-origin" ' +
    'allow="autoplay; encrypted-media; fullscreen; picture-in-picture" ' +
    'sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"></iframe>'
  );
}
