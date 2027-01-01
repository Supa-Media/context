/**
 * Search by meaning: the model call, and what a note becomes.
 *
 * No network: the Workers AI binding is a fake that records what it was sent, so these checks are about what leaves
 * the gateway (shape, batching) and what is refused.
 *
 * Sabotage record (temporary local edits, reverted):
 *   `vectorsFrom` accepting a 1,023-number vector        → "a short fingerprint is refused" fails
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  MEANING_DIMENSIONS,
  EMBED_BATCH,
  bindingEmbedder,
  vectorsFrom,
} from "../src/search/meaning/embed.js";
import { MeaningError } from "../src/search/meaning/errors.js";
import {
  MEANING_MAX_PASSAGES,
  meaningPassages,
  meaningTierFor,
  rankMeaningMatches,
} from "../src/search/meaning/project.js";

const vector = (seed = 0.1) => Array.from({ length: MEANING_DIMENSIONS }, (_, i) => seed + i / 1e6);

function fakeAi() {
  const calls = [];
  return {
    calls,
    async run(model, input) {
      calls.push({ model, input });
      return { shape: [input.text.length, MEANING_DIMENSIONS], data: input.text.map(() => vector()) };
    },
  };
}

/** A model that answers what `answer(texts)` gives, or refuses the input (3030) in the words it gives instead. */
function refusing(answer) {
  const sent = [];
  return {
    sent,
    async run(_model, { text }) {
      sent.push(text);
      const said = answer(text);
      if (typeof said === "string") throw new Error(`3030: ${said}`);
      return { data: said };
    },
  };
}

// -- embed ----------------------------------------------------------------

test("no Workers AI binding means no embedder, not an error", () => {
  assert.equal(bindingEmbedder(undefined), null);
  assert.equal(bindingEmbedder({}), null);
});

test("texts go to the model in batches, and come back one fingerprint each", async () => {
  const ai = fakeAi();
  const embed = bindingEmbedder(ai);
  const texts = Array.from({ length: EMBED_BATCH + 3 }, (_, i) => `passage ${i}`);
  const out = await embed(texts);
  assert.equal(out.length, texts.length);
  assert.equal(ai.calls.length, 2);
  assert.equal(ai.calls[0].model, "@cf/baai/bge-m3");
  assert.equal(ai.calls[0].input.text.length, EMBED_BATCH);
});

test("a short fingerprint is refused", () => {
  assert.throws(
    () => vectorsFrom({ data: [vector().slice(1)] }, 1),
    (error) => error instanceof MeaningError && error.code === "REFUSED",
  );
  assert.throws(() => vectorsFrom({ data: [vector(), vector()] }, 1), MeaningError);
  assert.throws(() => vectorsFrom({ data: [[...vector().slice(1), Number.NaN]] }, 1), MeaningError);
});

test("a model failure says nothing about the note it was given", async () => {
  const embed = bindingEmbedder({
    async run(_model, input) {
      throw new Error(`could not embed: ${input.text[0]}`);
    },
  });
  await assert.rejects(
    () => embed(["the secret plan"]),
    (error) =>
      error instanceof MeaningError &&
      error.code === "UNAVAILABLE" &&
      !error.message.includes("secret") &&
      !String(error.failureCause).includes("secret"),
  );
});

test("a 3030 batch refusal isolates the passage and preserves vector order", async () => {
  const model = refusing((text) => {
    if (text.length > 1) return "input rejected";
    return [vector(text[0] === "first" ? 0.1 : 0.2)];
  });
  const embed = bindingEmbedder(model);
  const out = await embed(["first", "second"]);
  assert.equal(out.length, 2);
  assert.equal(out[0][0], 0.1);
  assert.equal(out[1][0], 0.2);
  assert.equal(model.sent.length, 3);
});

test("a 3030 passage refusal retries a shorter clean input without exposing its text", async () => {
  const secret = "private passage ".repeat(150);
  const model = refusing((text) => {
    if (text[0].length > 1024) {
      return secret;
    }
    return [vector()];
  });
  const embed = bindingEmbedder(model);
  assert.equal((await embed([secret])).length, 1);
  assert.equal(model.sent.length, 2);
  assert.ok(model.sent[1][0].length <= 1024);
});

test("a persistent 3030 refusal stays closed after bounded retries", async () => {
  const model = refusing(() => "input rejected");
  const embed = bindingEmbedder(model);
  await assert.rejects(() => embed(["private passage"]), (error) => {
    assert.equal(error.code, "REFUSED");
    assert.equal(error.operation, "embed");
    assert.deepEqual(error.providerCodes, [3030]);
    assert.equal(error.probeStatus, "refused");
    assert.equal(error.inputChars, 15);
    return true;
  });
  assert.ok(model.sent.length <= 3);
});

test("a persistent input refusal probes with fixed text without returning provider words", async () => {
  const model = refusing((text) => {
    if (text[0] === "A short document") return [vector()];
    return "private passage";
  });
  const embed = bindingEmbedder(model);
  await assert.rejects(() => embed(["private passage"]), (error) => {
    assert.equal(error.probeStatus, "accepted");
    assert.equal(JSON.stringify(error).includes("private passage"), false);
    return true;
  });
  assert.equal(model.sent.at(-1)[0], "A short document");
});

test("a refused opening can embed another section of the same passage", async () => {
  const passage = `BAD ${"good content ".repeat(130)}`;
  const model = refusing((text) => {
    if (text[0].includes("BAD")) return "input rejected";
    return [vector()];
  });
  const embed = bindingEmbedder(model);
  assert.equal((await embed([passage])).length, 1);
  assert.equal(model.sent.length, 4);
  const selected = model.sent.at(-1)[0];
  assert.ok(selected.includes("good content"));
  assert.equal(selected.includes("BAD"), false);
});

// -- what a note becomes ----------------------------------------------------

test("passages carry the title, overlap, and stop at the cap", () => {
  const body = "word ".repeat(20_000);
  const passages = meaningPassages("notes/long.md", `# Rent\n\n${body}`);
  assert.equal(passages.length, MEANING_MAX_PASSAGES);
  for (const passage of passages) assert.ok(passage.startsWith("Rent"));
  // An empty file still has a name, and the name is worth finding by meaning.
  assert.deepEqual(meaningPassages("notes/empty.md", ""), ["empty"]);
});

test("a group rule is private, and an unknown visibility has no tier", () => {
  assert.equal(meaningTierFor("team"), "team");
  assert.equal(meaningTierFor("private"), "private");
  assert.equal(meaningTierFor("@leads"), "private");
  assert.equal(meaningTierFor("public"), undefined);
  assert.equal(meaningTierFor("constructor"), undefined);
});

test("a note ranks by its best passage, once", () => {
  const ranked = rankMeaningMatches([
    { path: "b.md", score: 0.5 },
    { path: "a.md", score: 0.6 },
    { path: "b.md", score: 0.9 },
    { path: "c.md", score: 0.6 },
  ]);
  assert.deepEqual(
    ranked.map((hit) => [hit.path, hit.score]),
    [["b.md", 0.9], ["a.md", 0.6], ["c.md", 0.6]],
  );
});
