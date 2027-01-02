import { check, contextStore, objects, storedText, env, accessTokenFor, worker } from "./harness.mjs";

export async function runInboxCaptureChecks() {
  // -- inbox (the per-person capture route; every write goes through the session)
  const inbox = await worker.fetch(
    new Request("https://x/inbox", {
      method: "POST",
      headers: { Authorization: `Bearer ${accessTokenFor("inbox-token")}`, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Idea!", text: "capture me" }),
    }),
    env,
    { waitUntil() {} }
  );
  const inboxBody = await inbox.json();
  check("inbox capture lands in inbox", inboxBody.ok && /^inbox\/[^/]+\.md$/.test(inboxBody.path) && objects.has(inboxBody.path));
  const granolaPayload = {
    title: "Weekly Leadership Sync",
    text: "## Summary\nWe made a decision.",
    source: "granola",
    external_id: "granola-note-123",
    source_url: "https://app.granola.ai/notes/granola-note-123",
    source_created_at: "2026-08-21T15:00:00Z",
    attendees: ["Nora", "Alex"],
    metadata: { calendar_event: "Weekly Leadership Sync" },
  };
  const granolaRequest = () =>
    new Request("https://x/inbox", {
      method: "POST",
      headers: { Authorization: `Bearer ${accessTokenFor("inbox-token")}`, "Content-Type": "application/json" },
      body: JSON.stringify(granolaPayload),
    });
  const granolaInbox = await worker.fetch(granolaRequest(), env, { waitUntil() {} });
  const granolaBody = await granolaInbox.json();
  const granolaNote = storedText(granolaBody.path) || "";
  check(
    "structured Granola capture preserves context",
    granolaBody.ok &&
      granolaBody.path.startsWith("inbox/granola/") &&
      granolaNote.includes('source: "granola"') &&
      granolaNote.includes('external-id: "granola-note-123"') &&
      granolaNote.includes("Nora") &&
      granolaNote.includes("https://app.granola.ai/notes/granola-note-123") &&
      granolaNote.includes('"calendar_event": "Weekly Leadership Sync"')
  );
  // Edited since it was filed: the retry must leave it, though this grant can write the inbox and not read it.
  await contextStore.put(granolaBody.path, `${granolaNote}\nEdited by its owner.\n`);
  const granolaRetry = await worker.fetch(granolaRequest(), env, { waitUntil() {} });
  const granolaRetryBody = await granolaRetry.json();
  check(
    "structured inbox capture deduplicates provider retries",
    granolaRetryBody.ok && granolaRetryBody.duplicate === true && granolaRetryBody.path === granolaBody.path &&
      storedText(granolaBody.path).includes("Edited by its owner.")
  );
  // With no external id nothing says two captures are one: the same title in the same second is two notes.
  const RealDate = globalThis.Date;
  const at = RealDate.parse("2027-01-01T12:00:00Z");
  globalThis.Date = class extends RealDate { constructor(...args) { super(...(args.length ? args : [at])); } };
  let twins;
  try {
    twins = await Promise.all(["first words", "second words", "third words", "fourth words", "fifth words"].map(async (text) => (await worker.fetch(new Request("https://x/inbox", {
      method: "POST",
      headers: { Authorization: `Bearer ${accessTokenFor("inbox-token")}`, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Same title", text }),
    }), env, { waitUntil() {} })).json()));
  } finally {
    globalThis.Date = RealDate;
  }
  check(
    "captures with one title in one second are each kept, and none is called a duplicate",
    twins.every((one) => one.ok && one.duplicate !== true) && new Set(twins.map((one) => one.path)).size === 5 &&
      ["first", "second", "third", "fourth", "fifth"].every((word, index) => storedText(twins[index].path)?.includes(`${word} words`))
  );
  const invalidInboxJson = await worker.fetch(
    new Request("https://x/inbox", {
      method: "POST",
      headers: { Authorization: `Bearer ${accessTokenFor("inbox-token")}`, "Content-Type": "application/json" },
      body: "{nope",
    }),
    env,
    { waitUntil() {} }
  );
  check("inbox rejects malformed JSON", invalidInboxJson.status === 400);
  const oversizedInbox = await worker.fetch(
    new Request("https://x/inbox", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessTokenFor("inbox-token")}`,
        "Content-Type": "text/plain",
        "Content-Length": "2000001",
      },
      body: "too large",
    }),
    env,
    { waitUntil() {} }
  );
  check("inbox rejects oversized captures", oversizedInbox.status === 413);
  const inboxBad = await worker.fetch(
    new Request("https://x/inbox", { method: "POST", headers: { Authorization: "Bearer pub-token" }, body: "hi" }),
    env,
    { waitUntil() {} }
  );
  check("inbox rejects team token", inboxBad.status === 401);

}
