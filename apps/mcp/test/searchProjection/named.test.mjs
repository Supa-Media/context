/**
 * A note whose name answers the question leads the word hits (`search/named.js`), against real SQL.
 *
 * The real-search check of 2026-11-04 asked "why I started Context" and the
 * note `why-context-started.page.md` was not in the answer: transcripts holding
 * every common word many times outranked it, and "started" is in its file name
 * alone. These checks stand up the same shape.
 *
 * Sabotage record (temporary local edits, reverted):
 *   `liftNamed` returning the hits unchanged           → "a note named with the question leads…" and "a name holding most…" fail
 *   the name search asked of every chunk, not ord 0    → "a long note asks the name search once…" fails
 *   NAMED_MIN_TERMS lowered to 1                        → "one shared word is not a name match" and four `oneTrip` checks fail
 *   names lifted where no note held every word          → nothing here fails (the order is the same in this corpus);
 *                                                          the search benchmark's q54 ("book club snack rules") does
 *   `closeness` answering 1 for every name              → "the note whose name is what was asked leads…" fails
 *   `closeness` reading the file name alone             → "a note titled with exactly the query leads…" fails
 *   `logsLast` returning the hits unchanged             → "a bot's runs come after every other note…" fails
 */

import { DESCRIPTOR, answerFromProjection, createD1Backend, createD1Client, createSearchBudget, noteStore, projectPass } from "./fixtures.mjs";

const transcript = (n) =>
  `# Weekly call ${n}\n\n${Array.from({ length: 40 }, () => "Why I think we started talking about context again, and why it started late. How we position against other AI memory tools. Context context.").join("\n\n")}\n`;

export async function runNamedChecks(check) {
  const notes = {
    "meetings/call-1.md": transcript(1),
    "meetings/call-2.md": transcript(2),
    "meetings/call-3.md": transcript(3),
    "yc/why-context-started.page.md": "# Context began as a notebook\n\nI built it so my AI tools could read my notes. Context grew from there.\n",
    "products/positioning.md": "# Context positioning\n\nWho this is for, and how the product is described against Obsidian.\n",
    "products/tools.md": "# Tools\n\nContext has tools. AI memory is one of the things people compare.\n",
  };
  const backend = createD1Backend();
  const client = createD1Client(DESCRIPTOR, { fetchImpl: (url, init) => backend.handle(url, init) });
  await projectPass(noteStore(notes), client, {
    census: new Map(Object.keys(notes).map((path) => [path, "v1"])),
    visibilityOf: () => "team",
    budget: createSearchBudget(400),
  });
  const ask = async (query) => {
    const answer = await answerFromProjection(client, { query, tier: "team", isVisible: () => true, missIsAnswer: true });
    return { answer, paths: answer.hits.map((hit) => hit.key) };
  };

  const started = await ask("why I started Context");
  check("a note named with the question leads the word hits, above transcripts holding every word", started.paths[0] === "yc/why-context-started.page.md");
  check("and the transcripts still follow it", started.paths.includes("meetings/call-1.md"));

  const position = await ask("how we position Context against other AI memory tools");
  check(
    "a name holding most of the question's words is a word hit, not a loose one, though the note lacks some words",
    position.paths[0] === "products/positioning.md" && position.answer.hits[0].loose === undefined,
  );

  const one = await ask("weekly budget");
  const nothingWhole = await ask("context positioning zebra");
  check(
    "where no note holds every word nothing is lifted: the any-word order stands and every hit is loose",
    nothingWhole.answer.hits.length > 0 && nothingWhole.answer.hits.every((hit) => hit.loose === true),
  );

  check("one shared word is not a name match: a note named only 'weekly' is not lifted by it", one.paths.length === 0 || one.answer.hits.every((hit) => hit.loose === true));

  const before = backend.requests.length;
  await ask("started context");
  const sent = backend.requests.slice(before).map((request) => request.sql ?? "").join("\n");
  check("a long note asks the name search once: the name search reads first chunks alone", /\{title headings\}/.test(sent) === false && /ord = 0/.test(sent));
  backend.close();
  await runCloseNameChecks(check);
}

/** The closest name first, and logs after every other note (the test-bench runs of 2026-12-30). */
async function runCloseNameChecks(check) {
  const ask = async (notes, query) => {
    const backend = createD1Backend();
    const client = createD1Client(DESCRIPTOR, { fetchImpl: (url, init) => backend.handle(url, init) });
    await projectPass(noteStore(notes), client, { census: new Map(Object.keys(notes).map((path) => [path, "v1"])), visibilityOf: () => "team", budget: createSearchBudget(400) });
    const answer = await answerFromProjection(client, { query, tier: "team", isVisible: () => true, missIsAnswer: true });
    backend.close();
    return answer.hits.map((hit) => hit.key);
  };
  const many = (count, path, text) => Object.fromEntries(Array.from({ length: count }, (_, n) => [path(n), text(n)]));
  const says = "The code review guide says what a review reads.";
  const notes = {
    "engineering/code-guide.md": `# How we write code\n\n${says}\n`,
    "projects/lanes/code-guide-review-2081-round-two-findings.md": `# Code guide review, round two findings\n\n${says} ${says}\n`,
    ...Object.fromEntries(Array.from({ length: 12 }, (_, n) => [`bots/ada/forge/helpers/code-guide-${n}.md`, `# Code guide run ${n}\n\n${says} ${says} ${says}\n`])),
  };
  const paths = await ask(notes, "code guide");
  check("the note whose name is what was asked leads one whose name says more besides", paths.indexOf("engineering/code-guide.md") === 0);
  check("a bot's runs come after every other note, though their titles hold the whole query", paths.length > 2 && paths.slice(0, 2).every((path) => !path.startsWith("bots/")) && paths.slice(2).every((path) => path.startsWith("bots/")));

  const dated = await ask({ "notes/2026-12-30.md": "# Code guide review\n\nWhat we said.\n", "engineering/code-guide.md": `# How we write\n\n${says}\n` }, "code guide review");
  check("a note titled with exactly the query leads a partly matching name, though its file name is a date", dated[0] === "notes/2026-12-30.md");

  const captured = await ask({ "inbox/passport-renewal.md": "# Passport renewal\n\nBook it.\n", ...many(12, (n) => `areas/n${n}.md`, (n) => `# Area ${n}\n\n${"The passport and its renewal came up. ".repeat(9)}\n`) }, "passport renewal");
  check("a note captured in the Inbox is not a log: it keeps its place", captured[0] === "inbox/passport-renewal.md");

  const loose = await ask({ "inbox/sessions/s1.md": "# Session\n\nzebra turbine calibration procedure\n", ...many(12, (n) => `areas/n${n}.md`, (n) => `# Area ${n}\n\nthe procedure\n`) }, "zebra turbine calibration procedure xylophone");
  check("where no note holds every word, a log holding most of them stays first", loose[0] === "inbox/sessions/s1.md");

  const mail = await ask({ "inbox/email/dentist-appointment.md": "# Dentist appointment\n\nTuesday at ten.\n", ...many(12, (n) => `areas/n${n}.md`, (n) => `# Area ${n}\n\n${"The dentist moved the appointment. ".repeat(6)}\n`) }, "dentist appointment");
  check("a person's own email with exactly the asked title stays on the page", mail[0] === "inbox/email/dentist-appointment.md");

  const typed = await ask({ "notes/2081.md": "# Why we started the lantern\n\nA story.\n", "notes/lantern-started-late.md": "# Late\n\nWhy we started the lantern late.\n" }, "why we started the lantern");
  check("a title typed exactly, fillers and all, leads a name holding only its telling words", typed[0] === "notes/2081.md");

  const whole = await ask({ "notes/a.md": "# Review of lantern search speed after the December index change\n\nBody.\n", "notes/lantern-search-speed.md": "# Numbers\n\nA review of lantern search speed.\n" }, "lantern search speed review");
  check("a name holding every word leads a closer one that lacks a word", whole[0] === "notes/a.md");
}
