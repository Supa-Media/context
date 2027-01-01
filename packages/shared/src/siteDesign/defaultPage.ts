/**
 * The default look of a published website, as HTML the router can send.
 *
 * A site with no design of its own is drawn in the app by `WebsitePage`,
 * `SiteFrame` and `NoteBody` (`apps/mobile/features/site`). This draws the same
 * page from the same answer without the app: same parser, same sizes, same
 * colours. The app's drawing stays for the phone apps, members-only pages and
 * "Nothing here", so a change to one is a change to both:
 * `apps/mobile/__tests__/defaultSitePage.test.ts` draws one page both ways and
 * compares every run of text: words, faces, sizes, colours, padding, margins.
 * It does not see gaps, heights or pictures, so look at both for those.
 *
 * Every word is escaped and every link was vetted by the parser. Nothing a
 * site writes becomes markup.
 */

import { reportMailto } from "../contentReport";
import { noteTitle, parseNote, type Block, type Inline } from "../notePage/markdown";
import type { ResolvedWebsitePage } from "../websiteContract";
import { escapeHtml } from "./entities";
import type { DesignPictures } from "./pageHtml";
import { sitePlayerLink } from "./players";

type Page = Extract<ResolvedWebsitePage, { kind: "page" }>;

const PLATFORM = "https://context.lc";

/** The app's palette, by the names its tokens have. */
export const DEFAULT_LOOK_COLORS = {
  light: {
    ground: "#FFFDF9",
    text: "#1A1714",
    text2: "#4A443C",
    muted: "#635C52",
    line: "rgba(26,23,20,0.09)",
    noteLink: "#3B5BDB",
    markWash: "rgba(255,229,0,0.42)",
    well: "#EDE9E1",
    cardSurface: "#FFFDF9",
    accent: "#2A45CF",
    primaryFill: "#2A45CF",
    primaryLabel: "#FFFDF9",
  },
  dark: {
    ground: "#100F0E",
    text: "#EDE8E0",
    text2: "#C3BCB2",
    muted: "#A79F95",
    line: "rgba(237,232,224,0.07)",
    noteLink: "#7087EA",
    markWash: "rgba(255,226,64,0.26)",
    well: "#0A0908",
    cardSurface: "#191715",
    accent: "#8A9BF2",
    primaryFill: "#EDE8E0",
    primaryLabel: "#1A1714",
  },
} as const;

export const DEFAULT_LOOK_FACES = {
  body: '"Instrument Sans", ui-sans-serif, system-ui, -apple-system, sans-serif',
  mono: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
  serif: '"Instrument Serif", ui-serif, Georgia, serif',
} as const;

const colors = (scheme: keyof typeof DEFAULT_LOOK_COLORS) =>
  Object.entries(DEFAULT_LOOK_COLORS[scheme])
    .map(([name, value]) => `--${name}:${value}`)
    .join(";");

const serif = (size: number, line: number, spacing: string) =>
  `font-family:${DEFAULT_LOOK_FACES.serif};font-weight:400;font-size:${size}px;line-height:${line}px;letter-spacing:${spacing};text-wrap:balance`;

/** Three layouts, by the window's width: a phone, from 640 a tablet, from 1024 a desktop (`SiteFrame.tsx`). */
export const DEFAULT_LOOK_CSS = [
  `:root{${colors("light")};color-scheme:light}`,
  `@media (prefers-color-scheme:dark){:root{${colors("dark")};color-scheme:dark}}`,
  // The person's own Light or Dark, where they are signed in (`appearance.ts`).
  `:root[data-appearance="light"]{${colors("light")};color-scheme:light}`,
  `:root[data-appearance="dark"]{${colors("dark")};color-scheme:dark}`,
  "html:root,html:root body{background:var(--ground)}html:root body{color-scheme:inherit}",
  ':root[data-appearance="light"] ::selection{background:rgba(42,69,207,.20);color:#1A1714}',
  ':root[data-appearance="dark"] ::selection{background:rgba(138,155,242,.32);color:#EDE8E0}',
  `.site,.site *{box-sizing:border-box;margin:0;padding:0}`,
  `.site{min-height:100vh;min-height:100dvh;display:flex;flex-direction:column;align-items:center;padding:0 22px;color:var(--text);font-family:${DEFAULT_LOOK_FACES.body};font-size:15px;line-height:23.25px;-webkit-text-size-adjust:100%;text-size-adjust:100%;white-space:pre-wrap;overflow-wrap:break-word}`,
  ".site a{color:var(--noteLink);text-decoration:none}",
  ".site a:hover,.site button:hover{cursor:pointer}",
  // The header.
  ".top{width:100%;max-width:640px;flex:none;display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-rows:72px auto;align-items:center;column-gap:16px}",
  ".site a.name{font-size:17px;line-height:22px;letter-spacing:-.2px;padding:8px 0;min-width:0;justify-self:start}",
  ".site a.name:hover,.site a.more:hover,.site a.report:hover,.site a.name:focus-visible,.site a.more:focus-visible,.site a.report:focus-visible{color:var(--text)}",
  ".site .menu{font:inherit;font-size:15px;color:var(--muted);background:none;border:0;padding:10px 0 10px 16px;margin-right:-4px;flex:none;position:relative}",
  ".site .menu::after{content:\"\";position:absolute;inset:-8px}",
  ".site nav{display:none}",
  ".site.open nav{display:block;grid-column:1/-1;padding:4px 0 12px;border-bottom:1px solid var(--line)}",
  ".site nav a{display:flex;flex-direction:column;justify-content:center;min-height:44px;padding:10px 0;font-size:17px;color:var(--muted)}",
  '.site nav a[aria-current="page"]{color:var(--noteLink)}',
  // The page.
  ".site main{width:100%;max-width:640px;padding:48px 0 72px}",
  ".site.open main{padding-top:32px}",
  ".measure{width:100%;max-width:640px;display:flex;flex-direction:column;gap:24px}",
  ".body{display:flex;flex-direction:column;gap:24px}",
  `.site h1{${serif(44, 48.4, "-.6px")}}`,
  `.site h1.title{${serif(36, 39.6, "-.6px")}}`,
  `.site h2{${serif(26, 31.2, "-.6px")};margin-top:40px}`,
  `.site h3{${serif(21, 27.3, "-.6px")};margin-top:20px}`,
  ".site h4,.site h5,.site h6{font-weight:600;letter-spacing:-.28px}",
  ".site h4{font-size:18px;line-height:25.2px;margin-top:16px}",
  ".site h5{font-size:16px;line-height:22.4px;margin-top:14px}",
  ".site h6{font-size:14px;line-height:19.6px;margin-top:14px;color:var(--muted)}",
  ".site p,.site li,.site blockquote{font-size:18px;line-height:29.7px}",
  ".site ul,.site ol{list-style:none;display:flex;flex-direction:column;gap:10px}",
  ".site li{display:flex;gap:8px;align-items:flex-start}",
  ".site li>span{flex:none;min-width:14px;color:var(--muted)}",
  ".site li>div{flex:1 1 auto;min-width:0}",
  ".site blockquote{border-left:2px solid var(--muted);padding:2px 0 2px 18px;color:var(--muted);font-style:italic}",
  ".site strong{color:var(--text);font-weight:600}",
  ".site s{color:var(--muted)}",
  ".site mark{background:var(--markWash);color:var(--text)}",
  `.site code,.site kbd,.site pre{font-family:${DEFAULT_LOOK_FACES.mono}}`,
  ".site code{font-size:15px;color:var(--text)}",
  ".site kbd{font-size:12px;color:var(--text);background:var(--well);border:1px solid var(--line);border-radius:6px;padding:0 5px}",
  ".site pre{white-space:pre-wrap;font-size:14px;line-height:22.4px;color:var(--text2);background:var(--cardSurface);border-radius:6px;padding:14px 16px}",
  ".site hr{border:0;height:1px;background:var(--line);margin:8px 0}",
  ".site .grid{border:1px solid var(--line);border-radius:6px;overflow:hidden}",
  // Rows laid out as the app lays them, each on its own, so a long word widens its own cell and not the column.
  ".site table,.site thead,.site tbody{display:block}.site tr{display:flex}",
  ".site table{font-size:13px;line-height:23.25px;color:var(--text2)}",
  ".site th,.site td{flex:1 1 0;padding:9px 12px;text-align:left;font-weight:400}",
  ".site thead{background:var(--well)}.site th{color:var(--text);font-weight:600}",
  ".site tbody tr{border-top:1px solid var(--line)}",
  ".site img.emoji{width:20px;height:20px;object-fit:contain;margin-bottom:-3px;vertical-align:baseline}",
  ".site .pictures{display:flex;flex-wrap:wrap;gap:8px}",
  // The app holds a square for a picture and fits it inside (`ImageRow.tsx`).
  ".site .pictures img{display:block;max-width:100%;aspect-ratio:1;object-fit:contain;border-radius:6px}",
  ".site .missing{color:var(--muted);font-style:italic}",
  ".site .buttons{display:flex;flex-wrap:wrap;align-items:center;gap:18px;margin:6px 0}",
  ".site a.button{display:flex;align-items:center;max-width:100%;height:36px;padding:0 14px;border:1px solid var(--primaryFill);border-radius:10px;background:var(--primaryFill);color:var(--primaryLabel);font-size:13px;line-height:18.2px;font-weight:600;transition:opacity 120ms cubic-bezier(.2,0,0,1)}",
  ".site a.button>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
  ".site a.button:hover{opacity:.9}",
  ".site a.button:focus-visible{outline:2px solid var(--accent);outline-offset:1px}",
  ".site a.more{font-size:13px;padding:8px 0}",
  // The footer.
  ".site footer{width:100%;max-width:640px;display:flex;padding:16px 0 32px;font-size:13px;line-height:18px;color:var(--muted)}",
  ".site footer a{color:var(--muted)}",
  ".site footer .own{display:none}",
  ".site footer .links{display:flex;gap:20px}",
  ".site a.report{padding:8px 0}",
  "@media (min-width:640px){.site{padding:0 40px}.top,.site main,.site footer{max-width:1200px}.top{display:flex;justify-content:space-between;gap:16px;height:72px}.site .menu{display:none}" +
    ".site nav,.site.open nav{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:26px;flex:0 1 auto;min-width:0;padding:0;border:0}" +
    ".site nav a{display:block;min-height:0;padding:0;font-size:15px}.site main,.site.open main{flex:1 0 auto;padding:80px 0 96px}" +
    `.site h1.title{${serif(44, 48.4, "-.6px")}}` +
    ".site footer{justify-content:space-between;align-items:baseline;padding-top:24px}.site footer .own{display:block}}",
  "@media (min-width:1024px){.site{padding:0 56px}.top{height:96px}.site a.name{font-size:19px;line-height:24px;letter-spacing:-.3px}" +
    ".site nav,.site.open nav{gap:32px}.site nav a{font-size:16px}.site main,.site.open main{padding:112px 0 128px}.measure{max-width:680px;gap:32px}.body{gap:28px}" +
    `.site h1,.site h1.title{${serif(64, 67.2, "-1.2px")}}.site h2{${serif(30, 36, "-.6px")};margin-top:56px}` +
    ".site p,.site li,.site blockquote{font-size:19px;line-height:30.4px}.site h4{font-size:19px;line-height:26.6px}" +
    // On a desktop the app draws a marker and a quote in the text's own colour, upright (`makeSiteWideStyles`).
    ".site li>span{color:var(--text);min-width:0}.site blockquote{color:var(--text);font-style:normal}.site footer{padding-bottom:40px}}",
].join("\n");

/** Opens the phone's menu. Part of the page's one script (`infra/router/src/finishedPage.ts`). */
export const DEFAULT_LOOK_SCRIPT = `(function(){
var s=document.querySelector(".site"),b=document.querySelector(".menu"),r=document.querySelector("a.report");
if(b)b.addEventListener("click",function(){var o=s.classList.toggle("open");b.setAttribute("aria-expanded",String(o));b.textContent=o?"Close":"Menu"});
if(r)r.href=r.href.split("?")[0]+"?subject="+encodeURIComponent(("Report: "+location.href).slice(0,300));
})();`;

/** A link of the page's own: one to this site stays in the tab, any other opens beside it, as in the app. */
function anchor(href: string, body: string, name = ""): string {
  const away = /^(?:\/|tel:)/i.test(href) ? "" : ' target="_blank" rel="noopener noreferrer"';
  return `<a${name === "" ? "" : ` class="${name}"`} href="${escapeHtml(href)}"${away}>${body}</a>`;
}

function runs(items: readonly Inline[], pictures: DesignPictures): string {
  return items
    .map((run) => {
      const words = escapeHtml(run.text);
      switch (run.kind) {
        case "strong":
          return `<strong>${words}</strong>`;
        case "em":
          return `<em>${words}</em>`;
        case "strike":
          return `<s>${words}</s>`;
        case "mark":
          return `<mark>${words}</mark>`;
        case "underline":
          return `<u>${words}</u>`;
        case "code":
          return `<code>${words}</code>`;
        case "kbd":
          return `<kbd>${words}</kbd>`;
        case "emoji": {
          const picture = pictures.emoji[run.name];
          return picture === undefined ? words : `<img class="emoji" src="${escapeHtml(picture)}" alt="${words}">`;
        }
        case "link":
        case "button":
          return anchor(run.href, words);
        default:
          return words;
      }
    })
    .join("");
}

/** A paragraph that is only buttons, and the spaces between them (`isButtonRow` in `NoteBody.tsx`). */
function buttonsIn(content: readonly Inline[]): Extract<Inline, { kind: "button" }>[] | null {
  const buttons = content.filter((run) => run.kind === "button");
  const only = content.every((run) => run.kind === "button" || (run.kind === "text" && run.text.trim() === ""));
  return only && buttons.length > 0 ? buttons : null;
}

const JUSTIFY = { left: "flex-start", center: "center", right: "flex-end" } as const;

function block(item: Block, pictures: DesignPictures): string {
  switch (item.kind) {
    case "heading":
      return `<h${item.level}>${runs(item.content, pictures)}</h${item.level}>`;
    case "paragraph": {
      const buttons = buttonsIn(item.content);
      if (buttons === null) return `<p>${runs(item.content, pictures)}</p>`;
      // The app's rule for a row of actions: one button, the rest links.
      const drawn = buttons.map((run, index) =>
        index === 0 ? anchor(run.href, `<span>${escapeHtml(run.text)}</span>`, "button") : anchor(run.href, escapeHtml(run.text), "more"),
      );
      return `<div class="buttons">${drawn.join("")}</div>`;
    }
    case "bullet":
    case "ordered": {
      const tag = item.kind === "bullet" ? "ul" : "ol";
      const rows = item.items.map(
        (words, index) => `<li><span aria-hidden="true">${tag === "ul" ? "•" : `${index + 1}.`}</span><div>${runs(words, pictures)}</div></li>`,
      );
      return `<${tag} role="list">${rows.join("")}</${tag}>`;
    }
    case "quote":
      return `<blockquote><p>${runs(item.content, pictures)}</p></blockquote>`;
    case "code":
      // A browser drops one line break after `<pre>`: this one, not the block's own first empty line.
      return `<pre>\n${escapeHtml(item.text)}</pre>`;
    case "rule":
      return "<hr>";
    case "player": {
      const { text, href } = sitePlayerLink(item.player);
      return `<p>${anchor(href, text)}</p>`;
    }
    case "images": {
      const drawn = item.images.map((image) => {
        const src = pictures.images[image.target];
        const alt = escapeHtml(image.alt === "" ? image.target : image.alt);
        if (src === undefined) return `<span class="missing">${alt}</span>`;
        return `<img src="${escapeHtml(src)}" alt="${alt}" style="width:${image.width === null ? "100%" : `${Number(image.width)}px`}">`;
      });
      return `<div class="pictures" style="justify-content:${JUSTIFY[item.align]}">${drawn.join("")}</div>`;
    }
    case "table": {
      const cells = (row: readonly Inline[][], tag: "th" | "td") => row.map((cell) => `<${tag} role="${tag === "th" ? "columnheader" : "cell"}">${runs(cell, pictures)}</${tag}>`).join("");
      return `<div class="grid"><table role="table"><thead role="rowgroup"><tr role="row">${cells(item.header, "th")}</tr></thead><tbody role="rowgroup">${item.rows
        .map((row) => `<tr role="row">${cells(row, "td")}</tr>`)
        .join("")}</tbody></table></div>`;
    }
  }
}

/** A page's address on its own site, as a link. The router writes it for the host it is sent from. */
const linkTo = (routePath: string) => routePath.split("/").map(encodeURIComponent).join("/");

/** The page inside `<body>`, with its site's name, menu and footer. */
export function defaultPageHtml(view: Page, handle: string, pictures: DesignPictures): string {
  const name = escapeHtml(view.siteName);
  const parsed = parseNote(view.markdown).blocks;
  // The page's own first heading is its title. A homepage without one has none: the header names the site already.
  const own = noteTitle(parsed);
  const title = own ?? (view.routePath === "/" ? null : view.title);
  const blocks = own === null ? parsed : parsed.slice(1);
  const menu = view.navigation
    .map((item) => `<a href="${escapeHtml(linkTo(item.routePath))}"${item.routePath === view.routePath ? ' aria-current="page"' : ""}>${escapeHtml(item.title)}</a>`)
    .join("");
  const nav = menu === "" ? "" : `<nav id="menu">${menu}</nav>`;
  return [
    '<div class="site"><header class="top">',
    `<a class="name" href="/">${name}</a>`,
    menu === "" ? "" : `<button class="menu" type="button" aria-expanded="false" aria-controls="menu">Menu</button>`,
    nav,
    '</header><main><div class="measure">',
    title === null ? "" : `<h1 class="title">${escapeHtml(title)}</h1>`,
    `<div class="body">${blocks.map((item) => block(item, pictures)).join("")}</div>`,
    `</div></main><footer><span class="own">© ${name}</span><span class="links">`,
    `<a class="report" aria-label="Report this page" href="${escapeHtml(reportMailto(`${PLATFORM}/@${handle}${view.routePath}`))}">Report</a>`,
    `<a href="${PLATFORM}" target="_blank" rel="noopener">Made with Context</a>`,
    "</span></footer></div>",
  ].join("");
}
