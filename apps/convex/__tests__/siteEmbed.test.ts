/**
 * Any https embed is drawn on a site, in a frame of ours and never the author's
 * (`docs/decisions/websites/embeds.md`).
 */
import { expect, test } from "vitest";
import { rawHtmlShown, sanitizeSiteHtml, sitePlayerLine, sitePlayerLink } from "@context/shared";

import { parseNote } from "@context/shared/src/notePage/markdown";

const FRAME = "https://page.ctxlc.site/_page/embed?src=";
const YOUTUBE =
  '<iframe width="560" height="315" src="https://www.youtube.com/embed/aqz-KE-bpKQ?si=abc&amp;start=5" title="YouTube video player" frameborder="0" allow="accelerometer; autoplay" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>';
const players = (markdown: string) => parseNote(markdown).blocks.map((block) => (block.kind === "player" && block.player.service === "embed" ? block.player.src : block.kind));

test("a service's iframe is drawn in our frame, with every attribute ours", () => {
  const { html } = sanitizeSiteHtml(`<div>${YOUTUBE}<p>After</p></div>`);
  expect(html).toContain(`src="${FRAME}${encodeURIComponent("https://www.youtube.com/embed/aqz-KE-bpKQ?si=abc&start=5")}"`);
  expect(html).toContain("aspect-ratio:560/315");
  expect(html).not.toContain("accelerometer");
  expect(html).not.toContain("top-navigation");
  expect(html).toMatch(/<\/iframe><p>After<\/p><\/div>$/);
  expect(sanitizeSiteHtml(html).html).toBe(html);
  expect(sitePlayerLink(sitePlayerLine(YOUTUBE)!)).toEqual({ text: "Open on youtube.com", href: "https://www.youtube.com/watch?v=aqz-KE-bpKQ" });
});

test("nothing the author wrote on the frame survives, and our own frame cannot carry anything else", () => {
  const { html } = sanitizeSiteHtml(
    `<iframe src="https://a.example.com/x?q='y'" srcdoc="<script>alert(1)</script>" onload="alert(1)" name="top" sandbox="allow-top-navigation" allow="camera" style="position:fixed;inset:0" width="9e9" height="1px;position:fixed"></iframe>`.replace("a.example.com", "forms.church.org"),
  );
  for (const gone of ["srcdoc", "onload", "alert", "camera", "position", "top-navigation", 'name="', "'"]) expect(html).not.toContain(gone);
  expect(html).toContain("height:480px");
  for (const inner of ["javascript:alert(1)", "https://context.lc/login", "data:text/html,x", "%E0%A4%A"]) {
    expect(sanitizeSiteHtml(`<iframe src="${FRAME}${inner.startsWith("%") ? inner : encodeURIComponent(inner)}"></iframe>`).html, inner).toBe("");
  }
});

test("only a public https address is an embed, and never one of ours", () => {
  for (const src of [
    "javascript:alert(1)", "data:text/html,x", "blob:https://a.org/1", "ftp://a.org/", "/login", "a.org/x", "",
    "https://context.lc/login", "https://mcp.context.lc/", "https://CONTEXT.LC/", "https://nora.ctxlc.site/", "https://tex.lc/lab",
    "https://localhost/", "https://a.localhost/", "https://127.0.0.1/", "https://2130706433/", "https://0x7f.1/", "https://[::1]/", "https://printer.local/", "https://a.internal/",
    "https://a.org:8443/", "https://me@a.org/", "https://a.org@evil.org/", "https://a.org\\@evil.org/", "https://a.org/x y", "https://a.org/\nx", 'https://a.org/"x', "https://a.org/<b>", "https://context.lc./", "https://www.google.com/maps/../url?q=x", "https://www.google.com/maps/%2E%2e/url?q=x", `https://a.org/${"x".repeat(2000)}`,
  ]) {
    expect(sitePlayerLine(`<iframe src='${src}'></iframe>`), src).toBeNull();
    expect(sanitizeSiteHtml(`<iframe src='${src}'></iframe>`).html, src).toBe("");
  }
});

test("the code services really copy is read, over several lines or in its own box", () => {
  const vimeo = '<div style="padding:56.25% 0 0 0;position:relative;"><iframe src="https://player.vimeo.com/video/76979871?h=8272103f6e" frameborder="0" allow="autoplay" style="position:absolute;width:100%;height:100%;" title="A"></iframe></div><script src="https://player.vimeo.com/api/player.js"></script>';
  // In a layout the box stays, so the frame fills it as the service's own did.
  const boxed = sanitizeSiteHtml(vimeo).html;
  expect(boxed).toMatch(/<div style="[^"]*56\.25%[^"]*"><iframe [^>]*style="position:absolute;top:0;left:0;width:100%;height:100%;/);
  expect(sanitizeSiteHtml(boxed).html).toBe(boxed);
  expect(sitePlayerLine(vimeo)).toMatchObject({ service: "embed", width: 1000, height: 563 });
  const tiktok = '<blockquote class="tiktok-embed" cite="https://www.tiktok.com/@a/video/6718335390845095173" data-video-id="6718335390845095173" style="max-width: 605px;" > <section> <a target="_blank" href="https://www.tiktok.com/@a">@a</a> </section> </blockquote> <script async src="https://www.tiktok.com/embed.js"></script>';
  const tweet = '<blockquote class="twitter-tweet"><p lang="en" dir="ltr">hi</p>&mdash; A (@a) <a href="https://twitter.com/a/status/1234567890123?ref_src=twsrc%5Etfw">March 1, 2026</a></blockquote>\n<script async src="https://platform.twitter.com/widgets.js" charset="utf-8"></script>';
  const maps = `<iframe\n  src="https://www.google.com/maps/embed?pb=!1m18!1m12!2sNew%20York"\n  width="600"\n  height="450"\n  style="border:0;"\n  allowfullscreen=""\n></iframe>`;
  const note = ["Watch", YOUTUBE, vimeo, tiktok, tweet, maps, "After"].join("\n\n");
  expect(players(note)).toEqual([
    "paragraph",
    "https://www.youtube.com/embed/aqz-KE-bpKQ?si=abc&start=5",
    "https://player.vimeo.com/video/76979871?h=8272103f6e",
    "https://www.tiktok.com/embed/v2/6718335390845095173",
    "https://platform.twitter.com/embed/Tweet.html?id=1234567890123",
    "https://www.google.com/maps/embed?pb=!1m18!1m12!2sNew%20York",
    "paragraph",
  ]);
  expect(rawHtmlShown(note)).toEqual([]);
  // Right under a line of words, as people type it.
  expect(players(`Find us:\n${maps}\nSee you`)).toEqual(["paragraph", "https://www.google.com/maps/embed?pb=!1m18!1m12!2sNew%20York", "paragraph"]);
});

test("a service's credit line, encoded address, calendar box and upright shape are read", () => {
  const sound = '<iframe width="100%" height="300" scrolling="no" frameborder="no" allow="autoplay" src="https://w.soundcloud.com/player/?url=https%3A//api.soundcloud.com/tracks/293&color=%23ff5500"></iframe><div style="font-size: 10px; color: #ccc;"><a href="https://soundcloud.com/a" title="A" target="_blank">A</a> · <a href="https://soundcloud.com/a/b" target="_blank">B</a></div>';
  const canva = '<div style="position: relative; width: 100%; height: 0; padding-top: 56.2500%;\n overflow: hidden;">\n  <iframe loading="lazy" style="position: absolute; width: 100%; height: 100%;"\n    src="https:&#x2F;&#x2F;www.canva.com&#x2F;design&#x2F;DAF&#x2F;view?embed" allowfullscreen="allowfullscreen">\n  </iframe>\n</div>\n<a href="https://www.canva.com/design/DAF/view" target="_blank" rel="noopener">Plan</a> by Ada';
  const calendly = '<!-- Calendly inline widget begin -->\n<div class="calendly-inline-widget" data-url="https://calendly.com/a/30min?x=1&amp;y=2" style="min-width:320px;height:700px;"></div>\n<script type="text/javascript" src="https://assets.calendly.com/assets/external/widget.js" async></script>\n<!-- Calendly inline widget end -->';
  const note = [sound, canva, calendly, "After"].join("\n\n");
  expect(players(note)).toEqual(["https://w.soundcloud.com/player/?url=https%3A//api.soundcloud.com/tracks/293&color=%23ff5500", "https://www.canva.com/design/DAF/view?embed", "https://calendly.com/a/30min?x=1&y=2", "paragraph"]);
  expect(rawHtmlShown(note)).toEqual([]);
  expect(sitePlayerLine('<div style="padding:177.78% 0 0 0"><iframe src="https://player.vimeo.com/video/1" style="position:absolute"></iframe></div>')).toMatchObject({ width: 400, height: 711 });
  // Words of the writer's own are never taken for a credit.
  expect(players(`${YOUTUBE}<div>our own words</div>`)).toEqual(["paragraph"]);
  const rsvp = '<p>Doors open at 7pm. <a href="https://church.org/rsvp">RSVP</a> by Friday.</p>';
  expect(players(`${YOUTUBE}${rsvp}`)).toEqual(["paragraph"]);
  expect(players(`${YOUTUBE}\n${rsvp}`)).toEqual(["https://www.youtube.com/embed/aqz-KE-bpKQ?si=abc&start=5", "paragraph"]);
  expect(sitePlayerLine(`<div style="padding-left:25%">${YOUTUBE}</div>`)).toMatchObject({ width: 560, height: 315 });
});

test("words around the code, another script or a frame left open are not an embed", () => {
  for (const line of [
    `Watch ${YOUTUBE}`,
    `${YOUTUBE} now`,
    `<div>${YOUTUBE}`,
    `${YOUTUBE}<script src="https://evil.org/x.js"></script>`,
    `${YOUTUBE}<script>alert(1)</script>`,
    '<script src="https://evil.org/www.tiktok.com/embed.js"></script>',
    '<iframe src="https://a.org/">',
    '<div class="x">hi</div>',
  ]) {
    expect(players(line), line).toEqual(["paragraph"]);
    expect(rawHtmlShown(line), line).toHaveLength(1);
  }
  const began = Date.now();
  parseNote(`${"<div>".repeat(2_000)}\n${"<iframe src='x'\n".repeat(3_000)}${"<blockquote class=\"twitter-tweet\">".repeat(2_000)}`);
  parseNote(`<blockquote${" ".repeat(80_000)}x`);
  parseNote(`${YOUTUBE}<p ${"<a href='x'>y".repeat(900)}`);
  parseNote(`<div>\n${"<p>x</p>\n".repeat(5_000)}`);
  expect(Date.now() - began).toBeLessThan(3_000);
});
