// Prints every element of a `maestro hierarchy` dump whose label ends in ", note" or "read only".
const fs = require("fs");
const raw = fs.readFileSync(process.argv[2], "utf8");
const root = JSON.parse(raw.slice(raw.indexOf("{")));
const said = (a) => a.accessibilityText || a.title || a.text || "";
const texts = (n, out = []) => { const t = said(n.attributes || {}) || (n.attributes || {}).value; if (t) out.push(t.slice(0, 60)); (n.children || []).forEach((c) => texts(c, out)); return out; };
let hits = 0;
(function walk(n, depth) {
  const a = n.attributes || {};
  if (Object.values(a).some((v) => /, (note|read only)$/.test(v))) {
    hits += 1;
    console.log(JSON.stringify({ depth, attributes: a, children: (n.children || []).length, inside: texts(n).slice(1, 8) }));
  }
  (n.children || []).forEach((c) => walk(c, depth + 1));
})(root, 0);
console.log(`${hits} labelled element(s)`);
