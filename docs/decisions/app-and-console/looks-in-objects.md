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

**Carried once.** Convex's rows are sent with `ws.looks.carry`, and a second
carry changes nothing, so an icon removed since never comes back. Until then
the object answers `{carried: false}` to everything, and the gateway leaves a
move's icons to the control plane as before. So the gateway can ship first and
changes nothing until the control plane carries the rows.

**Who asks.** A move made through the gateway carries the icons in the object
(`controlPlane/changeReporters.js`), and asks Convex only when the object does
not answer. Its forwarding address still goes to Convex. The object judges
nobody: an icon's path may name a private folder, so the control plane, which
asks through the door, goes on filtering by the workspace's rules
(`functions/folderIcons.ts`).

**The file is still written.** `.context/folder-icons.json` follows each change
in the format it always had (`workspaceStore/looksFile.js`), from whoever made
the change, and nothing reads it back. A write that fails stays owed and goes
with the next change. A change landing while the file is written, or a slower
writer putting an older file down last, sends it round again.

**What a simplification costs.** Letting a carry through twice brings back a
removed icon. Accepting any leaf for an emoji makes its name a way to read any
pasted picture in the workspace.

**The checks.** `apps/mcp/test/looksInObject.test.mjs`, which names the sabotage
each case was checked against.
