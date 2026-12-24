/**
 * @jest-environment jsdom
 */
import { describe, expect, test } from "@jest/globals";
import { stillMarkup } from "../../features/console/files/livePreview/stillMarkup";

/**
 * WHAT A STILL PREVIEW MAY DRAW (`docs/decisions/app-and-console/diagrams-recent-and-sharing.md`,
 * "A still preview's markup is cleared of what can reach an address").
 *
 * That nothing contacts another host is a browser's to show:
 * `e2e/webkit/stillPreview.spec.ts`.
 */

const body = (html: string) => /<body[^>]*>([\s\S]*)<\/body>/.exec(stillMarkup(html))![1];
const AWAY = "https://other.test/x";

describe("what draws is kept", () => {
  test("a page's own styles, classes, words and tables", () => {
    const html = '<style>h1{color:red}</style><h1 class="a" style="--x:1">Plan &amp; cost</h1><table><tbody><tr><td>1</td></tr></tbody></table><my-card>b</my-card>';
    expect(stillMarkup(html)).toContain("<style>h1{color:red}</style>");
    expect(stillMarkup(`<!doctype html><html lang="en"><body class="dark">${html}</body></html>`)).toMatch(/^<html lang="en">.*<body class="dark">/s);
    expect(body(html)).toContain('<h1 class="a" style="--x:1">Plan &amp; cost</h1><table><tbody><tr><td>1</td></tr></tbody></table><my-card>b</my-card>');
  });

  test("a summary's chart, as it is written", () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9" width="100%" role="img"><defs><pattern id="range" width="6" height="6"><path d="M0 6L6 0"></path></pattern></defs><style>.t{font:600 14px sans-serif}</style><text x="0" y="18" class="t">Cost</text><rect width="4" height="4" fill="url(#range)"></rect><use href="#range"></use></svg>';
    expect(body(svg)).toBe(svg);
  });

  test("a picture carried in the page", () => {
    expect(body('<img src="data:image/gif;base64,R0lGOD">')).toBe('<img src="data:image/gif;base64,R0lGOD">');
  });
});

describe("what can reach an address is not", () => {
  test.each([
    `<link rel="preconnect" href="${AWAY}">`,
    `<noscript><link rel="prerender" href="${AWAY}"></noscript>`,
    `<iframe src="${AWAY}"></iframe>`,
    `<iframe srcdoc="<link rel=prerender href=${AWAY}>"></iframe>`,
    `<div><template shadowrootmode="open"><iframe src="${AWAY}"></iframe></template></div>`,
    `<object data="${AWAY}"></object><embed src="${AWAY}">`,
    `<fencedframe src="${AWAY}"></fencedframe><portal src="${AWAY}"></portal>`,
    `<base href="${AWAY}"><meta http-equiv="refresh" content="0;url=${AWAY}">`,
    `<script src="${AWAY}"></script><script type="speculationrules">{"prefetch":[{"urls":["${AWAY}"]}]}</script>`,
    `<img src="${AWAY}" srcset="data:, ${AWAY} 2x"><video src="${AWAY}" poster="${AWAY}"></video>`,
    `<a href="${AWAY}" ping="${AWAY}">x</a><form action="${AWAY}"><button formaction="${AWAY}">x</button></form>`,
    `<svg><image href="${AWAY}"></image><a xlink:href="${AWAY}"><text>x</text></a><animate attributeName="href" to="${AWAY}"></animate></svg>`,
    `<svg><foreignObject><iframe src="${AWAY}"></iframe></foreignObject></svg>`,
    `<table background="${AWAY}"><tbody><tr><td>x</td></tr></tbody></table>`,
    `<not-yet><newframe src="${AWAY}">x</newframe></not-yet>`,
  ])("%s", (html) => {
    const drawn = stillMarkup(`<p>before</p>${html}<p>after</p>`);
    expect(drawn).not.toContain("other.test");
    expect(drawn).toContain("<p>before</p>");
    expect(drawn).toContain("<p>after</p>");
  });

  test("markup that means something else when it is parsed again is read again", () => {
    for (const html of [
      `<svg></p><style><a id="</style><iframe src='${AWAY}'></iframe>">`,
      `<math><mtext><table><mglyph><style><!--</style><iframe src="${AWAY}">`,
      `<form><math><mtext></form><form><mglyph><style></math><iframe src="${AWAY}">`,
      `<noscript><p title="</noscript><iframe src='${AWAY}'>">`,
    ]) {
      const again = new DOMParser().parseFromString(`<!doctype html>${stillMarkup(html)}`, "text/html");
      expect(again.querySelectorAll("iframe, link, script, object, embed")).toHaveLength(0);
    }
  });
});
