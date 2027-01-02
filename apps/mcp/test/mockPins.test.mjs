/**
 * PINNED COMMENTS ON A LIVE MOCK — `packages/shared/src/mockPins.cjs` (the format) and `write_note`'s
 * `comment: { action: "add", pin }` (`src/tools/notes/comment.js`), with the pins `read_note` lists under each mock.
 *
 * A pin is an ordinary thread in the note's comments block with one `@ pin` line the comments parser skips, so the
 * checks below hold three things: the pin survives a round trip and every older reader still sees a thread; the
 * gateway, not the caller, records which version of the mock the pin was made on; and a mock the connection may
 * not open is refused in the same words as a missing one, and never says whether it changed.
 *
 * Sabotage record (temporary local edits, reverted; FAIL lines):
 *   `pinOnMock` hashing anything but the mock it read                              4 ("the gateway computes the hash", …)
 *   `pinLines` calling a mock it did not read "changed"                            1 ("never says whether it changed")
 *   `parsePins` reading anchored threads too                                       1 ("a quoted thread is not a pin")
 */

import comments from "../../../packages/shared/src/comments.cjs";
import mockPins from "../../../packages/shared/src/mockPins.cjs";

const { appendEvent, applyChanges, deleteComment, parseComments } = comments;
const { addPin, mockHash, parsePins, pinsOn } = mockPins;

const AT = "2026-12-03T10:20:00Z";
const MOCK = "<!doctype html><h1>Plans</h1><button>Choose Team</button>";

export function runMockPinFormatChecks(check) {
  const note = `# Checkout\n\n![[checkout.html]]\n`;
  const first = addPin(note, { embed: "checkout.html", x: 0.41234, y: 0.318, hash: mockHash(MOCK), author: "@nora", body: "Make this the default focus.\nAnd bigger.", at: AT, id: "p3k9" });
  const once = applyChanges(note, first.changes);
  check(
    "mock pins: the block holds the header, the pin line and the comment",
    once.endsWith(`\`\`\`comments\np3k9 "checkout.html"\n@ pin "checkout.html" 0.4123 0.3180 ${mockHash(MOCK)}\n- ${AT} @nora: Make this the default focus.\n    And bigger.\n\`\`\`\n`),
  );
  const [pin] = parsePins(once);
  check("mock pins: a pin reads back with its mock, place and hash", pin?.embed === "checkout.html" && pin.x === 0.4123 && pin.y === 0.318 && pin.hash === mockHash(MOCK));
  check("mock pins: and its thread is an ordinary unanchored thread, comment and all", pin?.thread.id === "p3k9" && !pin.thread.anchored && pin.thread.events[0]?.text === "Make this the default focus.\nAnd bigger.");

  // Older readers: the comments parser alone sees one thread on the words "checkout.html", with its one comment.
  const plain = parseComments(once).threads;
  check("mock pins: the comments parser still reads a pin as one thread and credits nothing to a neighbour", plain.length === 1 && plain[0].quote === "checkout.html" && plain[0].events.length === 1);

  const second = applyChanges(once, addPin(once, { embed: "inline:1", x: 0, y: 1, hash: mockHash("<p>x</p>"), author: "Claude", body: "Too tight", at: AT, id: "q1w2" }).changes);
  const third = applyChanges(second, addPin(second, { embed: "checkout.html", x: 1, y: 0, hash: mockHash(MOCK), author: "@tess", body: "Price is small", at: AT, id: "r5t6" }).changes);
  check("mock pins: pins on one mock are numbered in the order they were made", pinsOn(third, "checkout.html").map((one) => `${one.number}:${one.thread.id}`).join(",") === "1:p3k9,2:r5t6");
  const replied = applyChanges(third, appendEvent(third, { thread: "p3k9", kind: "comment", author: "Claude", body: "Done", at: AT }).changes);
  check("mock pins: a reply lands in the pin's thread and keeps the pin", pinsOn(replied, "checkout.html")[0]?.thread.events.length === 2 && parsePins(replied).length === 3);
  const removed = applyChanges(replied, deleteComment(replied, { thread: "p3k9", index: 0, expect: { at: AT, author: "@nora" } }).changes);
  check("mock pins: deleting a pin's thread takes its pin line with it", !removed.includes("@ pin \"checkout.html\" 0.4123") && parsePins(removed).length === 2);

  const quoted = "# A\n\nsome words\n\n```comments\nk7f2 \"some words\"\n@ pin \"checkout.html\" 0.5 0.5 aaaaaaaa\n- 2026-01-01T00:00:00Z X: hi\n```\n";
  const anchored = quoted.replace("some words\n\n", "<!--c:k7f2-->some words<!--/c:k7f2-->\n\n");
  check("mock pins: a quoted thread is not a pin, whatever a hand edit put under it", parsePins(anchored).length === 0);
  check("mock pins: a hand-edited pin line that does not read leaves an ordinary thread", parsePins(once.replace("0.4123", "1.5")).length === 0 && parseComments(once.replace("0.4123", "1.5")).threads.length === 1);
  check("mock pins: a pin needs a mock name, a place on the frame and words", [
    addPin(note, { embed: "checkout.md", x: 0.5, y: 0.5, hash: "aaaaaaaa", author: "a", body: "b" }),
    addPin(note, { embed: "checkout.html", x: 1.2, y: 0.5, hash: "aaaaaaaa", author: "a", body: "b" }),
    addPin(note, { embed: "checkout.html", x: 0.5, y: 0.5, hash: "aaaaaaaa", author: "a", body: " " }),
  ].every((one) => typeof one.error === "string"));
  // The device a pin was made on: Desktop is the default and never written, so a desktop pin's line is the line
  // every earlier reader parses; a mobile pin says so at the end of its line.
  check("mock pins: a pin made with no device reads back as made on Desktop", pin?.viewport === "desktop" && !once.includes(" desktop\n"));
  const phone = applyChanges(note, addPin(note, { embed: "checkout.html", x: 0.5, y: 0.25, hash: mockHash(MOCK), author: "@nora", body: "Thumb reach", at: AT, id: "m0b1", viewport: "mobile" }).changes);
  check("mock pins: a pin made on Mobile records it on its pin line", phone.includes(`@ pin "checkout.html" 0.5000 0.2500 ${mockHash(MOCK)} mobile\n`) && parsePins(phone)[0]?.viewport === "mobile");
  const desk = applyChanges(note, addPin(note, { embed: "checkout.html", x: 0.5, y: 0.25, hash: mockHash(MOCK), author: "@nora", body: "Wide", at: AT, id: "d3sk", viewport: "desktop" }).changes);
  check("mock pins: a pin made on Desktop is written exactly as before devices", desk.includes(`@ pin "checkout.html" 0.5000 0.2500 ${mockHash(MOCK)}\n`) && parsePins(desk)[0]?.viewport === "desktop");
  check("mock pins: an earlier reader keeps a mobile pin's thread as an ordinary one", parseComments(phone).threads.length === 1 && parseComments(phone).threads[0].events[0]?.text === "Thumb reach");
  check("mock pins: a device that is not one is refused", typeof addPin(note, { embed: "checkout.html", x: 0.5, y: 0.5, hash: "aaaaaaaa", author: "a", body: "b", viewport: "tablet" }).error === "string");
  check("mock pins: the hash tells an edited page from the same page", mockHash(MOCK) === mockHash(`${MOCK}`) && mockHash(MOCK) !== mockHash(MOCK.replace("Team", "Pro")) && /^[0-9a-f]{8}$/.test(mockHash("")));
}

export async function runMockPinToolChecks(check, { call, contextStore, storedText, homes }) {
  const CODEX = "cat_test_comments_codex_00000000000";
  const path = "1-projects/comments/checkout.md";
  const mockPath = "1-projects/comments/checkout.html";
  // An agent attaches a mock as a `.html` note through write; the retired rule grammar refused every one until 2026-12-07.
  const attached = await call(CODEX, "write", { path: "1-projects/comments/attached.html", content: MOCK });
  check("mock pins via MCP: write saves a .html mock", !attached?.isError && (await storedText("1-projects/comments/attached.html")) === MOCK);
  check("mock pins via MCP: a .html path is still checked for the rule grammar's characters", (await call(CODEX, "write", { path: "1-projects/comments/#bad.html", content: MOCK }))?.isError === true);
  await contextStore.put(mockPath, MOCK);
  await contextStore.put(path, "# Checkout\n\n![[checkout.html]]\n\n```html-preview\n<p>inline</p>\n```\n");

  const added = await call(CODEX, "write", { action: "comment", path, args: { action: "add", pin: { embed: "checkout.html", x: 0.41, y: 0.32 }, text: "Make this the default focus." } });
  const said = added?.content?.[0]?.text ?? "";
  check("mock pins via MCP: write { action: comment, args: { pin } } pins a thread on the mock", !added?.isError && /pinned thread [a-z0-9]{4,12} on mock "checkout\.html" as An agent/.test(said));
  const stored = await storedText(path);
  const [pin] = parsePins(stored);
  check("mock pins via MCP: the gateway computes the hash from the mock as it reads it", pin?.hash === mockHash(MOCK) && pin.x === 0.41 && pin.y === 0.32 && pin.thread.events[0]?.author === "An agent");

  const inline = await call(CODEX, "write_note", { path, comment: { action: "add", pin: { embed: "inline:1", x: 0.1, y: 0.2 }, text: "Inline one" } });
  check("mock pins via MCP: an inline mock is pinned by inline:N", !inline?.isError && parsePins(await storedText(path)).some((one) => one.embed === "inline:1" && one.hash === mockHash("<p>inline</p>")));

  const onPhone = await call(CODEX, "write_note", { path, comment: { action: "add", pin: { embed: "inline:1", x: 0.5, y: 0.9, viewport: "mobile" }, text: "Phone one" } });
  check("mock pins via MCP: pin.viewport mobile records the device", !onPhone?.isError && parsePins(await storedText(path)).some((one) => one.embed === "inline:1" && one.viewport === "mobile" && one.y === 0.9));
  const tablet = await call(CODEX, "write_note", { path, comment: { action: "add", pin: { embed: "inline:1", x: 0.5, y: 0.9, viewport: "tablet" }, text: "x" } });
  check("mock pins via MCP: a device that is not desktop or mobile is refused", tablet?.isError === true);

  const readBack = (await call(CODEX, "read_note", { path }))?.content?.[0]?.text ?? "";
  const head = readBack.slice(0, readBack.indexOf("\n\n"));
  check("mock pins via MCP: read_note lists each pin under its mock", /^mock: checkout\.html .*\n  pin 1 \(thread [a-z0-9]+, open\) at x 0\.41, y 0\.32 by An agent: "Make this the default focus\."$/m.test(head));
  check("mock pins via MCP: an inline mock's stub names how a pin calls it", /^mock: inline #1 \(line 5, pins name it inline:1\).*\n  pin 1 \(thread [a-z0-9]+, open\) at x 0\.1, y 0\.2 by An agent: "Inline one"$/m.test(head));
  check("mock pins via MCP: read_note says which pins were made on Mobile", /^  pin 2 \(thread [a-z0-9]+, open\) at x 0\.5, y 0\.9 on mobile by An agent: "Phone one"$/m.test(head));

  // An agent's pin keeps the names it mentions, tagged into its words as any comment's are (2026-12-05 they were dropped).
  // Nora is the person this personal workspace belongs to, as its object is told at sign-in.
  homes.open("ws_primary").store.members.setMeta("identity", { kind: "personal", slug: "nora" });
  const tagged = await call(CODEX, "write_note", { path, comment: { action: "add", pin: { embed: "inline:1", x: 0.3, y: 0.3 }, text: "Who made this?", mention: ["nora"] } });
  check("mock pins via MCP: a pin keeps its mention", !tagged?.isError && parsePins(await storedText(path)).some((one) => one.thread.events[0]?.text === "Who made this? @nora"));
  await contextStore.put(mockPath, MOCK.replace("Team", "Pro"));
  const changed = (await call(CODEX, "read_note", { path }))?.content?.[0]?.text ?? "";
  check("mock pins via MCP: a pin on a mock edited since says so", /^  pin 1 .*by An agent: "Make this the default focus\."; mock changed since$/m.test(changed));

  const before = await storedText(path);
  const notEmbedded = await call(CODEX, "write_note", { path, comment: { action: "add", pin: { embed: "other.html", x: 0.5, y: 0.5 }, text: "x" } });
  check("mock pins via MCP: a mock the note does not show is refused", notEmbedded?.isError === true && /does not embed other\.html/.test(notEmbedded.content[0].text));
  const both = await call(CODEX, "write_note", { path, comment: { action: "add", quote: "Checkout", pin: { embed: "checkout.html", x: 0.5, y: 0.5 }, text: "x" } });
  check("mock pins via MCP: quote and pin together are refused", both?.isError === true);
  const outside = await call(CODEX, "write_note", { path, comment: { action: "add", pin: { embed: "checkout.html", x: 1.5, y: 0.5 }, text: "x" } });
  check("mock pins via MCP: a place off the frame is refused", outside?.isError === true);
  check("mock pins via MCP: and nothing refused was written", (await storedText(path)) === before);

  // A mock this connection may not open, and one that is not there: the same refusal, and no pin.
  const hiddenNote = "1-projects/comments/hidden.md";
  await contextStore.put("1-projects/private/secret.html", "<h1>Secret plan</h1>");
  await contextStore.put(hiddenNote, "# H\n\n![[1-projects/private/secret.html]]\n\n![[1-projects/private/nothing.html]]\n");
  const held = await call(CODEX, "write_note", { path: hiddenNote, comment: { action: "add", pin: { embed: "1-projects/private/secret.html", x: 0.5, y: 0.5 }, text: "x" } });
  const missing = await call(CODEX, "write_note", { path: hiddenNote, comment: { action: "add", pin: { embed: "1-projects/private/nothing.html", x: 0.5, y: 0.5 }, text: "x" } });
  check(
    "mock pins via MCP: a mock held back and a missing one are refused alike, and no pin is made",
    held?.isError === true && missing?.isError === true &&
      held.content[0].text.replace("secret", "X") === missing.content[0].text.replace("nothing", "X") &&
      parsePins(await storedText(hiddenNote)).length === 0,
  );
  // A pin written by hand on a held-back mock is listed (it is the note's own text) but never says whether the mock changed.
  await contextStore.put(hiddenNote, `# H\n\n![[1-projects/private/secret.html]]\n\n\`\`\`comments\nz9z9 "secret"\n@ pin "1-projects/private/secret.html" 0.5 0.5 00000000\n- ${AT} @nora: hi\n\`\`\`\n`);
  const heldRead = (await call(CODEX, "read_note", { path: hiddenNote }))?.content?.[0]?.text ?? "";
  check("mock pins via MCP: a pin on a mock the reader may not open never says whether it changed", /^embed not read: 1-projects\/private\/secret\.html\n  pin 1 \(thread z9z9, open\) at x 0\.5, y 0\.5 by @nora: "hi"$/m.test(heldRead) && !heldRead.includes("mock changed"));
}
