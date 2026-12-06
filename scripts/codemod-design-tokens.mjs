#!/usr/bin/env node
/**
 * Standardized UI step 2 (Urkel, 2026-12-06): moves hand-set type sizes and
 * corner radii onto the design tokens, file by file.
 *
 *   node scripts/codemod-design-tokens.mjs <file> [<file> ...]
 *   node scripts/codemod-design-tokens.mjs --dry <file>     (prints what it would change)
 *   node scripts/codemod-design-tokens.mjs --only=radius <file> ...  (or --only=type)
 *   node scripts/codemod-design-tokens.mjs --self-test
 *
 * It reads each file with the TypeScript parser, so it only touches real code:
 *
 *   - `fontSize: 13` and `borderRadius: 12` (any `border...Radius` key) with a
 *     numeric literal become `fontSize: typeScale.ui` and `borderRadius: radii.card`;
 *   - inside a template literal (a CSS sheet), `font-size: 13px` and
 *     `border-radius: 12px` become `font-size: ${typeScale.ui}px` and
 *     `border-radius: ${radii.card}px`. A plain quoted string is never touched,
 *     because an interpolation there would print as text.
 *
 * Each value goes to the nearest token, the step-2 rule. A value more than one
 * step from every token is left as it is and listed, for a person to decide:
 * those are mostly drawing geometry (a 2px bar, a 3px swatch), not corners.
 *
 * Type sizes go to the pointer scale (`pointerType`: label 11, meta 12, ui 13,
 * lede 15, body 16, h3 19, h2 23, title 30, page 34, display 40; from `tokens/typeScale`, which has no React Native import). Corners go
 * to the nested family (`radii`: inner 6 as `sm`, container 10 as `card`,
 * outer 16 as `tile`, and `pill`).
 *
 * Colours and shadows are not mapped here: which palette role a hex stands for
 * is a reading of the screen, not arithmetic, so those are done by hand.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TOKENS = join(ROOT, "apps/mobile/features/design/tokens");

/** Hand-set size → pointerType role. Missing sizes are flagged. */
export const TYPE = {
  10.5: "label", 11: "label", 11.5: "label",
  12: "meta", 12.5: "meta",
  13: "ui", 13.5: "ui", 14: "ui",
  15: "lede", 15.5: "lede",
  16: "body", 17: "body",
  18: "h3", 19: "h3", 20: "h3",
  22: "h2", 23: "h2", 24: "h2",
  28: "title", 30: "title", 32: "title",
  34: "page", 36: "page",
  40: "display",
};

/** Hand-set corner → radii name. Missing corners are flagged. */
export const RADIUS = {
  6: "sm", 7: "sm", 8: "sm",
  9: "card", 10: "card", 11: "card", 12: "card", 13: "card",
  14: "tile", 15: "tile", 16: "tile", 18: "tile", 20: "tile",
  99: "pill", 100: "pill", 999: "pill", 9999: "pill",
};

const CSS_FONT = /(font-size\s*:\s*)(\d+(?:\.\d+)?)px/g;
const CSS_RADIUS = /(border(?:-[a-z]+)*-radius\s*:\s*)(\d+(?:\.\d+)?)px((?:\s+\d+(?:\.\d+)?px)*)/g;

/** The local names a file already binds to the two tokens, if any. */
function boundNames(source) {
  const names = { radii: null, type: null };
  for (const st of source.statements) {
    if (!ts.isImportDeclaration(st) || !st.importClause?.namedBindings || !ts.isNamedImports(st.importClause.namedBindings)) continue;
    const from = st.moduleSpecifier.text;
    if (!/design(\/tokens|\/index)?$|tokens\/radii$|tokens\/typography$|^\.\.?\/?(\.\.\/)*$|\/design$/.test(from) && !from.endsWith("/tokens")) continue;
    for (const el of st.importClause.namedBindings.elements) {
      const imported = (el.propertyName ?? el.name).text;
      if (imported === "radii") names.radii = el.name.text;
      if (imported === "pointerType") names.type = el.name.text;
    }
  }
  return names;
}

/** Rewrites one file's text. Returns { text, changed, flagged, need }. */
export function transform(text, fileName = "x.ts", kinds = { type: true, radius: true }) {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, fileName.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const bound = boundNames(source);
  const R = bound.radii ?? "radii";
  const T = bound.type ?? "typeScale";
  const edits = [];
  const flagged = [];
  const need = { radii: false, type: false };
  const line = (pos) => source.getLineAndCharacterOfPosition(pos).line + 1;

  function cssPiece(node, start, raw) {
    let out = raw;
    if (kinds.type) out = out.replace(CSS_FONT, (m, k, n, off) => {
      const role = TYPE[n];
      if (!role) return flagged.push(`${line(start + off)}: font-size ${n}px`), m;
      need.type = true;
      return `${k}\${${T}.${role}}px`;
    });
    if (kinds.radius) out = out.replace(CSS_RADIUS, (m, k, n, rest, off) => {
      const name = RADIUS[n];
      if (!name) return flagged.push(`${line(start + off)}: border-radius ${n}px`), m;
      const tail = (rest ?? "").replace(/(\s+)(\d+(?:\.\d+)?)px/g, (mm, sp, v) => (RADIUS[v] ? `${sp}\${${R}.${RADIUS[v]}}px` : Number(v) === 0 ? mm : (flagged.push(`${line(start + off)}: border-radius part ${v}px`), mm)));
      need.radii = true;
      return `${k}\${${R}.${name}}px${tail}`;
    });
    if (out !== raw) edits.push([start, start + raw.length, out]);
  }

  function visit(node) {
    if (ts.isPropertyAssignment(node) && ts.isNumericLiteral(node.initializer)) {
      const key = node.name.getText(source);
      const n = node.initializer.text;
      if (key === "fontSize" && kinds.type) {
        const role = TYPE[n];
        if (role) {
          need.type = true;
          edits.push([node.initializer.getStart(source), node.initializer.getEnd(), `${T}.${role}`]);
        } else flagged.push(`${line(node.getStart(source))}: fontSize ${n}`);
      } else if (/^border\w*Radius$/.test(key) && Number(n) !== 0 && kinds.radius) {
        const name = RADIUS[n];
        if (name) {
          need.radii = true;
          edits.push([node.initializer.getStart(source), node.initializer.getEnd(), `${R}.${name}`]);
        } else flagged.push(`${line(node.getStart(source))}: ${key} ${n}`);
      }
    }
    if (ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      // The raw text between the delimiters: ` or } before, ` or ${ after.
      const start = node.getStart(source) + 1;
      const end = node.getEnd() - (ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateTail(node) ? 1 : 2);
      cssPiece(node, start, text.slice(start, end));
    }
    ts.forEachChild(node, visit);
  }
  visit(source);

  let out = text;
  for (const [a, b, s] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + s + out.slice(b);

  // Straight from the token's own module, not the facade: a sheet that ships in
  // the editor's web bundle must not pull React Native in with it.
  const statements = [];
  const spec = (mod) => {
    const rel = relative(dirname(join(ROOT, fileName)), join(TOKENS, mod)).replace(/\\/g, "/");
    return rel.startsWith(".") ? rel : "./" + rel;
  };
  if (need.radii && !bound.radii) statements.push(`import { radii } from "${spec("radii")}";\n`);
  if (need.type && !bound.type) statements.push(`import { pointerType as typeScale } from "${spec("typeScale")}";\n`);
  if (statements.length > 0) {
    const lastImport = [...source.statements].filter(ts.isImportDeclaration).pop();
    const at = lastImport ? lastImport.getEnd() + 1 : 0;
    out = out.slice(0, at) + statements.join("") + out.slice(at);
  }
  return { text: out, changed: out !== text, flagged };
}

function selfTest() {
  const a = transform('const s = { fontSize: 13, borderRadius: 12, padding: 4 };\n', "apps/mobile/features/x/a.ts");
  if (!a.text.includes("fontSize: typeScale.ui") || !a.text.includes("borderRadius: radii.card")) throw new Error("self-test: style keys");
  if (!a.text.startsWith('import { radii } from "../design/tokens/radii";\nimport { pointerType as typeScale } from "../design/tokens/typeScale";')) throw new Error("self-test: import added " + a.text);
  const b = transform("const css = `.a{font-size:12.5px;border-radius:14px 14px 0 0}`;\n", "apps/mobile/features/x/b.ts");
  if (!b.text.includes("font-size:${typeScale.meta}px") || !b.text.includes("border-radius:${radii.tile}px ${radii.tile}px 0 0")) throw new Error("self-test: css " + b.text);
  const c = transform('const s = ".a{font-size:13px}";\nconst o = { borderRadius: 3 };\n', "apps/mobile/features/x/c.ts");
  if (c.changed || c.flagged.length !== 1) throw new Error("self-test: quoted strings and far values are left");
  const d = transform('import { radii, pointerType as t } from "../design";\nconst o = { borderRadius: 8, fontSize: 19 };\n', "apps/mobile/features/x/d.ts");
  if (!d.text.includes("radii.sm") || !d.text.includes("t.h3") || d.text.split("import").length !== 2) throw new Error("self-test: existing bindings reused " + d.text);
  console.log("codemod-design-tokens self-test passed");
}

const args = process.argv.slice(2);
if (args[0] === "--self-test") selfTest();
else if (args.length > 0) {
  const dry = args.includes("--dry");
  const only = args.find((a) => a.startsWith("--only="))?.slice(7);
  const kinds = { type: !only || only === "type", radius: !only || only === "radius" };
  for (const file of args.filter((a) => !a.startsWith("--"))) {
    const rel = relative(ROOT, join(process.cwd(), file)).replace(/\\/g, "/");
    const { text, changed, flagged } = transform(readFileSync(file, "utf8"), rel, kinds);
    if (changed && !dry) writeFileSync(file, text);
    console.log(`${rel}: ${changed ? "changed" : "unchanged"}${flagged.length ? `; left for a person: ${flagged.join(", ")}` : ""}`);
  }
}
