# App and console: icons and emoji names live in the workspace's object

### A workspace's object owns its folder icons and its emoji names

*2027-01-02, for SUPA-93: nothing but sign-in stays in Convex, and each fact has
one owner.* It replaces the icon and emoji halves of
[convex-small-data](./convex-small-data.md). The forwarding ledger is not
moved here: Convex's share reads still join it in a query.

**What the object holds** (`apps/mcp/src/workspaceStore/looksRows.js`): one row,
`ws_looks`, with the icons by path, the emoji names with the leaf each picture
is under, a version, and the version last written to the file. An emoji's
picture stays in the files bucket.

**Carried once.** Convex's rows are sent with `ws.looks.carry` the first time
anything reads or changes them, or by the 15-minute sync for a workspace nobody
opens (`apps/convex/functions/lib/smallData/looks.ts`), after the bucket's own
files were imported. A second carry changes nothing, so an icon removed since
never comes back. `smallDataState.looksCarriedAt` says it is done: from then on
the `folderIcons` and `customEmoji` rows are read and written by nothing, and
wait to be deleted. Until then the object answers `{carried: false}` to
everything, and the gateway leaves a move's icons to the control plane.

Where the rows could not be carried yet, a reader is answered from them.

**An object that does not answer is an error,** in the app's list and in a
change: never an empty list, and never a change said to be saved. A change is
asked once more first, since a deploy restarts the object mid-call and a move
that loses its icons says nothing; moves that feed one another are not, as a
second pass would move an icon twice. An emoji's old picture goes only after no
name points at it. A published
page is the exception: its emoji show as their names, and the page still opens.

**Who asks.** A move made through the gateway carries the icons in the object
(`controlPlane/changeReporters.js`), and asks Convex only when the object does
not answer. Its forwarding address still goes to Convex. The object judges
nobody: an icon's path may name a private folder, so the control plane, which
asks through the door, goes on filtering by the workspace's rules
(`functions/folderIcons.ts`).

**The file is still written.** `.context/folder-icons.json` follows each change
in the format it always had (`workspaceStore/looksFile.js`), from whoever made
the change, and nothing reads it back. A write that fails stays owed and goes
with the next change or sync. That write touches no other file. After a storage move it is owed to the
new bucket (`iconsVersion` in `smallDataState`, paid by the sync), and the emoji names stay, with the pictures the move copies. A change landing while the file is written, or a slower
writer putting an older file down last, sends it round again.

**What a simplification costs.** Letting a carry through twice brings back a
removed icon. Accepting any leaf for an emoji makes its name a way to read any
pasted picture in the workspace.

**The checks.** `apps/mcp/test/looksInObject.test.mjs` and
`apps/convex/__tests__/files/smallData.test.ts`, each of which names the sabotage
each case was checked against.
