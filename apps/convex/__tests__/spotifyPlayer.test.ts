/**
 * Spotify's player is the one frame a site may draw, and only as we write it
 * (`docs/decisions/websites/spotify-player.md`).
 */
import { expect, test } from "vitest";
import { sanitizeSiteHtml, spotifyPlayerLine, spotifyPlayerLink } from "@context/shared";

const ID = "2RvTJ7SGqBzy2sMuVH6meK";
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
    spotifyPlayerLine(`<iframe src="https://open.spotify.com/embed/playlist/${ID}" height="${height}"></iframe>`)!.height;
  expect(at("540")).toBe("540");
  expect(at("1")).toBe("80");
  expect(at("99999")).toBe("1000");
  for (const height of ["", "100%", "50vh", "-540", "5e3", "540;position:fixed", "9".repeat(40)]) expect(at(height), height).toBe("352");
  expect(sanitizeSiteHtml(`<iframe src="https://open.spotify.com/embed/playlist/${ID}" height="540"></iframe>`).html).toContain('height="540"');
});

test("any other frame is dropped with what is in it", () => {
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
    expect(html, src).toBe("<p>a</p><p>b</p>");
    expect(removed[0]).toContain("Spotify");
    expect(spotifyPlayerLine(`<iframe src="${src}"></iframe>`), src).toBeNull();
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
  const player = spotifyPlayerLine(PASTED)!;
  expect(player.height).toBe("352");
  expect(spotifyPlayerLink(player)).toBe(`https://open.spotify.com/playlist/${ID}`);
  expect(spotifyPlayerLine(PASTED.replace(/&/g, "&amp;"))).toEqual(player);
  expect(spotifyPlayerLine(PASTED.replace('height="352"', 'height="152"'))!.height).toBe("152");
  const video = spotifyPlayerLine(`<iframe height="351" src="https://open.spotify.com/embed/show/${ID}/video?utm_source=oembed"></iframe>`)!;
  expect(video).toEqual({ src: `https://open.spotify.com/embed/show/${ID}/video`, height: "351" });
  expect(spotifyPlayerLink(video)).toBe(`https://open.spotify.com/show/${ID}`);
  expect(spotifyPlayerLine(`Listen: ${PASTED}`)).toBeNull();
  expect(spotifyPlayerLine(PASTED + PASTED)).toBeNull();
});
