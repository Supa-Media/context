/**
 * An Instagram post is a frame a site may draw, only as we write it
 * (`docs/decisions/websites/instagram-posts.md`), and HTML a page would print
 * as words is named before anybody calls the page done.
 */
import { expect, test } from "vitest";
import { rawHtmlShown, sanitizeSiteHtml, sitePlayerLine, sitePlayerLink } from "@context/shared";
import { analyzeSite } from "../functions/lib/websites/siteCheck";

const ID = "AbC_dEf-123";
const REEL = `https://www.instagram.com/reel/${ID}`;
const GUESSED = `<iframe src="${REEL}/embed" width="100%" height="540" frameborder="0" scrolling="no" allowtransparency="true"></iframe>`;
const COPIED =
  `<blockquote class="instagram-media" data-instgrm-captioned data-instgrm-permalink="${REEL}/?utm_source=ig_embed&amp;utm_campaign=loading" data-instgrm-version="14" style=" background:#FFF; width:calc(100% - 2px);"><div style="padding:16px;"> <a href="${REEL}/" target="_blank">View this post on Instagram</a><p>Shared by</p></div></blockquote>`;
const SCRIPT = '<script async src="//www.instagram.com/embed.js"></script>';
const post = { service: "instagram", kind: "reel", id: ID };

test("an iframe of a post, or Instagram's own copied code, is the post in our own words", () => {
  for (const line of [GUESSED, COPIED, `${COPIED.replace("Shared by", "İstanbul İ")} ${SCRIPT}`, `${COPIED} ${SCRIPT}`]) expect(sitePlayerLine(line), line).toEqual(post);
  expect(sitePlayerLine(GUESSED.replace("/reel/", "/some.church/reels/"))).toEqual(post);
  expect(sitePlayerLink(sitePlayerLine(GUESSED)!)).toEqual({ text: "Open on Instagram", href: `${REEL}/` });
  const { html } = sanitizeSiteHtml(`<div>${GUESSED}<p>After</p></div>`);
  expect(html).toContain(`src="${REEL}/embed/"`);
  expect(html).not.toContain("allowtransparency");
  expect(html).not.toContain("allow-top-navigation");
  expect(html).toMatch(/<\/iframe><p>After<\/p><\/div>$/);
  expect(sanitizeSiteHtml(html).html).toBe(html);
});

test("nothing the author wrote on the frame survives", () => {
  const { html } = sanitizeSiteHtml(
    `<iframe src="${REEL}/embed/" srcdoc="<script>alert(1)</script>" onload="alert(1)" name="top" sandbox="allow-top-navigation" allow="camera" style="position:fixed;inset:0"><img src=x onerror=alert(1)></iframe>`,
  );
  for (const gone of ["srcdoc", "onload", "onerror", "alert", "camera", "position", "top-navigation", 'name="']) expect(html).not.toContain(gone);
});

test("any other address on or near Instagram is no frame", () => {
  const refused = [
    `http://www.instagram.com/reel/${ID}/embed`,
    `//www.instagram.com/reel/${ID}/embed`,
    `https://www.instagram.com.evil.test/reel/${ID}/embed`,
    `https://www.instagram.com@evil.test/reel/${ID}/embed`,
    `https://www.instagram.com:444/reel/${ID}/embed`,
    `https://l.instagram.com/reel/${ID}/embed`,
    `https://www.instagram.com/reel/${ID}/../../accounts/login/`,
    `https://www.instagram.com/reel/${ID}/embed#x`,
    `https://www.instagram.com/reel/${ID}/embed\n`,
    `https://www.instagram.com/reel/${ID}/embed?u=//evil.test`,
    "https://www.instagram.com/accounts/login/",
    "https://www.instagram.com/some.church/",
    `javascript:alert(1)//www.instagram.com/reel/${ID}/embed`,
  ];
  for (const src of refused) {
    // A public https address may still be an ordinary embed, in our frame (`siteEmbed.test.ts`), and never a post.
    expect(sitePlayerLine(`<iframe src="${src}"></iframe>`)?.service, src).not.toBe("instagram");
    expect(sanitizeSiteHtml(`<iframe src="${src}"></iframe>`).html, src).not.toMatch(/ src="(?!https:\/\/page\.ctxlc\.site\/_page\/embed\?src=)/);
    expect(sitePlayerLine(COPIED.replace(/data-instgrm-permalink="[^"]*"/, `data-instgrm-permalink="${src}"`)), src).toBeNull();
  }
  expect(sitePlayerLine(`${COPIED}<script src="https://evil.test/x.js"></script>`)).toBeNull();
  expect(sitePlayerLine(`Watch: ${GUESSED}`)).toBeNull();
});

test("HTML a page prints as words is named, and code shown on purpose or drawn is not", () => {
  const youtube = '<iframe width="560" src="https://localhost/embed/abc"></iframe>';
  expect(rawHtmlShown(`## Film\n\n${youtube}\n\n- <div class="x">hi</div>`)).toEqual([youtube.replace("</iframe>", ""), '<div class="x">']);
  expect(rawHtmlShown(`${GUESSED}\n\n${COPIED}\n${SCRIPT}\n\n\`<div>\`\n\n\`\`\`\n<div>\n\`\`\`\n\n2 < 3 and <kbd>K</kbd> <u>so</u>`)).toEqual([]);
  expect(rawHtmlShown(`${COPIED}\n\n${SCRIPT}`)).toEqual([]);
  expect(rawHtmlShown("**use `<div>` here**, [the `<a>` tag](https://a.test) and \\<p> here")).toEqual([]);
  expect(rawHtmlShown("1<sup>st</sup>\n\n<details>\n<summary>More</summary>\n\n<nav>x</nav>")).toEqual(["<sup>", "<details>", "<nav>"]);
  const began = Date.now();
  rawHtmlShown(`<div> ${"[".repeat(100_000)}`);
  expect(Date.now() - began).toBeLessThan(3_000);
  const found = analyzeSite({
    handle: "atlas",
    ownedHosts: [],
    shares: [],
    statuses: [{ objectKey: "website/index.md", routePath: "/", status: "live", audience: "public", title: "A", description: null, nav: null, problems: [] }],
    pages: [{ objectKey: "website/index.md", markdown: `Hello\n\n${youtube}` }],
  });
  expect(found.warnings).toEqual([{ path: "website/index.md", why: expect.stringContaining("visitors read this code as words: <iframe") }]);
});
