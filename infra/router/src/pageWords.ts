/**
 * The words of `/shared-ai-memory` and `/mcp`, as markdown, with their search
 * titles and descriptions. `publicPages.ts` serves them.
 */

import { CLAUDE_CODE_ADD, MCP_ENDPOINT } from "./agentFront";
import { FREE_ACCOUNT_SENTENCE, type FaqEntry } from "./faq";

const ORIGIN = "https://context.lc";
const SHARED_MEMORY_PATH = "/shared-ai-memory";

export const SHARED_MEMORY_TITLE =
  "Shared AI memory across ChatGPT, Claude, and Grok Build, backed by notes you own | Context.LC";
export const SHARED_MEMORY_DESCRIPTION =
  "Share memory between ChatGPT, Claude, Grok Build (formerly Cursor), and other MCP-compatible clients with Context.LC. " +
  "The same plain Markdown notes stay in files you own.";
export const SHARED_MEMORY_H1 = "Shared AI memory, backed by notes you own";

/** The page's questions: shown on the page and, word for word, in its FAQPage data. */
export const SHARED_MEMORY_FAQ: readonly FaqEntry[] = [
  {
    question: "What is shared AI memory?",
    answer:
      "One set of notes that every AI tool you use can read and write, instead of a separate memory inside each assistant. " +
      "With Context, that memory is plain Markdown notes.",
  },
  {
    question: "Can ChatGPT and Claude share the same memory?",
    answer:
      "Yes, if your ChatGPT plan can add a custom MCP server. OpenAI's help page lists that only for Business and " +
      `Enterprise/Edu, and an admin or owner may need to add it. Connect both to ${MCP_ENDPOINT} and sign in to the same Context account. ` +
      "Both then read and write the same notes.",
  },
  {
    question: "Is Context an MCP memory server?",
    answer:
      `Yes. Context is a remote MCP server at ${MCP_ENDPOINT}. The transport is streamable HTTP and sign-in is OAuth, ` +
      "so there is no API key to paste.",
  },
  {
    question: "Does it work with Claude Code and Grok Build (formerly Cursor)?",
    answer:
      `Any client that can add a remote MCP server can connect. In Claude Code, run ${CLAUDE_CODE_ADD}, then /mcp to sign in. ` +
      "In Grok Build, add the same server address.",
  },
  {
    question: "Where are my notes stored?",
    answer: "Notes are plain Markdown files in storage you own. You can download everything as folders.",
  },
  {
    question: "Is Context free?",
    answer: FREE_ACCOUNT_SENTENCE,
  },
];

/** The page's prose, as markdown. The FAQ section is built from SHARED_MEMORY_FAQ. */
export const SHARED_MEMORY_MARKDOWN = `# ${SHARED_MEMORY_H1}

Context.LC is shared Markdown notes for people, groups, and the AI tools they use. ChatGPT (on plans that allow custom servers), Claude, Grok Build (formerly Cursor), and other MCP-compatible clients read and write the same notes, instead of keeping a separate memory inside each assistant.

## How Context gives AI tools shared memory

The memory is plain Markdown notes. An AI client connects over MCP at \`${MCP_ENDPOINT}\` and signs in with OAuth. There is no API key to paste. What one tool writes, the next one can read.

## Share memory between ChatGPT and Claude

Add \`${MCP_ENDPOINT}\` as a custom connector in each client and sign in to the same Context account. A decision saved from one chat is there in the other. In ChatGPT, OpenAI's help page lists custom servers only for Business and Enterprise/Edu. The Claude steps are in [Set up Context in Claude](/claude).

## An MCP memory server in files you own

Context is a remote MCP server. The notes behind it are plain Markdown files in storage you own, not rows in a database only one assistant can read. Each client you connect signs in on its own, and one connection reaches every workspace your account belongs to, addressed as \`@name\`.

## Persistent context across Claude Code and Grok Build (formerly Cursor)

A coding session can read the notes a chat wrote, and save what it decided for the next session. In Claude Code:

\`\`\`
${CLAUDE_CODE_ADD}
\`\`\`

Then run \`/mcp\` and sign in. In Grok Build (formerly Cursor), add the same server address as a remote MCP server.

## What stays true

- Notes are plain Markdown in storage you own.
- You can download everything as folders.
- ${FREE_ACCOUNT_SENTENCE}

## Questions

${SHARED_MEMORY_FAQ.map((entry) => `### ${entry.question}\n\n${entry.answer}`).join("\n\n")}
`;

export const MCP_PAGE_TITLE = "Connect to Context.LC over MCP";
export const MCP_PAGE_DESCRIPTION =
  `Connect ChatGPT, Claude, Grok Build (formerly Cursor), or another MCP client to Context.LC. MCP endpoint: ${MCP_ENDPOINT}. ` +
  "Streamable HTTP, OAuth sign-in, no API key.";

/**
 * The page's words, as markdown: served as they are at `/mcp.md` and rendered
 * at `/mcp`. Links are absolute so the markdown reads the same anywhere.
 */
export const MCP_PAGE_MARKDOWN = `# ${MCP_PAGE_TITLE}

- MCP endpoint: \`${MCP_ENDPOINT}\`
- Transport: Streamable HTTP
- Auth: OAuth (no API key)

Guides: [Set up Context in Claude](${ORIGIN}/claude), [Set up Context in Grok Bot](${ORIGIN}/agents), [Shared AI memory](${ORIGIN}${SHARED_MEMORY_PATH}), [Share notes between Claude Code and other AI tools](${ORIGIN}/guides/claude-code), [Connect every AI tool you use](${ORIGIN}/guides/mcp-configuration), and [Stop re-explaining your project](${ORIGIN}/guides/zero-curation).

## What this is

Context.LC is shared Markdown notes for people, groups, and the AI tools they use. It is a remote MCP server: ChatGPT (on plans that allow custom servers), Claude, Grok Build (formerly Cursor), and other MCP-compatible clients connect to the endpoint above and read and write the same notes.

## Add it to a client

1. In the client, add a custom connector (a remote MCP server).
2. Server URL: \`${MCP_ENDPOINT}\`
3. Leave the client id, client secret, and headers empty. Context registers the client during sign-in.
4. Sign in to your Context account when the client opens the approval page.

In Claude Code:

\`\`\`
${CLAUDE_CODE_ADD}
\`\`\`

Then run \`/mcp\` and sign in.

## What a connection reaches

- One connection reaches every workspace your account belongs to, addressed as \`@name\`.
- Each client you connect signs in on its own.
- Notes are plain Markdown in storage you own. You can download everything as folders.
- ${FREE_ACCOUNT_SENTENCE}
`;
