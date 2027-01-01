/** How a page of word hits is cut, counted and marked, whoever runs the queries (`search/d1/serve.js`). */
import { MAX_RESULTS, answerFromProjection, searchProjection } from "./fixtures.mjs";

export async function runServeChecks(check) {
  /*
    `truncated` is the `+` on "12+ matching notes", and a one-bit pre-filter signal: for a team caller the page is
    filled from `notes_team_fts`. Driven with a stub client and a small `chunkCap`, since tripping it for real needs a
    table that returns `CHUNK_FETCH_CAP` rows. The third check is a separate guard: a team caller asks one table, so
    only the private tier can tell a per-table cap from one added up across tables.
  */
  const pageOf = (n) =>
    Array.from({ length: n }, (_, i) => ({
      path: `1-projects/p${i}.md`,
      title: `P${i}`,
      snippet: "s",
      score: -1 - i,
    }));
  const askWith = async (rows, tier = "team") =>
    // `?? {}` rather than a bare property read: a `searchProjection` that
    // returned `null` would otherwise throw out of the whole module and take
    // every suite after this one with it, instead of reddening by name.
    (await searchProjection(
      { query: async () => rows },
      { query: "quoll", tier, chunkCap: 2 },
    )) ?? {};
  check(
    "a page that fills its cap reports itself a floor",
    (await askWith(pageOf(2))).truncated === true,
  );
  check(
    "and one that does not fill it does not",
    (await askWith(pageOf(1))).truncated === false,
  );
  check(
    "and two short pages do not add up to a full one",
    (await askWith(pageOf(1), "private")).truncated === false,
  );

  /*
    HOW FAR DOWN THE RANKED LIST ONE ANSWER READS.

    `answerFromProjection` sliced at a constant ten until the console grew a
    dedicated search page, which pages through the blend and needs the second
    twenty as well as the first. `pageDepth` is the shared clamp and its
    ceiling is `MAX_RESULTS` — the rank `query.js` stops ranking at — so a
    caller that asked for more would be handed a short list and would
    reasonably read the shortfall as "there are no more matches".

    Driven directly for the same reason the three checks above are: a fixture
    with more than ten matching notes in it costs fifty times as much as a
    stub and proves the same arithmetic. `isVisible` is `() => true` here
    because this is about the slice; the filter above it has its own checks,
    and the ORDER of the two — filter, then slice — is what the count checks
    earlier in this section pin.
  */
  const atDepth = async (limit) =>
    await answerFromProjection(
      { query: async () => pageOf(60) },
      { query: "quoll", tier: "team", isVisible: () => true, limit, chunkCap: 200 },
    );
  check(
    "a caller that asks for nothing in particular still gets a palette's ten",
    (await atDepth(undefined)).hits.length === 10,
  );
  check(
    "a search page asking for a deeper page gets one",
    (await atDepth(40)).hits.length === 40,
  );
  check(
    "and nobody reads past the rank the ranker stops at",
    (await atDepth(500)).hits.length === MAX_RESULTS,
  );
  check(
    "a limit that is not a number is the default rather than an empty page",
    (await atDepth("40")).hits.length === 10 && (await atDepth(0)).hits.length === 10,
  );
  check(
    // The whole point of paging inside one merged list: the deeper slice is
    // the same ranking read further down, not a re-query. So the first ten of
    // a forty-deep read are byte-identical to a ten-deep read.
    "a deeper page is the same list read further down",
    JSON.stringify((await atDepth(40)).hits.slice(0, 10)) ===
      JSON.stringify((await atDepth(10)).hits),
  );

  // A hit from the any-word retry says so, so search by meaning can rank
  // its own matches above it (`meaning/serve.js`, `mergeHits`); a hit
  // that held every word does not.
  let asked = 0;
  const retried = await answerFromProjection(
    { query: async () => (asked++ === 0 ? [] : pageOf(3)) },
    { query: "who left the team", tier: "team", isVisible: () => true, chunkCap: 200 },
  );
  check(
    "hits from the any-word retry are marked loose",
    retried.hits.length === 3 && retried.hits.every((hit) => hit.loose === true),
  );
  check(
    "hits that held every word are not",
    (await atDepth(10)).hits.every((hit) => !("loose" in hit)),
  );
}
