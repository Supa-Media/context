/**
 * The comparison pages under `/compare/<slug>` (Dev2, 2026-12-30): Context
 * beside another notes app, with a plain "Pick the other one if". Served,
 * drawn and listed like the guides (`guides.ts`, `guideFront.ts`).
 *
 * Every line about another product is from that product's own pages, linked at
 * the bottom of the page with the date they were read. Change a line only with
 * the source open, and move the date. A fact its own pages don't state is left
 * out, never guessed.
 */

import type { GuidePage } from "./guides";

const NOTION = `# Context vs Notion

Notion is a whole workspace for a company: pages, databases, forms and AI agents. Context is shared notes, sheets and meetings in plain files that people and their AI tools can both use.

| | Context | Notion |
| --- | --- | --- |
| Price | Free | Free with limits. Plus is $10 and Business is $20 per person a month, billed yearly |
| What a note is | A plain Markdown file | A page made of blocks |
| Tables | Sheets, saved as CSV | Databases with linked tasks, charts and automations |
| Export | Download your notes as folders | Export as HTML, Markdown or CSV |
| Your AI tools | Claude, Codex and others connect over MCP. ChatGPT may need a Business, Enterprise or Edu plan | Claude, ChatGPT and others connect over MCP |
| Meeting notes | Free | On Business and up |
| Sharing | One note, a folder or a whole workspace | Pages and team spaces, with 10 guests on Free |
| Apps | Web, iPhone, Mac and Linux | Web, iPhone, Android, Mac and Windows |

## Pick Notion if

- Your work runs on databases: linked tasks, charts, forms and automations.
- You want an Android or Windows app.
- Your company needs single sign-on, audit logs or a customer success manager.

## Pick Context if

- You mostly write notes, and want them to stay plain files you can open anywhere.
- You want your whole team in without paying for each person.
- You want meetings recorded and written up for free.

## Where this comes from

Checked on December 30, 2026, on Notion’s own pages: [pricing](https://www.notion.com/pricing), [export](https://www.notion.com/help/export-your-content), [MCP](https://www.notion.com/help/notion-mcp), [desktop apps](https://www.notion.com/desktop) and [phone apps](https://www.notion.com/mobile).
`;

const OBSIDIAN = `# Context vs Obsidian

Both keep your notes as plain Markdown. Obsidian keeps them on your own computer. Context keeps them online, so other people and your AI tools can use them too.

| | Context | Obsidian |
| --- | --- | --- |
| Price | Free | The app is free, for work too. Sync is $4 a month per person, billed yearly |
| Where notes live | Online, with us. Download them any time | In a folder on your device |
| On all your devices | Built in | With Sync, or another service like iCloud or Dropbox |
| Sharing | One note, a folder or a whole workspace, to view or to edit | A whole vault, up to 20 people. Each needs Sync, and all can edit |
| Writing together | You see each other’s changes live | Not live in the same note. Changes merge when they sync |
| Your AI tools | Add one address and sign in | Through its command line, with the app open |
| Source code | Open source | Not open source |
| Apps | Web, iPhone, Mac and Linux | iPhone, Android, Mac, Windows and Linux |

## Pick Obsidian if

- You want your notes on your own device, with no account.
- You want end-to-end encryption when they sync.
- You like to shape the app with plugins and themes.

## Pick Context if

- You write with other people, and want to choose who sees each note.
- You want Claude, Codex or another AI tool to read and write the same notes from anywhere.
- You want sharing and syncing without a subscription.

## Where this comes from

Checked on December 30, 2026, on Obsidian’s own pages: [pricing](https://obsidian.md/pricing), [Sync](https://obsidian.md/sync), [shared vaults](https://obsidian.md/help/sync/collaborate), [where notes are stored](https://obsidian.md/help/data-storage), [command line](https://obsidian.md/cli) and [license](https://obsidian.md/license).
`;

const MEM = `# Context vs Mem

Mem closes on January 15, 2027, and its notes have been read-only since December 18, 2026. Here is what changes if you move to Context.

| | Context | Mem |
| --- | --- | --- |
| Status | Open to everyone | Closes January 15, 2027 |
| Price | Free | No longer charging |
| Your notes as files | Plain Markdown. Download them any time | A ZIP of Markdown files, until January 15, 2027 |
| Organizing notes | Folders | Collections. A note can be in several |
| Asking your notes a question | Tex, built in, or your own AI tools over MCP | Mem Chat |
| Meeting notes | Yes, with no bot in the call | Yes, with no bot in the call |
| Apps | Web, iPhone, Mac and Linux | Web, iPhone, Mac and Windows |

## Pick something else if

- You want your notes only on your own device. Look at [Obsidian](/compare/obsidian).
- You want databases, or an Android or Windows app. Look at [Notion](/compare/notion).
- Your notes are full of pictures. Pictures from Mem don’t open in Context yet.
- You only want a copy of your notes for now. Mem’s [own guide](https://help.mem.ai/migration/save-a-copy) shows how to download one before January 15, 2027.

## Pick Context if

- You used Mem to ask questions of your notes, and want to keep doing that with the AI you already use.
- You want to share notes with other people for free.
- You want plain files, so the next move is easy.

Ready to move? [How to move from Mem to Context](/guides/moving-from-mem) has every step.

## Where this comes from

Checked on December 30, 2026, on Mem’s own pages: [the announcement](https://get.mem.ai/blog/mem-is-shutting-down), [moving your notes](https://help.mem.ai/migration), [Collections](https://help.mem.ai/features/collections) and [Mem’s help center](https://help.mem.ai/).
`;

export const COMPARE_PAGES: readonly GuidePage[] = [
  {
    path: "/compare/notion",
    title: "Context vs Notion: price, files, AI tools and sharing",
    description: "Context and Notion side by side: what each costs, how your notes are kept, which AI tools connect, and when Notion is the better pick.",
    markdown: NOTION,
  },
  {
    path: "/compare/obsidian",
    title: "Context vs Obsidian: price, sync, sharing and AI tools",
    description: "Both keep notes as plain Markdown. How Context and Obsidian differ on sync, sharing and AI tools, and when Obsidian is the better pick.",
    markdown: OBSIDIAN,
  },
  {
    path: "/compare/mem",
    title: "Context vs Mem: what changes if you move",
    description: "Mem closes on January 15, 2027. How Context compares on files, folders, AI and meeting notes, and when to pick something else.",
    markdown: MEM,
  },
];

/** What each page's link says on `/guides`, under its name. */
export const COMPARE_LINES: Readonly<Record<string, string>> = {
  "/compare/notion": "Plain notes, or a workspace full of databases.",
  "/compare/obsidian": "Files online with other people, or on your own computer.",
  "/compare/mem": "Mem closes January 15, 2027. What changes if you move.",
};
