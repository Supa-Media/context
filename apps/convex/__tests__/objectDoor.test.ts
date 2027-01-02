import { describe, expect, test, vi } from "vitest";
import { doorStub } from "../functions/lib/rowWatch/objectDoor";
import { objectTickets } from "../functions/lib/objectTicket";
import { TEX_STORE_TICKET_TTL_MS } from "../functions/lib/texStoreTicketTtl";
import { openTexStoreTicket } from "./objectTicket.helpers";

// The console's door to a workspace object (`lib/rowWatch/objectDoor.ts`): every call carries a live ticket.
describe("the console's door to a workspace object", () => {
  test("a ticket is signed again before it expires, so a long action's later calls are not refused", async () => {
    let clock = 1_000_000;
    const sent: string[] = [];
    const stub = doorStub({} as never, "ws1" as never, {
      env: { STORAGE_MOVER_ORIGIN: "https://gateway.example.invalid", GATEWAY_SECRET: "test-secret" },
      now: () => clock,
      fetchImpl: (async (_url: string, init: RequestInit) => {
        sent.push((init.headers as Record<string, string>)["x-workspace-ticket"]!);
        return new Response(null);
      }) as typeof fetch,
    })!;
    const call = () => stub.fetch(new Request("https://store.internal/get", { method: "POST", headers: { "x-tex-call": "{}" } }));
    await call();
    clock += 60_000;
    await call();
    expect(sent[1]).toBe(sent[0]);
    // Past the ticket's life (less the margin) a fresh one is signed and sent.
    clock += TEX_STORE_TICKET_TTL_MS;
    await call();
    expect(sent[2]).not.toBe(sent[0]);
    expect(await openTexStoreTicket(sent[2]!, clock)).toEqual({ workspaceId: "ws1", owners: ["person:ws1"] });
    expect(await openTexStoreTicket(sent[0]!, clock)).toBeNull();
  });

  // The gateway counts the door's calls by this label (2026-11-06: a control-plane caller made thousands of reads a
  // minute and nothing named it). Sabotage: drop the header in objectDoor.ts → this fails.
  test("every call names its caller with a fixed label, and an unusable label is sent as convex", async () => {
    const labels: string[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      labels.push((init.headers as Record<string, string>)["x-door-caller"]!);
      return new Response(null);
    }) as typeof fetch;
    const env = { STORAGE_MOVER_ORIGIN: "https://gateway.example.invalid", GATEWAY_SECRET: "test-secret" };
    for (const caller of ["file:maintainIndex", undefined, "Bad Label!"]) {
      const stub = doorStub({} as never, "ws1" as never, { env, fetchImpl, ...(caller === undefined ? {} : { caller }) })!;
      await stub.fetch(new Request("https://store.internal/get", { method: "POST", headers: { "x-tex-call": "{}" } }));
    }
    expect(labels).toEqual(["file:maintainIndex", "convex", "convex"]);
  });
});

// What each ticket says (`lib/objectTicket.ts`), opened by the gateway's own check.
describe("the tickets signed for a workspace's objects", () => {
  const chats = Array.from({ length: 40 }, (_, n) => `chat:${String(n).padStart(32, "c")}`);

  test("each names one owner, however many the caller asked for, so it stays within what a door reads", async () => {
    const ticketFor = objectTickets("ws1" as never, { owners: ["person:ws1", ...chats] });
    for (const owner of ["person:ws1", chats[0]!, chats[39]!]) {
      const ticket = await ticketFor(owner);
      expect(ticket.length).toBeLessThan(2_048);
      expect(await openTexStoreTicket(ticket)).toEqual({ workspaceId: "ws1", owners: [owner] });
      expect(await ticketFor(owner)).toBe(ticket);
    }
  });

  // Sabotage: drop the `owners.includes` check in objectTicket.ts → the first two fail.
  test("an owner the caller did not name, or another workspace's person, gets none", async () => {
    await expect(objectTickets("ws1" as never)(chats[0])).rejects.toThrow();
    await expect(objectTickets("ws1" as never, { owners: [chats[0]!] })()).rejects.toThrow();
    await expect(objectTickets("ws1" as never, { owners: ["person:ws2"] })("person:ws2")).rejects.toThrow();
  });

  test("a deployment with no signing key signs nothing", async () => {
    vi.stubEnv("JWT_PRIVATE_KEY", "");
    await expect(objectTickets("ws1" as never)()).rejects.toThrow("JWT_PRIVATE_KEY");
    vi.unstubAllEnvs();
  });
});
