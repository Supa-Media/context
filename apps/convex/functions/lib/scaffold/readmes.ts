/**
 * Rendering `index.md` and the per-folder `about.md`s a fresh context starts
 * with. Each paragraph is one line: the console's editor draws a note's line
 * breaks as written, so prose wrapped here broke mid-sentence there.
 *
 * Split out of `lib/scaffold.ts` — see that file's header for the scaffolder's
 * overall rules.
 */

import { FOLDER_PURPOSE, PARA_FOLDERS, type ContextKind, type CustomFolder, type StructureTemplate } from "./store";

/* -------------------------------------------------------------------------- */
/*                                 index.md                                   */
/* -------------------------------------------------------------------------- */

/**
 * The manifest: what this context is, and one line per folder saying what
 * belongs in it.
 *
 * For a `custom` layout the owner's own folder names and one-line descriptions
 * take the place of the PARA ones, **verbatim** — they were validated before
 * they got here (`validateCustomFolders`), and rewording somebody's own
 * description in their own file would be as rude as renaming their folder.
 */
export function renderIndex(
  template: StructureTemplate,
  customFolders: readonly CustomFolder[] = [],
  kind: ContextKind = "personal",
): string {
  const shared = kind === "shared";
  /*
    Plain words only (SUPA-199 step 1, Sayo's sign-in redo): this is the first
    note a new person opens, so it says what the workspace is for them, not
    how it is stored. No bucket, rclone, `.context/`, `privacy.md` or PARA —
    `DEVELOPER_WORDS` below is the list the tests hold it to.
  */
  const lines = [
    "---",
    "role: context-manifest",
    "version: 1",
    "---",
    "",
    shared ? "# Workspace" : "# Context",
    "",
    shared
      ? "This is your team's shared workspace. Every note is plain text the workspace owns, and any AI app its members connect can read it."
      : "This is your workspace. Every note is plain text you own, and any AI app you connect can read it. You can download all of it as folders at any time.",
    "",
    "## Good to know",
    "",
    "- One idea per note. Short, factual notes work best across apps.",
    ...(shared
      ? [
          "- Write for the next person, not for yourself. A note nobody else can follow is why the workspace exists and why it stops being used.",
          "- Members can read every folder below unless it is set to private.",
        ]
      : ["- Notes are private to you until you share them."]),
    "",
  ];

  if (template === "para") {
    lines.push(
      "## Folders",
      "",
      "These folders are a place to start. Rename them, nest them, or ignore them.",
      "",
    );
    for (const folder of PARA_FOLDERS) {
      lines.push(`- \`${folder}/\` — ${FOLDER_PURPOSE[folder].line}`);
    }
    lines.push("");
  } else if (customFolders.length > 0) {
    lines.push(
      "## Folders",
      "",
      shared
        ? "These are the folders this workspace was set up with. Rename them, nest inside them, add more, or delete them."
        : "These are the folders you named when you set up. Rename them, nest inside them, add more, or delete them.",
      "",
    );
    for (const entry of customFolders) {
      lines.push(`- \`${entry.folder}/\` — ${entry.description}`);
    }
    lines.push("");
  } else {
    lines.push(
      "## Folders",
      "",
      "There are no set folders. Make whatever folders suit the work.",
      "",
    );
  }

  return lines.join("\n");
}

/**
 * Words a new person should never meet on their first screen. Held by
 * `__tests__/scaffold/plainIndex.test.ts` against every `renderIndex` shape.
 */
export const DEVELOPER_WORDS = ["bucket", "rclone", ".context/", "privacy.md", "PARA", "schema", "taxonomy"] as const;

/**
 * A folder the owner named. Their description, verbatim, as the whole body.
 *
 * Deliberately shorter than the PARA READMEs: those explain a method the reader
 * may not know, whereas this folder's purpose is something its owner just wrote
 * down in their own words a moment ago.
 */
export function renderCustomFolderReadme(entry: CustomFolder): string {
  return [
    `# ${entry.folder}`,
    "",
    entry.description,
    "",
    "You named this folder when you set this context up. Rename it, nest inside it, or delete it — the tools address paths, not a fixed taxonomy.",
    "",
  ].join("\n");
}

export function renderFolderReadme(folder: string): string {
  const purpose = FOLDER_PURPOSE[folder];
  return [
    `# ${purpose.title}`,
    "",
    purpose.blurb,
    "",
    "Examples:",
    ...purpose.examples.map((example) => `- ${example}`),
    "",
    "This folder is built in: every Context workspace has it, so it can't be renamed, moved or deleted. Everything inside it is yours to move.",
    "",
  ].join("\n");
}
