import { describe, expect, test } from "@jest/globals";
import { CONSOLE_CLIENT_ID, isOwnClient } from "../features/onboarding/tools";
import { groupClients } from "../features/console/clients/grouped";
import { consoleClientsFrom } from "../features/console/liveConsole/derive";

test("the console's and Tex's own grants are never an AI app the person connected", () => {
  for (const id of [CONSOLE_CLIENT_ID, "context_texts", "context_texts_group", "context_routines"]) expect(isOwnClient(id)).toBe(true);
  expect(isOwnClient("client-claude")).toBe(false);
});

describe("Connected apps", () => {
  test("lists the AI apps a person connected, never Tex or the console itself", () => {
    const active = (clientId: string, clientName: string) => ({
      grantId: `g-${clientId}` as never,
      clientId,
      clientName,
      workspaceId: "ws_1" as never,
      scopes: ["read"],
      status: "active",
      isMine: true,
      lastUsedAt: 5,
    });
    const clients = consoleClientsFrom(
      [active("context_console", "Context (this app)"), active("context_texts", "Tex"), active("client-claude", "Claude")] as never,
      [{ id: "ws_1", slug: "nora" }] as never,
      async () => null,
    );
    expect(clients.filter((client) => client.app === true).map((client) => client.name)).toEqual(["Context (this app)", "Tex"]);
    expect(groupClients(clients).map((group) => group.name)).toEqual(["Claude"]);
  });
});
