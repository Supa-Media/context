# A group chat's home is sealed: only the chat's people open it (2026-10-31)

Each group chat has a home in the pinned workspace, a folder that holds the chat's memory, notes and voice. The owner decided on 2026-10-31, asked whether the owners of `@context-lc` should be able to open a customer's chat: **sealed, only the chat's people**.

## The seal

- **Every chat's home is `tex/groups/<words>/` in the pinned workspace** (`CHAT_HOMES_FOLDER` in `packages/shared/src/pinnedContext.ts`), named with three words. The words are its path, its id and what every AI client names.
- **The folder is sealed.** What is beneath it is seen only through a row token a person was named on. No role opens it: not a member's `team`, not an editor's, and not an owner's `private` scope, which opens every other path. `canSee` asks the seal before it asks scope, in both engines, so every read, write, listing, search, move and trash that asks `canSee` is closed to a role by that one check.
- **The control plane draws the seal**, by the workspace's name, and replaces any setting somebody gave that folder. A workspace that merely holds the name is sealed too, which only narrows.
- **Only a person opens a home.** Beneath the folder, only accounts and emails a grant names. `members`, `accounts` (All Context users) and groups are dropped there. A row beneath the seal whose own base is `team` or `private` opens to nobody.
- **Only the homes' own client changes it.** Setting access at or beneath the folder is refused to everyone else. Moving, renaming or trashing `tex`, `tex/groups` or a whole home is refused to everyone, so the folder's path never changes and the seal needs no flag on a row. A note inside one home may move inside it, and be trashed and restored, by whoever may see it.
- **No owner's shortcut bypasses it.** The trash, the tree's change feed and the audiences a change is announced to, the folder listing, the audit trail (in the pinned workspace a row about a home is its actor's alone), `list_changes` and `activity.md` each ask the same rule. Known and accepted: the note counts behind the chaos score count a chat's notes for an owner, as a number with no names.

## Sealed in every workspace (2026-11-30)

Sayo decided on 2026-11-30 that a chat's notes are readable only by the chat's people, in whichever workspace they were written. Before homes (2026-10-31), and for playbooks until 2026-11-15, a chat bound to a shared workspace kept its memory (`tex/groups/chat-<12 hex>.md`), its voice (`tex/groups/voice-<12 hex>.md`) and that workspace's one playbook (`tex/groups/playbook.md`) under `tex/groups/` there. The seal was drawn only in the pinned workspace, so there it was an ordinary team folder. Every member read every chat's history, and every other chat bound there read it through its `team` reach. In the CEO chat and staff chat case, the staff chat could repeat the CEO chat's history.

- **The seal is drawn in every workspace.** `withSealedChats` and the object's own rendering (`workspaceStore/accessRows.js`) seal `tex/groups` everywhere, not only where the homes are. Beneath it, only a person a row names opens anything. An old note names nobody, so it opens to nobody until Context moves it into its chat's home. Nothing is deleted.
- **Access changes and moves follow it.** An access change at or beneath `tex/groups` is refused in every workspace, and so is anything that would carry a note across the seal. A folder above it (`tex`) keeps its ordinary settings and moves wherever there is no `tex/groups` folder to carry.
- **The audit trail follows it.** In every workspace, a row about `tex/groups` is its actor's alone.
- **Tex reads no chat's notes outside its own home**, and the Room check holds a reply that drew on any `tex/groups/` path other than the turn's own home, whatever its visibility (tex).
- **What holds `sealsChatHomes` to the pin** is only where homes are made, and where a home's routines and keys are looked for.

Tests: `apps/convex/__tests__/chatNotesSealed.test.ts` (Sayo's CEO and staff chats: a member outside the chat, another chat's turn, a member of neither and the owner cannot read, list, search, write, set access on, or see in the audit trail a chat's old notes; it fails on main), `apps/mcp/test/workspaceAccessRows.test.mjs`, `apps/mcp/test/accessWrite.test.mjs` and `apps/mcp/test/treeOpsMove.test.mjs`.

## The workspace makes the home (2026-12-31)

The control plane knows who is in a chat; the pinned workspace's object holds the home. `ws.write.chatHome` (`apps/mcp/src/workspaceStore/chatHomeWrite.js`) takes the words, the chat's key and the people, and in one transaction stands the folders, names exactly those people on the home's folder and keeps which chat the words belong to. Before it, the control plane wrote its own copies of the folder and its grants and pushed them over, and a push is refused once the object has made an access change of its own. Asking again changes nothing, so a lost answer is asked again. Each ask carries when it was made and an older one is refused, so a late answer never puts back somebody who left. Words another chat has are refused, and so is a folder that stands with no chat known for it, unless the control plane says it is this chat's own from before, so one chat never opens another's home.

**The control plane asks and keeps no copy** (2026-12-31, `apps/convex/functions/lib/chatHomes/`). A chat's row holds its words, its people and the token the object answers (`homeNote`); Convex writes no folder and no grant for a home. A mutation can't ask the object, so a turn whose chat has no home recorded undoes itself and says what it needs; its door asks the object and runs the turn again with the answer. If the object doesn't answer, the turn answers 503 and keeps nothing. The object is asked with the people the chat's row names already, under the oldest stamp, and only then told whom the turn adds: a turn lost or overtaken on the way never leaves somebody on the home whom the row doesn't name. A new chat's words are worked out from its key, so a turn lost in between names the same home the next time. Later changes of the people are queued (`accessTakeAway.ts`, kind `home`) in the change that records them, and tried until the object took them. What is sent is the chat's people as they are at the try, under a stamp that only rises. So somebody who left is off the home about a second later, and if the object fails they stay on it until a try lands; a refusal that never ends is logged as `access_take_away_stuck`. After each deploy `chatHomesPush.ts` asks once for every home whose token isn't kept yet. Until the object answers, such a home goes on with the token its old row had. It also starts a telling that ran out of tries again.

Tests: `apps/mcp/test/chatHomeMade.test.mjs`, `apps/convex/__tests__/chatHomeAsked.test.ts` (against the real object).

## The grant

- **A home is made on the chat's first turn with a session**, in every mode: the three words, the folders, and a row naming each person in the chat who has an account, to edit. Each later turn names exactly who is in the chat now. Only account ids are kept, never a number.
- **The grant is the sponsor's.** The sponsor is the person who turned Tex on in the chat, else whoever bound it, else the sender. It is minted once per chat and sponsor.
- **A home-only grant** is held by a chat with someone who has no account, or whose account is not a member of the workspace the chat was bound to. It reads the chat's home and the notes shared with the chat, and nothing else in any workspace. It ends when the sponsor is no longer the one who can text Tex, when the chat is muted, or when the sponsor's account is paused. A grant held by anyone but the sponsor reads nothing.
- **Reach.** When every person in the chat has an account, the grant also lists the shared workspaces they all belong to, each at `team` tier and at the lowest role among them. The sponsor must be a member of each one too. The pinned workspace never appears in a chat's reach, and a home-only row is no clearance on the pin.
- **Least privilege.** When anyone in the chat has no account, the reach is empty, because nothing can say what that person may read.
- **The home is the default, and the memory.** A call with no `context` reaches the home. Reach narrows what Tex may use beyond the home. It never decides who may open the home, which names every account in it to edit.
- **Every turn runs the same way.** A tag, a routine's run, a check-in and a job's report all get the chat's home plus its reach. An empty reach means the home alone, never a refusal. A command is never given by someone with no account.
- **A sender may be an Apple ID email** (2026-12-25). iMessage sends some people's group texts from their email, and those were refused, so Tex never heard them. The email answers for the one account that has confirmed it, as a number does, so its sender can do here what they can from their number. An address no account confirmed, or two hold, is nobody's: its sender is a guest. **Matched only when the turn's request says Tex's `fd.groupEmailSenders` is on** (`emailSenders`, Urkel 2026-12-25): without it every email in the chat, a member's included, is a guest's, so the setting off stops all matching with no revert. Tex passes an email only from iMessage, because an SMS can name any address as its sender. Tests: "somebody texting from an email they confirmed is themselves" and "an email that is not confirmed, or that two accounts hold, is nobody's" (`textGroupHomeOnly.test.ts`).
- **Usage goes to whoever sent.** A tagger with no account is metered under their number. The sponsor's grant pays.

## Tex never holds the home

Tex reaches a home only through the gateway's door, on the turn's own grant, for each call. The gateway opens the home there, runs the call or the read by key, and hands back only the answer. No argument names a home; a note key must be the grant's own chat's, inside its home. A model's tool call never reaches the home directly. A write in a home sets no row, because the seal is the home's access, and `visibility: private` is refused there.

## One memory per chat

A chat keeps one memory, named by its key alone, so somebody added later shares what the chat already kept. The memory is not named by the people in it. The owner reversed the earlier rule of 2026-10-23, which filed memory by the exact set of people, so every newcomer started with nothing.

## A newcomer reads no more of the history than a turn shows them

The security review of 2026-11-30 (the members log and its newcomer gate) decided that the chat's people read its history sealed, everywhere outside a turn. That covers the history and conversations files, the Tex page's history, records and conversations, Download as folders through the control plane's door, and the Lab's `tex_lab_ledger`.

- Anything said while someone in the chat now was away is left out unless a member who was there released it to them. Only a count says it was there.
- No entry keeps a plain hash of anyone's number (`from.who`, `people`).
- The seal is the chat's own members log, which the texting Worker keeps as keyed ids and times and mirrors into the ledger as `members` steps. It is read by one function, `texContract/membersSeal.cjs`.
- A chat with no members step reads as before. A members step that can't be read whole seals everything but the log's own steps.
- A turn's own reads stay whole, because the turn seals them itself and holds a draft that drew on them.
- The control plane's door refuses the object's other copies of a chat's words (desk, oldest entry, rounds, frozen and warm prompts), which no reader outside a turn needs.

## The newest list names the chat's people

The messaging app's member list says who is in a chat. Tex sends it to Context with a turn (`listed`, `readAt`) and by itself (`roster` on `POST /agent-texts/group`), and `apps/convex/functions/lib/chatRoster.ts` keeps the home to it.

- The list whose read began last stands, whatever order lists arrive in.
- A list narrows the home's names and the kept numbers. A turn adds names, from the people the list holds; a turn's own participants say nothing of who is listed.
- When no list can be read, the app's own change report applies at the report's time. A list read later decides instead.
- It works the same in a muted chat and in a chat too large for a turn. A list with nobody's account on it is a home that names nobody.
- A person counts as listed by any of their account's numbers, by a confirmed email, or by the address a turn last found them under. Paused texting changes nothing.
- WhatsApp lists some members by a private id, which may be anybody. While a list holds one, a name not found on the list stays and the answer is `unsure`, so Tex reads again. When both were on the last list, the id is somebody else's and the list decides as usual.
- A chat that still has its older folder and group (from before homes) has them narrowed by the same list.
- Only phone numbers are kept as a chat's numbers.
- The row keeps keyed hashes and times, never a number or an email, and answers are counts.
- `look: true` answers what a list would change and changes nothing.

Launched for everyone on 2026-12-26 and its switch, `tex.group-roster`, removed (SUPA-483). Tex's side sends the lists, so if Tex is rolled back to a version that sends none, revert that removal and turn the switch off: a kept list that is never read again would go on deciding.

## Names

The app draws a home by the chat's name, or by its people when there is none. Anyone in the chat can set the name, so it never enters a queue, a turn or a model, and it decides nothing about who sees what. Only the people named on a home are told its name.

## What a simplification would cost

- Treating the seal as an ordinary private folder: every owner of `@context-lc`, which is Context's own team, reads every customer's group chat.
- Letting `members`, `accounts` or a group grant through beneath the seal: one share-dialog click opens a chat to the whole team or to every account.
- Allowing `tex` or `tex/groups` to move: the rule is a path, and a renamed folder leaves the homes outside it.
- Dropping any one shortcut above: a chat's name, its people or its existence reaches an owner through that door.
- Naming the memory by the people again: every newcomer starts a new memory and cannot read what the chat kept.
- Applying a list by when it arrived, or a turn's own participants in place of the list: the home and the app can name different people (`apps/convex/__tests__/textGroupRoster.test.ts`).
- Retracting a home's note with `archive_note`: it moves out of the seal.
- Reading a group chat's ledger outside a turn without `sealedLedger.js`: a newcomer, or a developer in the chat, reads what was said before they came, and every number's plain hash (`test/groupHistorySeal.test.mjs`).

Tests: `apps/convex/__tests__/sealedChats.test.ts` (an owner cannot read, list, search, write, set access on, move or trash a chat, nor see it in the trash or the audit trail; the chat's people can; a role's grant beneath the seal opens nothing), `apps/mcp/test/privacy/sealedChats.test.mjs`, `apps/convex/__tests__/textGroupHome.test.ts`, `apps/convex/__tests__/textGroupHomeOnly.test.ts` and `apps/mcp/test/chatHome.test.mjs`.
