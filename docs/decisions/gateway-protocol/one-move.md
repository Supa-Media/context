# Gateway protocol: one move for notes and folders, one or many

Decided by Dev, 2026-12-13. `manage` action `move` moves notes and folders, one
or up to 100 mixed in one call (`args.moves`). `move_many` (notes only) and
`move_folder` (one folder) keep answering for clients that learned them.

Why: Tex archived 29 finished project folders with 29 `move_folder` calls, one
model step each, and took two and a half minutes for something every folder
move already does in about a second (a keyed folder moves as row changes,
nothing copied). Dev: "why not one unified tool, move folders and notes, and
whatever in one go".

How it works (`apps/mcp/src/tools/v2/moveItems.js`): the action's carrier,
`move_items`, is never dispatched itself. `callToolForSession` hands each item
back to itself as the ordinary call it stands for: the notes as one
`move_notes`, each folder as one `move_folder`. Every gate (scope, argument
validation, egress and widening, bots-folder and built-in-folder refusals,
audit, a group chat's home-only check) sees ordinary moves, as `save_many`
does for saves. A list is checked whole first by dry runs; if anything cannot
move, nothing moves. Then the notes move as one all-or-none batch and the
folders one at a time, in order, never together. A path ending in `.md` is a
note, a last part with another extension is a file (moved on its own, not in a
list), and anything else a folder; `kind` says which when the name cannot.

What a simplification would cost: dispatching `move_items` straight to the
move handlers skips the per-item gates, and a read-only grant would move
folders; `apps/mcp/test/bulkMove.test.mjs` fails. Moving folders concurrently
races link rewrites in a note two moves both touch. Making the whole list one
storage transaction is the follow-up (the object's batch move), under the same
action.
