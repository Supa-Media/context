import { starterFiles } from "@context/shared/src/starterNotes.cjs";
import { file, folder, listing, teamFile, type DemoContextTree } from "../console/placeholderData/treeHelpers";

/** The made-up workspace the note page is looked at in: the approved mock's own notes (Quiet, 2026-12-22). */

export type NotePageState = "note" | "fresh" | "long" | "view" | "offline" | "tex" | "untitled" | "starter";

const BRIEF = `---
owner: Alpha Morgan
due: 2026-10-15
status: On track
---

# Pulse launch brief

Small teams lose decisions between chat, meetings and task lists. Pulse gives each project a decision log beside its next steps, so nobody has to ask what was agreed.

## First release

- Shared project pages
- Decisions with dates and owners
- Weekly digest preview

> If it takes longer to log a decision than to make one, nobody will log it.

## Before launch

- [x] Pick five pilot teams
- [ ] Write the first digest by hand
- [ ] Agree what counts as a decision

## Success measures

Five pilot teams complete a weekly review without a separate spreadsheet.

| Measure | Now | Target |
| --- | --- | --- |
| Weekly reviews done | 1 of 5 | 5 of 5 |
| Decisions with an owner | 40% | 90% |

See [[roadmap]] and [[research]].
`;

const LONG = `---
owner: Alpha Morgan
due: 2026-10-15
status: On track
reviewers: Billie Tran, Sam Osei
budget: $1,200
tags: [launch, pilot]
---

# Pulse launch brief for the pilot teams in New York and Lagos

Everything a pilot team needs before the first week. The plan is in [[roadmap]], and the interviews will go in [[pilot interviews]].[^1]

> [!note] Heads up
> Lagos starts a week later than New York.

## How a decision is logged

1. Someone writes \`decided:\` in any note
2. Pulse adds the date and the owner
   - The owner is whoever wrote it
   - Anyone on the team can change it
3. It shows up in the weekly digest

\`\`\`yaml
decided: ship the digest on Mondays
owner: Alpha Morgan
date: 2026-10-01
\`\`\`

## Pilot weeks

| Team | City | Starts |
| --- | --- | --- |
| Harbor Books | New York | October 1 |
| Lantern Studio | New York | October 1 |
| Third Kitchen | Lagos | October 8 |

### What we ask of each team

- [ ] Log one real decision a day
- [ ] Read the digest together on Monday

---

We stop the pilot if two teams stop logging in the same week.

[^1]: Interviews are recorded only when everyone in the room agrees.
`;

const FOLDER = "projects/pulse-launch";
export const BRIEF_PATH = `${FOLDER}/brief.md`;
export const FRESH_PATH = `${FOLDER}/untitled-2026-12-22.md`;

const MAIN_FOLDERS = ["inbox", "projects", "areas", "resources", "archive"];

const STARTER_FILES = starterFiles("web", { standardFolders: true });

/** What a new person's own workspace opens with: the five folders and the one starter note, in the words that are laid. */
function newWorkspaceTree(): DemoContextTree {
  return {
    listings: {
      "": listing("", "private", [...MAIN_FOLDERS.map((path) => folder(path, "private")), ...STARTER_FILES.map(({ key }) => file(key))]),
      ...Object.fromEntries(MAIN_FOLDERS.map((path) => [path, listing(path, "private", [])])),
    },
    notes: Object.fromEntries(STARTER_FILES.map(({ key, body }) => [key, body])),
    defaultSelection: STARTER_FILES[0]!.key,
    defaultExpanded: [],
    readOnlyReason: "You have read-only access to this workspace.",
  };
}

export function notePageTree(state: NotePageState): DemoContextTree {
  if (state === "starter") return newWorkspaceTree();
  const open = state === "fresh" ? FRESH_PATH : BRIEF_PATH;
  return {
    listings: {
      "": listing("", "team", [
        folder("inbox", "team"),
        folder("projects", "team"),
        folder("areas", "team"),
        folder("resources", "team"),
        folder("archive", "team"),
      ]),
      projects: listing("projects", "team", [folder(FOLDER, "team")]),
      [FOLDER]: listing(FOLDER, "team", [
        teamFile(BRIEF_PATH),
        teamFile(`${FOLDER}/research.md`),
        teamFile(`${FOLDER}/roadmap.md`),
        ...(state === "fresh" ? [file(FRESH_PATH, { visibility: "team", inherited: "team" })] : []),
      ]),
      inbox: listing("inbox", "team", []),
      areas: listing("areas", "team", []),
      resources: listing("resources", "team", []),
      archive: listing("archive", "team", []),
    },
    notes: {
      [BRIEF_PATH]: state === "long" ? LONG : state === "untitled" ? BRIEF.replace("# Pulse launch brief\n\n", "") : BRIEF,
      [`${FOLDER}/research.md`]: "# Research\n\nTen interviews with small teams, in September.\n",
      [`${FOLDER}/roadmap.md`]: "# Roadmap\n\nFirst release in October, then the digest.\n",
      [FRESH_PATH]: "# \n\n",
    },
    defaultSelection: open,
    defaultExpanded: ["projects", FOLDER],
    readOnlyReason: "You have read-only access to this workspace.",
  };
}
