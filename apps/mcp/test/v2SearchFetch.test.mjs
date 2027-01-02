/**
 * `search` and `fetch` in the v2 shape: every id row of the table, the ChatGPT
 * branch, and the refusals. `translate.js` (the caller) carries `context` and
 * `mailbox`; these functions must never put them in a result.
 *
 * The unit half is pure. The end-to-end half runs through `callToolForSession`'s
 * real entry point (`worker.fetch`) against a bucket stub, so the translated
 * call meets the same authority gates a v1 call does.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits to `src/tools/v2/searchFetch.js` and reverted.
 * Counts are the checks that failed.
 *
 * 1. **The `.md` precedence reversed (read_note first)** — the meeting, day,
 *    contact, image and lists rows fail.
 * 2. **The message anchor not split** — the anchor row fails: `read_note` gets
 *    `1-projects/a.md#abc` and the note is not found.
 * 3. **The ChatGPT branch removed** — the no-args rows fail.
 * 4. **`context` allowed inside args and passed through** — the addressing row fails.
 * 5. **ChatGPT's no-args shortcut taken before the routed ids** — the
 *    `email:` and keyword rows for ChatGPT, and the end-to-end `email:` row, fail.
 * 6. **The history-file row removed** (2026-11-03) — the history rows fail:
 *    `tex/history.ledger.json` is listed as a folder and answers "no visible
 *    notes", which is what every agent got before this row existed.
 */

import { strict as assert } from "node:assert";
import { after, before, describe, it } from "node:test";
import { translateFetch, translateSearch } from "../src/tools/v2/searchFetch.js";
import worker from "../src/index.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { notesOnObjects } from "./objectHomes.mjs";

const GPT = { client: "chatgpt" };
const OPENAI = { client: "openai-mcp" };
const CLAUDE = { client: "claude-code" };

describe("translateSearch", () => {
  it("sends a plain search to search_notes with its query", () => {
    assert.deepEqual(translateSearch({ query: "garden" }, CLAUDE), {
      name: "search_notes",
      arguments: { query: "garden" },
      action: "notes",
    });
  });

  it("passes prefix through, and omits it when absent", () => {
    assert.deepEqual(translateSearch({ query: "q", args: { prefix: "1-projects" } }, CLAUDE).arguments, {
      query: "q",
      prefix: "1-projects",
    });
    assert.deepEqual(translateSearch({ query: "q", args: {} }, CLAUDE).arguments, { query: "q" });
    assert.deepEqual(translateSearch({ query: "q", args: { prefix: undefined } }, CLAUDE).arguments, { query: "q" });
  });

  it("refuses any other key in args, naming the one search takes", () => {
    const out = translateSearch({ query: "q", args: { prefix: "a", limit: 3 } }, CLAUDE);
    assert.equal(out.error, "search takes args: prefix, from, to. Call it again with only those; orient lists what each id takes.");
    assert.equal(out.arguments, undefined);
  });

  it("refuses a non-object args", () => {
    assert.match(translateSearch({ query: "q", args: "prefix" }, CLAUDE).error, /args has to be an object/);
    assert.match(translateSearch({ query: "q", args: ["x"] }, CLAUDE).error, /args has to be an object/);
  });

  it("refuses context or mailbox written inside args, and never returns them", () => {
    assert.match(translateSearch({ query: "q", args: { context: "@supa" } }, CLAUDE).error, /context goes beside args/);
    assert.match(translateSearch({ query: "q", args: { mailbox: "x" } }, CLAUDE).error, /mailbox goes beside args/);
    const plain = translateSearch({ query: "q", context: "@supa", mailbox: "m" }, CLAUDE);
    assert.equal("context" in plain.arguments, false);
    assert.equal("mailbox" in plain.arguments, false);
  });

  it("keeps the deep-research search for ChatGPT when args are not given", () => {
    for (const app of [GPT, OPENAI, { client: "ChatGPT-Desktop" }]) {
      assert.deepEqual(translateSearch({ query: "garden" }, app), {
        name: "search",
        arguments: { query: "garden" },
        action: "notes",
      });
    }
  });

  it("translates ChatGPT's search to search_notes when args are given", () => {
    assert.deepEqual(translateSearch({ query: "q", args: { prefix: "2-areas" } }, GPT).name, "search_notes");
    assert.deepEqual(translateSearch({ query: "q", args: {} }, GPT).name, "search_notes");
  });

  it("treats a client that is not ChatGPT as everybody else", () => {
    assert.equal(translateSearch({ query: "q" }, { client: null }).name, "search_notes");
    assert.equal(translateSearch({ query: "q" }, {}).name, "search_notes");
    assert.equal(translateSearch({ query: "q" }).name, "search_notes");
  });
});

describe("translateFetch: keyword ids", () => {
  const cases = [
    ["meetings:", {}, "list_meetings", {}],
    ["meetings:", { limit: 5 }, "list_meetings", { limit: 5 }],
    ["meetings:", { person: "Mara", query: "paint", from: "2026-12-01", to: "2026-12-31" }, "list_meetings", { person: "Mara", query: "paint", from: "2026-12-01", to: "2026-12-31" }],
    ["messages:", {}, "list_channel_days", {}],
    ["messages:", { channel: "email", account: "work-at-example-com", limit: 3 }, "list_channel_days", { channel: "email", account: "work-at-example-com", limit: 3 }],
    ["contacts:", { limit: 7 }, "list_contacts", { limit: 7 }],
    ["activity:", { limit: 9 }, "read_activity", { limit: 9 }],
    ["changes:", {}, "list_changes", {}],
    ["changes:", { limit: 4, reads: true }, "list_changes", { limit: 4, reads: true }],
    ["links:", {}, "list_links", {}],
    ["vault:", {}, "vault_list", {}],
    ["plugins:", {}, "list_plugins", {}],
    ["access:", {}, "scope_info", {}],
    ["access:", { path: "1-projects/x.md", workspaces: true }, "scope_info", { path: "1-projects/x.md", workspaces: true }],
    ["apps:", {}, "app_read", {}],
    ["apps:linear", {}, "app_read", { app: "linear" }],
    ["apps:linear", { tool: "list_issues", arguments: { limit: 5 } }, "app_read", { app: "linear", tool: "list_issues", arguments: { limit: 5 } }],
  ];
  for (const [id, args, name, expected] of cases) {
    it(`${id} with ${JSON.stringify(args)} is ${name}`, () => {
      const out = translateFetch({ id, args: Object.keys(args).length ? args : undefined }, CLAUDE);
      assert.equal(out.name, name);
      assert.deepEqual(out.arguments, expected);
      assert.equal(typeof out.action, "string");
    });
  }

  it("trims the keyword before matching it", () => {
    assert.equal(translateFetch({ id: "  meetings:  " }, CLAUDE).name, "list_meetings");
  });

  it("matches keywords case-sensitively", () => {
    // Not a keyword, no .md, no trailing slash: a folder named that way.
    assert.deepEqual(translateFetch({ id: "Meetings:" }, CLAUDE), {
      name: "list_notes",
      arguments: { prefix: "Meetings:" },
      action: "list",
    });
  });

  it("refuses an arg a keyword id does not take, naming what it takes", () => {
    assert.equal(
      translateFetch({ id: "links:", args: { limit: 2 } }, CLAUDE).error,
      'fetch "links:" takes no args. Call it again without args; orient lists what each id takes.',
    );
    assert.equal(
      translateFetch({ id: "meetings:", args: { reads: true } }, CLAUDE).error,
      'fetch "meetings:" takes args: limit, person, query, from, to. Call it again with only those; orient lists what each id takes.',
    );
    assert.match(translateFetch({ id: "vault:", args: { fetch: {} } }, CLAUDE).error, /takes no args/);
    assert.match(translateFetch({ id: "changes:", args: { path: "x" } }, CLAUDE).error, /takes args: limit, reads/);
  });

  it("never passes fetch through the vault id", () => {
    const out = translateFetch({ id: "vault:" }, CLAUDE);
    assert.equal(out.name, "vault_list");
    assert.equal("fetch" in out.arguments, false);
  });
});

describe("translateFetch: note paths", () => {
  it("reads a note by its path, with no args", () => {
    assert.deepEqual(translateFetch({ id: "1-projects/togather/status.md" }, CLAUDE), {
      name: "read_note",
      arguments: { path: "1-projects/togather/status.md" },
      action: "note",
    });
  });

  it("passes mail through, and omits it when absent", () => {
    assert.deepEqual(translateFetch({ id: "a.md", args: { mail: "all" } }, CLAUDE).arguments, { path: "a.md", mail: "all" });
    assert.deepEqual(translateFetch({ id: "a.md", args: { mail: true } }, CLAUDE).arguments, { path: "a.md", mail: true });
    assert.deepEqual(translateFetch({ id: "a.md", args: {} }, CLAUDE).arguments, { path: "a.md" });
  });

  it("reads an image out of a note", () => {
    assert.deepEqual(
      translateFetch({ id: "1-projects/a.md", args: { image: ".context/assets/images/h.png" } }, CLAUDE),
      { name: "read_image", arguments: { note: "1-projects/a.md", image: ".context/assets/images/h.png" }, action: "image" },
    );
  });

  it("lists a note's related notes when related is true, with its limit", () => {
    assert.deepEqual(translateFetch({ id: "1-projects/a.md", args: { related: true, limit: 5 } }, CLAUDE), {
      name: "related_notes",
      arguments: { path: "1-projects/a.md", limit: 5 },
      action: "related",
    });
    assert.match(translateFetch({ id: "1-projects/a.md", args: { related: true, depth: 2 } }, CLAUDE).error, /takes args: limit/);
  });

  it("evaluates a note's lists when lists is true", () => {
    assert.deepEqual(translateFetch({ id: "1-projects/a.md", args: { lists: true } }, CLAUDE), {
      name: "evaluate_lists",
      arguments: { path: "1-projects/a.md" },
      action: "lists",
    });
  });

  it("reads a meeting's transcript when transcript is given, even false", () => {
    assert.deepEqual(translateFetch({ id: "0-inbox/meetings/m.md", args: { transcript: true } }, CLAUDE), {
      name: "read_meeting",
      arguments: { path: "0-inbox/meetings/m.md", transcript: true },
      action: "meeting",
    });
    assert.deepEqual(translateFetch({ id: "0-inbox/meetings/m.md", args: { transcript: false } }, CLAUDE).arguments, {
      path: "0-inbox/meetings/m.md",
      transcript: false,
    });
  });

  it("reads a channel day's messages when messages is given", () => {
    assert.deepEqual(translateFetch({ id: "0-inbox/email/d.md", args: { messages: true } }, CLAUDE), {
      name: "read_channel_day",
      arguments: { path: "0-inbox/email/d.md", messages: true },
      action: "day",
    });
  });

  it("reads a contact's activity when activity is given", () => {
    assert.deepEqual(translateFetch({ id: "contacts/ada.md", args: { activity: true } }, CLAUDE), {
      name: "read_contact",
      arguments: { path: "contacts/ada.md", activity: true },
      action: "contact",
    });
  });

  it("treats a lists value other than true as an unknown key on a note, and lists: false as not given", () => {
    // false is a flag left off (a client that fills every field sends it, 2026-11-25), so the note is read.
    assert.deepEqual(translateFetch({ id: "a.md", args: { lists: false } }, CLAUDE).arguments, { path: "a.md" });
    assert.equal(
      translateFetch({ id: "a.md", args: { lists: "yes" } }, CLAUDE).error,
      'fetch "a.md" takes args: mail, outline, section, lines, full, versions, version; or, instead, one of: image: "<a picture\'s file name, as the note embeds it>" (one picture the note holds), related: true (with limit), lists: true, transcript, messages, activity. Call it again with only those; orient lists what each id takes.',
    );
  });

  it("refuses an arg a note does not take, naming what it takes", () => {
    assert.equal(
      translateFetch({ id: "a.md", args: { transcript: true, messages: true } }, CLAUDE).error,
      'fetch "a.md" takes args: transcript. Call it again with only those; orient lists what each id takes.',
    );
    assert.equal(
      translateFetch({ id: "a.md", args: { image: "x.png", mail: true } }, CLAUDE).error,
      'fetch "a.md" takes args: image. Call it again with only those; orient lists what each id takes.',
    );
    assert.equal(
      translateFetch({ id: "a.md", args: { limit: 3 } }, CLAUDE).error,
      'fetch "a.md" takes args: mail, outline, section, lines, full, versions, version; or, instead, one of: image: "<a picture\'s file name, as the note embeds it>" (one picture the note holds), related: true (with limit), lists: true, transcript, messages, activity. Call it again with only those; orient lists what each id takes.',
    );
  });

  // The Nov Babies job (2026-11-12) asked for { images: true }, was told a note takes only mail, and guessed again.
  // Sabotage: drop `others: NOTE_READS` from the read_note target and this fails.
  it("a refused note read names every way a note reads, a picture by its file name included", () => {
    const error = translateFetch({ id: "tex/groups/x/fun.page.md", args: { images: true } }, CLAUDE).error;
    assert.match(error, /takes args: mail, outline, section, lines, full, versions, version; or, instead, one of: image: "<a picture's file name/);
    for (const way of ["related: true", "lists: true", "transcript", "messages", "activity"]) assert.ok(error.includes(way), way);
  });

  // A search hit names one message; reading the whole day for it cost up to 67,000 tokens (`docs/decisions/gateway-protocol/section-reads.md`).
  it("reads just the message a message anchor names", () => {
    assert.deepEqual(translateFetch({ id: "0-inbox/email/d.md#msg-0123456789abcdef" }, CLAUDE), {
      name: "read_note",
      arguments: { path: "0-inbox/email/d.md", section: "msg-0123456789abcdef" },
      action: "note",
    });
  });

  it("still applies a message anchor's note args", () => {
    assert.deepEqual(translateFetch({ id: "0-inbox/email/d.md#msg-0123456789abcdef", args: { messages: true } }, CLAUDE).name, "read_channel_day");
  });

  it("keeps a # that is not a message anchor as an ordinary character", () => {
    assert.deepEqual(translateFetch({ id: "notes/c#sharp.md" }, CLAUDE).arguments, { path: "notes/c#sharp.md" });
  });

  it("passes an @name path through unchanged, for routing to address", () => {
    assert.deepEqual(translateFetch({ id: "@band/gigs/show.md" }, CLAUDE).arguments, { path: "@band/gigs/show.md" });
    assert.deepEqual(translateFetch({ id: "@band/gigs/" }, CLAUDE).arguments, { prefix: "@band/gigs" });
  });
});

describe("translateFetch: a chat's history file", () => {
  it("reads a person's history file as the note it is, not as a folder", () => {
    assert.deepEqual(translateFetch({ id: "tex/history.ledger.json" }, CLAUDE), {
      name: "read_note",
      arguments: { path: "tex/history.ledger.json" },
      action: "note",
    });
  });

  it("reads a group chat's history file in its home, and through @name", () => {
    assert.equal(translateFetch({ id: "tex/groups/kite-willow-rocket/history.ledger.json" }, CLAUDE).name, "read_note");
    assert.deepEqual(translateFetch({ id: "@supa/tex/groups/kite-willow-rocket/history.ledger.json" }, CLAUDE).arguments, {
      path: "@supa/tex/groups/kite-willow-rocket/history.ledger.json",
    });
  });

  it("reads the conversations file beside it the same way (Dev2, 2026-11-07)", () => {
    assert.deepEqual(translateFetch({ id: "tex/conversations.ledger.json" }, CLAUDE), {
      name: "read_note",
      arguments: { path: "tex/conversations.ledger.json" },
      action: "note",
    });
    assert.equal(translateFetch({ id: "tex/groups/kite-willow-rocket/conversations.ledger.json" }, CLAUDE).name, "read_note");
  });

  it("pages back through it and filters to one job", () => {
    assert.deepEqual(translateFetch({ id: "tex/history.ledger.json", args: { before: 120, job: "job-1" } }, CLAUDE).arguments, {
      path: "tex/history.ledger.json",
      before: 120,
      job: "job-1",
    });
  });

  it("takes the line reads a long note takes, so its more: line leads somewhere (Grok Bot, 2026-12-01)", () => {
    const GROUP = "tex/groups/kite-willow-rocket/history.ledger.json";
    assert.deepEqual(translateFetch({ id: GROUP, args: { lines: "663-24294" } }, CLAUDE), {
      name: "read_note",
      arguments: { path: GROUP, lines: "663-24294" },
      action: "note",
    });
    assert.deepEqual(translateFetch({ id: `@context-lc/${GROUP}`, args: { full: true } }, CLAUDE).arguments, { path: `@context-lc/${GROUP}`, full: true });
    assert.deepEqual(translateFetch({ id: GROUP, args: { outline: true } }, CLAUDE).arguments, { path: GROUP, outline: true });
    assert.match(translateFetch({ id: GROUP, args: { mail: true } }, CLAUDE).error, /takes args: before, job, lines, section, outline, full\./);
  });

  it("reads it for ChatGPT with no args too, rather than refusing a non-.md id", () => {
    assert.equal(translateFetch({ id: "tex/history.ledger.json" }, GPT).name, "read_note");
  });

  it("leaves any other .json name to the folder listing, as before", () => {
    assert.equal(translateFetch({ id: "tex/history.json" }, CLAUDE).name, "list_notes");
  });
});

describe("translateFetch: project ids", () => {
  // `fetch "SUPA-12"` reads that project (`projects/projectIds.js`, docs/decisions/app-and-console/project-ids.md).
  // Without this it fell through to a folder listing and answered "no visible notes" (Dev, 2026-12-07).
  it("reads a project id as a note, so read_note can find the project", () => {
    assert.deepEqual(translateFetch({ id: "SUPA-182" }, CLAUDE).name, "read_note");
    assert.deepEqual(translateFetch({ id: "SUPA-182" }, CLAUDE).arguments, { path: "SUPA-182" });
    assert.equal(translateFetch({ id: "OLD-NAME-7" }, CLAUDE).name, "read_note");
  });

  it("leaves a lower-case or foldered name to the folder listing, as before", () => {
    assert.equal(translateFetch({ id: "q4-2026" }, CLAUDE).name, "list_notes");
    assert.equal(translateFetch({ id: "projects/SUPA-3" }, CLAUDE).name, "list_notes");
    assert.equal(translateFetch({ id: "SUPA-3/" }, CLAUDE).name, "list_notes");
  });
});

describe("translateFetch: folders", () => {
  it("lists a folder named with a trailing slash, without the slash", () => {
    assert.deepEqual(translateFetch({ id: "1-projects/" }, CLAUDE), {
      name: "list_notes",
      arguments: { prefix: "1-projects" },
      action: "list",
    });
  });

  it("lists a folder named without a trailing slash", () => {
    assert.deepEqual(translateFetch({ id: "1-projects" }, CLAUDE).arguments, { prefix: "1-projects" });
  });

  it("lists everything for an empty id or a bare slash", () => {
    assert.deepEqual(translateFetch({ id: "" }, CLAUDE).arguments, {});
    assert.deepEqual(translateFetch({ id: "/" }, CLAUDE).arguments, {});
    assert.equal(translateFetch({ id: "/" }, CLAUDE).name, "list_notes");
  });

  it("accepts a folder query and refuses other args", () => {
    const query = { sort: { price: "asc" }, limit: 10 };
    assert.deepEqual(translateFetch({ id: "products/", args: { query } }, GPT).arguments, { prefix: "products", query });
    assert.equal(
      translateFetch({ id: "1-projects/", args: { mail: true } }, CLAUDE).error,
      'fetch "1-projects/" takes args: query. Call it again with only those; orient lists what each id takes.',
    );
  });
});

describe("translateFetch: ChatGPT", () => {
  it("keeps the deep-research fetch when args are not given", () => {
    for (const app of [GPT, OPENAI]) {
      assert.deepEqual(translateFetch({ id: "1-projects/a.md" }, app), {
        name: "fetch",
        arguments: { id: "1-projects/a.md" },
        action: "note",
      });
    }
  });

  it("passes a ChatGPT fetch id for an anchored result to the deep-research fetch unchanged", () => {
    assert.equal(translateFetch({ id: "0-inbox/email/d.md#msg-0123456789abcdef" }, GPT).name, "fetch");
  });

  it("translates ChatGPT's fetch to the keyword and note targets when args are given", () => {
    assert.equal(translateFetch({ id: "meetings:", args: { limit: 2 } }, GPT).name, "list_meetings");
    assert.equal(translateFetch({ id: "a.md", args: { mail: "new" } }, GPT).name, "read_note");
    assert.deepEqual(translateFetch({ id: "1-projects/", args: {} }, GPT).arguments, { prefix: "1-projects" });
  });

  // 2026-10-28: ChatGPT fetched the `email:` id its own search returned, with
  // no args, and was told "invalid id": the deep-research fetch reads notes only.
  it("routes an id the table names itself when ChatGPT gives no args", () => {
    const id = "email:person@example.com/18c0ffee0000beef";
    for (const app of [GPT, OPENAI]) {
      assert.deepEqual(translateFetch({ id }, app), translateFetch({ id }, CLAUDE));
      assert.equal(translateFetch({ id }, app).name, "read_email");
      assert.equal(translateFetch({ id: "meetings:" }, app).name, "list_meetings");
      assert.equal(translateFetch({ id: "texts:" }, app).name, "list_texts");
      assert.equal(translateFetch({ id: "texts:chat_1" }, app).name, "read_texts");
      assert.equal(translateFetch({ id: "apps:linear" }, app).name, "app_read");
    }
  });

  it("keeps the deep-research fetch, and its refusal, for anything else without args", () => {
    for (const id of ["1-projects/a.md", "0-inbox/email/d.md#msg-0123456789abcdef", "1-projects/", "no-such-thing", "email"]) {
      assert.equal(translateFetch({ id }, GPT).name, "fetch", id);
    }
  });

  it("does not treat a non-ChatGPT client as ChatGPT", () => {
    assert.equal(translateFetch({ id: "a.md" }, CLAUDE).name, "read_note");
  });
});

describe("translateFetch: refusals and shapes", () => {
  it("needs a string id", () => {
    assert.match(translateFetch({}, CLAUDE).error, /fetch needs an id/);
    assert.match(translateFetch({ id: 3 }, CLAUDE).error, /fetch needs an id/);
    assert.match(translateFetch({ id: 3 }, GPT).error, /fetch needs an id/);
  });

  it("refuses a non-object args", () => {
    assert.match(translateFetch({ id: "a.md", args: "mail" }, CLAUDE).error, /args has to be an object/);
  });

  it("refuses context or mailbox written inside args", () => {
    assert.match(translateFetch({ id: "a.md", args: { context: "@supa" } }, CLAUDE).error, /context goes beside args/);
  });

  it("never echoes more than 40 characters of the id in a refusal", () => {
    const long = `links:${"x".repeat(200)}`;
    const out = translateFetch({ id: long, args: { limit: 1 } }, CLAUDE);
    assert.match(out.error, /takes args: query/);
    const shown = /fetch "([^"]*)"/.exec(out.error)[1];
    assert.equal(shown.length, 41);
    assert.ok(shown.endsWith("…"));
    assert.equal(out.error.includes("x".repeat(100)), false);
  });

  it("returns no context or mailbox in any result", () => {
    const results = [
      translateFetch({ id: "a.md", context: "@supa", mailbox: "m" }, CLAUDE),
      translateFetch({ id: "meetings:", context: "@supa" }, CLAUDE),
      translateFetch({ id: "1-projects/", mailbox: "m" }, CLAUDE),
      translateFetch({ id: "a.md", context: "@supa" }, GPT),
    ];
    for (const out of results) {
      assert.equal("context" in out.arguments ?? {}, false);
      assert.equal("mailbox" in out.arguments ?? {}, false);
      assert.equal("context" in out, false);
    }
  });
});

/* ------------------------------ end to end ------------------------------ */

const OWNER_TOKEN = `cat_v2sf_owner_${"0".repeat(18)}`;
const TEAM_TOKEN = `cat_v2sf_team_${"0".repeat(19)}`;
const GPT_TOKEN = `cat_v2sf_gpt_${"0".repeat(20)}`;

const MANIFEST =
  "---\nrole: privacy-manifest\nversion: 1\n---\n\n" +
  "<!-- BEGIN BRAIN PRIVACY RULES -->\n\n```yaml\ndefault_visibility: private\n\n" +
  "folder_defaults:\n  index.md: team\n  1-projects: team\n```\n\n" +
  "<!-- END BRAIN PRIVACY RULES -->\n";

const PLAN = "1-projects/plan.md";
const SECRET = "2-areas/secret.md";
const PLAN_TEXT = "# Plan\n\nShip the search and fetch translation.\n";
const HISTORY = "tex/history.ledger.json";
const GROUP_HISTORY = "tex/groups/kite-willow-rocket/history.ledger.json";
/** A group chat's history view as long as the one Grok Bot read: thousands of entries, far past one fetch's first part. */
const GROUP_HISTORY_TEXT = `${JSON.stringify(
  {
    manifest: { schema: "tex-ledger", version: 1, chat: "group", count: 5000 },
    view: { shown: 5000, older: false },
    entries: Array.from({ length: 5000 }, (_, seq) => ({ v: 1, id: `e${seq}`, kind: "step", name: "timing", ms: seq % 97, seq })),
  },
  null,
  2,
)}\n`;

function createBucket() {
  const objects = new Map();
  let etags = 0;
  return {
    seed(key, body) {
      objects.set(key, { body, etag: `e${++etags}`, uploaded: new Date() });
    },
    async get(key) {
      const stored = objects.get(key);
      if (!stored) return null;
      return {
        etag: stored.etag,
        text: async () => stored.body,
        arrayBuffer: async () => new TextEncoder().encode(stored.body).buffer,
      };
    },
    async put(key, value) {
      const body = typeof value === "string" ? value : new TextDecoder().decode(value);
      objects.set(key, { body, etag: `e${++etags}`, uploaded: new Date() });
      return { etag: `e${etags}` };
    },
    async delete(key) {
      objects.delete(key);
      return {};
    },
    async list({ prefix } = {}) {
      return {
        objects: [...objects.keys()]
          .filter((key) => !prefix || key.startsWith(prefix))
          .sort()
          .map((key) => ({
            key,
            size: objects.get(key).body.length,
            uploaded: objects.get(key).uploaded,
            etag: objects.get(key).etag,
          })),
        truncated: false,
      };
    },
  };
}

async function rpc(env, token, method, params) {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(
    new Request("https://mcp.context.test/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
    env,
    ctx,
  );
  const body = await response.json();
  await settle();
  return body;
}

async function call(env, token, name, args = {}) {
  const result = (await rpc(env, token, "tools/call", { name, arguments: args }))?.result;
  return { text: result?.content?.[0]?.text ?? "", isError: result?.isError === true };
}

describe("end to end through callToolForSession", { concurrency: false }, () => {
  let env;
  let restore;

  before(async () => {
    const bucket = createBucket();
    const controlPlane = createControlPlaneStub();
    restore = controlPlane.install();
    controlPlane.addWorkspace("ws_v2sf", "nora", {
      provider: "r2-binding",
      bindingName: "V2SF_BUCKET",
      capabilities: { conditionalWrite: true, conditionalCreate: true },
      status: "active",
    });
    await controlPlane.addGrant({
      accessToken: OWNER_TOKEN,
      workspaceId: "ws_v2sf",
      role: "owner",
      scopes: ["context:read", "context:write", "context:private"],
      clientId: "mcp_client_v2sf_owner",
      userId: "user_nora",
    });
    // Team tier: no private grant, so a `private` note is not theirs to see.
    await controlPlane.addGrant({
      accessToken: TEAM_TOKEN,
      workspaceId: "ws_v2sf",
      role: "owner",
      scopes: ["context:read", "context:write"],
      clientId: "mcp_client_v2sf_team",
      userId: "user_nora",
    });
    await controlPlane.addGrant({
      accessToken: GPT_TOKEN,
      workspaceId: "ws_v2sf",
      role: "owner",
      scopes: ["context:read", "context:write", "context:private"],
      clientId: "mcp_client_v2sf_gpt",
      clientName: "ChatGPT",
      userId: "user_nora",
    });
    env = {
      CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace,
      GATEWAY_SECRET,
      NATIVE_BINDINGS: "V2SF_BUCKET",
      V2SF_BUCKET: bucket,
    };
    controlPlane.serveTreesFrom(env);
    notesOnObjects(controlPlane, env);
    bucket.seed("privacy.md", MANIFEST);
    bucket.seed("index.md", "# Context\n");
    bucket.seed(PLAN, PLAN_TEXT);
    bucket.seed(SECRET, "# Secret\n\nPrivate to the owner.\n");
    bucket.seed(GROUP_HISTORY, GROUP_HISTORY_TEXT);
    // A chat's home is sealed from everyone its rows don't name, the owner included: this reader is one they name.
    controlPlane.holdRules("ws_v2sf", {
      etag: "rules-v2sf-1",
      accessVersion: 1,
      folders: [{ prefix: "1-projects", visibility: "team" }, { prefix: "index.md", visibility: "team" }, { prefix: "tex/groups", visibility: "private" }],
      notes: [],
    });
    bucket.seed(HISTORY, '{"manifest":{"chat":"texts"},"view":{"shown":1,"older":false},"entries":[{"id":"a1","kind":"text","text":"hi"}]}\n');
  });

  after(() => restore?.());

  it("fetch of a note returns its text and an etag", async () => {
    const out = await call(env, OWNER_TOKEN, "fetch", { id: PLAN });
    assert.equal(out.isError, false);
    assert.match(out.text, /Ship the search and fetch translation\./);
    assert.match(out.text, /etag/i);
  });

  it("fetch of the history file reads it, and a team-tier caller is told what a missing note is told", async () => {
    const owner = await call(env, OWNER_TOKEN, "fetch", { id: HISTORY });
    assert.equal(owner.isError, false);
    assert.match(owner.text, /"entries"/);
    assert.doesNotMatch(owner.text, /no visible notes/);
    const hidden = await call(env, TEAM_TOKEN, "fetch", { id: HISTORY });
    const absent = await call(env, TEAM_TOKEN, "fetch", { id: "tex/never.ledger.md" });
    assert.equal(hidden.isError, true);
    assert.equal(hidden.text, absent.text);
    assert.doesNotMatch(hidden.text, /entries/);
  });

  it("fetch pages through a long group chat history by the lines its more: line names, to the last one", async () => {
    const first = await call(env, OWNER_TOKEN, "fetch", { id: GROUP_HISTORY });
    assert.equal(first.isError, false, first.text.slice(0, 400));
    const more = /^more: lines: "(\d+)-(\d+)"/m.exec(first.text);
    assert.ok(more, first.text.slice(0, 400));
    assert.doesNotMatch(first.text, /"seq": 4999/);
    // Every line read on is answered, page after page, until the newest entry, which closes the file.
    let next = `${more[1]}-${more[2]}`;
    let last = "";
    for (let pages = 0; next !== null && pages < 50; pages += 1) {
      const page = await call(env, OWNER_TOKEN, "fetch", { id: GROUP_HISTORY, args: { lines: next } });
      assert.equal(page.isError, false, page.text.slice(0, 400));
      assert.doesNotMatch(page.text, /takes args/);
      last = page.text;
      const on = /^more: lines: "(\d+-\d+)"/m.exec(page.text);
      next = on ? on[1] : null;
    }
    assert.equal(next, null);
    assert.match(last, /"seq": 4999/);
  });

  it("fetch of the person's own history with lines says it pages by entries, not that it is a drawing", async () => {
    const out = await call(env, OWNER_TOKEN, "fetch", { id: HISTORY, args: { lines: "1-10" } });
    assert.doesNotMatch(out.text, /drawing/);
    assert.equal(out.isError, true);
    assert.match(out.text, /pages by entries/);
  });

  it("fetch of a folder with a trailing slash lists its notes", async () => {
    const out = await call(env, OWNER_TOKEN, "fetch", { id: "1-projects/" });
    assert.equal(out.isError, false);
    assert.match(out.text, /1-projects\/plan\.md/);
    assert.equal(out.text.includes(SECRET), false);
  });

  it("a team-tier caller fetching a private note gets the same answer as a missing note", async () => {
    const hidden = await call(env, TEAM_TOKEN, "fetch", { id: SECRET });
    const absent = await call(env, TEAM_TOKEN, "fetch", { id: "2-areas/never-written.md" });
    assert.equal(hidden.isError, absent.isError);
    assert.equal(hidden.text, absent.text);
    assert.equal(hidden.text.includes("Private to the owner"), false);
  });

  it("ChatGPT's fetch of an email: id with no args is read_email's answer, not an invalid id", async () => {
    const id = "email:person@example.com/18c0ffee0000beef";
    const viaFetch = await call(env, GPT_TOKEN, "fetch", { id });
    const direct = await call(env, GPT_TOKEN, "read_email", { id });
    assert.doesNotMatch(viaFetch.text, /invalid id/);
    assert.equal(viaFetch.text, direct.text);
    // A note and an unknown id still go to the deep-research fetch.
    assert.match((await call(env, GPT_TOKEN, "fetch", { id: PLAN })).text, /Ship the search and fetch translation\./);
    assert.match((await call(env, GPT_TOKEN, "fetch", { id: "no-such-thing" })).text, /invalid id/);
  });

  it("fetch of links: from a team-tier caller is refused as list_links is", async () => {
    const viaFetch = await call(env, TEAM_TOKEN, "fetch", { id: "links:" });
    const direct = await call(env, TEAM_TOKEN, "list_links", {});
    assert.equal(viaFetch.text, direct.text);
    assert.equal(viaFetch.isError, direct.isError);
  });
});
