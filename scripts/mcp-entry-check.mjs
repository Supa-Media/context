#!/usr/bin/env node
/**
 * NOTHING JOINS THE MCP ENTRY POINT'S PATH UNTIMED (Dev2, 2026-11-01: "add a
 * hook that anything that wants to add to Tex entry point must add proper
 * logging, so that we are never guessing"; the MCP entry point was held to the
 * same rule on 2026-11-02). Tex's half of this check moved to Supa-Media/tex
 * with Tex's code.
 *
 * Code between `// MCP ENTRY POINT: begin` and `// MCP ENTRY POINT: end`
 * (`apps/mcp/src/mcp/mcpEntryPoint.js` and the route that calls it) is the path
 * an MCP request takes to its answer. Every `await` in there must await a timed
 * call (`await mcp.step("name", ...)`), and every step is named with a string
 * literal, so each one shows by name in the request's timing.
 *
 * Usage:
 *   node scripts/mcp-entry-check.mjs            check the repository's files
 *   node scripts/mcp-entry-check.mjs --self-test
 *   node scripts/mcp-entry-check.mjs --hook     Claude Code PostToolUse hook: reads the tool call on stdin,
 *                                                checks the edited file, exit 2 tells the agent what to fix
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

/** The entry point: its markers, where its regions may live (every file there is scanned), the files that must hold one, and what a timed await looks like. */
export const MCP = {
  begin: "// MCP ENTRY POINT: begin",
  end: "// MCP ENTRY POINT: end",
  scanned: ["apps/mcp/src/http", "apps/mcp/src/mcp"],
  required: ["apps/mcp/src/http/mcpRoute.js"],
  timed: /^await\s+mcp\.step\(/,
  step: /\bmcp\.step\(/g,
  fix: 'wrap it as `await mcp.step("what_it_does", () => ...)` (mcpEntryPoint)',
};
/** A step's name: a snake_case string, or a choice of two (`group !== null ? "a" : "b"`). */
const NAME = /^(?:"[a-z0-9_:]+"|[a-z]+ !== null \? "[a-z0-9_:]+" : "[a-z0-9_:]+")$/;

/** The problems in one file's text, as `line: message`, and how many regions it has. */
export function checkSource(source, point = MCP) {
  const { begin: BEGIN, end: END } = point;
  const problems = [];
  const lines = source.split("\n");
  let inside = false;
  let regions = 0;
  for (const [index, line] of lines.entries()) {
    const at = index + 1;
    if (line.includes(BEGIN)) {
      if (inside) problems.push(`${at}: a second "${BEGIN}" before the "${END}"`);
      inside = true;
      regions += 1;
      continue;
    }
    if (line.includes(END)) {
      if (!inside) problems.push(`${at}: "${END}" with no begin`);
      inside = false;
      continue;
    }
    if (!inside) continue;
    const code = masked(line);
    for (const match of code.matchAll(/\bawait\b/g)) {
      if (!point.timed.test(code.slice(match.index))) problems.push(`${at}: an untimed await; ${point.fix}`);
    }
    for (const match of code.matchAll(point.step)) {
      const from = match.index + match[0].length;
      const stop = code.slice(from).search(/[,)]/);
      const name = line.slice(from, stop === -1 ? undefined : from + stop).trim();
      if (!NAME.test(name)) problems.push(`${at}: step named ${name || "(nothing)"}; name it with a snake_case string, so it shows by name`);
    }
  }
  if (inside) problems.push(`${lines.length}: "${BEGIN}" never ends`);
  return { problems, regions };
}

/** The line with any // comment cut and every string's contents blanked, so positions still match the line. */
function masked(line) {
  let out = "";
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (quote) {
      if (c === "\\") {
        out += "  ";
        i += 1;
      } else if (c === quote) {
        quote = null;
        out += c;
      } else out += " ";
      continue;
    }
    if (c === "/" && line[i + 1] === "/") break;
    if (c === '"' || c === "'" || c === "`") quote = c;
    out += c;
  }
  return out;
}

function filesUnder(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...filesUnder(path));
    else if (/\.(js|ts|mjs)$/.test(entry) && !/\.test\.|\.testing\./.test(entry)) out.push(path);
  }
  return out;
}

export function checkRepository(root = ROOT, point = MCP) {
  const problems = [];
  for (const dir of point.scanned) {
    for (const path of filesUnder(join(root, dir))) {
      const name = relative(root, path);
      const { problems: found, regions } = checkSource(readFileSync(path, "utf8"), point);
      for (const problem of found) problems.push(`${name}:${problem}`);
      if (point.required.includes(name) && regions === 0) problems.push(`${name}: the MCP path lost its "${point.begin}" marker`);
    }
  }
  return problems;
}

function selfTest() {
  const { begin: BEGIN, end: END } = MCP;
  const expect = (what, source, count) => {
    const { problems } = checkSource(source);
    if (problems.length !== count) throw new Error(`self-test: ${what}: ${problems.length} problem(s), expected ${count}: ${problems.join("; ")}`);
  };
  const ok = checkSource(`x\n${BEGIN}\nconst a = await mcp.step("session", () => r());\nconst b = 1; // await in a comment\nconst c = "await in a string";\nconst d = mcp.step(group !== null ? "group_read" : "read", () => r());\n${END}\nawait free();\n`);
  if (ok.problems.length !== 0 || ok.regions !== 1) throw new Error(`self-test: a timed region was refused: ${ok.problems.join("; ")}`);
  expect("a bare await", `${BEGIN}\nconst a = await resolve();\n${END}\n`, 1);
  expect("a step named by a variable", `${BEGIN}\nconst a = await mcp.step(name, () => read());\n${END}\n`, 1);
  expect("a region that never ends", `${BEGIN}\nconst a = 1;\n`, 1);
  expect("an untimed await inside a step", `${BEGIN}\nconst a = await mcp.step("outer", async () => keep(await hear()));\n${END}\n`, 1);
  expect("another object's step", `${BEGIN}\nconst s = await resolve();\nconst t = await tex.step("x", () => r());\n${END}\n`, 2);
  expect("an end with no begin", `${END}\n`, 1);
  console.log("mcp-entry-check: self-test passed");
}

async function hook() {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  let path = "";
  try {
    const call = JSON.parse(input);
    path = call?.tool_input?.file_path ?? call?.tool_input?.path ?? "";
  } catch {
    return;
  }
  if (typeof path !== "string" || !/\.(js|ts|mjs)$/.test(path)) return;
  const name = relative(ROOT, resolve(path));
  if (!MCP.scanned.some((dir) => name.startsWith(`${dir}/`))) return;
  let source;
  try {
    source = readFileSync(resolve(path), "utf8");
  } catch {
    return;
  }
  const { problems, regions } = checkSource(source);
  if (MCP.required.includes(name) && regions === 0) problems.push(`the MCP path lost its "${MCP.begin}" marker`);
  if (problems.length === 0) return;
  process.stderr.write(`MCP entry point: every step on its path is timed by name (scripts/mcp-entry-check.mjs).\n${problems.map((p) => `${name}:${p}`).join("\n")}\n`);
  process.exit(2);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--self-test")) selfTest();
  else if (process.argv.includes("--hook")) await hook();
  else {
    const problems = checkRepository();
    if (problems.length > 0) {
      console.error(`mcp-entry-check: ${problems.length} untimed step(s) on the MCP entry point's path:\n${problems.join("\n")}`);
      process.exit(1);
    }
    console.log("mcp-entry-check: every step on the MCP entry point's path is timed");
  }
}
