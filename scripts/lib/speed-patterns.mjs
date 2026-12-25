/**
 * The slow patterns `scripts/check-app-speed.mjs` looks for, read from the syntax tree so a comment, a string or an odd
 * line break can't fool them. What each costs, with right and wrong code: docs/design/instant-screens.md.
 */
import ts from "typescript";

export const RULES = {
  serial: "waits for one call before starting the next, once per item in a loop. Ask once for the whole list; where no call takes one, a few at a time",
  waterfall: "waits for a call the next one doesn't need. Start both, then wait for both (Promise.all)",
  blank: "empties what is on screen before the new answer is here, which is the flicker. Keep the old content until the new one lands, or hold content by key",
  empty: "draws an empty page while something isn't known yet, so what was there goes blank. Keep the page that was there, or have the answer before the press",
  provider: "gives a context a new value on every draw, so everything reading it draws again. Wrap the value in useMemo",
  formatter: "builds a date or number formatter on every call. Build it once at the top of the file",
};
export const KINDS = Object.keys(RULES);

/** The reason a person gave for a pattern that has to stay: `// speed: in order, <why>`. See `excused`. */
const EXCUSE = /\/\/\s*speed:\s*\S+(?:\s+\S+){2,}/;

/** A loop over waits or tries has to go one at a time: that is what it is for. The whole name, so `msg` isn't `ms`. */
const RETRY = /^(?:(?:wait|delay|pause|retry|after)(?:Ms)?|attempt|tries|try|ms)$/i;
/** A call that only reads, by its name. Two writes in a row may need their order, so only reads count as a waterfall. */
const READS = /^(?:get|read|load|fetch|list|find|look|query|ask|head|count|resolve|need|current|is|has|can|may)(?![a-z])|^(?:lookup|needed|held)$/;
/** State that says how the last act went. Clearing it empties no content. */
const MESSAGE = /^set(?:\w*(?:Error|Failed|Failure|Notice|Problem|Said|Opening|Busy|Saving|Editable|Message|Status|Phase))$/;

const isFunction = (node) => ts.isFunctionLike(node) || ts.isClassStaticBlockDeclaration(node);

/** Every node under `root` that runs as part of it: a function written inside runs later, on its own. */
function within(root, visit) {
  const walk = (node) => {
    if (isFunction(node)) return false;
    if (visit(node)) return true;
    return ts.forEachChild(node, walk) ?? false;
  };
  return ts.forEachChild(root, walk) ?? false;
}

const awaitsACall = (node) => ts.isAwaitExpression(node) && ts.isCallExpression(unwrap(node.expression));

function unwrap(node) {
  let at = node;
  while (ts.isParenthesizedExpression(at) || ts.isAsExpression(at) || ts.isNonNullExpression(at) || ts.isSatisfiesExpression(at)) at = at.expression;
  return at;
}

/** `const a = await b(c)`: the names it binds and the call it waits for. */
function awaitedConst(statement) {
  if (!ts.isVariableStatement(statement) || statement.declarationList.declarations.length !== 1) return null;
  const [declared] = statement.declarationList.declarations;
  const value = declared.initializer && unwrap(declared.initializer);
  if (!value || !awaitsACall(value)) return null;
  const names = new Set();
  const bind = (name) => {
    if (ts.isIdentifier(name)) names.add(name.text);
    else for (const each of name.elements) if (ts.isBindingElement(each)) bind(each.name);
  };
  bind(declared.name);
  const call = unwrap(value.expression);
  return READS.test(calleeName(call)) ? { names, call } : null;
}

function mentions(root, names) {
  let found = false;
  const walk = (node) => {
    if (found) return;
    if (ts.isIdentifier(node) && names.has(node.text)) found = true;
    else ts.forEachChild(node, walk);
  };
  walk(root);
  return found;
}

const EMPTY_WORDS = new Set(["null", "undefined", "[]", "{}"]);
const calleeName = (call) => (ts.isIdentifier(call.expression) ? call.expression.text : ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : "");

/** `setNote(null);` straight in an effect that then goes to ask for the note again. */
function blanks(call, file) {
  if (!/^use(Layout)?Effect$/.test(calleeName(call))) return [];
  const [effect, deps] = call.arguments;
  if (!effect || !(ts.isArrowFunction(effect) || ts.isFunctionExpression(effect)) || !ts.isBlock(effect.body)) return [];
  // An effect that runs once has nothing on screen to empty.
  if (deps && ts.isArrayLiteralExpression(deps) && deps.elements.length === 0) return [];
  let asks = false;
  const look = (node) => {
    if (ts.isAwaitExpression(node) || (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "then")) asks = true;
    if (!asks) ts.forEachChild(node, look);
  };
  look(effect.body);
  if (!asks) return [];
  return effect.body.statements.filter((statement) => {
    if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) return false;
    const set = statement.expression;
    return ts.isIdentifier(set.expression) && /^set[A-Z]/.test(set.expression.text) && !MESSAGE.test(set.expression.text) && set.arguments.length === 1 && EMPTY_WORDS.has(set.arguments[0].getText(file));
  });
}

/**
 * `if (flag === undefined) return <View />;`: a page with nothing in it. A box with a size is not one: it keeps the space
 * for a picture on its way.
 */
function drawsEmpty(node, file) {
  if (!/(?:===|==) (?:undefined|null)\b/.test(node.expression.getText(file))) return false;
  const then = ts.isBlock(node.thenStatement) ? node.thenStatement.statements.at(-1) : node.thenStatement;
  const drawn = then && ts.isReturnStatement(then) && then.expression && unwrap(then.expression);
  if (!drawn || !ts.isJsxSelfClosingElement(drawn) || drawn.tagName.getText(file) !== "View") return false;
  const style = drawn.attributes.properties.find((each) => ts.isJsxAttribute(each) && each.name.getText(file) === "style");
  return !style || /\bflex: 1\b|\.(?:ground|fill|page|screen)\b/.test(style.getText(file));
}

/** `for (const wait of WAITS)` */
function retries(loop) {
  const made = loop.initializer;
  return ts.isVariableDeclarationList(made) && made.declarations.some((each) => ts.isIdentifier(each.name) && RETRY.test(each.name.text));
}

/**
 * `for (const part of chunks) await Promise.all(part.map(read))`: a few at a time, which is what the guide asks for. Only
 * when the item is itself the list being mapped: `Promise.all([a(id), b(id)])` still goes through the ids one by one.
 */
function takesAFew(call, loop) {
  if (!ts.isPropertyAccessExpression(call.expression) || !ts.isIdentifier(call.expression.expression) || call.expression.expression.text !== "Promise") return false;
  if (!/^all(?:Settled)?$/.test(calleeName(call)) || call.arguments.length !== 1 || !ts.isVariableDeclarationList(loop.initializer)) return false;
  const [{ name }] = loop.initializer.declarations;
  const mapped = unwrap(call.arguments[0]);
  if (!ts.isIdentifier(name) || !ts.isCallExpression(mapped) || calleeName(mapped) !== "map" || !ts.isPropertyAccessExpression(mapped.expression)) return false;
  const list = unwrap(mapped.expression.expression);
  return ts.isIdentifier(list) && list.text === name.text;
}

/** A reason on the line itself, or in the comment lines just above it. One at the end of the line above is for that line. */
function excused(lines, line) {
  if (EXCUSE.test(lines[line])) return true;
  for (let above = line - 1; above >= 0 && /^\s*\/\//.test(lines[above]); above--) if (EXCUSE.test(lines[above])) return true;
  return false;
}

/** A file with none of these holds no pattern, so it need not be parsed. */
const WORTH_READING = /\bawait\b|\.then\(|Provider\b|<View\b|\bIntl\.|toLocale(?:Date|Time)String/;

/** Every slow pattern in one file: `{ kind, line }`, first line 1. The gateway's own code is held to the two about waiting. */
export function findSlow(text, path = "a.tsx") {
  if (!WORTH_READING.test(text)) return [];
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, false, /x$/.test(path) || /\.js$/.test(path) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const lines = text.split("\n");
  const found = [];
  const add = (kind, node) => {
    const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line;
    if (excused(lines, line)) return;
    found.push({ kind, line: line + 1 });
  };
  const visit = (node, inFunction) => {
    // A counted loop (`for (let page = 0; …)`) usually needs each answer for the next: only a loop over a list counts.
    if (((ts.isForOfStatement(node) && !node.awaitModifier) || ts.isForInStatement(node)) && !retries(node)) {
      const waits = (each) => awaitsACall(each) && !takesAFew(unwrap(each.expression), node);
      if (within(node.statement, waits)) add("serial", node);
    }
    if (ts.isBlock(node) || ts.isSourceFile(node)) {
      for (let i = 1; i < node.statements.length; i++) {
        const before = awaitedConst(node.statements[i - 1]);
        const after = before && awaitedConst(node.statements[i]);
        if (after && !mentions(after.call, before.names)) add("waterfall", node.statements[i]);
      }
    }
    if (ts.isCallExpression(node)) for (const statement of blanks(node, file)) add("blank", statement);
    if (ts.isIfStatement(node) && drawsEmpty(node, file)) add("empty", node);
    if (ts.isJsxOpeningLikeElement(node) && /(?:^|\.)\w*Provider$/.test(node.tagName.getText(file))) {
      for (const each of node.attributes.properties) {
        if (!ts.isJsxAttribute(each) || each.name.getText(file) !== "value" || !each.initializer || !ts.isJsxExpression(each.initializer) || !each.initializer.expression) continue;
        const value = unwrap(each.initializer.expression);
        if (ts.isObjectLiteralExpression(value) || ts.isArrayLiteralExpression(value) || ts.isArrowFunction(value)) add("provider", each);
      }
    }
    if (ts.isNewExpression(node) && /^Intl\.\w+$/.test(node.expression.getText(file)) && inFunction) add("formatter", node);
    if (ts.isCallExpression(node) && /^toLocale(Date|Time)String$/.test(calleeName(node))) add("formatter", node);
    const inside = inFunction || isFunction(node);
    ts.forEachChild(node, (child) => visit(child, inside));
  };
  visit(file, false);
  return found;
}
