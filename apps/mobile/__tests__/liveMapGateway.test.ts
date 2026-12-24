/**
 * The map asks with the pass the whole console shares.
 *
 * Run against the console's real grant cache, so what is counted is what the
 * server would be asked for: the hourly limit is a person's, and a mint for an
 * instance revokes that instance's last pass.
 *
 * Sabotage: minting past the cache in `take` fails "polls and range picks
 * spend one pass"; dropping the retry on 401 fails "a refused pass is
 * replaced once".
 */
import { describe, expect, jest, test } from "@jest/globals";

jest.mock("convex/react", () => ({ useConvex: () => ({}), useAction: () => async () => null }));
jest.mock("@convex-dev/auth/react", () => ({ useAuthToken: () => null }));
import { ConsoleGrantCache } from "../features/agent/consoleGrantCache";
import { createMapGateway } from "../features/console/map/live/hooks/useMapGateway";

function harness(answer: (token: string) => number) {
  const cache = new ConsoleGrantCache("this-console");
  let minted = 0;
  const asked: string[] = [];
  const mint = ({ workspaceId }: { workspaceId: string }, refresh?: Parameters<ConsoleGrantCache["get"]>[2]) =>
    cache.get(workspaceId, async () => ({ accessToken: `${workspaceId}-${++minted}`, expiresAt: Date.now() + 3_600_000, scopes: [] }), refresh);
  const ask = (async (_url: string, init: { headers: { authorization: string } }) => {
    const token = init.headers.authorization.replace("Bearer ", "");
    asked.push(token);
    const status = answer(token);
    return { status, ok: status === 200, json: async () => ({ token }) };
  }) as unknown as typeof fetch;
  return { gateway: createMapGateway(() => mint as never, ask), minted: () => minted, asked, mint };
}

const poll = async (gateway: ReturnType<typeof createMapGateway>, workspaceId: string) =>
  await gateway.fetchJson("https://gateway.example/agent-activity", (await gateway.mint(workspaceId)).accessToken);

describe("the map's pass", () => {
  test("polls and range picks spend one pass for each workspace", async () => {
    const h = harness(() => 200);
    for (let round = 0; round < 5; round++) await Promise.all([poll(h.gateway, "a"), poll(h.gateway, "b")]);
    expect(h.minted()).toBe(2);
  });

  test("the rest of the console and the map hold the same pass", async () => {
    const h = harness(() => 200);
    const held = await h.mint({ workspaceId: "a" });
    expect(await poll(h.gateway, "a")).toEqual({ token: held.accessToken });
    expect(h.minted()).toBe(1);
  });

  test("a refused pass is replaced once and the ask made again", async () => {
    const h = harness((token) => (token === "a-1" ? 401 : 200));
    expect(await poll(h.gateway, "a")).toEqual({ token: "a-2" });
    expect(await poll(h.gateway, "a")).toEqual({ token: "a-2" });
    expect(h.asked).toEqual(["a-1", "a-2", "a-2"]);
    expect(h.minted()).toBe(2);
  });

  test("a gateway that refuses the new pass too is a quiet map, not a loop", async () => {
    const h = harness(() => 401);
    expect(await poll(h.gateway, "a")).toBeNull();
    expect(h.asked).toHaveLength(2);
  });

  test("a busy gateway costs no pass", async () => {
    const h = harness(() => 503);
    expect(await poll(h.gateway, "a")).toBeNull();
    expect(h.minted()).toBe(1);
    expect(h.asked).toHaveLength(1);
  });
});
