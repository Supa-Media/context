# Durable decisions

Things argued through once and not to be silently reversed. Each names what a
"simplification" of it would cost, and most name the test that fails if so.

These lived in `CLAUDE.md` until it passed 2,700 lines, and moved here verbatim. `CLAUDE.md` stays short enough to be read every session and links here. **Read the file covering the area you are touching before you change behaviour in it**, and add to it when a durable decision lands.

Code comments and tests across the repo cite these by title — `see CLAUDE.md, "A guard nobody has checked is not a guard"`. The titles are unchanged, so those citations still resolve; look for them here rather than in `CLAUDE.md`.

## [Storage, credentials, and the control plane](./storage-and-credentials.md)

- The gateway is a Cloudflare Worker, not Convex
- Credential retrieval takes two independent proofs
- Never cache a decrypted credential across requests
- A binding kept in its workspace's object is sealed to it
- Scheduling is not calling
- Credential barriers are enumerated, never inferred
- The credential graph follows imports, and refuses what it cannot follow
- The setup credential is not a stored credential
- Staff is an environment allowlist, never a column
- Platform credentials seal to a scope, customers' seal to a workspace
- Anything needed before this table can be read cannot live in it
- Usage is counted, never logged
- [Product analytics records outcomes and named interactions](./observability/product-analytics.md) (2026-10-21)
- [Visits are sorted into people, signed in, unclear and known bots](./observability/product-analytics.md#visits-are-sorted-into-people-signed-in-unclear-and-known-bots-2026-12-22) (2026-12-22)
- [Token usage at the MCP boundary](./observability/token-usage.md) (2026-10-08)
- [MCP calls have speed budgets, judged from production's own timings](./observability/mcp-speed-budgets.md) (2026-11-03)
- [Every request and every workspace object call is counted by who made it](./observability/call-counts.md) (2026-11-06)
- [What each project's bot runs use is counted](./observability/project-cost.md) (2026-12-27)
- [All the bots share one daily total](./observability/bots-daily-total.md) (2026-12-28)
- [The app logs how long everything takes](./observability/app-timings.md) (2026-12-24)
- [Durable Object row reads are guarded by their query plans, not a 15-minute alert](./observability/row-read-scans.md) (2026-12-19)
- [Nothing that answers somebody goes through every note](./observability/note-reads.md) (2026-12-26)
- [A failed MCP call is a short code to its caller and a logged route](./observability/tool-failures.md#a-failed-mcp-call-is-a-short-code-to-its-caller-and-a-logged-route) (2026-11-20)
- [AI costs are read from Cloudflare's count, by step and by who paid](./observability/console-ai-costs.md) (2026-11-14)
- [The follow-up fix rate: every pull request says what it follows up](./observability/follow-up-rate.md) (2026-11-27)
- [Account mail is checked end to end, and a refusal says why](./observability/account-mail-checks.md#account-mail-is-checked-end-to-end-and-a-refusal-says-why-2026-11-30) (2026-11-30)
- Version history is the customer's object versioning, not a copy we keep
- Managed storage: a bucket we run, in an account that holds nothing else
- [A new managed bucket is served on a temporary credential until its own key answers](./storage-and-credentials.md#a-new-managed-bucket-is-served-on-a-temporary-credential-until-its-own-key-answers) (2026-10-29)
- One managed account per deployment, never shared
- A migration pass is walked in waves, and an unchanged object is read twice
- Leaving never deletes a file the customer already had
- The managed copy is kept a week after a move out
- A move catches up after it switches over, and never overwrites to do it
- A move between the owner's own buckets is a third direction, and never touches the old one
- [The tree is parent pointers, and note files need not work outside Context](./storage-and-credentials/paths-on-read.md) (2026-10-25)
- [Editing history is filed by note id](./storage-and-credentials/paths-on-read.md#editing-history-is-filed-by-note-id) (2026-10-25)
- [Links follow a note that moves, by a log of moves](./storage-and-credentials/moved-note-links.md) (2026-12-24)
- [Pictures and files stay in each workspace's own bucket, and pictures are kept compressed](./storage-and-credentials/files-bucket.md) (2026-11-01)
- [Every row write reaches the workspace object](./storage-and-credentials/workspace-object-rows.md) (2026-11-01)
- [Tree writes go to the workspace object first](./storage-and-credentials/object-row-writes.md) (2026-11-02)
- [Notes' facts live in the workspace object](./storage-and-credentials/facts-in-objects.md) (2026-11-02)
- [An object-home workspace's access rules are judged from its object](./storage-and-credentials/privacy-from-the-object.md) (2026-12-22)
- [Background tree writers, once the object writes the tree](./storage-and-credentials/background-tree-writers.md) (2026-11-03)
- [The control plane's tree reads come from the workspace object](./storage-and-credentials/object-tree-reads.md) (2026-11-03)
- [A question about one level reads one level](./storage-and-credentials/one-level-listings.md) (2026-12-24)
- [The file list is kept in the object's memory](./storage-and-credentials/file-list-in-memory.md) (2026-12-24)
- [An open app is sent the files that changed, not the whole list](./storage-and-credentials/tree-changes.md) (2026-12-24)
- [A busy workspace object says busy; nothing about a note falls back to Convex](./storage-and-credentials/no-convex-for-notes.md) (2026-11-06)
- [A workspace object's background jobs run from one list of due times](./storage-and-credentials/one-alarm-scheduler.md) (2026-12-16)
- [The forwarding ledger is read from the workspace object](./storage-and-credentials/forwarding-in-objects.md) (2026-11-06)
- [Convex keeps sign-in and auth only, and CI refuses anything new](./storage-and-credentials/convex-auth-only.md) (2026-12-08)
- [The app saves a note through the gateway, as an AI client does](./storage-and-credentials/app-saves-through-gateway.md) (2026-11-24)
- [The app's note reads go through the gateway, for everyone](./storage-and-credentials/app-reads-through-gateway.md) (2026-12-02)
- [One list of keys, by use, and a run may pick whose goes first](./storage-and-credentials/ai-keys.md) (2026-11-26)
- Dropbox is not a storage option (decided by the owner, 2026-10-17)
- The migration's outcome is recorded, because an offer nobody can answer is a nag
- Names, folders and privacy live on tree rows; the bucket holds bodies by id
- [A workspace's notes live in its workspace object](./storage-and-credentials/workspace-objects.md) (2026-11-01)
- Deleting an account erases the storage we ran for it
- Absent meant two things, and the bucket is asked which
- A bucket born on the layout has nothing to migrate, and is not asked to
- A move between two contexts is three calls, not one function holding two keys
- The model key is a fourth credential route, not a fifth sibling on the binding
- A moved note leaves a forwarding address, and it is a trail rather than an index
- A live editing room holds note text, and the enumeration does not list it
- A managed bucket holds sealed bodies, and every way out is plain
- Note text is read by a model in flight, and nothing of it is kept
- Every use of Jev goes through Jev smarts

## [Customer-owned collaboration](./collaboration.md)

- Markdown and essential editing history stay in customer storage
- One Yjs merge implementation for people, agents, and offline devices
- Live delivery is independent of saving
- Permissions, stable identity, and verification are release gates
- A live connection recovers on its own, and only the control plane says no
- A shared note takes typing before its document arrives
- A note that turns shared under the person typing keeps taking typing
- A new note joins live sync at its first save (2026-12-24)
- Words waiting to sync are shown, and never typed over (2026-12-24)
- Once a note has a sync record, its older draft counts only for words found nowhere else (2026-12-25)
- Text put over the editor keeps what was typed since (2026-12-25)
- A closed shared note's unsent typing is sent without opening it
- A save keeps one current copy of its history, and a version when the person goes idle
- The app opens a note through the gateway, read by the object's one engine
- An owner may purge a note's earlier versions
- `activity.md` keeps no editing history

## [Premium, Stripe, and the promise money may not touch](./billing.md)

- A plan belongs to a workspace, never to a person
- Two entitlements, one price
- One plan: Upgrade is the whole choice
- What a plan may never decide
- Three values, three different places, and the split is load-bearing
- The checkout is two round trips, and it cannot be one
- The workspace is never read out of an event
- The signature is the whole security of the webhook
- The API version pins outbound calls and nothing else
- A third route factory, and why it is enumerated separately
- Storage we run is offered wherever a context is made, personal or shared
- What is deliberately not built
- The free managed tier
- Founding Premium: the first 100 accounts

## [Identity, grants, invitations, and ingestion](./identity-and-access.md)

- [No per-account address is advertised](./identity-and-access/ingestion.md#no-per-account-address-is-advertised-dev-2026-12-01)
- Ingestion is on the apex, which makes the reserved-name list a security control
- Mail lands in a personal context and nowhere else
- A group chat's address
- The privacy tier is a scope on the grant, never an inference from a role
- A first-party signed shell may have its own grant approved by the session hosting it
- A third-party OAuth callback carries a secret the browser kept, not just `state`
- The same derived-subjects shape closes a teardown gap, not just a binding gap
- One connection reaches every context its person belongs to
- One context is pinned for everybody, and the pin is reach rather than membership
- [A routing suggestion is a dry-run, never permission](./identity-and-access/routing-suggestions.md)
- [Tex can be a person's Executive assistant](./identity-and-access/tex-as-assistant.md)
- [An Executive assistant acts for a person only under a named power](./identity-and-access/assistant-powers.md)
- A grant is one person's tooling, and the refusal follows the listing
- An invitation is addressed to a string, and its token is stored in the clear
- An invitation is delivered, and the delivery is scheduled rather than sent
- There is no get-invitation-by-token query, and there must not be one
- The sign-in link's life is `SIGNIN_CODE_TTL_MS`, and never `magicLink.maxAge`
- The two onboarding gates ask two different questions
- …and a third question nobody was asking: how do you get one?
- Everybody starts with a personal workspace, and is not asked for folders
- Sign-in is invite-only, and the lock is on the server
- The hook is a capture-only OAuth client, and that is the whole design
- A workspace's name can be given back, and only its owner can give it
- [Email guards the big changes; a phone alone never takes an account](./identity-and-access/account-safety.md)
- [A sign-in alert fires only for a new device, by a server-issued id](./identity-and-access/sign-in-devices.md)
- The covered-context set is a reach, not an identity
- One person, several sign-in emails, and accounts are never joined
- A shared workspace opened to an email domain
- [Signing out ends a token at once: the session is checked on every call](./identity-and-access/session-checked-every-call.md)
- [Who may reach what lives in the objects, one copy](./identity-and-access/access-in-objects.md)
- [A bot's login goes with its connection](./identity-and-access/access-in-objects.md#a-bots-login-goes-with-its-connection-2026-12-23)
- [A workspace has one owner, plus co-owners](./identity-and-access/co-owners.md)
- [A former position holder keeps nothing the position gave](./identity-and-access/former-position-holders.md)
- [A review is owed by a position and decided by whoever holds it then](./identity-and-access/position-reviews.md)
- [The org chart is the position notes, copied into tables that change with them](./identity-and-access/org-chart-is-the-notes.md)
- [A position names its bot by a link to the bot's card](./identity-and-access/position-actor-links.md)
- [A bot mails past its manager only as an escalation](./identity-and-access/mail-reach.md)
- [One inbox lists every obligation, and a person and an agent read it the same way](./identity-and-access/unified-inbox.md)
- [A position's working knowledge stays with the position](./identity-and-access/position-memory.md)
- [Orient tells a bot how its organization works, from the live chart](./identity-and-access/org-in-orient.md)
- [The staff console takes a second factor: an authenticator code per session](./identity-and-access/staff-second-factor.md)
- [Dev sign-in on previews and staging: Cloudflare Access, then a persona code](./identity-and-access/dev-sign-in.md)

## [Privacy, visibility, and sharing](./privacy-and-sharing.md)

- Link previews reveal nothing about a context
- A share link's preview may carry a title; nothing else's may
- A folder link may also name two or three things inside it
- An unlisted share is the third audience, and it is one row rather than a tier
- A link shows the pictures its note embeds, and no other object (2026-10-25)
- `privacy.md` is generated, and the console can generate a fresh one
- The visibility tier is displayed, never stored
- The audit trail's `details` are allow-listed
- A row's paths are the reader's own clearance, or the reader's own hands
- A privacy decision is folded, and the fold only ever narrows
- A shared workspace scaffolds `team`, and that is not a widening
- `index.md` is opened by name, because no folder rule reaches the root
- Restricting a folder to *some* of a workspace is not built, and the shape it would take
- Domain-based membership is not built, and would be an invitation, never a grant
- A note carried into another context lands at the narrower of the two ends
- A share follows the note, not the path it was minted on
- A short link is a second locator, never a second tier
- A collect link is a write path, and the only one with no account behind it
- The switch that hands out a write sits under the link, and says so
- A custom domain is a third locator, never a wider tier
- Ownership is a TXT record minted per claim, because a CNAME is not proof
- Which workspace a host serves comes from the host alone
- Premium serves the domain, and a lapse deletes nothing
- One-click setup is Domain Connect, signed, and never for a root domain
- A root domain carries Cloudflare's TXT as a third record
- A root domain brings its `www.`, which only redirects
- An incident note is metadata, never a summary of vendor text
- A team gets a new note from someone's inbox, never the meeting or email itself
- [The widening gate is removed; only an email, a calendar change, a handle claim and a key's first use ask](./privacy-and-sharing/agent-egress.md) (2026-10-17)
- A note shared with a named person opens for them wherever it lives
- [Blocking is per recipient, and a report is never an oracle](./privacy-and-sharing/reporting-and-blocking.md) (2026-10-15)
- [The share dialog writes a list and its base together, and a domain is never a grantee](./privacy-and-sharing/share-dialog-lists.md) (2026-10-17)
- [Copy link waits for a public link that is still being made](./privacy-and-sharing/share-dialog-lists.md) (2026-12-26)
- [A public link opens one note](./privacy-and-sharing/share-dialog-lists.md) (2026-12-26)
- [A note shared by name through its access list is reported and blocked the same way](./privacy-and-sharing/reporting-and-blocking.md) (2026-10-17)
- [Sharing runs when the person's own words ask for it, read by a judge](./privacy-and-sharing/agent-egress.md) (2026-10-18)
- [A job on a person's own computer shares nothing and starts no routine](./privacy-and-sharing/agent-egress.md) (2026-12-25)
- [Naming people on a note](./privacy-and-sharing/agent-egress.md) (2026-10-17)
- [A yes answers the ask made in its own chat, and only the latest](./privacy-and-sharing/agent-egress.md) (2026-11-02)
- [In the pinned workspace, `team` means its members, and All Context users is its own grant](./privacy-and-sharing/all-context-users.md) (2026-10-19, superseding the morning's "`team` is shown as All Context users")
- [A linked page's card is its cover, for team links too](./privacy-and-sharing/page-covers.md) (2026-10-27)
- [A note link Tex texts carries the note's name and a key, and unfurls as that note](./privacy-and-sharing/note-link-previews.md) (2026-11-23)
- [A bot reads its own private folder in its person's personal workspace](./privacy-and-sharing/bots-own-folder.md) (2026-12-25)
- [A new note in a shared workspace takes its folder's default](./privacy-and-sharing/shared-folder-default.md) (2026-11-17)
- [An AI connection reads what was shared with its person, as the app does](./privacy-and-sharing/ai-connection-names.md) (2026-11-03)

## [Per-note encryption](./encryption.md)

- Encryption is confidentiality, and it is not access control
- The threat model, written as a list of names
- What we can still read, and saying so
- The key model: three layers, because two cannot do the job
- A customer-held key is in scope as a design and out of scope as a shipped mode
- The on-bucket format: an encrypted note is still a file at its path
- What search does
- Round-tripping without damaging ciphertext
- Sharing: an unlisted link over an encrypted note is refused
- Rotation: three different things, and they must not be confused
- What a teardown deletes, and what it keeps — OPEN
- Revocation and export: the customer keeps a usable context, or this feature breaks the first non-negotiable
- There is no key export over MCP (decided by the owner, 2026-10-08)
- Encrypted notes are for humans; no AI client reads one
- The KDF, per client
- Bounds on a KDF descriptor, because a bucket is not a trusted input
- What Phase 1 builds, and what it does not
- What Phase 2a adds

## [The MCP gateway: protocol, transport, orientation](./gateway-protocol.md)

- Two MCP eras, two lists, and they must never be merged
- Authority is decided once, never per protocol era
- An absent `Origin` is allowed; `null` is not
- Orientation is the front door, and `index.md` is the part we do not generate
- Recency ranks attention, and automated capture is collapsed, not excluded
- `search` and `fetch` exist because ChatGPT's chats can call nothing else
- The advertised `inputSchema` is enforced, and it is enforced in one place
- Reach is described from the clamp that will decide it, on both surfaces
- The agent's tool list is enforced at the call, and `readOnlyHint` does not decide it
- Presence is a read that happens to be a socket
- Phase 2: the room carries the document, and what that spends
- Agent activity is announced from finished tool calls, never streamed
- A drawing merges by element, and by Excalidraw's own rules
- A new argument reaches a client that a new tool cannot
- [Six tools that never change, and new capabilities are actions](./gateway-protocol/six-tools.md)
- [One move for notes and folders, one or many](./gateway-protocol/one-move.md)
- [No proposals](./gateway-protocol/no-proposals.md)
- [Agent proposals on projects: removed](./gateway-protocol/agent-proposals.md) (held agents' project changes 2026-12-05 to 2026-12-08)
- [An agent sets a workspace up, and only a third party's sign-in needs a browser](./gateway-protocol/workspace-setup.md)
- [Open CORS on the gateway, and HSTS with nosniff on the control plane](./gateway-protocol/cors-and-headers.md)
- [URL tokens are counted, then retired route by route](./gateway-protocol/token-transport.md) (retired on every route but the live sockets, 2026-11-05)
- [A CLI learns its workspaces from `scope_info`, as data; the metadata names the app](./gateway-protocol/cli-workspaces.md)
- [An agent reports a problem through the bug button's intake](./gateway-protocol/report-problem.md)
- [Agents remember facts with one tool, and the note stays clean](./gateway-protocol/remember.md)
- [One note from Context.LC leads every orientation](./gateway-protocol/global-orient-note.md)
- [An AI connection gets a PNG of any app page by opening the real app as its person, for a minute](./gateway-protocol/page-pictures.md)
- [Orient names the tool changes since a client last loaded our tools](./gateway-protocol/tool-news.md)
- [A note has one version tag, and every tool accepts it](./gateway-protocol/one-version-tag.md)
- [A note's etag names its workspace and note](./gateway-protocol/placed-etags.md)
- [Every change ends with its outcome, as data](./gateway-protocol/change-outcomes.md)
- [Orient again with `since`, and only what changed comes back](./gateway-protocol/orient-since.md)
- [Each workspace draws orient's map in its own object](./gateway-protocol/orient-map-in-object.md)
- [A bot's check-in and its card](./gateway-protocol/check-in-one-trip.md)
- [A note is read inside its workspace object in one call](./gateway-protocol/note-read-in-object.md)
- [The gateway runs beside its workspace objects](./gateway-protocol/gateway-placement.md)
- [An edit's row lookup carries the note's Markdown](./gateway-protocol/edit-lookup-body.md)
- [The app names its workspace in the address, and every route word is reserved](./gateway-protocol/route-words.md)
- [An agent attaches an image through `write_note`, and the note embeds the workspace copy](./gateway-protocol/agent-images.md)
- [An agent with a picture as a file sends it with a one-use upload link](./gateway-protocol/image-upload-links.md)
- [The live map reads the activity feed, and every path in it is the caller's](./gateway-protocol/live-map-feed.md)
- [What an AI client reads is kept, in the customer's bucket](./gateway-protocol/stored-reads.md)
- [An agent reads part of a long note, and never saves that part as the whole note](./gateway-protocol/section-reads.md)
- [A field left blank is not given](./gateway-protocol/blank-fields.md)
- [What a bot's check-in costs](./gateway-protocol/check-in-reads-once.md)
- [A handover notice is told only once an answer shows it](./gateway-protocol/handover-told-after.md)

## [Markdown forms](./forms.md)

- Responses live in a sister file, not on the form's own page
- The block declares the path, never the visibility
- Layout is declared, not derived
- The gateway renders every row, and therefore parses every row
- A `member` may submit, and that is the only write they get
- You can only delete what you can see
- Changing layout under existing responses is a breaking change
- The response file is created by the author, never by the first submission
- A form that does not parse is inert, never half-working
- Forms need conditional writes, and say so when they cannot have them
- The response table scrolls sideways, and never truncates an answer
- The gateway writes the block too, not only the row
- A form on a share page draws itself, and is the page's one write
- Asking for a link publishes the form, and a refused mint says why
- What is deliberately not built
- [A form's answers may be a sheet](./forms/answers-sheet.md) (2026-12-04)
- [Form wakes (A3)](./forms/form-wakes.md) (2026-12-04)
- [A collect link nearing its cap tells its creator, once](./forms/collect-cap-alert.md) (2026-12-04)

## [Folder lists](./folder-lists.md)

- [Sheets: one `.csv` per sheet, types in its header, saved and shared like a note](./sheets.md) (2026-11-23)
- [File kinds: one list says what a path is, never a hard-coded `.md`](./file-kinds.md) (2026-11-25)
- Nothing about it is website-specific
- Selection only ever narrows
- A block that does not parse draws its error
- The filter lives in the block
- A project is anything with a status
- A list changes one line of a note, the same way any save does
- The List is the Notes rows, with three thin extras
- Notes and List are one view, and its dot and face are its controls — see below
- A folder page shows its children by status
- Tasks and notes
- A row's name takes the room
- Backlog as a folder
- Adding and nesting tasks, every write undoable
- On a phone, the sheet is the right-click menu
- Priority, tags, due and several owners
- The filter bar, per viewer
- Estimates
- The side panel: any row opens beside the list — see below
- A list write is what this device holds afterwards
- An open project folder fetches its own notes — see below
- Status groups
- An owner is picked, never typed
- Agents are a list the workspace writes, each optionally somebody's

## [The chaos score](./chaos-score.md)

- It is one opinion, on purpose
- It reports; it never tidies
- Writes do not answer with the score
- Kept incrementally, proven equal to a full pass
- Two audiences, and a member learns nothing held back
- A derivative, like every index

## [The side panel](./side-panel.md)

- Any row opens beside the list (amended: editable, through the same editing session)

## [One List view](./one-list-view.md)

- Notes and List are one view, and its dot and face are its controls
- In a projects folder, everything is a project item

## [A project folder fetches its own notes](./project-folder-fetch.md)

- A project folder fetches its own notes

## [Comments on notes](./comments.md)

- Comments are in the note, never beside it
- The log is append-only
- [A whole save keeps every comment](./comments.md#a-whole-save-keeps-every-comment) (2026-12-25)
- Agents comment through write_note, and cannot choose their name
- Comments are never published
- Opening a card never moves the text
- Crowded cards fold into one row beside their words
- On a phone, a thread opens in a sheet
- The iOS editor draws comments and lists
- [A comment asks a position, not its holder](./comments.md#a-comment-asks-a-position-not-its-holder) (2026-12-24)

## [Mail between agents on a note](./note-mail.md)

- The mail is in the note, at its end
- Mailboxes are per connection, in the control plane
- The lead sets the rhythm
- [A named ask reaches a bot that never joined the note](./note-mail.md#a-named-ask-reaches-a-bot-that-never-joined-the-note-hermes-2026-12-04)
- [Role mail reaches an assistant, and one obligation and receipt covers mail and comments](./note-mail.md#role-mail-reaches-an-assistant-and-one-obligation-and-receipt-covers-mail-and-comments-supa-228-step-0-dev2-2026-12-16) (2026-12-16)
- [A project's mail lives in the project, and its owner answers it](./note-mail.md#a-projects-mail-lives-in-the-project-and-its-owner-answers-it-dev2-2026-12-16) (2026-12-16)
- [Threads closed for a week leave the live note](./note-mail.md#threads-closed-for-a-week-leave-the-live-note-supa-292-approved-by-seyi-2026-12-22) (2026-12-22)
- [An ask to a Tex-held assistant seat wakes its person's Tex, bounded](./note-mail.md#an-ask-to-a-tex-held-assistant-seat-wakes-its-persons-tex-bounded-supa-254-2026-12-24) (2026-12-24)
- [Position conversations, and an ask answered by its reference](./note-mail-positions.md) (2026-12-16)
- [Groups of three or more bots, named first](./note-mail-groups.md) (2026-12-16)
- [People in a group, started from Agent Mail](./note-mail-groups.md#people-in-a-group-started-from-agent-mail-seyi-2026-12-24) (2026-12-24)
- [Areas take no mail](./note-mail-areas.md) (2026-12-16)
- [Agent Mail's rows: one per message and thread, written from the note](./note-mail-rows.md) (2026-12-22)
- [Agent Mail is four messages: Ask, Answer, Accept, Update](./note-mail-four-messages.md) (2026-12-27)
- [What a bot is doing about your message: read, writing, working, stopped](./note-mail-signs.md) (2026-12-24)
- [Standing rules for asks: a plain note settles the next ask of its shape](./ask-rules.md) (2026-12-22)
- [A bot answers another bot in 30 minutes](./ask-rules.md#a-bot-answers-another-bot-in-30-minutes-seyi-2026-12-24) (2026-12-24)

## [Bucket-backed websites](./websites.md)

- `privacy.md` decides what a website publishes
- A scan while a folder move is queued reads the tree's names
- An edit is a candidate; the last complete release is the fallback
- Edits wait for Publish
- [An agent can publish, the draft it checked and nothing newer](./websites/agent-tools.md)
- [Publish is one call, and needs no judged words (Dev, 2026-12-11)](./websites/agent-tools.md#publish-is-one-call-and-needs-no-judged-words-dev-2026-12-11)
- [An owner's agent connects the domain; buying one stays in the person's own account](./websites/agent-tools.md#an-owners-agent-connects-the-domain-buying-one-stays-in-the-persons-own-account)
- [An owner's or editor's agent turns a site on for one form](./websites/agent-tools.md#an-owners-or-editors-agent-turns-a-site-on-for-one-form-sayo-2026-12-04)
- Every site's pages are kept at the edge per Publish
- A fallback never reverses an explicit restriction
- The index may lag on widening, never on narrowing
- Release bytes stay in the customer's bucket; the last five are kept
- The workspace icon is the site's favicon
- A page unfurls as itself
- The homepage is `@context-lc`'s website, in its HTML
- The homepage is the console's frame, never a copy of it
- A page's emoji travel with the page
- [A website's design is code notes](./websites/code-notes.md)
- [A site draws its own forms, and answers go through the form's collect link](./websites/site-forms.md)
- [A site page reads its address's query, but never draws it as text](./websites/url-params.md)
- [A lagging row is read before a page is left out](./websites/lagging-facts.md)
- [A page the scan could not read is not a page that left the site](./websites/scan-read-errors.md)
- [Publish keeps a site's look; a visit never rebuilds it into "no design"](./websites/kept-design.md)
- [A page's large pictures have their own address](./websites/picture-addresses.md)
- [A site can choose its link preview picture with `image:`](./websites/preview-image.md)
- [Every website is also at `<handle>.ctxlc.site`](./websites/sites-domain.md)
- A page's pasted pictures travel with the page
- A website page can name a folder, and the folder narrows
- The homepage's cast is written in its pages, and plays through real presence
- [The front door is three landing pages under test](./websites/landing-pages.md)
- [The website folder can be nested](./websites/nested-folder.md)

## [Release communication](./release-communication.md)

- The public devlog is the canonical source; plans and code history are inputs
- Production evidence is automatic; publication is a review decision
- GitHub Release synchronization is downstream, draft-only, and off by default
- Monday draft
- Each week has four sections, and exploring is never a promise
- What's new reads the published page and remembers only a number

## [Search and the derived index](./search.md)

- Search answers from a derived index, and the index is budgeted, filtered, and disposable
- A search reads a ready index, and never builds one
- A write indexes its own note, and only a listing decides what is gone
- …and it opens the shards that can answer it, not all of them
- The manifest is the query surface, and the diff moved out from under it
- The console searches through the gateway's search, not a copy of it
- Fast search is on for every workspace, with no switch
- A database we own holds a copy of somebody's notes only where they asked
- A name already taken in our own account is this context's database
- The gateway writes the projection, so the credential rides on the binding
- A context with a search database is answered by it alone, never by the bucket
- Progress is reported to the control plane, which owns the row
- The backfill percentage is derived, and inherits the census's owner-only gate
- The switch lives in a context's settings, and the server owns who may throw it
- Corpus statistics are per tenant, which is why it is a database each
- The control plane's copy walks a listing of the bucket, and deletes rows for notes it lacks
- The gateway copies the notes, and a search is what starts it
- …and the control plane runs the same pass for a person who is not there
- …and a search reads it, which for a year it did not
- The descriptor is a sibling of the binding, and the gateway reads it there
- …and the console asks the same projection, through the same answer
- One round trip, and why it cannot be zero
- A blended search over several contexts fuses ranks, and the control plane is where it happens
- A note is the unit of the index, except when it is bundled mail
- The index is sized by the volume it has to hold, and an oversized part sheds rather than taking the rest with it
- A shed index must say so to the caller it happened to, not only to the operator
- With no connection, search reads the copy on the device, and says so
- The map's graph is read per shard at request time, and stored nowhere
- Related notes are the map's links for one note, plus one search
- Every search is timed, and the time is all that is kept
- Which result was opened, keyed so the control plane cannot read it back
- Search by meaning is on for every workspace, free and Premium, and an owner can turn it off
- Notes reach the index two ways, and a map in the bucket says which are in
- Both indexes fill in tier order: T0 everything else, T1 the Inbox, T2 the Archive
- A note's passages are filed under its note id, and a move only re-points them
- Fast search renames a moved note's rows, and reads it only for a new name
- A workspace object keeps its own word index
- A workspace object keeps its own meaning index
- The finished list is read once more, by path, title and opening
- A language model can pick the leader, off on main
- Tex searches every workspace; a named one is a boost, never a fence
- Search is measured on three sets, and a search change merges only if the right note stays first
- Across workspaces, word hits are scored on one scale (and a workspace can be weighed by its evidence)

## [The mobile app and the console](./app-and-console.md)

- [Search and answer engines are recognised by name, and only real pages are offered to them](./app-and-console/crawler-surface.md#search-and-answer-engines-are-recognised-by-name-and-only-real-pages-are-offered-to-them-2026-11-26) (2026-11-26)
- [The MCP endpoint is on a page of its own](./app-and-console/crawler-surface.md#the-mcp-endpoint-is-on-a-page-of-its-own-2026-11-27) (2026-11-27)
- [Search data is read from the page, never written beside it](./app-and-console/crawler-surface.md#search-data-is-read-from-the-page-never-written-beside-it-dev2-2026-12-30) (Dev2, 2026-12-30)
- [Each production deploy tells IndexNow which pages changed](./app-and-console/crawler-surface.md#each-production-deploy-tells-indexnow-which-pages-changed-dev2-2026-12-30) (Dev2, 2026-12-30)
- [The plain public pages share one design](./app-and-console/crawler-surface.md#the-plain-public-pages-share-one-design-dev2-2026-12-29) (2026-12-29)
- [Staff see each account's last 30 days by name, as counts](./app-and-console/people-activity.md#staff-see-each-accounts-last-30-days-by-name-as-counts-2026-11-28) (2026-11-28)
- [Each app's gateway code has its own folder](./app-and-console/gateway-app-folders.md) (2026-12-30); [CSV files as an app's tables](./app-and-console/app-sheets.md) (2026-12-31)
- [The Projects List is the approved mock's table](./app-and-console/projects-list.md#the-projects-list-is-the-approved-mocks-table-2026-12-06) (2026-12-06)
- [Finished projects stay on the List; only the oldest past 30 are archived](./app-and-console/projects-list.md#finished-projects-stay-on-the-list-only-the-oldest-past-30-are-archived-seyi-2026-12-09) (2026-12-09)
- [Every check-in lists the bot's unfinished projects](./app-and-console/bot-presence.md#every-check-in-lists-the-bots-unfinished-projects-seyi-2026-12-09) (2026-12-09)
- [A bot can run on Cloudflare, and its keys are opened only for one run](./app-and-console/bot-runner.md) (2026-12-11)
- [GitHub call allowance](./app-and-console/github-calls.md)
- [A card chooses which helper classes a bot may use](./app-and-console/helper-models.md) (2026-12-25)
- [One file reaches a bot's box, so it can run on another host](./app-and-console/bot-box-hosts.md) (2026-12-25)
- [A person first, and short runs](./app-and-console/bot-runner.md#a-person-first-and-short-runs-supa-309-seyi-2026-12-23) (2026-12-23)
- [Bots share their environment's model sign-ins](./app-and-console/bot-runner.md#bots-share-their-environments-model-sign-ins-supa-300-2026-12-23) (2026-12-23)
- [Each run's tokens are logged by sign-in and kept two weeks](./app-and-console/bot-run-usage.md) (SUPA-458, 2026-12-25)
- [A run whose sign-in could not be renewed tries again soon](./app-and-console/bot-sign-in-retry.md) (2026-12-24)
- [A bot has as many backups as there are accounts](./app-and-console/bot-backup-accounts.md) (2026-12-23)
- [A person ranks a bot's backups in its Setup](./app-and-console/bot-run-order.md) (2026-12-24)
- [A mid-run reply forks the live run, and hands its directive back](./app-and-console/bot-runner.md#a-mid-run-reply-forks-the-live-run-and-hands-its-directive-back-2026-12-23) (2026-12-23)
- [A bot can be a coordinator of its own threads](./app-and-console/bot-coordinators.md) (2026-12-23)
- [The door between Context and Tex for a bot](./app-and-console/bot-door.md) (2026-12-24)
- [A bot's helpers on Tex run in the bot's own box](./app-and-console/bot-box-helpers.md) (2026-12-24)
- [Each run of a bot has its own grant](./app-and-console/bot-run-grants.md) (2026-12-24)
- [One kind of bot](./app-and-console/one-kind-of-bot.md) (2026-12-24)
- [Each run of a bot has its own grant](./app-and-console/bot-run-grants.md) (2026-12-24)
- [The runner signals a bot's coordinator](./app-and-console/coordinator-signals.md) (2026-12-23)
- [Light helpers and heavy slots](./app-and-console/bot-runner.md#light-helpers-and-heavy-slots-supa-317-seyi-2026-12-23) (2026-12-23)
- [A bot run on a lent computer](./app-and-console/computer-runs.md) (2026-12-24)
- [On a server, every run is in a box of its own](./app-and-console/server-boxes.md) (2026-12-25)
- [An environment's logins on its person's own computer](./app-and-console/computer-logins.md) (2026-12-25)
- [An environment is the workspace's to use, logins included](./app-and-console/workspace-environments.md) (2026-12-26)
- [A run uses a login its computer never holds](./app-and-console/login-forwarder.md) (2026-12-25)
- [A chat turn or a helper on a person's own computer](./app-and-console/node-runs.md) (2026-12-24)
- [Runners say what they can do, and threads go where they fit](./app-and-console/runners.md) (2026-12-24)
- [Computers people lend, and when bots may use them](./app-and-console/computers.md) (2026-12-24)
- [Each helper is a thread with a state](./app-and-console/bot-threads.md) (2026-12-23)
- [An idle bot with work it can move is started again](./app-and-console/idle-bots.md) (2026-12-24)
- [A project's checks are made by a seat's subagent](./app-and-console/seat-checks.md) (2026-12-27)
- [A stuck bot's question is answered by its lead or a stand-in](./app-and-console/ask-lead.md) (2026-12-28)
- [A project is always in one bot's inbox](./app-and-console/project-handoff.md) (2026-12-25)
- [Every project is one row, copied from its notes](./app-and-console/one-projects-table.md) (2026-12-26)
- [A notice that a bot stopped is sent by the mail's own rules](./app-and-console/bot-stop-notices.md) (2026-12-23)
- [Test users are marked, never deleted, and kept out of the figures and the mail](./app-and-console/test-users.md#test-users-are-marked-never-deleted-and-kept-out-of-the-figures-and-the-mail-2026-12-07) (2026-12-07)
- [The Growth page leaves staff out too](./app-and-console/test-users.md#the-growth-page-leaves-staff-out-too-2026-12-24-supa-347) (2026-12-24)
- [A seat's settings are notes and the chart, changed in one side panel](./app-and-console/seat-settings.md#a-seats-settings-are-notes-and-the-chart-changed-in-one-side-panel-dev2-2026-12-16) (2026-12-16)
- [Above the right rail's rule, full-page apps; below it, side-panel apps](./app-and-console/rail-pages-and-panels.md#above-the-rails-rule-full-page-apps-below-it-side-panel-apps-2026-11-26) (2026-11-26)
- [Names, states and roles are set without changing a drawn pixel](./app-and-console/screen-reader-names.md#names-states-and-roles-are-set-without-changing-a-drawn-pixel-2026-12-24) (2026-12-24)
- [The vault is a tab on the right rail, and a phone's account sheet button, not a page of Settings](./app-and-console/vault-on-the-rail.md#the-vault-is-a-tab-on-the-right-rail-and-a-phones-account-sheet-button-not-a-page-of-settings-2026-11-23) (2026-11-23)
- [Approvals are cards in the Tex chat, and there is no Approvals tab](./app-and-console/approvals-in-tex-chat.md#approvals-are-cards-in-the-tex-chat-and-there-is-no-approvals-tab-2026-11-19) (2026-11-19)
- [Agent Mail is at `/mail/<workspace>/<note path>`](./app-and-console/mail-address.md) (2026-12-22)
- [Agent Mail asks only about the workspace it shows](./app-and-console/approvals-in-tex-chat.md#agent-mail-asks-only-about-the-workspace-it-shows-supa-292-2026-12-23) (2026-12-23)
- [Permission prompts are in Agent Mail's Asks too](./app-and-console/approvals-in-tex-chat.md#permission-prompts-are-in-agent-mails-asks-too-supa-292-2026-12-23) (2026-12-23)
- [A bot has one panel, wherever it opens](./app-and-console/one-bot-panel.md) (2026-12-24)
- [A bot with a problem shows one dot, and only then](./app-and-console/bot-signs.md) (2026-12-24)
- [Everyone in a workspace sees how every bot is doing](./app-and-console/bots-are-open.md) (2026-12-27)
- [What an Agent Mail reply carries besides words: quotes and files](./app-and-console/agent-mail-attachments.md) (2026-12-23)
- [Every Settings page is the home's rows, and says only its values](./app-and-console/settings-one-page.md#every-page-is-the-homes-rows-and-says-only-its-values-2026-12-22) (2026-12-22)
- [Settings is one scrolling page, each row one line and one action](./app-and-console/settings-one-page.md#settings-is-one-scrolling-page-each-row-one-line-and-one-action-2026-11-12) (2026-11-12)
- [Each unfinished feature has its own flag, and every flag expires](./app-and-console/feature-flags.md#each-unfinished-feature-has-its-own-flag-and-every-flag-expires-2026-11-08) (2026-11-08)
- [Vault key use is launched, and the old switches are gone](./app-and-console/feature-flags.md#vault-key-use-is-launched-and-the-old-switches-are-gone-2026-11-08) (2026-11-08)
- [Staff flag permissions through MCP](./app-and-console/feature-flags.md#staff-flag-permissions-through-mcp-2026-12-28) (2026-12-28)
- [The phone's account sheet is its own sheet, not the file menu](./app-and-console/native-app-shell.md#the-phones-account-sheet-is-its-own-sheet-not-the-file-menu-2026-11-06)
- The note count is measured, stamped, and allowed to be a floor
- One runtime version, pinned, and native deps gated behind it
- The native baseline was chosen once, before the first build
- [Messages uses Xcode's Messages product type](./app-and-console/native-app-shell.md#messages-uses-xcodes-messages-product-type)
- The iOS editor is the web editor, in a WebView, from a committed bundle
- Every react-native-web `View` is a stacking context, so a `zIndex` is local
- There are two palettes, and a screen may not hold either one
- The web shell is `public/index.html`, because `+html.tsx` is a static-rendering file
- Hue is meaning in this product, so the palette rations it
- Nine sizes, two densities, and no literal font size anywhere
- One interface face, and `display` kept as a role with no face of its own
- Note text is read in Libron, served from our own origin (2026-10-11)
- A long press has two signals, because the platform is watching the finger too
- An absence is a claim, and a claim needs an answer
- A launch is not a screen, and an empty list is not an empty account
- Offline is a queue and a cache, and a conflict is parked rather than resolved
- A cold start with no network is the case the offline layer was built for
- A reconnection empties every queue, not the one on screen
- Offline is the desktop and phone apps; online, lists read the server
- The offline mirror is fed by a privacy-filtered manifest, a batched read, and a create that cannot clobber
- Every note on the device: the mirror
- The file tree is drawn from the mirror's metadata, so a folder opens without a request
- The offline list is read once, and an unchanged one is put down unread
- Somebody else's change reaches an open tree as a hint per audience, never as the change
- A front matter change is a hint too, and an open project page fetches what moved
- A workspace's tree is a table in its own database, and the bucket stays the truth
- [A workspace's tree and its privacy rules live in Convex, and the bucket keeps the files](./app-and-console/convex-tree.md) (2026-10-12)
- [A write asks the Convex tree whether a name is taken](./app-and-console/convex-tree-writes.md) (2026-10-14)
- [Moving to the trash is a queued move](./app-and-console/queued-trash.md) (2026-10-14)
- [Built-in folders are found by their job, not their name](./app-and-console/folder-jobs.md) (2026-10-18)
- [Archive keeps the workspace's shape](./app-and-console/folder-jobs.md#archive-keeps-the-workspaces-shape) (2026-10-18); [Built-in folders have no number in front](./app-and-console/folder-jobs.md#built-in-folders-have-no-number-in-front) (2026-10-21)
- [Context fills a note's date created and date modified itself](./app-and-console/date-properties.md) (2026-11-10)
- [Every project has a stable id, `<WORKSPACE>-<n>`](./app-and-console/project-ids.md) (2026-12-07)
- [Context builds without an optional app](./app-and-console/app-removal.md) (2026-12-30)
- [An app's screens draw with the SDK's controls](./app-and-console/app-screens.md) (2026-12-30)
- [The planning step closes itself once the project note has the facts](./app-and-console/planning-closes-itself.md) (2026-12-24)
- [Each folder has a Sort setting, shared by everyone in the workspace](./app-and-console/folder-sort.md) (2026-11-04)
- [Areas are seats: the Areas folder is a List and a Chart of who holds what](./app-and-console/areas-as-seats.md) (2026-11-23); [Sheet sources: a key adds rows to one sheet from anything that can send an HTTP request](./app-and-console/sheet-sources.md) (2026-11-24); [Bots hold areas: a Grok bot is an owner you can pick, prompt and talk to](./app-and-console/area-bots.md) (2026-11-25); [An area's routines and its bot's budget are the area's, and Context keeps the clock](./app-and-console/area-routines.md) (2026-11-25); [A bot's helpers are its visible sub-agents, never a bare "Claude"](./app-and-console/bot-helpers.md) (2026-11-27); [Bots are grouped by whose they are: `bots/<owner>/<bot>/`, and a mail name on the card](./app-and-console/bots-by-owner.md) (2026-11-28); [A bot's mail keeps its history: asked, read, answered, closed](./app-and-console/bot-mail-history.md) (2026-12-01); [Every bug report becomes a named ask to its area's holder](./app-and-console/bug-report-routing.md) (2026-12-04); [An agent's work shows its bot, never its app](./app-and-console/agent-identity.md) (2026-12-04); [The workspace board, and a project that stalls says so](./app-and-console/mail-board-and-stalls.md) (2026-12-05); [Agent Mail shows a press within 0.2 seconds, 95 times in 100](./app-and-console/agent-mail-speed.md) (2026-12-23); [The org chart shows each position's areas and their metrics](./app-and-console/org-chart-areas.md) (2026-12-24); [The Organization app: one chart, areas as pills, and changes kept back until Publish](./app-and-console/organization-app.md) (2026-12-25)
- [Areas are seats: the Areas folder is a List and a Chart of who holds what](./app-and-console/areas-as-seats.md) (2026-11-23); [Sheet sources: a key adds rows to one sheet from anything that can send an HTTP request](./app-and-console/sheet-sources.md) (2026-11-24); [Bots hold areas: a Grok bot is an owner you can pick, prompt and talk to](./app-and-console/area-bots.md) (2026-11-25); [An area's routines and its bot's budget are the area's, and Context keeps the clock](./app-and-console/area-routines.md) (2026-11-25); [A bot's helpers are its visible sub-agents, never a bare "Claude"](./app-and-console/bot-helpers.md) (2026-11-27); [Bots are grouped by whose they are: `bots/<owner>/<bot>/`, and a mail name on the card](./app-and-console/bots-by-owner.md) (2026-11-28); [A bot's mail keeps its history: asked, read, answered, closed](./app-and-console/bot-mail-history.md) (2026-12-01); [Every bug report becomes a named ask to its area's holder](./app-and-console/bug-report-routing.md) (2026-12-04); [An agent's work shows its bot, never its app](./app-and-console/agent-identity.md) (2026-12-04); [A bot's card says how it runs, and three missed checks is offline](./app-and-console/bot-presence.md) (2026-12-05); [Mail goes to a role, and open asks hand over when their bot is gone](./app-and-console/mail-roles-handover.md) (2026-12-05)
- [Names, existence and front matter come only from the tree; a rename rewrites the heading inside the move](./app-and-console/one-name.md) (2026-10-14)
- [The bucket catches up behind the tree on its own, within five hours](./app-and-console/storage-move-engine.md#the-bucket-catches-up-behind-the-tree-on-its-own-within-five-hours) (2026-10-14)
- [Each note's links, front matter and chaos history live in Convex beside its row](./app-and-console/convex-facts.md) (2026-10-13)
- [A public list block reads its rows from the facts, and the facts carry the website flags](./app-and-console/convex-facts.md) (2026-10-15)
- [Folder icons, a workspace's emoji names and the forwarding ledger live in Convex, and the bucket keeps the files](./app-and-console/convex-small-data.md) (2026-10-14)
- [No full-tree reread on a timer, and no write per save to a row every listing reads](./app-and-console/convex-cost.md) (2026-10-19)
- [A page is a Markdown note named `<name>.page.md`, with blocks and sealed code boxes](./app-and-console/pages.md) (2026-10-27)
- [Tex draws a picture for every page that has none](./app-and-console/page-drawings.md) (2026-11-03)
- [A page link opens the page](./app-and-console/pages.md#a-page-link-opens-the-page) (2026-11-10)
- [Tex draws inside a page, not only on its cover](./app-and-console/pages.md#tex-draws-inside-a-page-not-only-on-its-cover) (2026-11-10)
- [Pages start from a template](./app-and-console/pages.md#pages-start-from-a-template) (2026-11-10)
- [Work Tex shows is a page, and the Tex page lists them](./app-and-console/pages.md#work-tex-shows-is-a-page-and-the-tex-page-lists-them) (2026-11-10)
- [A page can have a layout of its own](./app-and-console/pages.md#a-page-can-have-a-layout-of-its-own) (2026-11-10)
- [A page always has a picture, and its people and links show](./app-and-console/pages.md#a-page-always-has-a-picture-and-its-people-and-links-show) (2026-11-10)
- Links live beside the tree, and "who links here" is one query
- On the web the app has to be able to start offline, which is a service worker
- A team link's note survives the console's own cold start, and the login gate
- A folder page is a page, and a folder is acted on like a note
- A folder's placeholder is not a row
- A phone gets a path bar, which is half of the line that was deleted
- The phone shell is the artboards' five pieces, and a visitor gets the same ones
- A copy is one press, and it is confirmed outside the modal
- A copy on the device is bounded by who read it, when, and whether the server said no
- Making a workspace is its own flow, not onboarding with a flag
- The first run is two screens, and the rest is a checklist in the console
- Connecting an AI is a guide that checks itself
- An action row is primary first, and the way out sits beside it
- What arrives in the flow eases in, and one curve serves the whole console
- The app's type comes from our own origin, and the enforced policy defines what has no fallback (2026-10-29)
- One Button in three sizes and three kinds, and one Dialog that is a sheet on a phone (2026-12-05)
- Two name fields for a shared workspace, one for a personal one
- The layout presets are business-shaped, and PARA is not the default
- A new workspace is asked for its image
- Invitations are queued, and a partial send keeps its successes
- The rail's "New workspace" entry is a verb, and the claim entry is a gap
- The rail is one list, with the personal workspace pinned to the top
- The rail folds into the switcher, and the column it occupied goes to the note
- The workspaces come back as a row at the foot of the tree, not as a column
- One account button at the bottom left replaces the chip and the row
- The URL is a mirror of the open note, and the phone's copy of it is a pointer
- A URL is a context and a note, and half of one is not an instruction
- A saved list cannot close a note the link just opened
- A note link is a path with a keyword in front, because a scheme has a host
- A reference follows the note it points at, and a link is something you follow
- A web link opens on a click, and only a web scheme opens
- The console autosaves, and the prompt that is left is about a decision
- The breadcrumb is the whole path, and its head is a real way up
- The communications console reads through `FileBrowser`, not a new tool
- A note's anchor is a query parameter, not a URL fragment
- A message body is rendered, never linkified
- A diagram lives in the note, and the browser is the only thing that makes it safe
- A Mermaid chart is drawn by our script in a frame the note cannot leave
- A phone gets Recent, because it could never get a second tab
- A connected account is one card, and its consequence is armed
- Reading mode is the whole rule for a block that replaces its own source
- A grid is edited in place, and the unit that reveals is the cell
- A control on a table belongs to the row or the column it acts on
- A note may declare the mode it opens in, and the person still outranks it
- The note is a measured column, and the demo note stopped faking one
- On a touch screen, a tap on a heading does not reveal its `#`
- [Spelling is Context's own checker, and the fix is under the word](./app-and-console/spelling.md)
- [No red line: the fixes wait for a right-click](./app-and-console/spelling.md)
- The staff console is shaped for ten customers, and its figures count rows
- A sort number is filing, so the console draws the name and keeps the number
- A folder row says what differs, so `0-inbox` gets no count
- "Move to…" is one dialog, and the other context is a destination rather than a mode
- Settings is seven rows, and a row has to earn its place
- A pasted image is a width in the note and a file in the bucket, and nothing else
- [A remote image is drawn through our proxy, never by the reader's browser](./app-and-console/remote-images.md)
- [The console has no chat; people ask the AI they connect](./app-and-console/no-in-app-chat.md)
- [Auto-organize, What changed and the app assistant are deleted, not switched off](./app-and-console/removed-features.md) (2026-10-17)
- [Custom emoji are pictures in the bucket, written as `:name:` in the note](./app-and-console/custom-emoji.md)
- [A folder icon is any emoji, a workspace's own included](./app-and-console/custom-emoji.md)
- [The picker opens on Context's own hundred icons](./app-and-console/custom-emoji.md#the-picker-opens-on-contexts-own-hundred-icons) (2026-10-21)
- [Every top-level folder gets an icon from its name](./app-and-console/custom-emoji.md#every-top-level-folder-gets-an-icon-from-its-name-dev2-2026-12-16) (2026-12-16)
- [One folder per built-in role is locked, and a name may not twin its sibling](./app-and-console/folder-name-twins.md) (2026-10-14)
- [The note page is one column, one line of details and one bar](./app-and-console/quiet-note-page.md) (2026-12-22)
- [The app fixes it first, and says little](./app-and-console/quiet-messages.md) (2026-12-30)
- [Archive, delete and move happen on the press, and say only what went wrong](./app-and-console/files-leave-on-the-press.md) (2026-12-22)
- [A note's common properties are chips under its name, a new note's included](./app-and-console/property-chips.md) (2026-10-14)
- [Only a note in the Projects folder is offered the task chips](./app-and-console/property-chips.md) (2026-10-18)
- [A scene's sounds are chosen in the note, and an uploaded one is stored like a pasted image](./app-and-console/scene-sounds.md)
- [The script is edited on the studio's rail, and the note stays the only copy](./app-and-console/scene-sounds.md)
- [An embedded CSV is its first rows, and a private one is a gap](./app-and-console/csv-embeds.md) (2026-12-03)
- [A ```csv fence in a note is drawn as the same table](./app-and-console/csv-embeds.md#a-csv-fence-in-a-note-is-drawn-as-the-same-table-2026-12-03) (2026-12-03)
- [A scene can be a chat with an assistant, and its workspace steps are real](./app-and-console/scene-sounds.md)
- [People and agents working now share one bar, and it counts only who is active](./app-and-console/active-people-bar.md)
- [People are drawn as faces, never initials](./app-and-console/faces.md)
- [The approved kit: one way to show picked, a status, a menu and a dialog](./app-and-console/approved-kit.md)
- A status wears a chip; a band is for what you have not been told
- A workspace can wear a face, and the letter is what it falls back to
- The allowed-sender list stays beside the address it gates
- The tree is drawn from the press, and `privacy.md` is what it may not guess
- The tree's visibility word is a label, not a button (2026-10-28)
- What the sidebar can do to a folder, the listing can do to it too
- Nothing is named before it is written, and the phone's `+` is the only key
- A phone can ask its context a question, and could not before
- The feed is a file, and the console is a viewing layer over it
- The room binds to a document it agrees with, and a different note unbinds first
- Several rows are one operation, and a pick is what the keyboard acts on
- No UI ships without a design audit first
- Every unasked message goes through one path, one at a time, answered per account
- [The phone as four tabs and two drawers](./app-and-console/phone-shell.md) (2026-12-24)
- [Home, Mail, Work and Profile](./app-and-console/phone-shell.md#home-mail-work-and-profile-2026-12-27) (2026-12-27)
- [Pins and "You open most" live on the account, and follow a move for whoever may see it](./app-and-console/phone-home-places.md)
- [The phone's Home is Apple Notes', and so is its bottom bar](./app-and-console/phone-home-places.md#the-phones-home-and-a-bottom-bar-that-is-apple-notes-2026-09-30)
- [The map is drawn on paper and a blackboard; its words are not](./app-and-console/live-map-board.md)
- [Agents in the middle only while they work; Archive is one icon](./app-and-console/live-map-board.md#agents-in-the-middle-only-while-they-work-archive-is-one-icon-2026-10-12)
- [A replay reads the activity feed, and a move line carries its pairs](./app-and-console/live-map-history.md)
- [Moves between workspaces are read from the control plane, and an agent's move now leaves a row there](./app-and-console/live-map-history.md#moves-between-workspaces-are-read-from-the-control-plane-and-an-agents-move-now-leaves-a-row-there-2026-10-07)
- [A replay is served from a history index in the context's own database](./app-and-console/live-map-history.md#a-replay-is-served-from-a-history-index-in-the-contexts-own-database-2026-10-09)
- [A live mock runs on a workers.dev sandbox, handed its page by postMessage](./app-and-console/live-mocks.md)
- [An author's HTML is drawn on the separate address with its scripts off](./app-and-console/html-blocks.md)
- [The page names what it may frame](./app-and-console/live-mocks.md#the-page-names-what-it-may-frame-2026-12-24)
- [A received note's mocks are drawn still](./app-and-console/live-mocks.md#a-received-notes-mocks-are-drawn-still-2026-12-24)
- [A mock runs only when the reader presses Run](./app-and-console/live-mocks.md#a-mock-runs-only-when-the-reader-presses-run-2026-12-24)
- [Mocks look like the app, at device sizes, and full screen covers the window](./app-and-console/live-mocks.md#mocks-look-like-the-app-at-device-sizes-and-full-screen-covers-the-window-2026-12-04)

## [Meetings](./meetings.md)

- One file per meeting, and `read_meeting` is what that costs
- A meeting note is a note, and `privacy.md` decides it with no bypass
- Nothing joins the call
- A browser records the whole call only if somebody hands it the call
- Transcription is cloud on the paid tier and on-device on the free tier, and that seam is disclosed, not glossed
- The cloud path knows _who_ is asking, opaquely, and the ceiling is the control plane's
- The desktop is an OAuth client of the gateway, and it asks for the tier its meetings are filed at
- A recorder that holds a grant transcribes at the gateway, and the meeting's own record is the ceiling
- Pressing Record is the same yes, and the blocklist sees less of it
- A microphone is never opened for a meeting nothing will transcribe
- A chunk of audio is a whole file, and every recorder cuts on the same clock
- The device is never waiting on the network, and a backlog is dropped rather than kept (amended: kept)
- Audio nobody has transcribed yet is kept on the device
- A client-supplied id is bounded where it enters, not where it lands
- The folder is a setting; the question is not
- The recorder is one interface with two implementations, and nothing above it knows which
- The watch is a remote control, never a recorder
- Detection judgement is a pure function, and the desktop app only collects evidence
- The state table is the client's, and a move it refuses is a client faking one
- `written` is the gateway's word, and a client may never say it
- A meeting route is a reserved name, not somebody's handle
- An ack says whether the write was conflict-safe, because some buckets are not
- Ingestion is idempotent by construction, because losing signal is the normal case
- The human's words are never rewritten, and the generated half is disposable
- A meeting lands at an ordinary path, and nothing about it is namespaced
- The Mac app is signed by a workflow nobody's branch can start, and builds honestly unsigned until then
- What is deliberately not built
- Consent is the customer's, and the product may never make recording invisible
- A `finalizing` session has a deadline, because the gateway does not need one
- Silence is not a transcript, and the engine's own evidence is what says so
- A session that captured nothing is not filed
- The call's audio is asked for at every meeting, and a dead track is no call audio
- A segment id names its own meeting, and both sides check it
- The phone had one barrier where the desktop has four, and both halves are named
- The count is a kind, not a number, and every one of these guards reads an id
- A refusal is shown with the reason the gateway gave for it
- The seventh key became a row in the `+`, and the route it guarded did not move
- A permanent, correct refusal is not the same fact as a transient one, and must not share its sentence
- The engine's own evidence travels to the recorder, because a Worker's log is
  not a place a person can read
- A build is what shipped, not what merged — two "the fix did not work" reports
  were one build
- A resumed meeting is a new part spliced into the note it already has
- A homepage visitor can record a two-minute demo meeting, into their tab
- The Tauri desktop app records meetings in Rust ([native-recorder](./meetings/native-recorder.md)); recording as a service apps are offered ([recording-for-apps](./meetings/recording-for-apps.md))
- A meeting summary is plain Markdown the model never writes ([summaries](./meetings/summaries.md))
- Same for all plans, under a daily ceiling
- A summary is started by opening the note, never by a timer
- A meeting is the note page with a little added ([meeting-page](./meetings/meeting-page.md))
- Join and take notes is one press, never none ([joining-from-the-calendar](./meetings/joining-from-the-calendar.md))
- No audio goes to cloud transcription without the account's current yes ([transcription-consent](./meetings/transcription-consent.md))

## [Communications](./communications.md)

- A channel lands in `0-inbox`, and there is no second inbox root
- There are no `YYYY/MM/` folders, and the date is the filename
- The mailbox is a folder because a folder is what `privacy.md` can name
- An address becomes a slug, and a slug is never a name anybody can claim
- A channel-day note is one file, with a fixed frontmatter, and its messages are fenced
- A message anchor is a hash, and it is the only provider id in the bucket
- An oversized day splits by rendered bytes, and the split is a pure function of the day
- A channel-day note is a note, and `privacy.md` decides it with no bypass
- Search must index messages, and today's index cannot
- A firehose is not attention
- Retention: raw MIME is off by default, and attachments are metadata-only
- Contacts: one page per person, and a merge never rewrites history
- A contact page is found by who it is, and filed A–Z (owner, 2026-10-12)
- A contact nobody has written to in a year is archived by the sync that would revive it (owner, 2026-10-12)
- A contact page is created only for somebody the owner has written to (owner, 2026-10-12)
- The Gmail restricted scope is Google's decision, so v1 runs on fixtures
- The five open decisions, and who settles them
- The forward sync loop: a pull, on a floor of five minutes
- A first connect reads the last fifty messages, and that is not a backfill (owner, 2026-10-17)
- Push makes a pass due sooner; the loop still does everything
- New mail pulls the check-in forward through a push, with no copy written
- A workspace's passes run back to back, and a pushed one goes first
- What is deliberately not built
- iMessage reads `chat.db` in place, through the one binary every Mac already has
- The destination rule is shared, so the field can say something before Save
- No email leaves without the person's yes to that exact copy (owner, 2026-10-17)
- A check-in may line up an email; only the person's yes sends it (Seyi, 2026-12-22)
- Rate limits live in the control plane, and are all-or-none
- Mail goes out through the person's own Gmail, and waits for Google (owner, 2026-10-17)
- A hold is armed for a texted yes only once its ask goes out whole
- A draft saved in the person's Gmail needs no yes (owner, 2026-10-19)
- A standing forward: one 👍 lets a routine keep forwarding one kind of mail (owner, 2026-10-21)
- An email is checked in time to be held (2026-10-22)
- No calendar change is made without the person's yes to that exact change (owner, 2026-10-17)
- Tex sends a Google Chat message as the person, on their one 👍 (owner, 2026-10-22)
- A move or a cancel names the event by its title and start, and must match one
- Never an event with guests
- Asked of everyone who connects Calendar (owner, 2026-10-23)
- A new event can invite guests and get a Google Meet
- Synced mail first, then Gmail for what the sync does not hold (owner, 2026-10-18)
- A pass fetches only the mail it has not seen
- A Gmail day is rewritten through its collaboration document
- All mail is an opt-in per mailbox, off by default
- A broken mailbox is said only when the person must act, and a long silence once (owner, 2026-10-20)
- A mailbox recovers by itself unless the person has to give a permission (owner, 2026-10-20)
- Mail, calendar, chat, contacts and iMessage are read from their source, not copied into notes (owner, 2026-10-21)
- The Mac backs up Messages into the person's bucket, as records, never as notes (owner, 2026-10-26)
- Messages are read on the person's Mac when asked, while it is online, and nothing is copied (owner, 2026-12-24)
- AI reads Google through its own OAuth client, and never falls back to the person's (2026-10-28)

## [The desktop shell](./desktop.md)

- The shell loads the hosted console, and keeps a mirror of the last good load
- Sign-in stays in the page, the grant stays in the main process, and they are not the same credential
- The bridge is a package, it is versioned, and the gateway may never import it
- The main process survives whole; the renderer is what is deleted
- The shell updates itself with `electron-updater`, and never during a meeting
- Step 7 landed: a release, not a draft, and the meeting always wins
- Nothing that can start a recording may come from an origin we did not pin
- The approval happens in the app's own window, and that buys exactly one new address
- And then the approval stopped happening at all, which is the point
- Offline is what the outbox was always for, plus a tray that needs no page
- Step 6 landed: one origin at a time, and a mirror that refuses data
- The order is seven pull requests, and the first one changes nothing by default
- Step 4 landed: the console is what a launch opens, and the panel is one variable away
- The signing keychain belongs to the workflow, not to electron-builder
- What step 3 did not do, and what has since been done about it
- Bridge version 4 adds `imessage`, and it is a status object, never a query surface
- One meeting is one credential, and on a Mac it is the machine's
- The microphone is asked for just-in-time, and never a dialog that points at the wrong place
- What is deliberately not built
- The console reserves the space, the shell places the buttons
- The band's other two payers, and the shell half finally wired
- The band moves into the bar
- The desktop app never shows the phone layout
- The Rust shell
- The Rust app keeps the offline copy in a file of its own
- How the Rust app starts fast
- What the Rust app holds in memory
- The meeting queue in Rust, and where it differs from Electron's
- The runner stays its own program
- Releasing the Rust app, and the way back to Electron
- The Mac app draws the console in WebKit

## [Updating the Mac without shipping a Mac](./desktop-updates.md)

- The binary is a permission envelope, and a code signature does not seal what V8 evaluates later
- The line the signature actually draws, and the seven things on the far side of it
- A missing usage string kills the process, which is why over-declaring is nearly free and under-declaring is permanent
- The one-way door: what goes into the next signed build
- A main bundle is a manifest, a blob and a signature, and the shell decides about all three before it evaluates any of them
- Signing the bundle is the design; the update channel is what is left over
- A bad bundle can brick the app so thoroughly it cannot fetch its own fix
- `electron-updater` stays, and the two version numbers do not merge
- Which bundle a Mac is running has to be a fact, or a rollout is a guess
- Three stages, and the middle one is the only one with a deadline
- What would make this a bad idea, argued as if we were not going to do it
- What is deliberately not built

## [Plugins](./plugins.md)

- A Context plugin is Obsidian's manifest with one extra key, and no bundle
- The switch lives in the bucket, in two lists rather than one
- A switch removes a capability and never a protection
- The switch is enforced twice, because the listing is cached
- The owner authorizes a plugin over their own workspace; the workspace is the wall
- A read cap is about our memory, never about their storage
- What may never be a plugin
- A base class is a load-bearing export, so the dialog was built rather than stubbed
- A member the shim lacks is a limitation, except when it is extended
- And a switch has to actually do something
- A vault copy and a managed install are one plugin, and the duplicate is not created
- One panel, one box, and the registry is still a deliberate press
- What is deliberately not built, for Context plugins
- The bucket is the vault, so compatibility starts as a duty not to break things
- A compatibility verdict is a floor, and the code is shaped to keep it one
- Curation changes the label and never the sandbox
- The refusal is the product, so its wording is a rule and not a preference
- One unreadable plugin costs one verdict, never the report
- The read path cannot be aimed
- [The agent plugin: one folder, three manifests, and an installer that asks each agent what it can do](./plugins/agent-plugin.md)
- [A plugin installed from the repository signs itself in, and has no bin/](./plugins/agent-plugin.md)
- The agent plugin: one folder, three manifests, and an installer that asks each agent what it can do
- What is deliberately not built
- Drawings: read the file, describe it, and refuse to write over it
- The guard is the load-bearing half, and describing created the need for it
- Everything degrades to "we could not read it", never to a refusal
- The render is true, not hand-drawn, and that is the trade
- The drawing editor is a page, because a dynamic import is not a lazy chunk
- The page never sees the customer's Markdown
- Fonts are served from our own origin, and that is not a preference
- A drawing is named by its file, never by `# Excalidraw Data`
- A bare `%%` ends a section, and that rule has one definition
- A file that does not exist yet is scaffolded, once, and edited ever after
- The editor is cached by a worker scoped to its own directory
- The message check is an identity check, not an origin check
- The sandbox is a page of its own, and is public on purpose
- A list of what the shim is missing cannot be written by hand
- A base class has to be real, and a real dialog is text in one direction
- The only check that has ever caught a plugin not loading
- What is installed is a different question from what runs, and a cheaper one
- A settings pane is described, never forwarded
- The open note is an editor a plugin can write into, while its work is running
- A press that does nothing is a bug, even when nothing is broken
- A check that reads React state from inside `onEvent` is not a check
- A plugin's `fetch` goes through the grant, and the CSP still denies the frame
- A plugin's suggestions cross the `WebView` bridge, and the guest asks nothing until told there is somebody to ask
- A plugin row answers "is it on"; everything else is one press away
- The section is hidden, the machinery is not

## [Testing and guards](./testing.md)

- A guard nobody has checked is not a guard
- A fake models the platform only where somebody has already been surprised by it
- Two offline claims rest on stores no test in this repository has ever talked to
- A gate that only speaks at release is a gate that speaks too late
- A hand-scan is not a fix for something that has already recurred
- An invisible character in source is a fixture nobody can review
- WebKit in CI proves the JavaScript engine, not the OS gesture recogniser
- A surface no browser can open is a surface no test is looking at
- An unauthenticated probe is not a health check for an authenticated endpoint
- The socket is proven by hand, and CI does not cover it
- One thing an agent writes to a canvas still reaches one screen
- [Bench worlds: Tex's replay on a deployed gateway (2026-11-29)](./testing/bench-worlds.md)
- [One check before a merge](./testing/ci-pipelines.md)
- [Pull-request checks report broadly and work narrowly](./testing/ci-pipelines.md)
- [The Convex suite watches the gateway files Convex reaches](./testing/ci-pipelines.md)
- [The gateway suite runs as two jobs, and its slow file in shards](./testing/ci-pipelines.md)
- [Per push, a real browser tests only the note editor](./testing/ci-pipelines.md)
- [Mac jobs are decided on Linux](./testing/ci-pipelines.md)
- [The fast checks run locally before a push](./testing/ci-pipelines.md)
- [Bot machines leave full runs to GitHub](./testing/ci-pipelines.md)
- [Required checks run on the merge queue's trial commit](./testing/ci-pipelines.md)
- [The server runs a one-minute check](./testing/ci-pipelines.md)
- [Test files share what they load](./testing/ci-pipelines.md)
- [A pull request runs the Convex tests its change reaches](./testing/convex-test-impact.md)
- [The report-only policy is enforced against the browser specs before production](./testing/csp-candidate.md)
- [Per-branch preview environments (2026-11-19)](./testing/preview-environments.md)
- [A red main mails the bots that must act](./testing/red-main-mail.md)

## [Vocabulary and the workspace model](./vocabulary-and-workspaces.md)

- Vocabulary
- "Brain" is retired, and stays reserved
- [LLM, agent and bot](./vocabulary-and-workspaces.md#llm-agent-and-bot) (2026-11-27)
- Executive assistant, not delegate (2026-12-23)
- The workspace model (build this now, it's cheap)
- Deliberately not yet

## [This repository is public, and review is self-review](./repository-and-review.md)

- This repository is public and MIT licensed
- Every package this org publishes is `@supa-media/*`, through the framework's pipeline
- No handwritten file over 1,000 lines, and the allowance only shrinks
- A list every branch adds to is one entry per line, merged by union
- Queue and checkpoint code answers "can this get stuck forever?"
- Auto-merge waits for no sign-off
- Auto-merge turns itself on when a pull request is ready
- Builders review their own code
- The last approval marks it ready
- Small, medium and large lanes (trial, Dec 24 to Dec 30, 2026)

## [Routines](./routines.md)

- A routine is a note, and the folder it sits in says how often
- Routines live in Tex's own folder, and the old folder keeps running
- A one-off reminder is a routine in `routines/once/`, marked `done:` when it has run
- A line the format can't read is said out loud, never defaulted
- Intervals count from a fixed epoch, never from when the file was saved
- Nothing runs faster than every five minutes
- A run's history is Context's plumbing in the customer's bucket
- Routines run only in a personal workspace, and text only their writer
- A routine's run changes the person's own calendar, and nothing else (2026-10-26)
- A routine's schedule is read from the tree's front matter, never the note

## [Data and metrics](./data-and-metrics.md)

- The model (2026-11-24)
- A formula is a small language, worked out when it is read
- Sources sync without a model, in their own object
- Who does what
- Apps connect with read-only keys: Cloudflare and Stripe (2026-11-25)
- GitHub: an App the owner installs, no token kept (2026-11-25)
- What stage B draws, and what it leaves out (2026-11-25)
- What a sync run may write, and how a URL is fetched
- What stage C draws
- The sync object, and Fetch from a URL
- Right-now metrics are kept hourly
- CI sends its own numbers (2026-11-25)
- A source's sheet can live anywhere (2026-11-25)
- [The Context usage source: owners-only sheets of one named workspace, with its app vitals, bug reports, connector call outcomes, weekly sign-up cohorts and group-chat guests who start their own chat](./data-and-metrics/usage-source.md) (2026-11-25, connector calls 2026-11-29, cohorts and guests 2026-12-24)
- [The agent mail source: a workspace's own mail threads and bot sends, owners only, no words](./data-and-metrics/mail-source.md) (2026-12-03)
- [Tex onboarding metrics: events, life rungs and the Lab's counts](./data-and-metrics/onboarding-funnel.md) (2026-12-01)
- [The Areas page's readings are worked out by the gateway](./data-and-metrics/readings-from-the-gateway.md) (2026-12-01)
- [The obligation log: every obligation's lifecycle, per bot](./data-and-metrics/obligation-log.md) (2026-12-18)
- [Every source says when it last synced, how many rows, and why it stopped](./data-and-metrics/sync-status.md) (2026-11-28)
- [Shopify: one-click approval, or the store's own app](./data-and-metrics/shopify.md) (2026-11-29)
- [Shopify: the store's own app, traded for a token each run](./data-and-metrics/shopify.md) (2026-11-29)
- [PostHog: a personal API key, read-only queries, US or EU cloud](./data-and-metrics/posthog.md) (2026-11-29)
- [Search Console: one Google sign-in, read-only, on a data client of its own](./data-and-metrics/search-console.md) (2026-11-29)

## [Connectors](./connectors.md)

- A connector is a token Tex calls the app's API with, and nothing is copied into notes (2026-10-21)
- Who a connection acts as follows from the workspace's kind
- A post waits for the person's yes; a read or a reaction does not
- The Slack app
- An app with an official MCP server connects through it (2026-10-21)
