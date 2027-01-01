/**
 * THE CLIENT FOR AN OLD SEARCH DATABASE.
 *
 * The wire (what the gateway sends, and refuses to repeat back) and tenancy
 * (one workspace's query never reaches another's database).
 *
 * Split out of searchProjection.test.mjs — see that file for the full module
 * overview and sabotage-testing record, and fixtures.mjs for the shared D1
 * backend stub and constants.
 */

import {
  ACCOUNT_ID,
  API_TOKEN,
  CLOUDFLARE_API_BASE,
  D1Error,
  DATABASE_ID,
  DESCRIPTOR,
  DatabaseSync,
  createD1Backend,
  createD1Client,
  failureDetailOf,
  createSearchBudget,
  readSearchIndexBinding,
} from "./fixtures.mjs";

export async function runSearchProjectionWireAndTenancyChecks(check) {
  if (!DatabaseSync) {
    check(
      "node:sqlite is available, so the projection can be checked against real SQL",
      false,
    );
    return;
  }

  // ======================================================================
  // 1. The wire: what the gateway sends, and what it refuses to repeat back
  // ======================================================================

  {
    const sent = [];
    const client = createD1Client(DESCRIPTOR, {
      fetchImpl: async (url, init) => {
        sent.push({ url, init });
        return new Response(JSON.stringify({ success: true, result: [{ results: [] }] }), {
          status: 200,
        });
      },
    });
    await client.query("SELECT 1", []);
    check(
      "a statement goes to this database's query endpoint",
      sent[0].url ===
        `${CLOUDFLARE_API_BASE}/accounts/${ACCOUNT_ID}/d1/database/${DATABASE_ID}/query`,
    );
    check(
      "carrying the token as a bearer credential and nowhere else",
      sent[0].init.headers.Authorization === `Bearer ${API_TOKEN}` &&
        !sent[0].url.includes(API_TOKEN),
    );
    check(
      "and never following a redirect it did not choose",
      sent[0].init.redirect === "manual",
    );
    check(
      "params are bound, never interpolated",
      JSON.parse(sent[0].init.body).sql === "SELECT 1",
    );
  }

  {
    // Our codes, from a closed set. The provider's message can name an account
    // or a database, so none of it may survive the boundary.
    const cases = [
      [401, "UNAUTHORIZED"],
      [403, "UNAUTHORIZED"],
      [404, "NOT_FOUND"],
      [429, "RATE_LIMITED"],
      [500, "UNAVAILABLE"],
      [400, "REFUSED"],
    ];
    let classified = 0;
    let leaked = 0;
    for (const [status, code] of cases) {
      const client = createD1Client(DESCRIPTOR, {
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              success: false,
              errors: [{ message: `account ${ACCOUNT_ID} database ${DATABASE_ID} refused` }],
            }),
            { status },
          ),
      });
      try {
        await client.query("SELECT 1", []);
      } catch (error) {
        if (error instanceof D1Error && error.code === code) classified += 1;
        const text = `${error?.message} ${error?.stack ?? ""}`;
        if (text.includes(ACCOUNT_ID) || text.includes(DATABASE_ID) || text.includes(API_TOKEN)) {
          leaked += 1;
        }
      }
    }
    check("every provider status becomes one of our codes", classified === cases.length);
    check(
      "and the error carries no account, database or token",
      leaked === 0,
    );
  }

  {
    // Cloudflare answers a refused statement 200 with `success: false`, so the
    // status alone is not the check.
    const client = createD1Client(DESCRIPTOR, {
      fetchImpl: async () =>
        new Response(JSON.stringify({ success: false, errors: [{ message: "no" }] }), {
          status: 200,
        }),
    });
    let code = null;
    try {
      await client.query("SELECT 1", []);
    } catch (error) {
      code = error.code;
    }
    check("a 200 that says success:false is still a failure", code === "REFUSED");
  }

  {
    const client = createD1Client(DESCRIPTOR, {
      fetchImpl: async () => {
        // The kind of error a runtime throws, quoting the request it was
        // making — `Authorization` header included.
        throw new Error(`fetch failed: POST with Bearer ${API_TOKEN}`);
      },
    });
    let message = "";
    let code = null;
    try {
      await client.query("SELECT 1", []);
    } catch (error) {
      code = error.code;
      message = `${error.message} ${error.stack ?? ""}`;
    }
    check("an unreachable provider is UNAVAILABLE", code === "UNAVAILABLE");
    check(
      "and the thrown error that quoted the token is dropped, not wrapped",
      !message.includes(API_TOKEN),
    );
  }

  {
    // What a developer reads when a pass fails: how, on which statement, and
    // how long it took. Ours only: three codes' worth of "UNAVAILABLE" used
    // to be indistinguishable, and none of the provider's words may ride along.
    const failWith = async (fetchImpl) => {
      const client = createD1Client(DESCRIPTOR, { fetchImpl });
      try {
        await client.query("INSERT INTO notes_private_fts (path) VALUES (?)", ["1-projects/secret.md"]);
      } catch (error) {
        return failureDetailOf(error);
      }
      return null;
    };
    const dropped = await failWith(async () => {
      throw new Error(`fetch failed: POST with Bearer ${API_TOKEN}`);
    });
    const refused = await failWith(async () =>
      new Response(JSON.stringify({ success: false, errors: [{ message: ACCOUNT_ID }] }), { status: 503 }),
    );
    check("a dropped connection says network", dropped?.cause === "network");
    check("a 503 says which status", refused?.cause === "http_503");
    check(
      "the statement is named by verb and table",
      refused?.statement === "INSERT notes_private_fts",
    );
    check("and how long it took", Number.isFinite(refused?.elapsedMs));
    const text = JSON.stringify([dropped, refused]);
    check(
      "with no token, account, database or bound parameter in it",
      !text.includes(API_TOKEN) &&
        !text.includes(ACCOUNT_ID) &&
        !text.includes(DATABASE_ID) &&
        !text.includes("secret.md"),
    );
  }

  {
    check("an absent searchIndex is not an error, it is off", readSearchIndexBinding({}) === null);
    check(
      "a descriptor missing its token is off too, not half-configured",
      readSearchIndexBinding({
        searchIndex: { databaseId: DATABASE_ID, accountId: ACCOUNT_ID },
      }) === null,
    );
    check(
      "a complete descriptor is read whole",
      readSearchIndexBinding({ searchIndex: DESCRIPTOR })?.databaseId === DATABASE_ID,
    );
    let threw = null;
    try {
      createD1Client({ databaseId: DATABASE_ID });
    } catch (error) {
      threw = error.code;
    }
    check("and a client cannot be built from half a descriptor", threw === "NOT_CONFIGURED");
  }

  {
    // The budget is peeked before the first statement is charged, so a group is
    // never half-applied for want of an op.
    let sent = 0;
    const client = createD1Client(DESCRIPTOR, {
      fetchImpl: async () => {
        sent += 1;
        return new Response(JSON.stringify({ success: true, result: [{ results: [] }] }), {
          status: 200,
        });
      },
    });
    const budget = createSearchBudget(3);
    const outcome = await client.runAll(
      [{ sql: "A" }, { sql: "B" }, { sql: "C" }, { sql: "D" }],
      { budget },
    );
    check("a statement group that does not fit is not started", outcome.skipped && sent === 0);
    check("and the budget it could not afford is untouched", budget.remaining === 3);
  }
}
