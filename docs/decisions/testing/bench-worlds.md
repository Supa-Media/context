# Bench worlds: Tex's replay on a deployed gateway (2026-11-29)

Decided by the owner (Dev, 2026-11-29): Tex's replay, bench and Lab sandbox stop running Context's gateway in their
own process through a pinned checkout, and call a deployed gateway (staging, or a Context pull request's preview) over
HTTP instead. The gateway's side of that is the **bench-world door**, `apps/mcp/src/benchWorld/`: Context's own test
surface, with no Tex code in it.

## What it is

`POST /tex-lab/bench/world`, `{op, world, ...}`:

| op | does |
| --- | --- |
| `create` | invented workspaces (notes, held-back paths), people (personal workspace, memberships with roles, pinned workspaces) and a grant per client asked for; answers ids, tokens, the world's gateway URL and a `{workspace: {path: sha}}` snapshot |
| `notes` | more notes put into one world workspace; answers its new snapshot |
| `grant` | a fresh 1:1 text token for one world person, by the person's name (`{person}`; the door finds their personal workspace under the same name, so name each personal workspace after its person); a text's session lives fifteen minutes, as a real one does |
| `status` | each named workspace's index state, after building for up to `build` ms |
| `changes` | each named workspace's added, changed and removed notes since the snapshot passed as `since` |
| `drop` | the named workspaces' objects emptied, a personal one's person and grants with it |

`POST /tex-lab/bench/world/gateway/{mcp | tex-mcp/call | tex-mcp/action}` runs a world grant's call through the
gateway's `/mcp` or Tex's MCP door (`http/texMcpDoor.js`), in the bench environment. Tex's Worker uses it in place of
its `CONTEXT_MCP` binding.

Callers: a GitHub Actions token for audience `context-bench-world` from any run of the tex repository (any ref, so its
pull requests' replays get in) or from Context's own workflows on main, or a Tex developer's grant (the control
plane's `labSandbox` "who"). The world's gateway takes only a world grant's token.

## Why a world never reaches a real workspace or person

- Every call runs in the bench environment (`searchBench/env.js` `benchEnvOf`): `WORKSPACE_STORE` is
  `SEARCH_BENCH`, no other binding of the deployment's, a control plane that does not resolve, a gateway secret of its
  own. A real workspace's object is in a namespace this environment cannot name.
- Every id is made by the door from the world's key and a name (`wx_<16 hex>_<name>`); no call passes an id.
- A world token resolves only in its person object in `SEARCH_BENCH`; at the gateway's own doors it opens nothing. A
  real token is refused at the world's gateway by its shape, before anything opens.
- Grants expire with the world (an hour by default, three at most); the bench's registry drops any world idle a week.

`apps/mcp/test/benchWorld.test.mjs` proves each, with a real workspace and a real person's live token beside the
world, and records the sabotage that fails it. A "simplification" that runs a world call in the deployment's own env,
or lets the door take an id from the call, is the bug this test exists for.

## What a world answers for the control plane

A world has no control plane, so the few calls a world's turn makes of one are answered for the world at the
transport (`benchWorld/controlPlane.js`): the world's door runs its calls, `/mcp` and Tex's MCP door alike, in the
bench environment with `WORLD_CONTROL_PLANE` set, and `controlPlane/client.js` asks it before sending anything. Only
calls naming a world's workspace are answered:

- `/gateway/builtin-model` is always allowed, with no daily cap, and `/gateway/builtin-model/usage` records nothing.
  Tex's rounds run on Tex's own keys; the verdict is what its `openProvider` asks before the first.
- `/gateway/privacy` `resolveHandles`: `@name` is the person of that name in the same world, or nobody. A real
  person's handle never resolves in a world. A person's personal workspace carries their name, so a plan that names
  it otherwise is refused.
- `/gateway/email/search`, `/gateway/email/read`, `/gateway/calendar/days`, `/gateway/calendar/event`,
  `/gateway/email/send` and `/gateway/email/draft`: the person's Gmail and calendar stand-in (`benchWorld/google.js`),
  from the plan's `people[].google` (`{ address, mail: [{ id?, from, to?, cc?, subject, date, body }], events: [{ id?,
  title, start, end, location?, notes?, guests? }] }`), kept in the person's own object. A search matches Gmail's
  words, phrases, `from:`/`to:`/`cc:`/`subject:`, `-`, `OR`, `{…}` and `after:`/`before:`, and every other operator
  matches everything. A day is drawn by the gateway's own live calendar renderer, in the person's `timeZone`. A
  send, a draft or a calendar change reaches nobody: it is kept in the person's outbox, which `changes` with `outbox:
  { person: seq }` reads back, and a calendar change also changes the stand-in's events. A person given no stand-in
  answers as one with nothing connected.

Every other control-plane call fails as it would with no control plane. A request cannot set an environment key, and
only the world's door sets this one.

Each world workspace's object also holds an access set (`benchWorld/access.js`, `/bench/access`), as the control plane
would push one, so the object decides the world's sharing itself: `set_visibility` sharing a note with `@sam` is
written and judged there. Putting more notes into a world keeps every share already made in it.

A world's binding names a bucket that does not exist, so its bucket keys outside the notes (a held ask under
`.context/approvals/`, a file) are kept in the workspace's own bench object instead, through `WORLD_BUCKETS`
(`store/factory.js`), set by the same door and only for world ids.

A check-in's, a routine's and a night's grants (`context_heartbeat`, `context_routines`, `context_dreams`,
`context_housekeeping`) are held by the world person's own object as connections, since a world has no control plane
to mint them: only the bench objects' class lets a person object hold one (`personRows.js` `WORLD_HELD_CLIENTS`,
`SearchBench.personOptions`), and a real person object refuses every one.

Each world personal workspace has a `tex` folder, as every real one does, so a note Tex keeps beneath it (a reminder
under `tex/routines/once/`) is placed in the person's Tex tables by the object itself, and `changes` reads those
notes beside the workspace's own: a row whose storage key is `tex/person:<workspaceId>/notes/<id>.md` is answered
from the Tex tables (`/bench/tex-notes`). A plan's own notes beneath a personal workspace's `tex/` (`tex/about.md`,
`tex/voice.md`) are seeded there too, as a real person's live: Tex's desk keeps only the keys of notes in the person's
own Tex tables (`tools/texDesk.js` `learn`), so seeded as plain notes they read by path but a turn starts with no desk
and goes looking for them.

## Not there yet

A group chat's grant (`context_texts_group`) is refused: it needs the control plane's chat people and a sealed chat
home. A note shared with a world person is held in the owner's object but is not yet listed in that person's "shared with me" (a control-plane index). Mail
attachments and a calendar's guests' answers are not stood in. Google Chat, a pinned `now` (nothing a world's calendar answers
reads the clock yet) are the next steps, each added here when Tex's replay needs it.
