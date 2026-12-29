// Where a meeting note lands in the customer's own bucket.
//
// NON-NEGOTIABLE, and the reason this is its own module with its own tests:
// tenancy is bucket-level, never prefix-level. There is no `tenants/<id>/`,
// no `workspaces/<slug>/`, no username anywhere in a key. One workspace is one
// bucket; the note lives at `meetings/...`, full stop. The same bucket
// is synced to Obsidian, so a key that carried a tenant id would be visible
// nonsense in somebody's vault and a migration for every existing workspace.
//
// The one prefix that is allowed is `root`: a fixed folder the *customer* chose
// when they connected their bucket, applied here at the adapter boundary and
// nowhere else. It is passed in by the caller; it is never derived from a
// workspace, a user or an account, and this module is given nothing it could
// derive one from.
//
// There is deliberately no transcript path helper. One meeting is one file: the
// transcript is a `## Transcript` section at the end of the note (see note.js).

/** @typedef {import("./protocol.js").MeetingSession} MeetingSession */

/**
 * Where meetings land when nobody chose anywhere else.
 *
 * A **default**, not a home: PARA is a suggestion, and somebody who files
 * meetings under `2-areas/team/` should keep doing that
 * ([meetings](../../../docs/decisions/meetings.md), *A meeting lands at an
 * ordinary path*). A client may name a folder per meeting; this is what a
 * client that names none gets, byte for byte. The meetings folder sits beside Inbox.
 */
export const MEETINGS_FOLDER = "meetings";

/**
 * The longest folder a client may name.
 *
 * The gateway's own `normalizePath` refuses a key over 512 characters, and a
 * meeting filed at a key that function refuses is a note no tool can read,
 * move or share — so the bound exists to keep the *whole* key addressable, not
 * because a long folder is dangerous by itself. 128 leaves ~380 characters for
 * the customer's root and a filename, against a real workload of two or three
 * short segments.
 */
export const MAX_FOLDER_LENGTH = 128;

/** Characters that are not text: they reach a listing, an audit row and a UI. */
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

/**
 * Keys the gateway's `isPlumbing` refuses by name, folded for comparison.
 *
 * `privacy.md` is already caught by the "a segment ending in `.md` is a note"
 * rule; `scopes.yml` — the legacy privacy source of truth — was caught by
 * nothing, because that rule is `endsWith(".md")` rather than "is a reserved
 * key". On a filesystem-backed store a file and a directory cannot share a
 * name, so a meeting filed *into* `scopes.yml` collides with the file that
 * decides everybody else's access.
 *
 * Restated here rather than imported: this package is the contract and the
 * gateway is one of its consumers, so a dependency in that direction is the
 * wrong way round. Both names are listed anyway, so a reader of either file
 * sees the whole rule.
 */
const RESERVED_PLUMBING_NAMES = new Set(["privacy.md", "scopes.yml"]);

/**
 * One path segment with its percent escapes resolved, or the segment itself.
 *
 * Mirrors the adapter's own `decodeSegment`: a malformed escape is left
 * literal rather than thrown on, because that is what the layer this has to
 * agree with does.
 *
 * Exported for `@context/communications`, whose `normalizeDestinationFolder`
 * needs the same answer at its own door and already takes `normalizeRoot` from
 * here. A third copy of decode-then-compare would be the copy that drifts —
 * and it is the DECODING that is subtle, not the comparison, so each caller
 * still states its own segment rule.
 */
export function decodeSegment(segment) {
  if (!segment.includes("%")) return segment;
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** Long enough to stay readable in a file listing, short enough for any OS. */
export const MAX_SLUG_LENGTH = 48;

/** What a title that slugifies to nothing becomes. */
export const SLUG_FALLBACK = "meeting";

/** Combining marks left behind by NFKD, so "e" plus an accent folds to "e". */
const COMBINING_MARKS = /[̀-ͯ]/g;

/**
 * A filename-safe slug: lowercase ASCII, hyphen separated.
 *
 * Accents are folded to their base letter rather than dropped, so a title in
 * French still reads. Anything else — CJK, emoji, punctuation — becomes a
 * separator, and a title made entirely of those falls back rather than
 * producing an empty filename.
 *
 * @param {unknown} title
 * @returns {string}
 */
export function slugifyTitle(title) {
  const text = typeof title === "string" ? title : "";
  const folded = text
    .normalize("NFKD")
    .replace(COMBINING_MARKS, "")
    .toLowerCase()
    // "&" reads as a word in a meeting title far more often than as punctuation.
    .replace(/&/g, " and ");

  const slug = folded
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG_LENGTH)
    // The slice can land mid-separator; a trailing hyphen before the shortId
    // would read as a typo.
    .replace(/-+$/g, "");

  return slug || SLUG_FALLBACK;
}

/**
 * The last 8 characters of a session id: enough to keep two meetings with the
 * same title on the same day apart, short enough that the filename still reads
 * as its title.
 *
 * @param {string} id
 * @returns {string}
 */
export function shortMeetingId(id) {
  return String(id ?? "").slice(-8);
}

/**
 * Normalize the customer's chosen root prefix.
 *
 * Refuses traversal outright. This is the one caller-supplied component of a
 * bucket key in this package, so it is the one place a path could be talked out
 * of the folder it belongs in.
 *
 * @param {unknown} root
 * @returns {string} Either "" or a prefix ending in "/".
 */
export function normalizeRoot(root) {
  if (root === undefined || root === null) return "";
  if (typeof root !== "string") throw new TypeError("root must be a string");
  const trimmed = root.trim().replace(/^\/+|\/+$/g, "");
  if (!trimmed) return "";
  const segments = trimmed.split("/").filter((segment) => segment !== "");
  for (const segment of segments) {
    if (segment === "." || segment === "..") throw new TypeError(`root must not traverse: ${root}`);
    if (segment.includes("\\")) throw new TypeError(`root has an illegal segment: ${root}`);
  }
  return `${segments.join("/")}/`;
}

/**
 * The folder a client asked a meeting to be filed into, or `null` if it is not
 * a folder this package will file into.
 *
 * ## Why this delegates to `normalizeRoot` rather than being a third validator
 *
 * `normalizeRoot` is already this package's path validator: it refuses `.`,
 * `..` and backslashes, collapses repeated separators and trims. Those rules
 * are the same rules here, so they are called rather than restated —
 * two implementations of "does this string escape its bucket" is how one of
 * them ends up weaker. `slugifyTitle` is the wrong tool for the same job in
 * the other direction: it *maps* rather than refuses, so `2-areas/team` would
 * come back as `2-areas-team` and the meeting would be filed into a folder
 * nobody named. Silently filing somewhere else is the defect this whole
 * argument exists to close.
 *
 * ## What a folder needs on top of what a root needs
 *
 * A root is chosen once by the customer, in their own binding. A folder
 * arrives on a request, so seven refusals are added and each has a reason a
 * root does not have. (It said three, then four, then five, then six, and the
 * count has been wrong three times for a rule that had been added below it —
 * **a count that stops matching its own list is how the rule underneath it
 * stops being read**, the third firing being the commit that added the
 * whitespace rule and left the count at five. It says seven rather than six
 * for a different reason, and the fourth firing of the same tripwire: this
 * list paired "control characters" with "a length bound" as one refusal, and
 * `docs/decisions/meetings.md`, counting the same code its own way, reached
 * six while never mentioning control characters at all. A grouping that lets
 * one of the pair go missing is not a grouping. They are two.) An eighth is
 * the empty string, argued at the check rather than here, because there it is
 * a difference of *meaning* from `normalizeRoot` rather than an addition to
 * it: "no prefix at all" is a legal root and is not a folder.
 *
 *  - **Dot-prefixed segments.** `isPlumbing` hides every dot-segment from
 *    every tool at every tier, the owner's included, so a meeting filed under
 *    `.meetings/` or `.index/` would be invisible to the person who recorded
 *    it and still on their storage bill.
 *  - **A segment ending in `.md`, or named `scopes.yml`.** That is a note or
 *    the legacy privacy manifest, not a folder, and a meeting filed "inside"
 *    one is a key that shadows a file — which a filesystem-backed store cannot
 *    even represent.
 *  - **`..` anywhere in a RAW segment**, not only a segment that *is* `..`.
 *    This is the gateway's `normalizePath` rule rather than `normalizeRoot`'s,
 *    and the two have to agree; see the comment at the check for what
 *    accepting `a..b` cost.
 *  - **A DECODED segment equal to `.` or `..`.** A separate rule from the one
 *    above and answerable to a different layer: the storage adapter's
 *    `describeKeyProblem` percent-decodes before it compares, so `%2e%2e` is a
 *    `".."` segment there and at neither of the two above. Equality rather
 *    than "anywhere", because the adapter compares whole segments and
 *    `a%2e%2eb` is a key it accepts — see the check for why the asymmetry with
 *    the raw rule is the point rather than an oversight.
 *  - **Control characters.** This string reaches a listing, an audit row and
 *    somebody's file browser.
 *  - **A length bound**, keeping the whole key inside the gateway's own
 *    512-character path limit. Checked on the raw input, which is never
 *    shorter than the result, so a second pass cannot flip it.
 *  - **A result with whitespace at either END.** Not a rule about folders but
 *    about this function: `normalizeRoot` trims the whole string, so a result
 *    the next pass would trim is a result this function does not accept back —
 *    and `meetingNotePath` re-normalizes what it is given. On the joined
 *    result rather than per segment, because only the two ends are unstable;
 *    see the check for the 36 folders that distinction saves.
 *
 * The refusal is a `null` and never a thrown message, because `normalizeRoot`'s
 * messages quote what they refused. That is reasonable for a prefix the
 * customer typed into their own binding and wrong for a value a client sent:
 * a refusal that echoes its input is a reflection (see `INVALID_CHUNK_ID` in
 * [meetings](../../../docs/decisions/meetings.md)).
 *
 * @param {unknown} folder  Absent or `null` means "the default".
 * @returns {string|null} A folder with no trailing slash, or `null` if refused.
 */
export function normalizeMeetingFolder(folder) {
  if (folder === undefined || folder === null) return MEETINGS_FOLDER;
  if (typeof folder !== "string") return null;
  if (folder.length > MAX_FOLDER_LENGTH) return null;

  let normalized;
  try {
    normalized = normalizeRoot(folder);
  } catch {
    return null;
  }
  // "" is `normalizeRoot`'s answer for "no prefix at all". As a *root* that
  // means the bucket root, which is right; as a meeting folder it would file
  // meetings beside `index.md` and `privacy.md`, so it is a refusal.
  if (!normalized) return null;

  const segments = normalized.slice(0, -1).split("/");
  for (const segment of segments) {
    if (segment.startsWith(".")) return null;
    /*
      `..` anywhere in a segment, not only a segment that *is* `..`.

      `normalizeRoot` refuses the traversal shapes — a segment equal to `.` or
      `..` — and that is the right rule for a prefix. It is not the gateway's
      rule for a key: `normalizePath` refuses `..` anywhere in the string at
      all. So `a..b` used to pass here, the finalize claimed
      `a..b/….md` into the session record under a conditional write,
      and the note write then answered 400 `meeting_invalid` — the code a
      client does not retry — for the life of that meeting, with nothing to
      clear the claimed path. Only a `null` from this function reaches the
      `folderRejected` fallback, so that class bypassed the safety net
      entirely.

      The two functions have to agree about what a key is. This one takes the
      stricter rule, because the cost of being wrong runs the other way: a
      vault with a folder named `a..b` loses that folder as a meeting
      destination and is told so, while the reverse loses a meeting silently
      and permanently.
    */
    if (segment.includes("..")) return null;
    /*
      And the same rule on the DECODED segment, because the layer that refuses
      the key is neither this one nor `normalizePath`.

      Both of those compare raw text, and they agree with each other — which is
      what the paragraph above is about. The adapter's `describeKeyProblem`
      does not: it percent-decodes each segment before comparing, so `%2e%2e`
      is a `".."` segment there and nowhere earlier.

      **The cost is smaller than the raw case above, and the first draft of
      this comment overstated it by reusing that case's story.** Measured
      through the real worker: the refusal happens in `store.get` inside
      `unclaimedNotePath`, which runs INSIDE the claim mutator — so the session
      record is never written, no path is claimed, `publishMeetingNote` is
      never entered, and a later finalize succeeds at the default folder.
      Nothing is lost. What is wrong is the answer: a deterministic failure
      comes back 503 "retry with backoff", so a client repeating the same body
      retries forever instead of getting the 200 and `folderRejected` this
      fallback exists to give it.

      Decoded locally rather than imported. This package is the contract and
      the gateway is one of its consumers, so a dependency in that direction is
      the wrong way round — the same reason `RESERVED_PLUMBING_NAMES` is
      restated here. A malformed escape stays literal, exactly as it does at
      the adapter, so the two answer alike on `%zz` as well.

      EQUALITY, not `includes`, and the asymmetry with the raw rule above is
      deliberate. The raw rule is broad because `normalizePath` refuses `..`
      anywhere in the string, so a raw `a..b` really is refused downstream.
      Nothing downstream refuses `a%2e%2eb`: the adapter decodes and compares
      for equality, and `a..b` is a legal segment. A decoded `includes` here
      would refuse a folder no layer objects to — measured, and it reddened
      nothing, which is the tell that it was guarding a case that does not
      exist.
    */
    const decoded = decodeSegment(segment);
    if (decoded === "." || decoded === "..") return null;
    if (segment.toLowerCase().endsWith(".md")) return null;
    if (RESERVED_PLUMBING_NAMES.has(segment.toLowerCase())) return null;
    if (CONTROL_CHARACTERS.test(segment)) return null;
  }
  /*
    WHAT THIS RETURNS, IT MUST ALSO ACCEPT.

    `normalizeRoot` trims the whole STRING and collapses repeated separators; it
    does not trim a SEGMENT. So `"/ /"` came back as `" "` — one space — and
    normalizing that answer again gave `null`. **This function has to be
    idempotent**, because `meetingNotePath` re-normalizes whatever it is handed
    and the gateway hands it this function's own output, inside the claim
    mutator. An accepted folder could therefore make the builder throw, and the
    400 it produced blamed `startedAt` for a folder's problem.

    THE RULE IS ON THE JOINED RESULT, NOT ON EACH SEGMENT, and the difference is
    36 folders. A whole-string trim only ever removes whitespace at the two
    ENDS, so only a first segment with leading space or a last segment with
    trailing space is unstable. `2-areas/ team` and `ok/a /b` are stable, build
    a path, and are accepted by every layer downstream — a per-segment rule
    refused all of them for nothing. Refusing a folder a vault could have is
    the same defect as filing into one it could not, pointed the other way.

    Refused rather than trimmed, which is this function's posture everywhere
    else: it refuses where `slugifyTitle` maps, because a folder quietly
    trimmed into a different name is a meeting filed somewhere nobody asked for.

    Brute-forced over `a / space tab . % 2 e` to depth 4 — 4,680 shapes: 132
    non-idempotent and 20 throwing before, 0 and 0 after, with 2,816 accepted
    against 2,948 before and 2,780 under the per-segment rule.
  */
  const joined = segments.join("/");
  if (joined !== joined.trim()) return null;
  return joined;
}

/**
 * `<folder>/YYYY-MM-DD-<slug>-<shortId>.md`, defaulting to
 * `meetings/…`.
 *
 * The date comes from `startedAt` in UTC — never from the reader's clock or
 * locale, so the same session resolves to the same key on every device that
 * syncs the bucket.
 *
 * ## The folder replaces the whole default, and a meeting is dumped in it
 *
 * `MEETINGS_FOLDER` is one concept — "where meetings are filed" — that happens
 * to be spelled in two segments, so a chosen folder replaces both. Appending
 * `meetings/` under somebody's `2-areas/team` would hand them a folder they did
 * not ask for, and the decision record's own example of a customer who has
 * changed this has no `meetings` segment in it.
 *
 * **There are no `YYYY/MM` folders under it, and that reversed a decision.**
 * They were kept "for humans and for Obsidian", on the reasoning that one
 * folder holding every meeting somebody ever recorded is unusable in a file
 * browser. In use it is the tree that is unusable: a person who records twice a
 * month gets two directory levels per meeting, every folder holding one or two
 * notes, and the owner has to open two folders to reach a note whose *filename*
 * already starts with its date. Sorting a flat folder by name is the same
 * ordering the tree was drawn to give, one level up. So the folder somebody
 * chooses is the folder the note lands in, whatever it is.
 *
 * Meetings already filed under `YYYY/MM/` stay where they are and stay
 * readable: nothing parses a path to *find* a meeting, and `isMeetingNotePath`
 * still recognises the dated shape — see its own note.
 *
 * A folder `normalizeMeetingFolder` refuses is a `TypeError` here rather than a
 * silent fallback: the caller is the one that can tell whoever sent it, and a
 * builder that quietly filed somewhere else would be the defect this argument
 * is about. The message names the field and never the value.
 *
 * @param {MeetingSession} session
 * @param {{root?: string, folder?: string}} [options]
 * @returns {string}
 */
export function meetingNotePath(session, options = {}) {
  if (!session || typeof session !== "object") throw new TypeError("meetingNotePath needs a session");
  const started = Date.parse(String(session.startedAt));
  if (!Number.isFinite(started)) throw new TypeError("session.startedAt is not an ISO 8601 timestamp");

  const date = new Date(started);
  const year = String(date.getUTCFullYear()).padStart(4, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");

  const slug = slugifyTitle(session.title);
  const short = shortMeetingId(session.id);
  const file = `${year}-${month}-${day}-${slug}${short ? `-${short}` : ""}.md`;

  const folder = normalizeMeetingFolder(options.folder);
  if (folder === null) throw new TypeError("options.folder is not a folder a meeting can be filed into");

  return `${normalizeRoot(options.root)}${folder}/${file}`;
}

/**
 * The tail of a meeting key, relative to the folder it was filed into.
 *
 * `YYYY-MM-DD-<slug>-<shortId>.md` is what `meetingNotePath` writes today; the
 * optional `YYYY/MM/` in front of it is what it wrote until the date folders
 * were dropped, and is read for the reason `isMeetingNotePath` gives.
 *
 * **`[^/]+` and never `.+`, because `.` matches a separator.** This was `.+`,
 * and the slug therefore ate any number of path segments: with the flat shape
 * accepted, `0-inbox/meetings/2026-03-04-offsite/agenda.md` answered true —
 * somebody's ordinary note, inside a folder they happened to name after a date,
 * listed and read as a meeting. The dated branch had the same hole before the
 * flat one existed (`…/2026/03/2026-03-04-offsite/agenda.md`), so this closes a
 * latent case as well as the one it opened. A meeting is one file directly in
 * the folder it was filed into; the whole point of `meetingNotePath` no longer
 * nesting is that there is nothing under it.
 */
const MEETING_FILE = /^(?:\d{4}\/\d{2}\/)?\d{4}-\d{2}-\d{2}-[^/]+\.md$/;

/**
 * Is this key the shape this module writes into that folder?
 *
 * Used by the gateway to answer "list my meetings" without keeping a second
 * index — the files are canonical, everything else is a disposable derivative.
 *
 * **It answers about the folder it is given, and `meetingNotePath` must be
 * given the same one**, which is the whole of the contract between these two
 * functions: `isMeetingNotePath(meetingNotePath(s, o), o)` is true for every
 * `o` this module accepts. Before a client could choose a folder there was
 * only one to derive, and the pair agreed by accident; now they agree because
 * they take the same argument and validate it with the same function.
 *
 * It is deliberately **not** a global "is this a meeting" oracle, and cannot
 * become one. Nothing records which folder a meeting was filed into — there is
 * no meetings table, by decision — and a dated note in somebody's own folder is
 * not a meeting. So a meeting filed outside the folder asked about is not
 * recognised, which is exactly what already happens to a meeting its owner
 * *moves*: it stops being listed and stays a note, "which is the correct
 * behaviour for a product whose whole claim is that the files are theirs".
 *
 * ## It recognises the `YYYY/MM/` shape too, and that is not symmetry
 *
 * `meetingNotePath` stopped writing date folders; every meeting recorded before
 * that is still sitting under one. This function is what "list my meetings"
 * is built out of — there is no meetings table — so a version that recognised
 * only the flat shape would not migrate anybody's bucket, it would make their
 * existing meetings stop being meetings, in place, with no way to tell.
 *
 * Reading the old shape is therefore permanent rather than a transition, and it
 * costs one alternation. The pair's contract is unchanged in the direction that
 * matters: `isMeetingNotePath(meetingNotePath(s, o), o)` still holds for every
 * `o`, because what was added is accepted *in addition* to what is written.
 *
 * @param {string} path
 * @param {{root?: string, folder?: string}} [options]
 * @returns {boolean}
 */
export function isMeetingNotePath(path, options = {}) {
  if (typeof path !== "string") return false;
  const folder = normalizeMeetingFolder(options.folder);
  if (folder === null) return false;
  const root = normalizeRoot(options.root);
  if (!path.startsWith(root)) return false;
  // The Inbox is the same folder whether it is spelled `inbox` or, in a workspace the
  // 2026-10-21 rename skipped, `0-inbox`: a meeting under either is in the folder asked about.
  const prefix = `${inboxSpelledPlain(folder)}/`;
  const key = inboxSpelledPlain(path.slice(root.length));
  if (key.startsWith(prefix)) return MEETING_FILE.test(key.slice(prefix.length));
  // Discovery stays compatible with both Inbox spellings. An explicit folder
  // is also used to verify a write receipt and must match the requested location.
  const legacy = "inbox/meetings/";
  return options.folder == null && key.startsWith(legacy) && MEETING_FILE.test(key.slice(legacy.length));
}

/** `path` with a first segment that spells the Inbox (`0-inbox`, `Inbox`) written `inbox`. */
function inboxSpelledPlain(path) {
  const slash = path.indexOf("/");
  const first = slash < 0 ? path : path.slice(0, slash);
  return /^(?:\d+-)?inbox$/i.test(first) ? `inbox${path.slice(first.length)}` : path;
}
