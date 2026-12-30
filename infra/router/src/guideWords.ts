/**
 * The words of the guides about using the app: Start here, where notes go,
 * meeting notes, websites and moving from Mem. The first four were approved
 * by Dev2 with their design on 2026-12-29. `guides.ts` gives each its address,
 * and `guideFront.ts` its card.
 *
 * The meeting guide names only buttons that hold in the app today and in the
 * meeting page's redesign; check them again when that ships.
 */

import { MCP_ENDPOINT } from "./agentFront";

/** The iPhone app's page in the US App Store. */
export const APP_STORE = "https://apps.apple.com/us/app/context-less-chaos/id6807058164";

/** What a new workspace's five folders are for: in Start here and in Where your notes go. */
const FOLDERS = `- **Inbox**
  Anything you haven’t sorted yet.
- **Projects**
  Things with a finish line, like a trip or a launch.
- **Areas**
  Things you keep up, like health, family or money.
- **Resources**
  Things to look up later, like recipes or guides.
- **Archive**
  What you’ve finished.`;

export const START_HERE = `# Start here

Context is a place for less chaos. Your notes, sheets and meetings are all in one place, so nobody has to ask where things are.

The people you pick can read and edit your notes, and so can the AI tools you connect. It works on the web, on iPhone and on Mac, and it’s free.

## What we believe

- **Say it once.**
  Tell one tool, and every AI you connect can read it. You never explain yourself twice.
- **Your notes are yours.**
  They’re plain text files. Download everything as folders whenever you want. We never lock you in.
- **You decide who sees what.**
  Notes are private until you share them. When you connect an AI tool, you choose whether it can read the private ones.
- **Start messy.**
  You don’t have to organize anything before you start.

## Do these four things first

1. **Write down what’s on your plate**
   [Sign up](/login), then make a note of what you’re working on this week, one line each. That one note is enough to start.
2. **Connect the AI you already use**
   Every tool uses the same address. Paste it where the tool asks for a connector, then sign in. Turn on **Private notes** as you do, or it can’t read notes you haven’t shared.

   \`\`\`
   ${MCP_ENDPOINT}
   \`\`\`

   [Steps for each tool](/guides/mcp-configuration)
3. **Ask it something**
   Ask your AI “What’s on my plate this week?” It answers from the note you just made. When you finish something, say “Save what we decided today to my notes.”
4. **Share one note**
   Pick a note and choose who can read it and who can edit it. Everything else stays private.

## Where things go

A new space comes with five folders. Use them, rename them or ignore them.

${FOLDERS}

## Good habits

- Keep one topic to a note, so it’s easy to find again.
- Move old notes to Archive instead of deleting them.
- Type \`[[\` to link a note to a related one.
- Keep private things in private notes.

## Questions

### Do I need AI?

No. If you do use one, like Claude, ChatGPT, Codex, Grok Bot or Gemini CLI, you can let it read your notes, so you don’t have to explain everything twice.

### Where do my files live?

With us, as plain Markdown and CSV. Download the whole thing as folders whenever you want.

### Who can see my stuff?

You, until you share it. Then whoever you picked, and only what you picked.
`;

export const WHERE_NOTES_GO = `# Where your notes go

You don’t have to organize anything. Tell any AI you’ve connected, and it can file things for you. If you like to know where things go, here’s the layout we suggest.

${FOLDERS}

## How things move

Everything starts in the inbox. From there, things get turned into projects, filed into areas or resources, or left alone. A project nobody has touched in a month is probably stale: wrap it up or archive it. When a project finishes, write down what you learned before you archive it.

## Good habits

- One topic per note.
- Move things instead of deleting them.
- Link related notes with \`[[\` so they’re easy to find together.
- Keep private things in private notes and folders.
`;

export const TAKE_MEETING_NOTES = `# Take meeting notes

Context records the meeting, writes down what was said, and gives you a summary when it’s over. It’s free.

## 1. Get the app

- **On a Mac, for calls.** It hears both sides of the call, even with headphones on. [Download for Mac](/download/mac), or the [version for Intel Macs](/download/mac/intel).
- **On an iPhone, for meetings in person.** It keeps recording when the screen locks. [Get it on the App Store](${APP_STORE}).
- **In a browser, if you can’t install anything.** To hear a call in Chrome, choose **Entire screen** and turn on **Also share system audio** when it asks. Safari and Firefox can only hear your side.

## 2. Connect your Google Calendar

Your meetings then show up in Context with their names and guests, and one press joins the call and starts the notes.

1. On a computer, open **Settings**, then **Connected apps**.
2. Next to Google, press **Connect** and sign in. Google asks about mail, calendar and chat together.
3. On a Mac, Context asks a minute before each meeting. Press **Join and take notes**.

Nothing records by itself. It always waits for you to press.

## 3. Take the notes

1. Press **New meeting**, or **Join and take notes**. On an iPhone, press **Record** on Home.
2. The first time, Context asks to use AI for the transcript and summary. Press **Allow**.
3. Tell people you’re recording. Context never joins the call, so they won’t see it there.
4. Type your own notes if you want to. The summary never changes them.
5. Press **End**. The meeting becomes a note, and the summary is written into it.

You get a summary, what was decided, a to-do list, your own notes and the full transcript. Stopped too early? Press **Resume**, under the note’s title, and it carries on in the same note.

## 4. Find them later

Every meeting is one note, saved in your own workspace in \`inbox\`, in a folder called \`meetings\`. It’s private until you share it.

You can move it next to the project it’s about. If that folder is shared, the people in it can read the note too.

## 5. Share them

Nobody sees your notes until you share them. They see the whole note, transcript included, so read it through first.

- **With one person.** Open the note, press **Share**, add their name or email, and choose **Can view** or **Can edit**.
- **With anyone, by link.** In **Share**, choose **Anyone with the link**, then **Copy link**. They don’t need an account.
- **With your whole team.** Move the note into a folder your team already shares.
- **Without the transcript.** Copy the summary into a new note and share that one.

To take a note back, open **Share** again. Remove the person, or change **Anyone with the link** back to private and the link stops working.

## Questions

### Does a bot join my call?

No. Context listens on your own device, so nobody new shows up in the call.

### Which calls does it work with?

Google Meet, Zoom, Teams, Webex and FaceTime links from your calendar. You can record anything else with **New meeting**.

### Do you keep the audio?

No. It’s turned into text and then deleted. The text stays in your note.

### What if my internet drops?

The audio waits on your device and is turned into text when you’re back online.
`;

export const MAKE_A_WEBSITE = `# Make a website

A website in Context is a folder of notes. You write the pages, and pressing **Publish** puts them online. It’s free, and you don’t need to know how to code.

## 1. Turn it on

1. Open **Settings**, then **Website**.
2. Switch **Website** on, then press **Turn on** to confirm.

Context makes a folder called \`website\` with a first page in it, and that page is live right away. Your address is \`context.lc/@\` and your username.

## 2. Write your pages

Every note in the folder is a page. The name of the note is its address.

| Note | Page |
| --- | --- |
| \`index\` | Your homepage |
| \`about\` | \`/about\` |
| \`blog/hello\` | \`/blog/hello\` |

Write the words yourself. That’s the part people come for. Your AI can do the rest.

## 3. Design it with your AI

Tex is built in, so you can start there. You can also use the AI you already pay for. Connect it once and it can work on your site.

- **Tex:** open Tex in the app and ask.
- **Claude and Claude Code:** [how to connect Claude](/claude).
- **Grok Bot:** [how to connect Grok Bot](/grokbot).
- **ChatGPT, Codex, Gemini CLI, Grok Build and VS Code:** [how to connect every other tool](/guides/mcp-configuration). ChatGPT may need a Business, Enterprise or Edu plan for this.

Then tell it what you want:

\`\`\`text
Design my Context website. Keep my words as they are. Make it calm, with a big serif title, lots of white space and a green accent.
\`\`\`

To change something later, just say it: “make the menu smaller” or “use this photo at the top.”

## 4. Style it yourself (optional)

Skip this if your AI did the design. The design is made of notes too, in the same \`website\` folder. You can open and edit them.

| Note | What it does |
| --- | --- |
| \`style.css\` | Colors, fonts and spacing on every page |
| \`layout.html\` | The top, menu and bottom around every page |

Google Fonts work. Scripts don’t run, so there are no pop-ups, trackers or chat bubbles.

## 5. Publish it

Changes don’t show up until you publish them. Open the \`website\` folder and press **Publish**, or ask your AI to. If a page has a problem, Context names it and your live site stays as it was.

## 6. Use your own address

Have a .com? In **Settings**, open **Website** and press **Add** next to **Custom domain**. Context shows you what to paste where you bought it.

## 7. Share meeting notes and more

Not everything belongs on a website. Pick the smallest way that works:

- **For one person:** open the note, press **Share** and add them.
- **For a few people:** press **Share** and send a link to that one note.
- **For everyone:** put it on your site. Copy the meeting’s summary into a page, and leave the transcript out.

You can also show a whole folder on your site, like recipes or updates. Ask your AI to add a page that lists it. Private notes in that folder stay off the site. [More on sharing meeting notes](/guides/meeting-notes).

## Questions

### Who can see my site?

Anyone with the address. A private note never shows, even in the \`website\` folder.

### Can people fill in a form?

Yes. Ask your AI to add one. The answers land in a sheet in your workspace.

### Can I undo a publish?

Yes. Ask your AI to put back an earlier version.

### Can I take it down?

Yes. Switch **Website** off in **Settings**. Your notes stay where they are.
`;

/**
 * Moving from Mem. Mem's dates, steps and folder names are its own help
 * pages', read on 2026-12-30: get.mem.ai/blog/mem-is-shutting-down and
 * help.mem.ai/migration/save-a-copy. The import is Settings' own
 * (`VaultImport.tsx`), and `staging-starter-notes-live.mjs` walks it.
 */
export const MOVE_FROM_MEM = `# Mem alternative: how to move from Mem to Context

[Mem is shutting down on January 15, 2027](https://get.mem.ai/blog/mem-is-shutting-down). After that day you can’t open it, so download your notes before then. They’ve been read-only since December 18, 2026, which means one download gets everything.

Context is a free place for notes, sheets and meetings that you, your team and your AI tools can share. Your Mem notes can move in as they are, because both keep notes as Markdown.

## 1. Export your notes from Mem

Do this on a computer.

1. Sign in to Mem and open [Settings, then Exports](https://mem.ai/settings/exports).
2. Press **Start new export**, choose **My Computer**, then **Next**.
3. If you want your meeting recordings, select audio now. Transcripts are included by default.
4. Press **Start export**. When it’s ready, press **Download**.
5. Unpack the ZIP. On a Mac, double-click it. On Windows, right-click it and choose **Extract All**.

You get a folder with this inside:

| Folder | What’s in it |
| --- | --- |
| \`notes\` | One Markdown file for each note |
| \`collections\` | A list for each collection, with links to its notes |
| \`attachments\` | Your pictures and files |

If there’s a file called \`export-report.md\`, read it. It lists anything Mem couldn’t include. Mem has [its own guide to the export](https://help.mem.ai/migration/save-a-copy) too.

## 2. Import the folder into Context

Use the web or the Mac app. The iPhone app can’t pick a folder.

1. [Sign up](/login), or sign in.
2. Open **Settings**, then **Storage**.
3. Next to **Obsidian vault**, press **Import**. It takes any folder of Markdown notes, including Mem’s.
4. Next to **Keep in one folder**, press **Choose**, and pick the folder you unpacked. Pick the outer folder, not \`notes\`, so the links keep working.
5. Press **Import**, and keep the tab open until it says **Import complete**.

Your notes are now in a folder called \`Imports\`, and they’re private until you share them.

**Keep the ZIP.** Pictures arrive as files in \`attachments\`, but they don’t show inside your notes yet. Files over 4.5 MB, like long recordings, are skipped.

## 3. Check that it all came over

Do this while you can still open Mem.

- Open a note you know well and read it to the end.
- Open a list in \`collections\` and follow a link to one of its notes.
- Look at how many files were skipped. The import tells you when it’s done.

## 4. Connect your AI

Mem’s chat could answer from your notes. In Context, the AI you already use does that. Every tool takes the same address:

\`\`\`
${MCP_ENDPOINT}
\`\`\`

Paste it where the tool asks for a connector, sign in, and turn on **Private notes** so it can read what you imported. Here are the [steps for each tool](/guides/mcp-configuration).

Then have it tidy up:

\`\`\`text
My old Mem notes are in the Imports folder in Context. Suggest a folder for each one, and move them when I say yes.
\`\`\`

## What replaces what

| In Mem | In Context |
| --- | --- |
| Notes | Notes, in plain Markdown |
| Collections | Folders. A note lives in one folder, and \`[[\` links it to others |
| Shared collections | A folder you share, or a shared workspace |
| Chat | Claude, ChatGPT or another AI you connect, or Tex, which is built in |
| Meeting notes | [Meeting notes](/guides/meeting-notes), with a summary and transcript |
| Heads Up | Nothing like it. Ask your AI what you have on a topic |
| Web clipper | Nothing like it |

## Questions

### Is Context free?

Yes. Context does not charge for an account.

### Do I own my notes?

Yes. They’re plain Markdown, and you can download them as folders whenever you want. Images and attachments are not included in that download, so keep your Mem ZIP.

### Can ChatGPT and Claude read my notes?

Yes, once you connect them, and you choose whether they can read private notes. Claude’s free plan allows one custom connector. ChatGPT may need a Business, Enterprise or Edu plan.

### Is Context open source?

Yes. The code is [public on GitHub](https://github.com/Supa-Media/context) under the AGPL-3.0 license.

### What if I miss January 15?

Mem says you won’t be able to open it after that date. Download your notes now, even if you haven’t picked a new app.
`;
