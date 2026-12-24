/**
 * LINKS FOLLOW WHAT THEY POINT AT — `src/links.js`, and the four move tools.
 *
 * The ask, in the owner's words: "when the name is updated references to it are
 * also updated automatically … by default the reference always changes when
 * things are moved or renamed." So this suite is not "does the regex match". It
 * is the four things that make an automatic rewrite of somebody's own files
 * safe enough to be a default:
 *
 * 1. **It finds the links that are there** — wikilinks in every shape an
 *    Obsidian vault contains, and CommonMark inline links.
 * 2. **It leaves alone everything that is not a link into this bucket** — code,
 *    external URLs, anchors, attachments, and a bare name that more than one
 *    note answers to.
 * 3. **Relative links are recomputed, not substituted.** This is the one that
 *    a plausible implementation gets wrong: when a folder moves, a link
 *    *inside* it pointing *outside* it needs a different number of `../`, and
 *    a rewriter that only swapped the moved paths would break every one of them
 *    while reporting success.
 * 4. **A rewrite never widens what a connection can reach.** The walk is
 *    filtered by `canSee`, the same rule `move_folder` already applies to the
 *    objects it moves.
 *
 * The pure half runs against text. The wired half stands up its own worker,
 * control plane and bucket — the shared fixture in `test.mjs` is a privacy
 * fixture and adding link content to it would couple two unrelated suites.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted. Counts are FAIL lines across the
 * whole gateway suite.
 *
 *   `expressLink` always emitting the target's full path                    17
 *   `codeRanges` returning `[]`                                              6
 *   `rewriteLinks` ignoring the referrer's own move                          3
 *   the `canSee` filter dropped from `rewriteReferences`                     2
 *   `normalizeSegments` clamping `..` at the root rather than refusing        2
 *   a bare link rewritten without the uniqueness check                        1
 *
 * The first row is the finding, and it is a finding about *this file* rather
 * than about the source. The first attempt at it replaced the branch head with
 * `if (false)` and left the `else if` chain below intact, so relative and
 * rooted targets were still handled correctly and only **two** checks failed —
 * a number that reads like thin coverage and was actually a sabotage that
 * barely sabotaged anything. Forcing the assignment after the chain instead
 * failed seventeen. A sabotage record is only worth the care taken that the
 * sabotage landed.
 */

import worker from "../src/index.js";
import { R2Store } from "../src/store/r2.js";
import { withLogicalDelete } from "../src/store/logicalDelete.js";
import { readDocument, replaceText } from "@context/collaboration";
import {
  codeRanges,
  dirOf,
  expressLink,
  indexByName,
  normalizeSegments,
  onlyLinkTargetsChanged,
  parseLinks,
  relativePath,
  resolveLink,
  rewriteLinks,
  styleOf,
} from "../src/links.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub } from "./controlPlaneStub.mjs"; import { texStoreNamespace } from "./texStoreFixture.mjs";
/** `test.mjs`'s own predicate, kept local: this file stands up its own worker. */
function succeeded(result) {
  return Boolean(result) && !result.isError;
}

/* --------------------------------- pure ---------------------------------- */

const NOTE = "1-projects/persistence/overview.md";

/** The rewrite of one body, with nothing moving but the referrer. */
function rewrite(text, { from = NOTE, to = NOTE, renames = new Map(), names = [] } = {}) {
  return rewriteLinks(text, {
    fromPath: from,
    toPath: to,
    renames,
    byName: indexByName(names),
  });
}

export async function runLinkChecks(check) {
  /* -- (1) what is a link ------------------------------------------------- */

  check("retargeted links can be distinguished from changed note content",
    onlyLinkTargetsChanged("hello [[old|same]] and [day](../old.md)",
      "hello [[new|same]] and [day](../../new.md)") &&
    !onlyLinkTargetsChanged("hello [[old]]", "changed [[new]]") &&
    !onlyLinkTargetsChanged("hello [[old]]", "hello [[old]]"));

  {
    const text =
      "a [[one]] b [[two|alias]] c ![[three]] d [[four#heading]] e [lbl](five.md) " +
      "f [lbl](<six seven.md>) g [lbl](eight.md \"title\")";
    const targets = parseLinks(text).map((link) => link.target);
    check(
      "every wikilink and inline shape is found, and only the target is taken",
      JSON.stringify(targets) ===
        JSON.stringify(["one", "two", "three", "four#heading", "five.md", "six seven.md", "eight.md"])
    );

    const alias = parseLinks("[[two|alias]]")[0];
    check(
      "a wikilink's span covers the target and stops at the pipe",
      "[[two|alias]]".slice(alias.start, alias.end) === "two"
    );
    const embed = parseLinks("![[three]]")[0];
    check(
      "an embed's span skips its own marker",
      "![[three]]".slice(embed.start, embed.end) === "three"
    );
    const bracketed = parseLinks("[lbl](<six seven.md>)")[0];
    check(
      "a bracketed inline target's span excludes the angle brackets",
      "[lbl](<six seven.md>)".slice(bracketed.start, bracketed.end) === "six seven.md"
    );
  }

  /* -- (2) code is documentation about links, not links -------------------- */

  {
    const fenced = "before\n```md\n[[inside]]\n```\n[[outside]]\n";
    check(
      "a fenced block is not scanned",
      parseLinks(fenced).map((l) => l.target).join() === "outside"
    );
    check(
      "a code span is not scanned",
      parseLinks("text `[[inside]]` and [[outside]]").map((l) => l.target).join() === "outside"
    );
    check(
      "a tilde fence is a fence",
      parseLinks("~~~\n[[inside]]\n~~~\n[[outside]]").map((l) => l.target).join() === "outside"
    );
    check(
      "a shorter fence does not close a longer one, and a longer one closes a shorter",
      parseLinks("````\n[[a]]\n```\n[[b]]\n````\n[[c]]").map((l) => l.target).join() === "c"
    );
    check(
      "an unterminated fence swallows the rest of the note",
      parseLinks("```\n[[a]]\n[[b]]").length === 0
    );
    check("code ranges come back sorted", (() => {
      const ranges = codeRanges("`a` text `b`\n```\nx\n```\n");
      return ranges.every((range, i) => i === 0 || range[0] >= ranges[i - 1][0]);
    })());
  }

  /* -- (3) resolution ------------------------------------------------------ */

  {
    const names = indexByName([NOTE, "2-products/context-lc/overview.md", "3-resources/unique-name.md"]);
    const resolve = (target, kind = "wiki") =>
      resolveLink({ kind, target }, NOTE, names);

    check(
      "the link from the bug report resolves to the note it names",
      resolve("../../2-products/context-lc/overview") === "2-products/context-lc/overview.md"
    );
    check("a rooted target resolves from the bucket root", resolve("2-products/context-lc/overview") === "2-products/context-lc/overview.md");
    check("an anchor does not change what a link resolves to", resolve("../../2-products/context-lc/overview#shape") === "2-products/context-lc/overview.md");
    check("`./` names this note's own folder", resolve("./sibling") === "1-projects/persistence/sibling.md");
    check("an inline target keeps its `.md`", resolve("../../2-products/context-lc/overview.md", "inline") === "2-products/context-lc/overview.md");
    check("a percent-encoded inline target is decoded first", resolve("../a%20b.md", "inline") === "1-projects/a b.md");

    check("an external URL is not ours", resolve("https://context.lc/x") === null);
    check("a protocol-relative URL is not ours", resolve("//evil.example/x") === null);
    check("a mail link is not ours", resolve("mailto:someone@example.com") === null);
    check("a same-note anchor is not a move's business", resolve("#heading") === null);
    check("an empty target resolves to nothing", resolve("") === null);

    check(
      "an attachment keeps its own extension rather than gaining `.md`",
      resolve("../../assets/diagram.png") === "1-projects/assets/diagram.png" ||
        resolve("./assets/diagram.png") === "1-projects/persistence/assets/diagram.png"
    );

    check(
      "a target that walks above the root resolves to nothing, and is not clamped",
      resolve("../../../../etc/passwd") === null
    );
    check("normalizeSegments refuses to escape rather than clamping", normalizeSegments(["..", "a"]) === null);

    check("a bare name with exactly one note is resolved", resolve("unique-name") === "3-resources/unique-name.md");
    const name = (target, from, paths) => resolveLink({ kind: "wiki", target }, from, indexByName(paths));
    check("a bare name two notes equally far away answer to is left alone", name("overview", NOTE, ["3-resources/overview.md", "2-products/x/overview.md"]) === null);
    const lyrics = ["1-projects/nnenna/task-lyrics.md", "1-projects/mari/task-lyrics.md"]; // the owner's [[task-lyrics]], 2026-10-20
    check("a bare name several notes carry resolves to the nearest, and to nothing on a tie", name("task-lyrics", "1-projects/nnenna/overview.md", lyrics) === lyrics[0] && name("task-lyrics", "1-projects/index.md", lyrics) === null);
    check("a move still rewrites a bare name only when one note carries it", rewriteLinks("[[task-lyrics]]", { fromPath: "1-projects/nnenna/overview.md", toPath: "1-projects/nnenna/overview.md", renames: new Map([[lyrics[0], "1-projects/nnenna/b.md"]]), byName: indexByName(lyrics) }) === null);
    check("a bare name nothing answers to is left alone", resolve("nothing-here") === null);

    // Loose bare names (2026-10-11, `[[Eve]]` vs `eve.md`): case and spacing set aside, uniqueness not.
    const people = indexByName(["2-areas/people/eve.md", "1-projects/love-thy-neighbor.md", "a/Eve.md"]);
    const loose = (target) => resolveLink({ kind: "wiki", target }, NOTE, people);
    check("an exact basename still wins over a loose one", loose("Eve") === "a/Eve.md");
    check("a loose name two notes answer to is left alone", loose("EVE") === null);
    const onePerson = indexByName(["2-areas/people/eve.md", "1-projects/love-thy-neighbor.md"]);
    const loosely = (target) => resolveLink({ kind: "wiki", target }, NOTE, onePerson);
    check("a name differing only in case resolves to its one note", loosely("Eve") === "2-areas/people/eve.md");
    check("spaces stand for the hyphens a file name uses", loosely("Love Thy Neighbor") === "1-projects/love-thy-neighbor.md");
    check(
      "a loose name with an alias and an anchor still resolves",
      parseLinks("[[Eve#notes|her]]").map((link) => resolveLink(link, NOTE, onePerson))[0] === "2-areas/people/eve.md"
    );
    check("the referrer moving leaves a loose name spelt as written", rewrite("ask [[Eve]]", { to: "4-archive/overview.md", names: ["2-areas/people/eve.md"] }) === null);
    check(
      "renaming the note a loose name found rewrites the link to the new name",
      rewrite("ask [[Eve]]", {
        renames: new Map([["2-areas/people/eve.md", "2-areas/people/eve-adams.md"]]),
        names: ["2-areas/people/eve.md"],
      })?.text === "ask [[eve-adams]]"
    );
  }

  /* -- (4) style is preserved --------------------------------------------- */

  {
    const at = "1-projects/persistence/overview.md";
    const target = "2-products/context-lc/overview.md";
    check(
      "a relative wikilink stays relative and drops `.md`",
      expressLink({ kind: "wiki", target: "../../2-products/x/overview" }, at, target) ===
        "../../2-products/context-lc/overview"
    );
    check(
      "a rooted wikilink stays rooted",
      expressLink({ kind: "wiki", target: "2-products/x/overview" }, at, target) ===
        "2-products/context-lc/overview"
    );
    check(
      "a bare wikilink stays bare",
      expressLink({ kind: "wiki", target: "overview" }, at, target) === "overview"
    );
    check(
      "an inline link keeps its `.md`",
      expressLink({ kind: "inline", target: "../../2-products/x/overview.md" }, at, target) ===
        "../../2-products/context-lc/overview.md"
    );
    check(
      "an anchor survives the rewrite",
      expressLink({ kind: "wiki", target: "../../2-products/x/overview#shape" }, at, target) ===
        "../../2-products/context-lc/overview#shape"
    );
    check(
      "a sibling gets `./` so it does not read as a bare name on the way back",
      expressLink({ kind: "wiki", target: "../sibling" }, at, "1-projects/persistence/sibling.md") ===
        "./sibling"
    );
    const inline = (target, to) => expressLink({ kind: "inline", target }, at, `1-projects/persistence/${to}`);
    check("a note in a folder beside it gets `./` so it does not read as a path from the root", inline("../b.md", "sub/b.md") === "./sub/b.md");
    check("a space in an inline target is encoded rather than ending the link", inline("./a.md", "a b.md") === "./a%20b.md");
    check("relativePath climbs out of a folder", relativePath("1-projects/a", "2-areas/b.md") === "../../2-areas/b.md");
    check("relativePath from the root is the path", relativePath("", "a/b.md") === "a/b.md");
    check("dirOf a root note is the root", dirOf("a.md") === "");
    check("styleOf tells the three apart", styleOf("./a") === "relative" && styleOf("a/b") === "rooted" && styleOf("a") === "bare");
  }

  /* -- (5) the rewrite itself --------------------------------------------- */

  {
    const moved = new Map([["2-products/context-lc/overview.md", "2-products/contextlc/readme.md"]]);
    const names = [NOTE, "2-products/context-lc/overview.md"];

    const both = rewrite(
      "see [[../../2-products/context-lc/overview]] and [x](../../2-products/context-lc/overview.md)",
      { renames: moved, names }
    );
    check(
      "a renamed note is followed by both link forms, and the count is the count",
      both?.text ===
        "see [[../../2-products/contextlc/readme]] and [x](../../2-products/contextlc/readme.md)" &&
        both.changed === 2
    );

    check(
      "an alias, an embed and an anchor survive being followed",
      rewrite("![[../../2-products/context-lc/overview|the app]] [[../../2-products/context-lc/overview#shape]]", {
        renames: moved,
        names,
      })?.text === "![[../../2-products/contextlc/readme|the app]] [[../../2-products/contextlc/readme#shape]]"
    );

    check(
      "nothing to do answers null rather than rewriting the file to itself",
      rewrite("see [[../../2-products/context-lc/overview]]", { names }) === null
    );
    check("a note with no links answers null", rewrite("plain text", { renames: moved, names }) === null);
    check(
      "a link inside a code fence is not followed",
      rewrite("```\n[[../../2-products/context-lc/overview]]\n```", { renames: moved, names }) === null
    );

    /*
      (3) in the file header, and the reason this module recomputes rather than
      substitutes. The referrer moved two levels deeper; nothing it points at
      moved at all, and every relative link it holds is now wrong by two `../`.
    */
    const carried = rewriteLinks("see [[../2-areas/practice]] and [[./sibling]]", {
      fromPath: "1-projects/a/note.md",
      toPath: "4-archive/2026/1-projects/a/note.md",
      renames: new Map([["1-projects/a/note.md", "4-archive/2026/1-projects/a/note.md"]]),
      byName: indexByName(["1-projects/2-areas/practice.md", "1-projects/a/sibling.md"]),
    });
    check(
      "a note carried by a folder move has its own relative links recomputed",
      carried?.text ===
        "see [[../../../../1-projects/2-areas/practice]] and [[../../../../1-projects/a/sibling]]"
    );

    const contactPath = "0-inbox/contacts/imessage/alex.md";
    const archivedThread = "4-archive/2-areas/communications/sources/person.md";
    const followedEarlierMove = rewriteLinks("[thread](../sources/person.md)", {
      fromPath: "2-areas/communications/contacts/alex.md",
      toPath: contactPath,
      renames: new Map(),
      byName: indexByName([]),
      forwardTarget: (path) => path === "2-areas/communications/sources/person.md" ? archivedThread : path,
    });
    check("a moved note follows an earlier move while keeping its link relative",
      followedEarlierMove !== null &&
        resolveLink(parseLinks(followedEarlierMove.text)[0], contactPath, indexByName([])) === archivedThread);

    check(
      "a rooted link in a note that moved is left byte-identical",
      rewriteLinks("see [[2-areas/practice]]", {
        fromPath: "1-projects/a/note.md",
        toPath: "4-archive/note.md",
        renames: new Map([["1-projects/a/note.md", "4-archive/note.md"]]),
        byName: indexByName(["2-areas/practice.md"]),
      }) === null
    );

    check(
      "a move rewrites a bare link only when one note answers to the name",
      rewrite("[[overview]]", { renames: moved, names: ["2-products/context-lc/overview.md"] })?.text ===
        "[[readme]]" &&
        rewrite("[[overview]]", { renames: moved, names: [...names] }) === null
    );

    check(
      "an external link is never touched, whatever moved",
      rewrite("[docs](https://context.lc/2-products/context-lc/overview.md)", {
        renames: moved,
        names,
      }) === null
    );
  }

  /* ------------------------------- wired -------------------------------- */

  await runWiredChecks(check);
}

/* --------------------------------- wired --------------------------------- */

/**
 * The four tools, against a real worker over an in-memory bucket.
 *
 * Its own control plane and its own bucket: `test.mjs`'s fixture is a privacy
 * fixture with two hundred checks resting on its exact contents, and seeding
 * link bodies into it would make one suite's failure look like the other's.
 */
async function runWiredChecks(check) {
  const objects = new Map();
  let etagCounter = 0;
  const encoder = new TextEncoder();
  const bucket = {
    beforePut: null,
    async get(key) {
      if (!objects.has(key)) return null;
      const { bytes, etag } = objects.get(key);
      return {
        etag,
        text: async () => new TextDecoder().decode(bytes),
        arrayBuffer: async () => bytes.slice().buffer,
      };
    },
    async put(key, value, options = {}) {
      if (bucket.beforePut) {
        const hook = bucket.beforePut;
        if (hook.key === key) {
          bucket.beforePut = null;
          await hook.run();
        }
      }
      const current = objects.get(key);
      if (options?.onlyIf?.etagMatches && current?.etag !== options.onlyIf.etagMatches) return null;
      if (options?.onlyIf?.etagDoesNotMatch === "*" && current) return null;
      const bytes =
        typeof value === "string"
          ? encoder.encode(value)
          : value instanceof Uint8Array
            ? new Uint8Array(value)
            : new Uint8Array(value);
      const etag = `e${++etagCounter}`;
      objects.set(key, { bytes, etag });
      return { etag };
    },
    async delete(key) {
      objects.delete(key);
    },
    /*
      Flat, and deliberately: this is `test.mjs`'s stub, which is the one the
      whole gateway is proven against. A first draft of this file grew a
      `delimitedPrefixes` half that looked more like R2 and was wrong in the one
      way that matters — `listAllNoteKeys` came back holding only `index.md`,
      every move reported nothing to rewrite, and thirteen checks failed
      pointing at the feature rather than at the fixture.
    */
    async list({ prefix } = {}) {
      const listed = [...objects.keys()]
        .filter((key) => !prefix || key.startsWith(prefix))
        .sort()
        .map((key) => ({
          key,
          size: objects.get(key).bytes.length,
          uploaded: new Date(),
          etag: objects.get(key).etag,
        }));
      return { objects: listed, truncated: false };
    },
  };

  const store = new R2Store(bucket);
  const controlPlane = createControlPlaneStub();
  /*
    Restored at the end of this function. The stub answers for the same origin
    the shared fixture's does, so leaving it installed would make every later
    call in `test.mjs` resolve against a plane that has never heard of its
    tokens — a suite that passes and takes the next one down with it.
  */
  const restore = controlPlane.install();
  controlPlane.addWorkspace("ws_links", "links", {
    provider: "r2-binding",
    bindingName: "CONTEXT_BUCKET",
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
    status: "active",
  });
  const OWNER = "cat_test_links_owner_0000000000000000";
  const TEAM = "cat_test_links_team_00000000000000000";
  await controlPlane.addGrant({
    accessToken: OWNER,
    workspaceId: "ws_links",
    role: "owner",
    scopes: ["context:read", "context:write", "context:private"],
    clientId: "mcp_client_links_owner",
    userId: "user_links_owner",
  });
  await controlPlane.addGrant({
    accessToken: TEAM,
    workspaceId: "ws_links",
    // `editor`, not `member`: write access to somebody else's context is never
    // implied by read, and a `member` grant is refused the move before it can
    // reach the rewrite this check is about.
    role: "editor",
    scopes: ["context:read", "context:write"],
    clientId: "mcp_client_links_team",
    userId: "user_links_team",
  });

  const env = {
    CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace,
    GATEWAY_SECRET,
    NATIVE_BINDINGS: "CONTEXT_BUCKET",
    CONTEXT_BUCKET: bucket,
  };
  controlPlane.serveTree("ws_links", withLogicalDelete(store)); // live notes only: a delete leaves a marker, which the control plane never holds

  let id = 0;
  async function call(token, name, args = {}) {
    const res = await worker.fetch(
      new Request("https://x/mcp", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: ++id,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      }),
      env,
      { waitUntil() {} }
    );
    return (await res.json()).result;
  }
  const read = (key) => {
    const entry = objects.get(key);
    return entry ? new TextDecoder().decode(entry.bytes) : undefined;
  };

  await store.put(
    "privacy.md",
    "---\nrole: privacy-manifest\nversion: 1\n---\n\n<!-- BEGIN BRAIN PRIVACY RULES -->\n\n" +
      "```yaml\ndefault_visibility: private\n\nfolder_defaults:\n  index.md: team\n  1-projects: team\n" +
      "  2-areas: team\n  2-areas/private: private\n  4-archive: team\n\nnote_overrides:\n```\n\n" +
      "<!-- END BRAIN PRIVACY RULES -->\n"
  );
  await store.put("index.md", "# manifest");
  await store.put("1-projects/alpha/overview.md", "# alpha\n\nsee [[../beta/notes]] and [[../../2-areas/practice]]\n");
  await store.put("1-projects/beta/notes.md", "# beta\n\npoints at [[../alpha/overview]] and [x](../alpha/overview.md)\n");
  await store.put("2-areas/practice.md", "# practice\n\nrooted link to [[1-projects/alpha/overview]]\n");
  await store.put("2-areas/private/secret.md", "# secret\n\nprivate note pointing at [[../../1-projects/alpha/overview]]\n");

  /* -- move_note: everything pointing at it follows ------------------------ */

  const moved = await call(OWNER, "move_note", {
    source: "1-projects/alpha/overview.md",
    destination: "1-projects/alpha/summary.md",
  });
  const movedText = moved?.content?.[0]?.text ?? "";
  check(
    "move_note reports how many references it rewrote",
    !moved?.isError && /references: 4 links updated in 3 notes/.test(movedText)
  );
  check(
    "a relative wikilink and a relative inline link both follow the rename",
    read("1-projects/beta/notes.md") ===
      "# beta\n\npoints at [[../alpha/summary]] and [x](../alpha/summary.md)\n"
  );
  check(
    "a rooted link follows the rename and stays rooted",
    read("2-areas/practice.md") === "# practice\n\nrooted link to [[1-projects/alpha/summary]]\n"
  );
  check(
    "an owner's move reaches the private note too",
    read("2-areas/private/secret.md") ===
      "# secret\n\nprivate note pointing at [[../../1-projects/alpha/summary]]\n"
  );
  check(
    "the note that moved keeps its own links working",
    read("1-projects/alpha/summary.md") ===
      "# alpha\n\nsee [[../beta/notes]] and [[../../2-areas/practice]]\n"
  );
  check(
    "and the rewrite leaves no snapshot behind it",
    // Version history is the customer's object versioning now — see
    // `docs/decisions/storage-and-credentials.md`. This write path landed the
    // same week the snapshots were removed from every other one, and a
    // `.history/` entry here would put the write amplification back for one
    // tool.
    ![...objects.keys()].some((key) => key.startsWith(".history/"))
  );

  /* -- a generated rewrite keeps a human edit that races its commit -------- */

  await store.put("1-projects/race-target.md", "# target\n");
  await store.put("2-areas/race-ref.md", "# ref\n\n[[1-projects/race-target]]\n");
  const raceBase = await readDocument(store, "2-areas/race-ref.md");
  bucket.beforePut = {
    key: `.context/collaboration/v1/documents/${raceBase.documentId}.json`,
    async run() {
      await replaceText(store, "2-areas/race-ref.md", {
        documentId: raceBase.documentId,
        expectedEtag: raceBase.etag,
        text: `${raceBase.text}\nA human inserted this while the move was rewriting links.\n`,
      });
    },
  };
  const racedMove = await call(OWNER, "move_note", {
    source: "1-projects/race-target.md",
    destination: "1-projects/race-target-renamed.md",
  });
  check(
    "a generated link rewrite merges a human edit that lands after its read",
    !racedMove?.isError &&
      read("2-areas/race-ref.md")?.includes("[[1-projects/race-target-renamed]]") &&
      read("2-areas/race-ref.md")?.includes("A human inserted this"),
  );

  /* -- move_folder: the notes inside it get their own links recomputed ----- */

  const folder = await call(OWNER, "move_folder", {
    source: "1-projects/alpha",
    destination: "4-archive/alpha",
  });
  check("move_folder reports its rewrite too", !folder?.isError && /references: \d+ links updated in \d+ notes/.test(folder?.content?.[0]?.text ?? ""));
  check(
    "a note carried by the folder move has its own relative links recomputed",
    read("4-archive/alpha/summary.md") ===
      "# alpha\n\nsee [[../../1-projects/beta/notes]] and [[../../2-areas/practice]]\n"
  );
  check(
    "and the notes pointing into the folder follow it",
    read("1-projects/beta/notes.md") ===
      "# beta\n\npoints at [[../../4-archive/alpha/summary]] and [x](../../4-archive/alpha/summary.md)\n"
  );

  /* -- privacy: a team caller's rewrite stops at what it can see ----------- */

  await store.put("2-areas/private/secret.md", "# secret\n\n[[../../1-projects/beta/notes]]\n");
  const teamMove = await call(TEAM, "move_note", {
    source: "1-projects/beta/notes.md",
    destination: "1-projects/beta/log.md",
  });
  check("a team caller may still move a team note", !teamMove?.isError);
  check(
    "and a private note it cannot see is not rewritten by it",
    read("2-areas/private/secret.md") === "# secret\n\n[[../../1-projects/beta/notes]]\n"
  );
  check(
    "nor is it counted in what the caller is told",
    /references: 1 link updated in 1 note/.test(teamMove?.content?.[0]?.text ?? "")
  );

  /* -- archive_note ------------------------------------------------------- */

  await store.put("1-projects/gamma/keep.md", "# keep\n\n[[../beta/log]]\n");
  const archived = await call(OWNER, "archive_note", { path: "1-projects/beta/log.md" });
  check(
    "archive_note rewrites the links into what it retired",
    !archived?.isError && /references: \d+ links? updated in \d+ notes?/.test(archived?.content?.[0]?.text ?? "")
  );
  check(
    "and the link now names where the note actually went",
    // Archive keeps the workspace's shape (`archiveMirror.cjs`): the note sits at its own path inside it.
    read("1-projects/gamma/keep.md") === "# keep\n\n[[../../4-archive/1-projects/beta/log]]\n"
  );

  /* -- forwarding: the references a rewrite cannot reach ------------------- */

  /*
    Everything above is a link *inside* the bucket, which is rewritten in place.
    This is the other half: somebody holding a path we cannot rewrite — a share
    link already sent, a deep link in a chat log, a path an agent wrote down.
    The ledger in `forwarding.js` is what lets that address still arrive.

    `1-projects/alpha/overview.md` is the strongest case available here: it was
    renamed to `summary.md` and then carried into `4-archive/alpha` by a folder
    move, so a correct answer requires the chain, and the folder half of it was
    recorded as one entry rather than one per file.
  */
  {
    const stale = await call(OWNER, "read_note", { path: "1-projects/alpha/overview.md" });
    check(
      "a path renamed and then carried by a folder move still arrives",
      succeeded(stale) &&
        stale.content[0].text.includes("path: 4-archive/alpha/summary.md") &&
        stale.content[0].text.includes("moved_from: 1-projects/alpha/overview.md")
    );
  }
  check(
    "a folder move left one forwarding entry, not one per note it carried",
    // Held by the control plane since 2026-10-14, which writes the file behind it.
    controlPlane.ledgerOf("ws_links").filter((entry) => entry.kind === "folder").length === 1
  );

  /*
    THE LEDGER IS PLUMBING, AND PLUMBING IS NOT READABLE AS A NOTE.

    It holds paths, and some of those paths are private ones — where a private
    note went is exactly the kind of fact a team caller must not be able to
    read. `.context/` is already excluded from every listing and every note
    read; this asserts it for the one file this change adds, because a guard
    nobody has checked is not a guard.
  */
  check(
    "the forwarding ledger cannot be read as a note, by an owner or anyone else",
    (await call(OWNER, "read_note", { path: ".context/forwarding.json" })).isError &&
      (await call(TEAM, "read_note", { path: ".context/forwarding.json" })).isError
  );
  {
    const listed = await call(OWNER, "list_notes", { prefix: "" });
    check(
      "and it is not listed",
      !(listed?.content?.[0]?.text ?? "").includes("forwarding.json")
    );
  }

  /*
    AND FORWARDING NEVER WIDENS WHAT A CALLER CAN REACH.

    A note moved into a private folder is gone for a team caller — asking by the
    address they already had must not be a way around `privacy.md`. The owner's
    own read of the same stale address is forwarded, which is what proves the
    refusal is the privacy rule doing its job rather than the ledger having
    forgotten the move.
  */
  await call(OWNER, "move_note", {
    source: "1-projects/gamma/keep.md",
    destination: "2-areas/private/keep.md",
  });
  check(
    "a team caller is not forwarded into a private folder",
    (await call(TEAM, "read_note", { path: "1-projects/gamma/keep.md" })).isError
  );
  check(
    "while the owner's read of the same stale path arrives",
    succeeded(await call(OWNER, "read_note", { path: "1-projects/gamma/keep.md" }))
  );

  /* -- a note moved to the top level, beside another of its name ----------- */

  await store.put("2-areas/private/plan.md", "# another plan\n");
  await store.put("2-areas/private/box/plan.md", "# the plan\n");
  await store.put("2-areas/private/log.md", "[[2-areas/private/box/plan]] and [it](2-areas/private/box/plan.md)\n");
  const surfaced = await call(OWNER, "move_note", { source: "2-areas/private/box/plan.md", destination: "plan.md" });
  check(
    "a link to a note moved to the top level says where it is, when a nearer note has its name",
    !surfaced?.isError && read("2-areas/private/log.md") === "[[/plan]] and [it](../../plan.md)\n"
  );

  restore();
}
