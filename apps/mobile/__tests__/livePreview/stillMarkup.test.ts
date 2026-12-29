/**
 * @jest-environment jsdom
 */
import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { livePreview, markdownLanguage } from "../../features/console/files/livePreview";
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

  test("a link keeps the look of one and goes nowhere", () => {
    expect(body(`<a class="btn" href="${AWAY}" ping="${AWAY}">Go</a><a href="#part">Part</a><a>none</a>`)).toBe('<a class="btn" href="#">Go</a><a href="#part">Part</a><a>none</a>');
  });

  test("maths, without the copy of it a page may carry beside it", () => {
    const half = "<mfrac><mn>1</mn><mn>2</mn></mfrac>";
    expect(body(`<math display="block"><semantics>${half}<annotation encoding="application/x-tex">\\frac12</annotation><annotation-xml encoding="text/html"><p>x</p></annotation-xml></semantics></math>`)).toBe(`<math display="block"><semantics>${half}</semantics></math>`);
    expect(body(`<math href="${AWAY}"><mi href="${AWAY}">x</mi><maction actiontype="toggle"><mn>1</mn></maction></math>`)).toBe("<math><mi>x</mi><mn>1</mn></math>");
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

/**
 * Names a form's field, or a named element, can hide from whoever reads them
 * off the form or the document. jsdom hides fewer of them than a browser, so
 * these cases also pass on a filter that reads them directly: the one that
 * fails there is the same case in `e2e/webkit/stillPreview.spec.ts`.
 */
const NAMES = ["attributes", "localName", "namespaceURI", "childNodes", "replaceWith", "remove", "removeAttribute", "getAttribute", "querySelectorAll", "documentElement", "outerHTML"];

describe("an element named like a property the filter reads", () => {
  test.each(NAMES)("%s: the form still draws, and is still cleared", (name) => {
    for (const fields of [1, 2]) {
      const drawn = stillMarkup(`<p>before</p><form action="${AWAY}" background="${AWAY}">${`<input name="${name}">`.repeat(fields)}</form><img name="${name}" src="${AWAY}"><p>after</p>`);
      expect(drawn).toContain(`<input name="${name}">`);
      expect(drawn).toContain("<p>before</p>");
      expect(drawn).toContain("<p>after</p>");
      expect(drawn).not.toContain("other.test");
    }
  });

  test("a note with one opens, with the words around the mock", () => {
    for (const name of NAMES) {
      const doc = `before\n\n\`\`\`html-preview\n<form><input name=${name}></form>\n\`\`\`\n\nafter`;
      const view = new EditorView({ state: EditorState.create({ doc, extensions: [markdownLanguage(), livePreview()] }), parent: document.body });
      expect(view.dom.textContent).toContain("before");
      expect(view.dom.textContent).toContain("after");
      expect(view.dom.querySelector("iframe")!.getAttribute("srcdoc")).toContain(`name="${name}"`);
      view.destroy();
    }
  });
});

describe("a page the filter cannot read", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test("is blank, and never throws at the editor that is drawing it", () => {
    jest.spyOn(DOMParser.prototype, "parseFromString").mockImplementation(() => {
      throw new RangeError("too deep");
    });
    expect(stillMarkup("<p>x</p>")).toBe("");
  });
});
