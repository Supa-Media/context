/**
 * What a save under `website/` did, said in the save's own answer (Dev,
 * 2026-12-11): which address the note is, or which part of every page it
 * draws, and that it is saved but not live until Publish, with the one call
 * that publishes. Without it an agent had to guess what a save changed and
 * whether visitors see it.
 *
 * The address is worked out the way the site's routes are
 * (`packages/shared/src/websiteRoutes.ts`), for the plain cases only: the
 * gateway cannot import that package, and a collision or a `folder:` page is
 * the status's to explain.
 */

import { isNotePath } from "../../../../../packages/shared/src/fileKinds.cjs";

const ROOT = "website/";
const PUBLISH = 'manage { action: "website", args: { action: "publish" } }';

/** The note's path inside the site, or null when it is not under `website/`. */
function insideSite(paths) {
  for (const path of paths) {
    if (typeof path !== "string") continue;
    const clean = path.replace(/^\/+/, "");
    if (clean.startsWith(ROOT)) return clean.slice(ROOT.length);
  }
  return null;
}

function addressOf(inside) {
  const bare = inside.slice(0, inside.lastIndexOf("."));
  if (bare === "index") return "/";
  return `/${bare.replace(/\/index$/i, "")}`;
}

/** A layout with this many words of its own holds a page's text, not a few labels, and with two pictures more than a logo. */
const TYPED_WORDS = 25;
const TYPED_PICTURES = 2;

/**
 * What a layout's HTML holds that belongs in a page's note, as a line, or "" (Dev2, 2026-12-31: a page came out "a
 * shell with no words", all of them typed into its layout, so nobody could edit it in the app). Counted outside tags,
 * styles, comments and `{ fields }`. A form's page is left alone: its labels are the form's.
 */
function typedLine(body) {
  const html = /```html[^\n]*\n([\s\S]*?)\n```/.exec(String(body ?? ""))?.[1] ?? "";
  if (html === "" || /data-context-form/i.test(html)) return "";
  const words = html
    .replace(/<!--[\s\S]*?-->|<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>|\{[^{}]*\}|&[a-z#0-9]+;/gi, " ")
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
  const pictures = [...html.matchAll(/<img\b[^>]*\bsrc\s*=\s*["']?([^"'\s>]*)/gi)].filter((found) => found[1] !== "" && !found[1].includes("{")).length;
  if (words < TYPED_WORDS && pictures < TYPED_PICTURES) return "";
  const held = [words < TYPED_WORDS ? null : `${words} words`, pictures < TYPED_PICTURES ? null : `${pictures} pictures`].filter(Boolean).join(" and ");
  return (
    `. This HTML holds ${held} itself, where people can't edit them in the app: move the page's words, links and pictures into the page's note, one ## per section, ` +
    "and draw them here with { content } or { each s in page.sections }…{ s.heading } { s.content }…{ end }"
  );
}

/** A picture, or the editor's alignment comment beside one. Bounded, so a long line of `![` costs nothing. */
const PICTURE = /!\[\[[^[\]]{1,500}\]\]|!\[[^[\]]{0,500}\]\([^()]{1,500}\)/g;
const ALIGNED = /<!-- context:[^<>]{0,100}-->/g;

/**
 * How a page's pictures in a row come out, as a line, or "" when it has none (2026-12-31: asked for "a grid of these
 * photos", Tex wrote them one after another and said they were added; nothing told it they would only stack). A line
 * of pictures is one `<figure class="images">` and each line its own (`parseImageLine`, `designHtml.ts`), so only
 * pictures on one line can be a grid.
 */
function rowLine(body) {
  let fenced = false;
  let run = { pictures: 0, lines: 0 };
  let most = run;
  for (const line of String(body ?? "").split("\n")) {
    if (line.trimStart().startsWith("```")) fenced = !fenced;
    else if (line.trim() === "") continue;
    const pictures = fenced ? 0 : (line.match(PICTURE)?.length ?? 0);
    const alone = pictures > 0 && line.replace(PICTURE, "").replace(ALIGNED, "").trim() === "";
    run = alone ? { pictures: run.pictures + pictures, lines: run.lines + 1 } : { pictures: 0, lines: 0 };
    if (run.pictures > most.pictures) most = run;
  }
  if (most.pictures < 2) return "";
  const css = "`figure.images { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px }`";
  const now = most.lines === 1 ? "share one line, so they are one <figure class=\"images\">" : "follow each other on separate lines, so each line is its own <figure class=\"images\">, stacked";
  const how = most.lines === 1 ? `the page's layout needs a stylesheet with ${css}` : `put them all on ONE line with spaces between, and give the page's layout a stylesheet with ${css}`;
  return `. ${most.pictures} pictures ${now}. For a grid, ${how}; if they asked for one, do that or say it isn't one yet`;
}

/** One line for a save under `website/`, or null for any other note. */
export function websiteSaveLine(paths, body) {
  const inside = insideSite(paths);
  if (inside === null || inside === "" || !isNotePath(inside)) return null;
  const name = inside.split("/").pop();
  if (inside === "layout.html.md") return `website: the frame around every page; saved, not live until you publish: ${PUBLISH}`;
  if (/\.css\.md$/i.test(name)) return `website: a stylesheet on every page; saved, not live until you publish: ${PUBLISH}`;
  if (/\.js\.md$/i.test(name)) return "website: a script; sites run no scripts yet, so it draws nothing";
  if (/\.html\.md$/i.test(name)) {
    const layout = name.replace(/\.html\.md$/i, "");
    return `website: the layout pages pick with layout: ${layout} (or, if none does, an HTML page at /${layout}); saved, not live until you publish: ${PUBLISH}${typedLine(body)}`;
  }
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(body ?? ""))?.[1] ?? "";
  const address = addressOf(inside);
  if (/^draft:\s*true\s*$/im.test(front)) {
    return `website: the page ${address}, marked draft: true, so publishing leaves it out until that line goes`;
  }
  return `website: the page ${address}; saved, not live until you publish: ${PUBLISH}${rowLine(body)}`;
}
