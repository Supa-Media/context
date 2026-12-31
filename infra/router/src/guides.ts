/**
 * The guide pages under `/guides/<slug>`: pages that answer what people
 * search for, and how to use the app. The three search guides' words were
 * approved under SUPA-328, so a wording change goes through that project
 * first (Dev2 approved the ChatGPT, Gemini CLI and VS Code steps with the
 * design, 2026-12-29); the others are in `guideWords.ts`. The markdown is the only source:
 * `publicPages.ts` serves it as it is at `/guides/<slug>.md` and rendered at
 * `/guides/<slug>`, and lists both in the sitemap.
 */

import { MCP_ENDPOINT } from "./agentFront";
import { COMPARE_PAGES } from "./compare";
import { MAKE_A_WEBSITE, MOVE_FROM_MEM, START_HERE, TAKE_MEETING_NOTES, WHERE_NOTES_GO } from "./guideWords";

export interface GuidePage {
  /** The address, without the origin. The markdown is at the same path plus `.md`. */
  path: string;
  /** The search title and description. The page's own heading is in the markdown. */
  title: string;
  description: string;
  /**
   * The guide's words. A `## Questions` section with `###` questions, and
   * numbered `## 1. …` headings, also become its question and step data
   * (`structuredData.ts`).
   */
  markdown: string;
  /** Where the steps are when the headings have no numbers: the heading over a numbered list, or the headings that are steps. */
  steps?: string | readonly string[];
}

const SHARE_WITH_CLAUDE_CODE = `# How to share notes between Claude Code and your other AI tools

Connect Claude Code and your other AI tools to the same Context account. They then read and write one set of notes, so a decision you save in Claude Code can be read in Claude, Codex or Grok Build (formerly Cursor), and the other way round.

Context is shared Markdown notes for you, your team and the AI tools you use. You connect a tool by adding one address and signing in: \`${MCP_ENDPOINT}\`. There is no API key to paste, and Context does not charge for an account.

## 1. Connect Claude Code

In a terminal, run:

\`\`\`
claude mcp add --transport http --scope user context ${MCP_ENDPOINT}
\`\`\`

Then open Claude Code, run \`/mcp\`, choose \`context\`, then Authenticate. Your browser opens, you approve the connection, and you decide whether it may read notes you marked private.

\`--scope user\` makes Context available in every project on your computer. Leave it out to add Context to the current project only.

## 2. Connect your other AI tools

Use the same address each time and sign in to the same Context account.

- **Claude on the web or desktop:** open Customize, then Connectors, and add a custom connector. The [Claude guide](https://context.lc/claude) shows each step. A free Claude plan allows one custom connector. On a Team or Enterprise plan, an owner adds it first.
- **Codex CLI:** run \`codex mcp add context --url ${MCP_ENDPOINT}\`, then \`codex mcp login context\`.
- **Grok Build (formerly Cursor) and other tools that accept remote MCP servers:** add the same address as a remote server and sign in. If the tool uses a settings file with \`mcpServers\`, add this:

\`\`\`json
{"mcpServers": {"context": {"url": "${MCP_ENDPOINT}"}}}
\`\`\`

## 3. Check that it works

1. In Claude Code, ask: "Save a note in Context: we chose Postgres for this project because the team already knows it."
2. In your other tool, ask: "Check my Context notes. Which database did we choose for this project?"

The second tool should find the note the first one saved. If it doesn't, check that both are signed in to the same Context account and that you let both read private notes.

## What gets shared, and what doesn't

- **Shared:** the notes saved in Context. Every tool you connect can read them, within the access you gave it.
- **Your chats:** a connected tool can save a summary of what matters as a note, because Context tells it to save what matters. Our separate Context plugin for coding tools works differently, and this applies only to that coding-tool plugin, not to a Claude or ChatGPT connection: once you sign in to it, it saves your messages and the tool's replies when a session ends. Capture is on by default; turn it off with \`npx @supa-media/context config set capture off\`.

## Questions

### Does Claude Code remember my notes by itself?

Once connected, Claude Code can look up your notes and save new ones. Context tells it to look at your notes first, but if it doesn't, ask it to "check Context".

### Can I share the notes with my team?

Yes. Create a shared workspace and invite people to it. Editors can change the team's notes, and members can read them. Each person signs in with their own Context account.

### Does \`--scope project\` share my notes with everyone on the repo?

No. It shares the server address in a file called \`.mcp.json\`. Each person still signs in as themselves and sees only what their own account can see.

### Can I take my notes with me?

Yes. You can download your notes as folders of plain Markdown files, holding the notes you can see. Images and attachments are not included.

### Can I disconnect a tool later?

Yes. Each tool has its own access, and you can revoke it in your Context settings.

## Start

Sign up at [context.lc](https://context.lc), then run the command in step 1.
`;

const CONNECT_EVERY_TOOL = `# How to connect one set of notes to every AI tool you use

Connect each AI tool to the same Context account, using the same address every time: \`${MCP_ENDPOINT}\`. They then read and write one set of notes, so what you save in one tool can be read in the others.

Context is shared Markdown notes for you, your team and the AI tools you use. You connect a tool by adding that address and signing in. There is no API key to paste, and Context does not charge for an account.

## Claude Code

In a terminal, run:

\`\`\`
claude mcp add --transport http --scope user context ${MCP_ENDPOINT}
\`\`\`

Then open Claude Code, run \`/mcp\`, choose \`context\`, then Authenticate. Your browser opens, you approve the connection, and you decide whether it may read notes you marked private.

\`--scope user\` makes Context available in every project on your computer. Leave it out to add Context to the current project only.

## Claude on the web or desktop

Open Customize, then Connectors, and add a custom connector with the address above. For the sign-in method, choose **OAuth**, then **Automatic registration (DCR)**. The [Claude guide](https://context.lc/claude) shows each step. A free Claude plan allows one custom connector. On a Team or Enterprise plan, an owner adds it first.

## ChatGPT

Open [ChatGPT's Plugins page](https://chatgpt.com/plugins). Press **Add**, then **Add custom MCP server**. Name it Context, paste the address above, choose **OAuth**, then sign in.

OpenAI lists this for its Business, Enterprise and Edu plans. An admin may need to add it for you.

## Codex CLI

Run:

\`\`\`
codex mcp add context --url ${MCP_ENDPOINT}
codex mcp login context
\`\`\`

Sign in to the same Context account.

## Gemini CLI

Run this, then sign in when it asks:

\`\`\`
gemini mcp add --transport http context ${MCP_ENDPOINT}
\`\`\`

The Gemini app can't add a custom connection. Gemini CLI can.

## VS Code

Open the Command Palette and choose **MCP: Add Server**, then **HTTP**. Paste the address and sign in.

## Grok Build (formerly Cursor) and other tools

Add the same address as a remote MCP server and sign in. If the tool uses a settings file with \`mcpServers\`, add this:

\`\`\`json
{"mcpServers": {"context": {"url": "${MCP_ENDPOINT}"}}}
\`\`\`

## Check that it works

1. In one tool, ask: "Save a note in Context: we chose Postgres for this project because the team already knows it."
2. In another tool, ask: "Check my Context notes. Which database did we choose for this project?"

The second tool should find the note the first one saved. If it doesn't, check that both are signed in to the same Context account and that you let both read private notes. A note saved by a tool with private access may be private, and a tool without that access can't find it.

## What gets shared, and what doesn't

- **Shared:** the notes saved in Context. Every tool you connect can read them, within the access you gave it. One connection reaches every workspace your account belongs to.
- **Your chats:** a connected tool can save a summary of what matters as a note, because Context tells it to save what matters. Our separate Context plugin for coding tools works differently, and this applies only to that coding-tool plugin, not to a Claude or ChatGPT connection: once you sign in to it, it saves your messages and the tool's replies when a session ends. Capture is on by default; turn it off with \`npx @supa-media/context config set capture off\`.

## Questions

### Do I need a separate account for each tool?

No. Sign in to the same Context account in every tool. That is what makes them share one set of notes.

### Can I share the notes with my team?

Yes. Create a shared workspace and invite people to it. Editors can change the team's notes, and members can read them. Each person signs in with their own Context account.

### Can I take my notes with me?

Yes. You can download your notes as folders of plain Markdown files, holding the notes you can see. Images and attachments are not included.

### Can I disconnect a tool later?

Yes. Each tool has its own access, and you can revoke it in your Context settings.

## Start

Sign up at [context.lc](https://context.lc), then connect your first tool with the address above.
`;

const STOP_RE_EXPLAINING = `# How to stop re-explaining your project to every AI

What you tell one AI tool usually stays in that tool. Open another and you explain your project again: what you're building, what you decided, and why. Context gives your tools one set of notes to share. Connect Claude, Claude Code, Codex or Grok Build (formerly Cursor) to the same Context account, and what one tool saves, the others can read.

Context is shared Markdown notes for you, your team and the AI tools you use. You connect a tool by adding one address and signing in: \`${MCP_ENDPOINT}\`. There is no API key to paste, and Context does not charge for an account.

## How a session uses your notes

1. **It looks first.** Context tells a connected tool to read your front page, recent activity and folder map before answering about your work.
2. **It can search before it asks.** If the answer may already be in your notes, the tool can look there instead of asking you to explain again.
3. **It can save what it learns.** Decisions and facts can go into your notes, so your next session, in another tool or on another day, can pick them up.

You don't have to tag or file your notes first. A tool can search them as they are.

## Connect your tools

Use the same address in each tool and sign in to the same Context account.

- **Claude Code:** run \`claude mcp add --transport http --scope user context ${MCP_ENDPOINT}\`, then run \`/mcp\` in Claude Code and authenticate.
- **Claude on the web or desktop:** open Customize, then Connectors, and add a custom connector. The [Claude guide](https://context.lc/claude) shows each step. A free Claude plan allows one custom connector. On a Team or Enterprise plan, an owner adds it first.
- **Codex CLI:** run \`codex mcp add context --url ${MCP_ENDPOINT}\`, then \`codex mcp login context\`.
- **Grok Build (formerly Cursor) and other tools that accept remote MCP servers:** add the same address as a remote server and sign in.

## What gets shared, and what doesn't

- **Shared:** the notes saved in Context. Every tool you connect can read them, within the access you gave it.
- **Your chats:** a connected tool can save a summary of what matters as a note, because Context tells it to save what matters. Our separate Context plugin for coding tools works differently, and this applies only to that coding-tool plugin, not to a Claude or ChatGPT connection: once you sign in to it, it saves your messages and the tool's replies when a session ends. Capture is on by default; turn it off with \`npx @supa-media/context config set capture off\`.
- **Who sees what:** notes can be private, shared with your workspace's team, or shared with named people. A tool gets the access of the person who approved it, never more, and you choose whether it may read notes you marked private.

## Questions

### Do I have to keep my notes tidy?

No. Use whatever folders you like. A short front page helps, because tools are told to read it first. It is an ordinary Markdown file called \`index.md\`.

If you sign up with a phone number or link one, Tex, our texting assistant, tidies your personal workspace once a day. It can move, archive and merge notes without asking first. It keeps a log of how to undo each change, and you can turn off "Tidy my notes" in your Tex settings.

### Will a tool always check my notes first?

Context tells it to, but nothing guarantees it does. If a tool asks you something your notes already answer, tell it to "check Context".

### Can my team use the same notes?

Yes. Create a shared workspace and invite people to it. Editors can change the team's notes, and members can read them. Each person signs in with their own Context account.

### Can I take my notes with me?

Yes. You can download your notes as folders of plain Markdown files, holding the notes you can see. Images and attachments are not included.

## Start

Sign up at [context.lc](https://context.lc), connect one tool, and save one decision. Then open another tool and ask it about that decision.
`;

export const GUIDE_PAGES: readonly GuidePage[] = [
  {
    path: "/guides/start-here",
    title: "Start here: what Context is and how to use it",
    description: "Context is a place for less chaos. What it is, what we believe, and four things to do first.",
    markdown: START_HERE,
    steps: "Do these four things first",
  },
  {
    path: "/guides/where-notes-go",
    title: "Where your notes go in Context",
    description: "Five folders, and what belongs in each. None of it is required.",
    markdown: WHERE_NOTES_GO,
  },
  {
    path: "/guides/meeting-notes",
    title: "How to take meeting notes in Context",
    description:
      "Record a meeting on a Mac, an iPhone or in a browser, connect your Google Calendar, find the notes after, and share them.",
    markdown: TAKE_MEETING_NOTES,
  },
  {
    path: "/guides/websites",
    title: "How to make a website with Context",
    description: "Turn a folder of notes into a website, have your AI design it, publish it, and use your own address.",
    markdown: MAKE_A_WEBSITE,
  },
  {
    path: "/guides/moving-from-mem",
    title: "Mem alternative: how to move from Mem to Context",
    description:
      "Mem shuts down on January 15, 2027. How to export your Mem notes, import them into Context for free, and let Claude or ChatGPT read them.",
    markdown: MOVE_FROM_MEM,
  },
  {
    path: "/guides/claude-code",
    title: "How to share notes between Claude Code and other AI tools",
    description:
      "Connect Claude Code, Claude, Codex and other AI tools to one set of notes. Add one address, sign in, and what one tool saves, the others can read.",
    markdown: SHARE_WITH_CLAUDE_CODE,
  },
  {
    path: "/guides/mcp-configuration",
    title: "How to connect one set of notes to every AI tool you use",
    description:
      "Add one address to Claude, Claude Code, Codex, Grok Build and other AI tools, sign in to the same Context account, and they all read and write the same notes.",
    markdown: CONNECT_EVERY_TOOL,
    steps: [
      "Claude Code",
      "Claude on the web or desktop",
      "ChatGPT",
      "Codex CLI",
      "Gemini CLI",
      "VS Code",
      "Grok Build (formerly Cursor) and other tools",
      "Check that it works",
    ],
  },
  {
    path: "/guides/zero-curation",
    title: "How to stop re-explaining your project to every AI",
    description:
      "Connect your AI tools to one set of shared notes. A new session can read what the last one saved, so you don't have to explain your project from scratch.",
    markdown: STOP_RE_EXPLAINING,
  },
];

/** Every page drawn as a guide: the guides, and the comparisons (`compare.ts`). */
const PAGES: readonly GuidePage[] = [...GUIDE_PAGES, ...COMPARE_PAGES];

/** The sitemap's addresses: each page and its markdown. */
export const GUIDE_PATHS: readonly string[] = PAGES.flatMap(({ path }) => [path, `${path}.md`]);

/** The guide or comparison a path asks for, or null. Trailing slash folds, on the page only. */
export function guideFor(pathname: string): { guide: GuidePage; markdown: boolean } | null {
  const path = pathname.replace(/\/+$/, "");
  for (const guide of PAGES) {
    if (path === guide.path) return { guide, markdown: false };
    if (pathname === `${guide.path}.md`) return { guide, markdown: true };
  }
  return null;
}
