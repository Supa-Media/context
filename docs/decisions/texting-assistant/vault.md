# The vault: an AI uses a login or key without seeing it

_Part of [the texting assistant](../texting-assistant.md). The exception it rests on is non-negotiable #1's last sentence in `CLAUDE.md`. Tex is a separate service and reaches the vault only through the door._

Context keeps the vault: logins, cards and keys sealed in the workspace that owns them, opened only by Context, and never shown to a model. The rules below are Context's.

## A login is sealed in the workspace's own bucket, and only the fill step opens it

Decided by the owner, 2026-10-06. Built 2026-10-10.

- **Where.** One sealed item per entry, in the bucket of the workspace the login belongs to. It travels with the bucket on export and hand-off, still sealed.
- **The key.** The workspace data key, sealed by the control plane and never in the bucket, expanded with a vault label. The bucket alone never yields a login. An owner who exports their keys can open their own vault without us, which is the exit promise.
- **Two parts.** `meta` (name, sites, people) and `secret` (username, password), sealed separately. Each part's associated data binds the workspace, the entry id, the part and the generation, so a secret moved onto another entry, or into a meta's place, does not open.
- **Who opens a secret.** `openForFill` and nothing else. It is not a tool. It takes the live page's origin from the browser, never from the model, and refuses unless the caller's person is on the entry's people list and the page is the saved site or beneath it. A saved `netflix.com` fills `accounts.netflix.com`, never `netflix.com.evil.io`, and never plain http. The value goes straight into the page.
- **What a model sees.** Listings give ids, names and sites. No tool result, log or message carries a username or password.
- **Typing.** A password goes only into a password box. The fill step checks the exact origin and the kind of box again as it types, so a search box that echoes what is typed never receives one.
- **Every vault the turn reaches.** A login is found in whichever vault the turn reaches, without the call naming one. Finding is not giving: each workspace is opened through its own grant, and each entry still passes the use check against that store's own actor. A group chat uses only what was given to the chat, the workspace or its tagger.

**What a simplification would cost:** sealing the whole entry as one part makes every listing open passwords. Binding nothing but the workspace lets anyone with bucket write swap a secret onto an entry with a friendlier site.

Tests: `apps/mcp/test/vault.test.mjs` ("a bucket read of a vault entry never yields the login, its name or its site", "a sealed part opens only as itself", "no vault tool result ever carries a username or password", "vault_list shows every vault the connection reaches"), `apps/mcp/test/agentFillLogin.test.mjs` ("the site is where the browser is"), `infra/site-shots/src/browse.test.ts` ("puts a password only in a password box").

## Personal logins stay personal; a shared vault is shared login by login

Decided by the owner, 2026-10-10: personal logins go in personal vaults, shared workspaces have shared vaults, and a specific login is given to a specific person.

- Every entry has a people list. The person who saved it is on it; nobody else is until they are given it. Membership of the workspace is not enough to see that a login exists.
- Only an entry in a shared workspace can be shared, and only with a member of it. A personal login is shared by saving it in the shared workspace first.
- Once given, the member's own AIs can have it filled for them through their own grants, under the same fill rules. They never see it either.

## A key is given to a person, a group or everyone, to use or to see

Decided by the owner, 2026-10-17: "make sure we can share with groups, people or the whole workspace".

- **A share is `{ to, level, by, at }`** in the key's sealed meta. `to` is a member, a group of the workspace as `@name`, or `*` for every member, including people who join later. A group is matched against the same `@names` a note's privacy rule uses, so a key given to a group reaches exactly the people and connections a note pointed at it does.
- **`use` or `see`, default `use`.** `use` lets the person's own AIs use the key through Context. The person is never shown the value. `see` adds Show. The most generous share wins. The saver always sees it.
- **The levels are worded about the person, never their AIs** (decided by the owner, 2026-10-20). Settings asks "When you share it, they can:" over **Use it** and **Use and see it**.
- **Each AI's yes belongs to a person.** Every yes, one-time grant, use and refusal records who gave it. One person's yes never lets somebody else's copy of the same app use the key.
- **Who may give it away:** whoever saved it, or an owner or editor who can see it. Somebody given a key to use can never pass it on, an editor included. Groups are given by owners only. Only a shared workspace's keys can be given; a personal key is moved first.
- **Taking it back takes their AIs with it.** Everyone who no longer has the key by any route loses their AIs' yeses, grants, uses and refusals, so giving it again starts them afresh. Nobody can take a key from whoever saved it.
- **Audit** records `vault.shared` and `vault.unshared` with the kind and level only. Whoever newly has a key is told by email who gave it and in which workspace, with a link, never the key's name, site or value. At most 50 people per Give and 10 such mails per person a day.
- **A group chat counts what is given to everyone, to the chat, or kept by its tagger.** Its turns are steered by the whole chat, so a key reaches them when shared with `*` or with that chat, at use. A key the tagger saved for themselves counts only on their own tag. Never one given to the tagger by somebody else.
- **A personal key is moved, not given.** Only its saver can move it, and only into a shared workspace they own or edit. Its AIs' yeses stay behind, so they ask again there.

**What it costs:** a key's meta can name up to 200 shares, and a non-manager sees only their own AIs on a shared key. Reversing per-person yeses lets one person's yes let another person's AI in. Letting a use-only person give the key on fails "somebody given a key for their AIs can't pass it on".

Tests: `apps/mcp/test/vaultSharing.test.mjs`, `apps/convex/__tests__/vaultSharing.test.ts`, `apps/mobile/__tests__/vaultWhoCanUse.test.ts`.

## A person does the saving and sharing on a signed-in page; an agent only asks

Decided by the owner, 2026-10-10: "this must be a human action ... the agent gives me a link where I can share it."

- An agent asks for an add or share link. The control plane records a request of ids and times and answers a link. An agent's suggested name and site ride on the URL. The control plane keeps no part of a login.
- The page opens only for the signed-in person whose grant asked, lasts 30 minutes, and is spent once. Saving and sharing happen in Convex after that check. The gateway only reads the vault, with one exception below.
- A link is spent by the write that landed, not by the press. Save checks the link, writes, then spends it in one transaction that re-checks it. A storage failure leaves the same link to try again, and two racing saves spend it once. An add link reserves its entry id on the first try, so a retry rewrites that entry rather than leaving a duplicate.
- So a steered model cannot save, change or share a login. The most it can do is text the person a page where they decide. Nobody texts a password.
- `functions.vault.runVaultOperation` is a credential barrier. It returns at most an entry's name, sites and people.
- **One exception** (decided by the owner, 2026-11-18): `make_login`, for an account the gateway creates on a sign-up page in its own browser. The gateway makes the password with a crypto random generator, writes a new login the person owns before anything is typed, and fills it with the same origin-checked fill step. The model supplies only the username and box numbers. The result carries the entry's id and name, never the password. It needs the same editor clearance an add link needs, never overwrites or shares an entry, and refuses a site that already has a saved login in any vault the turn reaches. It runs only in Tex's own browser, never on a person's computer.

**What a simplification would cost:** letting the gateway write the vault gives every prompt injection a way to plant or share a login. A bearer link without the signed-in check lets whoever holds the link press Share. Spending the link before the write strands a person whose bucket hiccuped with a spent link and nothing saved.

Tests: `apps/convex/__tests__/vault.test.ts` ("only the person who asked can spend it, and only once"; "a share names a member of a shared workspace, never a stranger or a personal login"), `apps/convex/__tests__/vaultRetry.test.ts` ("two saves at once spend the link once and write one entry"), `apps/mcp/test/agentMakeLogin.test.mjs`.

## A save is seen by polling, never pushed

A save link minted in a turn is watched by its asker's inbox, which asks the control plane every 10 to 30 seconds for half an hour. The look names the link itself, by its hash, so only that link's save counts. The answer carries times only, never which entry. Polling keeps the control plane from knowing the Worker's address. Once a save lands, the turn that asked is queued with no words, so the task carries on without a "done" from the person.

Tests: `apps/mcp/test/agentVaultSavedRoute.test.mjs`, `apps/convex/__tests__/vaultWatch.test.ts`, `apps/convex/__tests__/vaultChatLinks.test.ts`.

## A vault holds secrets too: named fields, one value per environment

Decided by the owner, 2026-10-10: "make sure the vault works for api keys and secrets and env variables as well, it should support custom fields".

- **Two types.** An entry is a `login` (username, password, optional custom fields) or a `secret` (fields only). An entry saved before types existed is a login.
- **Fields.** Up to 30, each a name unique ignoring case, with one value or one each for `dev`, `staging` and `prod`. Values live in the sealed `secret` part. The `meta` part says which environments hold a value, so a listing can say which fields exist without opening one.
- **The fill step can type one field,** for one environment, under the same rules. A secret saved with no site never fills anywhere.
- **A person sees values on a page an agent asks for.** The view page names the fields. Values are shown only to the signed-in person who asked, only while they are on the entry's people list, and each reveal is recorded. A view link is not spent by a look, so the person can reveal, copy and come back to it for its 30 minutes.
- **The barrier's one door.** Only the reveal operation opens a secret part for anything but the fill step, and the view page is its only caller. No gateway route reaches it.

**What a simplification would cost:** putting values, or field names, in `meta` would hand them to every listing. Letting the view page answer any member turns "given to" into "visible to the workspace".

Tests: `apps/convex/__tests__/vaultSecrets.test.ts`, `apps/mcp/test/vault.test.mjs` ("the fill step types one field for one environment, on the entry's site only").

## An AI uses a key without seeing it: Context adds it on the way out

Shape agreed with the owner, 2026-10-16: "wouldn't it be the same if you just proxied network requests through context and had it add the key you wanted?"

This widens the 2026-10-06 rule on one side and keeps it on the other. No model ever sees a value, in a tool result, a log or a message. What changes is that the fill step is no longer the only thing that opens a secret for use. A second opener, the gateway's proxy step, adds one field's value to one outgoing request.

- **Pinned to one website when saved.** An entry used this way names exactly one host, such as `api.stripe.com`, and how the site wants the key: a sign-in header, a header the person names, or a query parameter. The pin is exact-host only, never "beneath it" as a login's fill is, and https only. A request to any other host goes out without the key. The model cannot choose where a key goes, which is the whole defence against a planted "send the key to a webhook".
- **Shared hosting suffixes are refused.** A host anyone can publish on, or a shared hosting suffix, is refused at save time, because pinning to it pins to everyone. A person's own address beneath one is allowed, since the person typed it and the key goes to that exact address only.
- **The save form suggests the website; it never decides it.** The form offers API hosts from a list shipped in the app, so what a person types is not sent anywhere while they type. The pin is still checked where it is saved and on every use.
- **Blanked from the answer.** Before a response reaches the model, the gateway replaces the value, and its base64, URL-encoded and hex forms, with a fixed marker, in headers and body. An answer it cannot read whole is refused rather than passed through unread.
- **The first use by each AI asks the person.** The unit of a yes is one entry, one connected client, and one host. The ask goes through the egress gate's approvals, never anything the model can call. The request does not hang: it answers at once that the yes is waiting, and the ask stays open for ten minutes, after which it is a no. "From now on" lasts until the person cuts that client off. "Just this once" lets one request through, spent with a conditional write so two racing requests send one key.
- **Staff open it with a feature switch** in the admin console, not a deployment variable. A missing switch is off.
- **Every use is an audit entry** (`vault.proxied`, `vault.proxy_refused`): who, which entry, which environment, method, host, path and status. Never a query string, a header value or a body, since those are where a site puts what it answered.
- **History lives in the key.** Each use updates the key's own sealed meta: per AI, a count, when it last used the key, and the method and path of that last use. A No is kept there too. Keeping it in the key means the history moves, exports and is deleted with the key. Every such write is conditional on the version just read, so a use racing a cut-off can never write the removed AI back.
- **A key is changed where it is shown.** Every password and secret value is hidden until Show, and each field is editable. A save goes through the same view link, so only the person it was minted for, within its half hour, can change that key. Meta and secret are rewritten together on the version read. It is audited as `vault.edited` with the names of what changed, never a value. Delete asks once more and is audited by name.
- **Two ways in.** A fetch-through-Context argument on an existing vault tool, for a plain web request from any MCP client. And, for command-line tools on an agent's own computer, a local proxy from the `npx @supa-media/context` CLI, which terminates TLS with a certificate authority it generates on that machine and hands each request to the gateway. The machine holds that local certificate and a revocable grant, never a key.
- **What it does not stop.** A model with a yes can do whatever the key lets it do on that site. Pinning stops the key leaving. The key's own permissions stop the rest, so the save page asks for the narrowest key the site offers.

**What a simplification would cost:** letting the model name the host turns a planted instruction into a stolen key. Allowing subdomains or a shared hosting suffix lets anyone who can publish there collect it. Scrubbing only the literal value misses the echo in base64. Letting one yes cover every AI makes a steered client's first use silent.

## A vault entry is a Markdown note under `.context/vault/`, with the note's privacy

Decided by the owner, 2026-10-16: "it should be plain markdown notes underlyingly, just in the hidden context folder, with all the extra details needed for settings". The vault stays the one place people see it. Nothing changes on screen.

- **One note per entry**, under `.context/vault/`. Its front matter is plain: name, type, the pinned host and how the site wants the key, the fields and which environments hold a value, and the first-use switch. The front matter is read from the control plane's tree, so the vault lists the way notes list.
- **Values stay sealed.** The body is one sealed block holding the username, password and field values, under the same data key and associated data as before. No value is ever plain in the bucket, and no tool reads the block. Only the fill step, the proxy step and a person's reveal open it.
- **Who has it is a tree row's access**, the same rows and grantees as a note. A vault entry starts private, whatever its folder, and only a member of its workspace can be given one. "View" on a vault entry means use it and reveal it. It never means an AI may read it.
- **No AI reads a vault note.** `.context/` is system data, so it is never in a listing, a search or `read_note`. A vault note is also excluded by its kind.
- **Export carries it.** Download as folders includes the vault notes with the block still sealed, and the owner's exported keys open it.

**What it costs:** a bucket read now shows that an entry named "Stripe" exists and which host it is pinned to. The test "a bucket read of a vault entry never yields the login, its name or its site" becomes "never yields the login or a value".

## Browser sign-ins: a saved profile at the vendor, with a sealed copy that leaves

Decided by the owner, 2026-10-20, then reversed on 2026-10-29: "can we keep 2 copies, one in browserbase as the default, but also in the vault as a fallback or in case we switch browser providers". A Google sign-in replayed from a cookie copy dies, because Chrome binds it to the browser's own key. A saved browser profile keeps the browser itself.

- **One profile per browser owner.** A person's browser has one profile, filed in their personal workspace. Each group chat's set of people has one, filed in the chat's shared workspace. A chat whose people change gets a new one, and the old profile is released. A group never opens a person's profile.
- **The control plane holds the only handle.** It makes the profile at the vendor on first ask, and deletes it there, with retries, when the account or workspace is deleted or when the person signs out. The profile id goes to the screenshot service only, never into a tool result, a log or a message.
- **The sealed jar stays.** A jar of sign-ins (cookies, and each https site's local storage and IndexedDB) is kept sealed in the person's vault. It is the fallback when a profile is lost, the copy a new profile or another provider starts from, and the only copy that leaves: Download as folders carries the sealed jar, never the profile. A vendor lets us upload a profile but not take one back out, so the jar is what makes the vendor replaceable.
- **What it costs, accepted by the owner.** Every sign-in is also held at a vendor, outside the person's bucket, until the account, the workspace or a sign-out deletes it. Non-negotiable #1 names this.
- **Browserbase is gone (2026-12-09).** On the owner's yes to cancel Browserbase (Dev, 2026-12-07), the profile is Browser Use's: no new Browserbase profile is made, the person's live view and the browser's tile read the Browser Use browser, and the screenshot service calls Browserbase for nothing. A Browserbase profile filed before stays a row with its handle and is released at Browserbase on sign-out, account or workspace deletion, so none is left there unreleased; the control plane keeps the Browserbase key until those rows are gone. Test: `apps/convex/__tests__/browserProfiles.test.ts` "a Browserbase profile left from before 2026-12-09".
- **Reading the jar** runs in an isolated world, so a page's own code cannot answer with another site's origin and plant data that would be restored there. A saved database is created only where the origin has none, and only plain data is kept.

**Each browser has a generation (2026-12-25, Torvalds).** "Sign Tex out" starts the next one, and everything that carries sign-ins names the one they were read in: each browse, each fill, and the sealed jar. The screenshot Worker keeps the number in its ledger beside the running browser (`infra/site-shots/src/browserUseLedger.ts`), so checking the number and keeping a browser are one Durable Object operation, and nothing is added to Convex. It is stored under the browser's owner tag, which names nobody, with the time it last moved; it only goes up, and none kept means 0. One that can't be read means no jar, no saved profile and no save.

- The generation moves before the browser is stopped, so it holds when the vendor will not stop one; that browser is never driven again and is stopped before the next starts.
- Work already under way goes on signed out and can't use or make a saved login; what the person asks next can. The question that signed out goes on in the generation it started.
- A caller that names no generation is taken as 0. After a sign-out such a Tex gets a browser that keeps nothing: no jar or profile is put in, and nothing is saved from it.

Undo: revert the change. Tests: `infra/site-shots/src/browserGeneration.test.ts`, `apps/mcp/test/browserGeneration.test.mjs`.

## A card pays only on the person's yes, once per purchase

Decided by the owner, 2026-10-21: "add cards to the vault please". A card is an entry of type `card` whose values are fixed fields (number, expiry, security code, and optionally name and postal code), sealed like any other field.

- **Saving.** Only on the add link, typed by the person. The control plane checks the number and expiry and the security code, and refuses a card that carries a login, extra fields or an AI pin. A listing is told only the brand, the last four digits and the expiry. A card is never edited piecemeal: a rename or a site may change, and anything else means delete and save again.
- **Where it fills.** A card saved for a site fills there and beneath it. A card saved with no site fills on any https checkout, which is why the yes below names the site.
- **The yes is asked by text, every payment.** Before a card is typed, the gateway asks the person in its own words, naming the total, the card and the site the browser is on. Only a plain yes answers. "ok" or "sure" sets the ask aside, and a no drops it. The ask lives ten minutes. Any other AI, and a card in a workspace other than the turn's own, is asked in the app instead. Tex then says that a text cannot approve it and where in the app to do so. The app shows and answers every payment ask raised for it, Tex's included, and never one sent by text. There is never a "from now on", because a payment cannot be taken back.
- **A yes is one purchase** (decided 2026-10-26). It lasts for refills of that purchase while the card and the total stay the same, for thirty minutes and at most three fills, each spent with a conditional write before the card is typed. A different total asks again. Dropping the total from the match lets a yes for $12 fill a $120 cart.
- **A yes and its page belong to one payment** (2026-12-25). Tex names the payment it is on with each browser call: a turn's id, or a background job's. The first fill keeps that id on the yes, and the browser service keeps it with the browser before any part of the card is typed (`infra/site-shots/src/payment.ts`). For the rest of the yes's thirty minutes, its last fill spent included, any other payment is refused the same card, site and total with no new question, and told to check with the shop. A call from another payment ends that browser before it runs a step. Both hold with nothing to clean up, so a payment cut short is covered. **What it costs:** a real second purchase at the same price waits up to thirty minutes, and the next message, or a job on another site, starts on a new page, so a bank's code is best finished in the person's own view first.
- **A question soon after a used yes says to check with the shop** (2026-12-25). A different total at the same shop asks again, but the earlier purchase may already have gone through. So for thirty minutes after a yes for that card was last used there, the new question says so, and to check with the shop first. Uses are kept in the card's sealed meta apart from the yeses (`apps/mcp/src/vault/payUsed.js`), and only add words. A group chat is told only of a yes used in that chat, and anyone else only of their own. Test: `apps/mcp/test/payUsedLately.test.mjs`.
- **Nothing is opened before the yes.** A site the card is not for, a page that is not https, and a box the card has nothing for are refused before anyone is asked. A page can make Tex ask, which is why the ask names the site and the card in the gateway's words, not the model's.
- **What the model sees.** The card's label and which parts were filled, never a digit. The model fills and never pays. The browser types each part only into a box of that kind, and blanks the filled boxes before every screenshot.
- **Payment frames.** A card's part goes into a processor's frame only when the top page is the checkout the yes named, the frame is https and is that checkout's own site or a known processor, and every frame between them is the checkout's own site. Widening that to any frame hands the card to whatever third party the checkout embeds.

**What a simplification would cost:** a yes that is not tied to the total and site lets one answer pay for something else. An ask that lasts twelve hours lets a stale yes pay later. A card typed without the yes is a payment nobody agreed to.

Tests: `apps/mcp/test/agentFillCard.test.mjs` ("one yes is one purchase", "a different total asks again", "any yes taken as a payment's" is refused), `apps/mcp/test/vaultCard.test.mjs`, `apps/convex/__tests__/vaultCards.test.ts`, `infra/site-shots/src/paymentFrames.test.ts`, `infra/site-shots/src/cardMenus.test.ts`.

## In a group chat, only the asker's own yes pays

Everyone in a group chat steers the same Tex, so a payment there is the yes of the person who asked for it, said in that chat (SUPA-390, 2026-12-24). This holds for every kind of card: shared with the chat, its group or the workspace, or the asker's own.

- **Who and where come from the server.** The question keeps the chat and the person from the turn's grant (`texChatId`, `texTaggerId`), never from the call or the model, and the yes keeps the same. They are checked before the question is taken, when the yes is written into the card, and at every fill. If either is missing, nothing is paid. One-to-one chats and other AIs keep the account check alone.
- **Who can't.** A guest without an account runs on somebody else's, so the server can't tell whose yes it is. They can ask someone there who has an account.
- **Somebody else's answer changes nothing.** Their yes, no or tapback leaves the question open. It closes when its ten minutes end, when the asker answers it, or when Tex asks that chat something else. What the asker is asked in another chat leaves it open. A question in the app closes only when answered or out of time.
- **One yes, one purchase.** A newer question in the chat replaces that person's earlier one there. A texted yes with two open pays nothing. An Allow in the app answers only the question it names. A question's id is kept beside its yes, so a second answer finds it taken.
- **What Tex may learn.** `tex_asks` `pay_state` says how the asker's own last question stands, and of anybody else's only that one is open: never whose, nor the card, shop or total. An accepted yes is read from the card itself, and a yes that was cut short answers `unclear`, so nobody is told nothing was paid when it might have been.
- **The switch.** `tex.group-chat-cards`, off by default, holds the cards whose yes was always refused before: shared only with the chat, or the asker's own. It is read when asking, on the yes and on the fill. The check on who answers has no switch.

**What a simplification would cost:** checking the account alone lets one person's yes pay for another's request. Checking after the question is taken lets anyone in the chat close it. Leaving the chat out of the yes lets one given in one chat pay in another.

Tests: `apps/mcp/test/groupPayAsker.test.mjs`, `apps/mcp/test/payOwnTurn.test.mjs` and `apps/mcp/test/answerOnce.test.mjs`.

## Later, not now

Anything that hands a coding agent an environment's values to run with stays out, since the agent would print what it was handed. The proxy above is the answer to that need. TOTP secrets and email codes each need their own decision before they are built.
