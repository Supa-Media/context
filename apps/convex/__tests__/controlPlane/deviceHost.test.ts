/**
 * Device hosting belongs to the desktop shell's registered OAuth client, not
 * to any owner grant carrying `context:write context:private`.
 *
 * `/device-workspace/audience` and `/device-workspace/socket` used to admit
 * any `mcp_` client with an owner grant and those scopes, so a third-party AI
 * client the owner approved could list a shared workspace's members and dial
 * a host socket as if it were the Mac app holding local consent. The session
 * carries the control plane's verdict on the registered client instead:
 * `isDesktopShellClient` (`functions/lib/machineGrant.ts`) — the shell's
 * software id or name, and only loopback redirects. This suite drives that
 * verdict through the HTTP route the gateway calls.
 */

import { sessionSaid } from "../tokenSession.helpers";
import { describe, expect, test } from "vitest";
import { } from "../fixtures.helpers";
import {
  registerClient,
  seedConnectedClient,
  token,
  twoConnectedTenants,
} from "./fixtures.helpers";

const DESKTOP_SOFTWARE_ID = "lc.context.desktop";
const LOOPBACK_CALLBACK = "http://127.0.0.1/context-hook/callback";
const DESKTOP_SCOPE = "context:write context:private";

describe("the session marks only the desktop shell's registered client for hosting", () => {
  test("a third-party grant with write and private is not marked; the shell's is", async () => {
    const { t, alice, aliceWs } = await twoConnectedTenants();
    const cases: Array<{
      label: string;
      clientId: string;
      overrides: Record<string, unknown>;
      marked: boolean;
    }> = [
      {
        label: "the desktop shell on loopback",
        clientId: "mcp_desktop_shell",
        overrides: {
          clientName: "Context on Test computer",
          redirectUris: [LOOPBACK_CALLBACK],
          softwareId: DESKTOP_SOFTWARE_ID,
          scope: DESKTOP_SCOPE,
        },
        marked: true,
      },
      {
        label: "an ordinary third-party client with the same scopes",
        clientId: "mcp_third_party",
        overrides: {
          clientName: "Third Party",
          redirectUris: ["https://client.example/callback"],
          scope: DESKTOP_SCOPE,
        },
        marked: false,
      },
      {
        label: "a client claiming the shell id at a routable redirect",
        clientId: "mcp_claims_id",
        overrides: {
          clientName: "Context on Test computer",
          redirectUris: ["https://client.example/callback"],
          softwareId: DESKTOP_SOFTWARE_ID,
          scope: DESKTOP_SCOPE,
        },
        marked: false,
      },
      {
        label: "a loopback client with only the shell's name",
        clientId: "mcp_claims_name",
        overrides: {
          clientName: "Context on Test computer",
          redirectUris: [LOOPBACK_CALLBACK],
          scope: DESKTOP_SCOPE,
        },
        marked: true,
      },
      {
        label: "the shell id on a redirect that is not literal loopback",
        clientId: "mcp_claims_localhost",
        overrides: {
          clientName: "Context on Test computer",
          redirectUris: ["http://localhost/context-hook/callback"],
          softwareId: DESKTOP_SOFTWARE_ID,
          scope: DESKTOP_SCOPE,
        },
        marked: false,
      },
    ];

    for (const [index, entry] of cases.entries()) {
      const accessToken = token(`desktop_host_case_${index}`);
      await registerClient(t, entry.clientId, entry.overrides);
      await seedConnectedClient(t, {
        workspaceId: aliceWs,
        userId: alice,
        clientId: entry.clientId,
        accessToken,
        scopes: ["context:write", "context:private"],
      });
      const response = await sessionSaid(t, { accessToken });
      expect(response.status, entry.label).toBe(200);
      const body = await response.json();
      expect(body.session.clientId, entry.label).toBe(entry.clientId);
      expect(body.session.clientDesktopShell, entry.label).toBe(
        entry.marked ? true : undefined,
      );
    }
  });
});
