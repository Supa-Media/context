/**
 * The small, restricted language `execute` runs (SUPA-501, PR2). It is not JavaScript: a hand-written lexer and
 * recursive-descent parser accept only a bounded subset (const/let, if, for-of, while, return, break, continue,
 * functions/arrows, arrays/objects, few built-ins). No eval, new Function, import, require, regex, classes, try/catch,
 * prototype access or globals. The runtime walks this AST; a parse error carries a line, column and a short message.
 */

export class ExecuteSyntaxError extends Error {
  constructor(message, line, column) {
    super(`${message} at ${line}:${column}`);
    this.name = "ExecuteSyntaxError";
    this.line = line;
    this.column = column;
  }
}

const PUNCT = ["...", "===", "!==", "=>", "==", "!=", "<=", ">=", "&&", "||", "??", "**", "++", "--", "+=", "-=", "*=", "/=", "%="];
const SINGLE = new Set(["{", "}", "[", "]", "(", ")", ",", ";", ":", ".", "?", "+", "-", "*", "/", "%", "!", "<", ">", "="]);
const KEYWORDS = new Set(["const", "let", "if", "else", "for", "of", "while", "return", "break", "continue", "await", "async", "typeof", "true", "false", "null", "undefined", "function", "class", "new", "import", "export", "try", "catch", "throw", "var", "switch", "case", "default", "do", "in", "instanceof", "delete", "void", "yield"]);

function decodeEscape(src, at) {
  const c = src[at];
  const map = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", "0": "\0", "\\": "\\", "'": "'", '"': '"', "`": "`" };
  if (c === undefined) return { text: "", next: at };
  if (c === "u" || c === "x") {
    const width = c === "u" ? 4 : 2;
    const hex = src.slice(at + 1, at + 1 + width);
    if (!new RegExp(`^[0-9a-fA-F]{${width}}$`).test(hex)) return { text: "\\" + c, next: at };
    return { text: String.fromCodePoint(parseInt(hex, 16)), next: at + width };
  }
  if (Object.hasOwn(map, c)) return { text: map[c], next: at };
  return { text: c, next: at };
}

export function tokenize(src) {
  if (typeof src !== "string") throw new ExecuteSyntaxError("code must be a string", 1, 1);
  const tokens = [];
  let i = 0, line = 1, lineStart = 0;
  const push = (type, value, at = i) => tokens.push({ type, value, line, column: at - lineStart + 1 });
  const advanceLines = (text) => {
    for (let j = 0; j < text.length; j += 1) {
      if (text[j] === "\n") { line += 1; lineStart = i + 1; }
      i += 1;
    }
  };
  while (i < src.length) {
    const ch = src[i];
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") { advanceLines(ch); continue; }
    if (ch === "/" && src[i + 1] === "/") { while (i < src.length && src[i] !== "\n") i += 1; continue; }
    if (ch === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      if (end === -1) throw new ExecuteSyntaxError("unterminated comment", line, i - lineStart + 1);
      advanceLines(src.slice(i, end + 2));
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      const start = i;
      let text = "";
      if (ch === "0" && /[xXbBoO]/.test(src[i + 1] ?? "")) {
        text = src.slice(i, i + 2); i += 2;
        while (i < src.length && /[0-9a-fA-F_]/.test(src[i])) text += src[i++];
        const clean = text.slice(2).replaceAll("_", "");
        const radix = /[xX]/.test(text[1]) ? 16 : /[bB]/.test(text[1]) ? 2 : 8;
        if (!clean || !new RegExp(`^[0-9a-fA-F]+$`).test(clean) || Number.isNaN(Number.parseInt(clean, radix))) throw new ExecuteSyntaxError("invalid number", line, start - lineStart + 1);
        push("number", Number.parseInt(clean, radix), start);
        continue;
      }
      while (i < src.length && /[0-9_]/.test(src[i])) { text += src[i]; if (src[i] === "_" && !/[0-9]/.test(src[i - 1] ?? "")) throw new ExecuteSyntaxError("invalid number", line, start - lineStart + 1); i += 1; }
      if (src[i] === "." && /[0-9]/.test(src[i + 1] ?? "")) { text += "."; i += 1; while (i < src.length && /[0-9_]/.test(src[i])) { text += src[i]; i += 1; } }
      if (/[eE]/.test(src[i] ?? "")) { text += src[i++]; if (/[+-]/.test(src[i] ?? "")) text += src[i++]; while (i < src.length && /[0-9]/.test(src[i])) text += src[i++]; }
      if (/[a-zA-Z_$]/.test(src[i] ?? "")) throw new ExecuteSyntaxError("invalid number", line, start - lineStart + 1);
      const value = Number(text.replaceAll("_", ""));
      if (!Number.isFinite(value)) throw new ExecuteSyntaxError("invalid number", line, start - lineStart + 1);
      push("number", value, start);
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      const start = i, quote = ch;
      let text = "";
      i += 1;
      let closed = false;
      while (i < src.length) {
        const c = src[i];
        if (c === quote) { i += 1; closed = true; break; }
        if (c === "\n" && quote !== "`") throw new ExecuteSyntaxError("unterminated string", line, start - lineStart + 1);
        if (c === "\\") {
          const esc = decodeEscape(src, i + 1);
          text += esc.text;
          const consumed = src.slice(i, esc.next + 1);
          for (const n of consumed) if (n === "\n") { line += 1; lineStart = i + 1; }
          i = esc.next + 1;
          continue;
        }
        if (quote === "`" && c === "$" && src[i + 1] === "{") throw new ExecuteSyntaxError("template expressions are not supported", line, i - lineStart + 1);
        if (c === "\n") { line += 1; lineStart = i + 1; }
        text += c; i += 1;
      }
      if (!closed) throw new ExecuteSyntaxError("unterminated string", line, start - lineStart + 1);
      push("string", text, start);
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i;
      let text = "";
      while (i < src.length && /[A-Za-z0-9_$]/.test(src[i])) text += src[i++];
      if (KEYWORDS.has(text)) push("keyword", text, start);
      else push("ident", text, start);
      continue;
    }
    const start = i;
    const multi = PUNCT.find((op) => src.startsWith(op, i));
    if (multi) { i += multi.length; push("punct", multi, start); continue; }
    if (SINGLE.has(ch)) { i += 1; push("punct", ch, start); continue; }
    throw new ExecuteSyntaxError(`unexpected character ${JSON.stringify(ch)}`, line, i - lineStart + 1);
  }
  tokens.push({ type: "eof", value: "<eof>", line, column: i - lineStart + 1 });
  return tokens;
}

/** The parser: recursive descent over the token list; every node carries its source line for diagnostics. */
export function parse(src) {
  const tokens = tokenize(src);
  let pos = 0;
  const tok = (offset = 0) => tokens[Math.min(pos + offset, tokens.length - 1)];
  const at = (value) => tok().value === value;
  const take = () => tokens[pos++];
  const fail = (message, t = tok()) => { throw new ExecuteSyntaxError(message, t.line, t.column); };
  const expect = (value) => { if (!at(value)) fail(`expected "${value}"`); return take(); };
  const semicolon = () => { if (at(";")) take(); };
  const unsupported = () => { if (tok().type === "keyword" && ["function", "class", "new", "import", "export", "try", "catch", "throw", "var", "switch", "case", "default", "do", "in", "instanceof", "delete", "void", "yield"].includes(tok().value)) fail(`unsupported syntax "${tok().value}"`); };
  const isIdent = (t = tok()) => t.type === "ident";

  function program() {
    const body = [];
    while (tok().type !== "eof") body.push(statement());
    return { type: "Program", body };
  }

  function block() {
    expect("{");
    const body = [];
    while (!at("}")) {
      if (tok().type === "eof") fail('expected "}"');
      body.push(statement());
    }
    expect("}");
    return { type: "Block", body };
  }

  function statement() {
    unsupported();
    if (at("{")) return block();
    if (at("const") || at("let")) return variableDeclaration();
    if (at("if")) return ifStatement();
    if (at("for")) return forStatement();
    if (at("while")) return whileStatement();
    if (at("return")) {
      const t = take();
      const value = at(";") || at("}") || tok().type === "eof" ? null : expression();
      semicolon();
      return { type: "Return", value, line: t.line };
    }
    if (at("break") || at("continue")) { const t = take(); semicolon(); return { type: t.value === "break" ? "Break" : "Continue", line: t.line }; }
    if (at(";")) { take(); return { type: "Empty" }; }
    const expr = expression();
    semicolon();
    return { type: "ExpressionStatement", expression: expr, line: expr.line };
  }

  function variableDeclaration(requireSemicolon = true) {
    const kind = take().value;
    const declarations = [];
    do {
      if (!isIdent()) fail("expected a variable name");
      const name = take().value;
      let init = null;
      if (at("=")) { take(); init = expression(); }
      declarations.push({ name, init });
    } while (at(",") && take());
    if (requireSemicolon) semicolon();
    return { type: "VariableDeclaration", kind, declarations };
  }

  function ifStatement() {
    expect("if"); expect("(");
    const test = expression();
    expect(")");
    const consequent = statement();
    let alternate = null;
    if (at("else")) { take(); alternate = statement(); }
    return { type: "If", test, consequent, alternate };
  }

  function forStatement() {
    expect("for"); expect("(");
    if (at("const") || at("let")) {
      const kind = take().value;
      if (!isIdent()) fail("consecutive loop variable is only allowed with for-of");
      const name = take().value;
      if (at("of")) {
        take();
        const iterable = expression();
        expect(")");
        const body = statement();
        return { type: "ForOf", kind, name, iterable, body };
      }
      // Classic counting loop: for (let i = 0; i < n; i = i + 1)
      let init = null;
      if (at("=")) { take(); init = expression(); }
      expect(";");
      const test = at(";") ? null : expression();
      expect(";");
      let update = null;
      if (!at(")")) update = expression();
      expect(")");
      const body = statement();
      return { type: "For", kind, name, init, test, update, body };
    }
    fail("for loops are for (const name of value) or for (let i = ...; ...; ...)");
  }

  function whileStatement() {
    expect("while"); expect("(");
    const test = expression();
    expect(")");
    const body = statement();
    return { type: "While", test, body };
  }

  function expression() { return assignment(); }

  function assignment() {
    const left = ternary();
    if (["=", "+=", "-=", "*=", "/=", "%="].includes(tok().value)) {
      if (left.type !== "Identifier" && left.type !== "Member") fail("can only assign to a variable or property");
      const op = take().value;
      const right = assignment();
      return { type: "Assignment", op, left, right, line: left.line };
    }
    return left;
  }

  function ternary() {
    const test = nullish();
    if (at("?")) {
      take();
      const consequent = assignment();
      expect(":");
      const alternate = assignment();
      return { type: "Conditional", test, consequent, alternate, line: test.line };
    }
    return test;
  }

  function binary(next, ops) {
    let left = next();
    while (ops.includes(tok().value)) {
      const op = take().value;
      const right = next();
      left = { type: "Binary", op, left, right, line: left.line };
    }
    return left;
  }
  const nullish = () => binary(or, ["??"]);
  const or = () => binary(and, ["||"]);
  const and = () => binary(equality, ["&&"]);
  const equality = () => binary(comparison, ["==", "!=", "===", "!=="]);
  const comparison = () => binary(additive, ["<", ">", "<=", ">="]);
  const additive = () => binary(multiplicative, ["+", "-"]);
  const multiplicative = () => binary(exponent, ["*", "/", "%"]);

  function exponent() {
    const left = unary();
    if (at("**")) { const t = take(); const right = exponent(); return { type: "Binary", op: "**", left, right, line: t.line }; }
    return left;
  }

  function unary() {
    if (["!", "-", "+", "typeof", "await"].includes(tok().value)) {
      const t = take();
      return { type: t.value === "await" ? "Await" : t.value === "typeof" ? "Unary" : "Unary", op: t.value, argument: unary(), line: t.line };
    }
    if (tok().value === "async" && (tok(1).value === "(" || tok(1).type === "ident")) return arrowFunction(true);
    return postfix();
  }

  function startsArrowParams() {
    if (tok().type === "ident" && tok(1).value === "=>") return true;
    if (at("(")) {
      let depth = 0;
      for (let j = pos; j < tokens.length; j += 1) {
        if (tokens[j].value === "(") depth += 1;
        if (tokens[j].value === ")") { depth -= 1; if (depth === 0) return tokens[j + 1]?.value === "=>"; }
      }
    }
    return false;
  }

  function arrowFunction(async = false) {
    if (async) expect("async");
    let params = [];
    if (isIdent()) params = [take().value];
    else {
      expect("(");
      while (!at(")")) {
        if (!isIdent()) fail("expected a parameter name");
        params.push(take().value);
        if (at(",")) take(); else break;
      }
      expect(")");
    }
    expect("=>");
    let body;
    if (at("{")) body = block();
    else { const expr = assignment(); body = { type: "Block", body: [{ type: "Return", value: expr, line: expr.line }] }; }
    return { type: "Function", params, body, async, line: tok().line };
  }

  function postfix() {
    let expr = primary();
    for (;;) {
      if (at(".")) {
        take();
        if (!isIdent()) fail("expected a property name");
        const prop = take();
        expr = { type: "Member", object: expr, property: { type: "Literal", value: prop.value }, computed: false, line: prop.line };
      } else if (at("[")) {
        take();
        const property = expression();
        expect("]");
        expr = { type: "Member", object: expr, property, computed: true, line: expr.line };
      } else if (at("(")) {
        take();
        const args = [];
        while (!at(")")) {
          if (at("...")) { const spread = take(); args.push({ type: "Spread", argument: assignment(), line: spread.line }); }
          else args.push(assignment());
          if (at(",")) take(); else break;
        }
        expect(")");
        expr = { type: "Call", callee: expr, arguments: args, line: expr.line };
      } else break;
    }
    if (at("++") || at("--")) fail("increment/decrement is not supported; use i = i + 1");
    return expr;
  }

  function primary() {
    unsupported();
    const t = tok();
    if (t.type === "number" || t.type === "string") { take(); return { type: "Literal", value: t.value, line: t.line }; }
    if (t.value === "true" || t.value === "false") { take(); return { type: "Literal", value: t.value === "true", line: t.line }; }
    if (t.value === "null") { take(); return { type: "Literal", value: null, line: t.line }; }
    if (t.value === "undefined") { take(); return { type: "Literal", value: undefined, line: t.line }; }
    if (isIdent(t)) {
      if (startsArrowParams()) return arrowFunction(false);
      take();
      return { type: "Identifier", name: t.value, line: t.line };
    }
    if (at("(")) {
      if (startsArrowParams()) return arrowFunction(false);
      take();
      const expr = expression();
      expect(")");
      return expr;
    }
    if (at("[")) return arrayLiteral();
    if (at("{")) return objectLiteral();
    fail(`unexpected token "${t.value}"`, t);
  }

  function arrayLiteral() {
    const t = expect("[");
    const elements = [];
    while (!at("]")) {
      if (tok().type === "eof") fail('expected "]"');
      if (at(",")) { take(); elements.push({ type: "Literal", value: undefined, line: t.line }); continue; }
      if (at("...")) { const spread = take(); elements.push({ type: "Spread", argument: assignment(), line: spread.line }); }
      else elements.push(assignment());
      if (at(",")) take(); else break;
    }
    expect("]");
    return { type: "Array", elements, line: t.line };
  }

  function objectLiteral() {
    const t = expect("{");
    const properties = [];
    while (!at("}")) {
      if (tok().type === "eof") fail('expected "}"');
      if (at("...")) { const spread = take(); properties.push({ spread: assignment(), line: spread.line }); if (at(",")) take(); continue; }
      let key;
      if (tok().type === "string" || tok().type === "number") key = String(take().value);
      else if (isIdent() || (tok().type === "keyword" && !["true","false","null","undefined"].includes(tok().value))) key = take().value;
      else fail("expected an object key");
      let value;
      if (at(":")) { take(); value = assignment(); }
      else if (at(",") || at("}")) value = { type: "Identifier", name: key, line: t.line }; // shorthand
      else fail('expected ":"');
      properties.push({ key, value });
      if (at(",")) take(); else break;
    }
    expect("}");
    return { type: "Object", properties, line: t.line };
  }

  const ast = program();
  return ast;
}
