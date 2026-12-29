// Gmail sync: the attachment manifest is written a month at a time.
//
// One manifest per mailbox grew to megabytes and was rewritten whole whenever
// a pass resolved one attachment: about 1.4 GB a day of the control plane's
// outbound bytes (2026-12-06, `docs/decisions/app-and-console/convex-cost.md`).
// A pass now writes only the month shard of the day it rendered, the original
// file is read and never rewritten by a pass, and every reader still sees the
// original and every shard together.

import {
  manifestPath,
  manifestShardPath,
  readManifest,
  sha256Hex,
  sweepExpiredAttachments,
  syncDayFromGmail,
} from "../../src/communications/gmailSync.js";
import { createFixtureGmail, createMemoryStore, fixtureMessage } from "./fixtures.mjs";
import { withServedTree } from "../servedTree.mjs";

const slug = "p-at-example-invalid";
const message = (id, attachmentId, filename) =>
  fixtureMessage({
    id,
    threadId: id,
    date: "2026-12-05T09:00:00.000Z",
    from: "a@example.invalid",
    to: "p@example.invalid",
    subject: `Mail ${id}`,
    text: "x",
    attachments: [{ filename, contentType: "application/pdf", size: 5, attachmentId }],
  });

async function textAt(store, key) {
  const object = await store.get(key);
  return object ? await object.text() : null;
}

export async function runGmailManifestShardChecks(check) {
  const store = withServedTree(createMemoryStore({ conditionalCreate: true }));
  const oldBytes = new TextEncoder().encode("older");
  const oldHash = await sha256Hex(oldBytes);
  const oldPath = `inbox/email/${slug}/attachments/2026/12/05/${oldHash}-old.pdf`;
  await store.put(oldPath, oldBytes);
  // A big original manifest, as a mailbox that has run for months has: one
  // entry already resolved for this day, and many from long ago.
  const original = { version: 1, resolved: { "m-old/ATT-OLD": { contentHash: oldHash, filename: "old.pdf" } }, files: {} };
  original.files[oldHash] = { path: oldPath, size: 5, writtenAt: "2026-12-05T00:00:00.000Z", expiresAt: null, expired: false };
  for (let i = 0; i < 2000; i += 1) original.resolved[`m${i}/A`] = { contentHash: `h${i}`, filename: "x.pdf" };
  const originalText = JSON.stringify(original);
  await store.put(manifestPath(slug), originalText);

  const writes = [];
  const put = store.put.bind(store);
  store.put = async (key, value, options) => {
    writes.push([key, typeof value === "string" ? value.length : value?.byteLength ?? 0]);
    return put(key, value, options);
  };

  const gmail = createFixtureGmail({
    messages: [message("m-old", "ATT-OLD", "old.pdf"), message("m-new", "ATT-NEW", "new.pdf")],
    attachmentContents: { "m-old/ATT-OLD": "older", "m-new/ATT-NEW": "newer" },
  });
  await syncDayFromGmail({
    store,
    fetchImpl: gmail.fetchImpl,
    accessToken: "tok",
    mailboxSlug: slug,
    address: "p@example.invalid",
    folders: ["inbox", "sent"],
    date: "2026-12-05",
    nonce: "n",
    remainingQuotaBytes: 1_000_000,
    attachmentMode: "store",
    attachmentRetentionDays: 90,
  });

  const shardKey = manifestShardPath(slug, "2026-12-05");
  check("a month shard sits beside the original manifest, dot-prefixed", shardKey === `inbox/email/${slug}/attachments/.manifest-2026-12.json`);
  check("A PASS NEVER REWRITES THE ORIGINAL MANIFEST", (await textAt(store, manifestPath(slug))) === originalText && !writes.some(([key]) => key === manifestPath(slug)));
  const shard = JSON.parse((await textAt(store, shardKey)) ?? "{}");
  check(
    "...it writes the day's month shard, holding only what the original does not",
    Object.keys(shard.resolved ?? {}).join() === "m-new/ATT-NEW" && Object.keys(shard.files ?? {}).length === 1,
  );
  check(
    "...so the manifest bytes a pass writes are a month's, not the mailbox's history",
    writes.filter(([key]) => key.includes("/attachments/.manifest")).every(([, size]) => size < originalText.length / 10),
  );
  check(
    "an attachment the original already resolved is not fetched again",
    !gmail.calls.some((call) => call.includes("m-old") && call.includes("/attachments/")),
  );

  const merged = await readManifest(store, slug);
  check(
    "readManifest sees the original and every shard together",
    merged.resolved["m-old/ATT-OLD"] !== undefined && merged.resolved["m-new/ATT-NEW"] !== undefined && merged.resolved["m5/A"] !== undefined,
  );

  // Expiry: a shard's file expires, and only that shard is written back.
  const newHash = Object.keys(shard.files)[0];
  shard.files[newHash].expiresAt = "2026-12-06T00:00:00.000Z";
  await put(shardKey, JSON.stringify(shard));
  writes.length = 0;
  const swept = await sweepExpiredAttachments({ store, mailboxSlug: slug, now: "2026-12-07T00:00:00.000Z" });
  check("the sweep walks month shards too", swept.expiredHashes.join() === newHash);
  check(
    "...and writes back only the manifest that changed",
    writes.length === 1 && writes[0][0] === shardKey && (await textAt(store, manifestPath(slug))) === originalText,
  );
  check("...and the expired file is gone", (await store.get(shard.files[newHash].path)) === null);
}
