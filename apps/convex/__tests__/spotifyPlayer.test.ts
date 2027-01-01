/**
 * Spotify's player on a site, drawn only as we write it
 * (`docs/decisions/websites/spotify-player.md`).
 */
import { expect, test } from "vitest";
import { sanitizeSiteHtml, sitePlayerLine, sitePlayerLink, type SitePlayer } from "@context/shared";

const ID = "2RvTJ7SGqBzy2sMuVH6meK";
/** The Spotify player a line is, or null. */
const spotifyLine = (line: string) => sitePlayerLine(line) as Extract<SitePlayer, { service: "spotify" }> | null;
const PASTED =
  `<iframe data-testid="embed-iframe" style="border-radius:12px" src="https://open.spotify.com/embed/playlist/${ID}?utm_source=generator&theme=0&si=a1b2" ` +
  'width="100%" height="352" frameBorder="0" allowfullscreen="" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" loading="lazy"></iframe>';

test("the code Spotify gives draws its player, in our own words", () => {
  const { html } = sanitizeSiteHtml(`<div>${PASTED}<p>After</p></div>`);
  expect(html).toContain(`src="https://open.spotify.com/embed/playlist/${ID}?theme=0"`);
  expect(html).toContain('height="352"');
  expect(html).not.toContain("a1b2");
  expect(html).not.toContain("allow-top-navigation");
  expect(html).toMatch(/<\/iframe><p>After<\/p><\/div>$/);
  expect(sanitizeSiteHtml(html).html).toBe(html);
});

test("nothing the author wrote on the frame survives", () => {
  const { html } = sanitizeSiteHtml(
    `<iframe src="https://open.spotify.com/embed/track/${ID}" srcdoc="<script>alert(1)</script>" onload="alert(1)" name="top" sandbox="allow-top-navigation" allow="camera" height="9999" style="position:fixed;inset:0"><img src=x onerror=alert(1)></iframe>`,
  );
  expect(html).not.toMatch(/srcdoc|onload|onerror|camera|allow-top-navigation|9999|position|name=/);
  expect(html.match(/<iframe/g)).toHaveLength(1);
  expect(html).toMatch(/^<iframe [^<>]*><\/iframe>$/);
});

test("the player is as tall as the code says, within bounds, and only a plain number is a height", () => {
  const at = (height: string) =>
    spotifyLine(`<iframe src="https://open.spotify.com/embed/playlist/${ID}" height="${height}"></iframe>`)!.height;
  expect(at("540")).toBe("540");
  expect(at("1")).toBe("80");
  expect(at("99999")).toBe("1000");
  for (const height of ["", "100%", "50vh", "-540", "5e3", "540;position:fixed", "9".repeat(40)]) expect(at(height), height).toBe("352");
  expect(sanitizeSiteHtml(`<iframe src="https://open.spotify.com/embed/playlist/${ID}" height="540"></iframe>`).html).toContain('height="540"');
});

test("any other address is never Spotify's player, and what is in its frame is dropped", () => {
  for (const src of [
    "https://evil.test/embed/playlist/" + ID,
    "http://open.spotify.com/embed/playlist/" + ID,
    "//open.spotify.com/embed/playlist/" + ID,
    "https://open.spotify.com.evil.test/embed/playlist/" + ID,
    "https://open.spotify.com@evil.test/embed/playlist/" + ID,
    "https://open.spotify.com:444/embed/playlist/" + ID,
    "https://open.spotify.com/embed/../redirect/" + ID,
    "https://open.spotify.com/embed/playlist/" + ID + "/../../x",
    "https://open.spotify.com/embed/playlist/" + ID + "#x",
    "https://open.spotify.com/embed/playlist/" + ID + "?u=//evil.test",
    "https://open.spotify.com/embed/playlist/" + ID + "\n",
    "https://open.spotify.com/embed/playlist/short",
    "https://open.spotify.com/playlist/" + ID,
    "javascript:alert(1)//https://open.spotify.com/embed/playlist/" + ID,
    "data:text/html,<script>alert(1)</script>",
    "",
  ]) {
    const removed: string[] = [];
    const { html } = sanitizeSiteHtml(`<p>a</p><iframe src='${src}'>inside</iframe><p>b</p>`, { removed: (r) => removed.push(r.why) });
    // A public https address may still be an ordinary embed, in our frame (`siteEmbed.test.ts`).
    const embed = /^<p>a<\/p><iframe class="site-embed" src="https:\/\/page\.ctxlc\.site\/_page\/embed\?src=[^"<>]*"[^<>]*><\/iframe><p>b<\/p>$/;
    expect(html === "<p>a</p><p>b</p>" ? removed[0]?.includes("public https address") : embed.test(html), src).toBe(true);
    expect(sitePlayerLine(`<iframe src="${src}"></iframe>`)?.service, src).not.toBe("spotify");
  }
});

test("an unclosed frame swallows nothing it can run", () => {
  const { html } = sanitizeSiteHtml(`<div><iframe src="https://open.spotify.com/embed/show/${ID}"><script>alert(1)</script>`);
  expect(html).toMatch(/^<div><iframe [^<>]*><\/iframe><\/div>$/);
  const removed: string[] = [];
  sanitizeSiteHtml(`<iframe src="https://open.spotify.com/embed/show/${ID}"><p>lost</p>`, { removed: (r) => removed.push(r.what) });
  expect(removed).toEqual(["everything after the player"]);
  sanitizeSiteHtml(PASTED, { removed: (r) => removed.push(r.what) });
  expect(removed).toHaveLength(1);
});

test("a line of the code is read as its player; the same words inside a sentence are not", () => {
  const player = spotifyLine(PASTED)!;
  expect(player.height).toBe("352");
  expect(sitePlayerLink(player)).toEqual({ text: "Open in Spotify", href: `https://open.spotify.com/playlist/${ID}` });
  expect(spotifyLine(PASTED.replace(/&/g, "&amp;"))).toEqual(player);
  expect(spotifyLine(PASTED.replace('height="352"', 'height="152"'))!.height).toBe("152");
  const video = spotifyLine(`<iframe height="351" src="https://open.spotify.com/embed/show/${ID}/video?utm_source=oembed"></iframe>`)!;
  expect(video).toEqual({ service: "spotify", src: `https://open.spotify.com/embed/show/${ID}/video`, height: "351" });
  expect(sitePlayerLink(video).href).toBe(`https://open.spotify.com/show/${ID}`);
  expect(spotifyLine(`Listen: ${PASTED}`)).toBeNull();
  expect(spotifyLine(PASTED + PASTED)).toBeNull();
});
