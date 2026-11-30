# `tex_dev`: developers on Tex work from their own MCP session (2026-11-15)

Developers on Tex should be able to do and see through MCP what they can do and see in Tex's own pages. The owner's developer asked for this on 2026-11-15, and it was decided then.

**One tool, `tex_dev`, for people who edit Tex's setup.** It takes an `action`, so a new action is not a schema change that a client's cached copy would strip. It stays in Context's MCP catalogue and forwards each call to Tex's Worker, which runs the action. Context checks before it forwards:

- **Staff only.** A connection whose person is not an owner or editor of the pinned context is still offered the other six tools. Tex is never offered `tex_dev`.
- **Decided again on every call that reads a draft or a chat.** The control plane requires a live grant of an AI client of the person's own, never one of Context's `context_*` clients, so Tex's grants can never reach it. It also requires the person to be staff, so this door is never wider than the Lab's own.
- **Chats are read only where the person may read them:** their own one-to-one, and the group chats they are in, as the Tex page reads them.

**Edits are checked against revisions.** A draft is a saved version that both sides edit in small steps. Each batch names the revision it was made against. It lands unless a revision since then touched the same piece, and is then refused with what is there now. Last-write-wins was rejected because it silently drops the other side's edits without either seeing it.

**Every change can be undone, as a change.** Each change is one revision with its own line. `revert` applies an undo as a new revision, and is refused when a later revision touched the same piece. The main version is never deleted, from either door. Kept run results are a record and stay. A report that contains a person's own chat is never kept into a version that every staff member reads.

**Nothing here changes live Tex.** A draft changes configuration. A change to a step's code goes through Tex's own repository.

**What a simplification would cost:** offering it to everyone, or to Tex, hands Tex's own wiring and every chat's turns to callers who may not see them. Dropping the revision check lets two editors overwrite each other silently. Tests: `apps/convex/__tests__/controlPlane/texLabDrafts.test.ts` ("a stranger, a plain member ... are refused"), `apps/mcp/test/texDev.test.mjs` ("never offered to Tex").
