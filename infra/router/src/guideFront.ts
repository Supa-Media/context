/**
 * Guides: the front page's topics and cards, and the page each card opens.
 * The design is Dev2's approved mock (2026-12-29).
 *
 * To add a guide: write its words, give it an address in `guides.ts`, and add
 * its card here under a topic. Reading times are counted from the words.
 */

import { APP_STORE } from "./guideWords";
import { AGENTS_MARKDOWN } from "./agentPrimer";
import { COMPARE_LINES, COMPARE_PAGES } from "./compare";
import { GUIDE_PAGES } from "./guides";
import { escapeHtml, markdownToHtml } from "./markdown";
import { MCP_PAGE_MARKDOWN, SHARED_MEMORY_MARKDOWN } from "./pageWords";
import { COMPARE_STYLES, art, artFile, contents, pageHtml } from "./pageShell";
import { CLAUDE_MARKDOWN, GROK_MARKDOWN } from "./setupGuides";

type TopicName = "basics" | "make" | "connect" | "dev";

const TOPICS: Readonly<Record<TopicName, { title: string; line: string }>> = {
  basics: { title: "The basics", line: "What Context is for, and good ways to use it." },
  make: { title: "Things to make", line: "Meeting notes and websites, step by step." },
  connect: { title: "Connect your AI", line: "Give the tools you already use the same notes." },
  dev: { title: "Developers", line: "The address, the sign-in, and what an agent can do." },
};

interface Card {
  path: string;
  topic: TopicName;
  art: string;
  title: string;
  line: string;
  /** When its words last changed. A new guide has none. */
  date?: string;
}

const CARDS: readonly Card[] = [
  { path: "/guides/where-notes-go", topic: "basics", art: "folders", title: "Where your notes go", line: "Five folders, and what belongs in each. None of it is required." },
  { path: "/guides/zero-curation", topic: "basics", art: "explain", title: "Stop re-explaining your project", line: "A new chat can read what the last one saved.", date: "Dec 27" },
  { path: "/guides/moving-from-mem", topic: "basics", art: "moving", title: "Move from Mem to Context", line: "Mem closes on January 15, 2027. Bring your notes with you.", date: "Dec 30" },
  { path: "/shared-ai-memory", topic: "basics", art: "memory", title: "Shared AI memory", line: "What it means, and how one set of notes does it.", date: "Dec 26" },
  { path: "/guides/meeting-notes", topic: "make", art: "meeting", title: "Take meeting notes", line: "Record a meeting, find the notes after, and share them." },
  { path: "/guides/websites", topic: "make", art: "website", title: "Make a website", line: "Turn a folder into a site, and have your AI design it." },
  { path: "/guides/mcp-configuration", topic: "connect", art: "every-tool", title: "Connect every AI tool you use", line: "One address for Claude, Claude Code, Codex, Grok Build and the rest.", date: "Dec 29" },
  { path: "/claude", topic: "connect", art: "claude", title: "Set up Context in Claude", line: "On the web, on your computer and in Claude Code.", date: "Dec 25" },
  { path: "/grokbot", topic: "connect", art: "grok-bot", title: "Set up Context in Grok Bot", line: "Add it once, then sign in.", date: "Dec 1" },
  { path: "/guides/claude-code", topic: "connect", art: "claude-code", title: "Share notes between Claude Code and other AI tools", line: "Save a decision in one, read it in the next.", date: "Dec 27" },
  { path: "/mcp", topic: "dev", art: "mcp", title: "Connect over MCP", line: "The address and sign-in for any client.", date: "Dec 26" },
  { path: "/agents", topic: "dev", art: "agents", title: "Context for AI agents", line: "What an agent can do once it’s connected, and how to do it well.", date: "Dec 26" },
];

const START_PATH = "/guides/start-here";
/** What Start here points to next. */
const AFTER_START = ["/guides/meeting-notes", "/guides/websites", "/guides/mcp-configuration"];

const WORDS: Readonly<Record<string, string>> = {
  "/shared-ai-memory": SHARED_MEMORY_MARKDOWN,
  "/claude": CLAUDE_MARKDOWN,
  "/grokbot": GROK_MARKDOWN,
  "/mcp": MCP_PAGE_MARKDOWN,
  "/agents": AGENTS_MARKDOWN,
  ...Object.fromEntries([...GUIDE_PAGES, ...COMPARE_PAGES].map((guide) => [guide.path, guide.markdown])),
};

/** `3 min read`, at 220 words a minute, never under one. */
export function readTime(markdown: string): string {
  const words = markdown.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
  return `${Math.max(1, Math.round(words / 220))} min read`;
}

function meta(path: string, date?: string): string {
  const time = readTime(WORDS[path] ?? "");
  return date === undefined ? time : `${time} · ${date}`;
}

function card({ path, topic, art: drawing, title, line, date }: Card): string {
  return (
    `<a class="card t-${topic}" href="${path}"><div class="pic">${art(drawing)}</div>` +
    `<div class="body"><h3>${escapeHtml(title)}</h3><p>${escapeHtml(line)}</p><div class="meta">${meta(path, date)}</div></div></a>`
  );
}

function topicSection(name: TopicName): string {
  const cards = CARDS.filter((entry) => entry.topic === name);
  return (
    `<section class="topic" data-topic="${name}"><header><h2>${TOPICS[name].title}</h2><p>${TOPICS[name].line}</p></header>` +
    `<div class="grid n${cards.length}">${cards.map(card).join("")}</div></section>`
  );
}

/** The four questions people ask first. They live here since the homepage's redesign. */
export const GUIDE_QUESTIONS = `## Questions

### What is Context.LC?

One place for notes, sheets and meetings that you share with other people. Record a meeting, write a note, keep a sheet, and pick who sees each one.

### Do I need AI?

No. If you do use one, like Claude, ChatGPT, Codex, Grok Bot or Gemini CLI, you can let it read your notes, so you don’t have to explain everything twice. [Connect a tool](${START_PATH}#do-these-four-things-first)

### Where do my files live?

With us, as plain Markdown and CSV. Download the whole thing as folders whenever you want.

### Who can see my stuff?

You, until you share it. Then whoever you picked, and only what you picked.
`;

/** The # draws itself as the page opens. A still one for reduced motion, which a picture file cannot ask about itself. */
const TEX_DRAWS = `<picture><source media="(prefers-reduced-motion: reduce)" srcset="${artFile("tex-white")}">${art("tex-draws")}</picture>`;

/** The comparisons, as a short list of links under the topics. */
const COMPARISONS =
  `<section class="topic" data-topic="compare"><header><h2>How Context compares</h2></header><div class="qs vs-list">` +
  COMPARE_PAGES.map(({ path, markdown }) => `<div><h3><a href="${path}">${escapeHtml(/^# (.+)/.exec(markdown)?.[1] ?? "")}</a></h3><p>${escapeHtml(COMPARE_LINES[path] ?? "")}</p></div>`).join("") +
  `</div></section>`;

/** `/guides`. */
export function guidesFrontHtml(head: string): string {
  const names = Object.keys(TOPICS) as TopicName[];
  const questions = markdownToHtml(GUIDE_QUESTIONS).replace(/<h2[\s\S]*?<\/h2>/, "").replace(/<h3>[\s\S]*?(?=<h3>|$)/g, (block) => `<div>${block.trim()}</div>`);
  return pageHtml({
    head,
    styles: COMPARE_STYLES,
    main: `<main class="wrap"><header class="top"><h1>Guides</h1><p>How to use Context, and get your AI tools reading the same notes.</p></header>
<div class="topics" role="group" aria-label="Topics"><button type="button" data-t="all" aria-pressed="true">All</button>${names
      .map((name) => `<button type="button" data-t="${name}" aria-pressed="false">${TOPICS[name].title}</button>`)
      .join("")}</div>
<a class="feature" data-topic="basics" href="${START_PATH}"><div class="words"><h2>New to Context? Start here</h2><p>What it is, what we believe, and four things to do first.</p><div class="meta">${meta(START_PATH)}</div></div><div class="pic">${TEX_DRAWS}</div></a>
${names.map(topicSection).join("\n")}
${COMPARISONS}
<section class="topic" data-topic="basics"><header><h2>Questions</h2></header><div class="qs">${questions}</div></section></main>`,
  });
}

function keepReading(path: string, topic: TopicName | null): string {
  const near = CARDS.filter((entry) => (topic === null ? AFTER_START.includes(entry.path) : entry.topic === topic));
  const others = CARDS.filter((entry) => !near.includes(entry));
  // A topic with too few of its own is filled from Things to make first.
  const cards = [...near, ...others.filter((entry) => entry.topic === "make"), ...others.filter((entry) => entry.topic !== "make")].filter((entry) => entry.path !== path).slice(0, 3);
  return `<section class="wrap topic keep"><header><h2>Keep reading</h2></header><div class="grid">${cards.map(card).join("")}</div></section>`;
}

const FOLDER_NAMES = ["Inbox", "Projects", "Areas", "Resources", "Archive"];

/** The lists that are drawn as more than bullets: the five folders, what we believe, and the steps with a line under each. */
function dressed(html: string, start: boolean): string {
  let dress = html.replace(/<ul>(<li><strong>Inbox<\/strong>[\s\S]*?)<\/ul>/, (_, rows: string) => {
    const drawn = FOLDER_NAMES.reduce((all, name) => all.replace(`<li><strong>${name}<`, `<li>${art(`folder-${name.toLowerCase()}`)}<strong>${name}<`), rows);
    return `<ul class="folders">${drawn}</ul>`;
  });
  if (start) dress = dress.replace("<ul><li><strong>Say it once.", '<ul class="creed"><li><strong>Say it once.').replace("<ol>", '<ol class="steps">');
  return dress;
}

/** A comparison's table: each row is named by its first cell, each column by its product. */
function versus(html: string): string {
  return html
    .replace("<table>", '<table class="vs">')
    .replace("<tr><th></th>", "<tr><td></td>")
    .replace(/<th>/g, '<th scope="col">')
    .replace(/<tr><td>([^<]+)<\/td>/g, '<tr><th scope="row">$1</th>');
}

const SIGN_UP = '<p class="cta"><a class="btn" href="/login">Get started</a></p>';
/** What a guide ends on, when it is not sign-up. The Mac app on a computer, the iPhone app on a phone. */
const CTA: Readonly<Record<string, string>> = {
  "/guides/meeting-notes": `<p class="cta"><a class="btn mac" href="/download/mac">Download for Mac</a><a class="btn ios" href="${APP_STORE}">Get the iPhone app</a></p>`,
  "/guides/where-notes-go": "",
  "/shared-ai-memory": "",
  "/mcp": "",
};

const PAGES = ["note", "note", "note", "sheet", "sheet", "sheet", "meeting", "meeting"];

/** A guide, by its address: its words in the approved article, with its card's drawing on top and three more to read below. */
export function guideHtml(path: string, head: string): string {
  const [, heading = "", rest = ""] = /^# (.+)\n([\s\S]*)$/.exec(WORDS[path] ?? "") ?? [];
  const h1 = `<h1>${escapeHtml(heading)}</h1>`;
  const entry = CARDS.find((candidate) => candidate.path === path);
  const start = path === START_PATH;
  const compare = COMPARE_PAGES.some((page) => page.path === path);
  // Start here and a comparison open on their first paragraph; every other guide on its card's line.
  const [, lede = "", after = rest] = start || compare ? (/^\n(.+)\n([\s\S]*)$/.exec(rest) ?? []) : [];
  const words = dressed(markdownToHtml(after), start);
  const body = compare ? versus(words) : words;
  const up = '<a class="up" href="/guides">Guides</a>';
  const top = start
    ? `<header class="hero">${up}${h1}<p>${escapeHtml(lede)}</p><div class="meta">${meta(path)}</div><div class="pile" aria-hidden="true">${PAGES.map((kind) => art(`page-${kind}`)).join("")}</div></header>`
    : compare
      ? `<header class="wrap ahead plain">${up}${h1}<p>${escapeHtml(lede)}</p></header>`
      : `<header class="wrap ahead t-${entry?.topic}"><div>${up}${h1}<p>${escapeHtml(entry?.line ?? "")}</p><div class="meta">${meta(path, entry?.date)}</div></div><div class="pic">${art(entry?.art ?? "folders")}</div></header>`;
  return pageHtml({
    head,
    ...(compare ? { styles: COMPARE_STYLES } : {}),
    ...(start ? { tone: "blue" as const } : {}),
    main: `<main>${top}
<div class="wrap cols">${contents(compare ? "On this page" : "In this guide", body)}<article class="text">
${body}
${CTA[path] ?? SIGN_UP}</article></div>
${keepReading(path, entry?.topic ?? null)}</main>`,
  });
}
