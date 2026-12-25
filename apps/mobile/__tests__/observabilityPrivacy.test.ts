import { describe, expect, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readdirSync } from "node:fs";
import {
  ROUTE_SEGMENTS,
  redactTelemetryText,
  redactTelemetryValue,
  telemetryRoute,
} from "../features/observability/privacy";
import { cleanPostHogProperties } from "../features/observability/runtime.web";
import { inviteHref, loginHref } from "../features/auth/redirect";
import { vaultLinkHref } from "../features/vault/vaultLink";

/** By explicit path: a bare import is the web half, which this suite resolves first. */
const { postHogNativeOptions } =
  require("../features/observability/runtime.ts") as typeof import("../features/observability/runtime");

describe("observability privacy boundary", () => {
  test("PostHog exception payloads cannot carry note text or arbitrary context", () => {
    const clean = cleanPostHogProperties({
      $exception_list: [{
        type: "TypeError", value: "Fictional private note title",
        stacktrace: { type: "raw", frames: [{
          platform: "web:javascript", filename: "https://context.lc/_expo/static/js/web/entry-abcdef0123456789.js?note=private",
          lineno: 12, colno: 34, function: "Fictional private note title", vars: { note: "private" },
        }] },
      }],
      $exception_message: "Fictional private note title", custom: "Fictional private note title",
      distinct_id: "018bcfe5-6800-7000-8000-000000000000",
    }, "public-project-key", "$exception");
    expect(JSON.stringify(clean)).not.toContain("Fictional private note title");
    expect(JSON.stringify(clean)).not.toContain("private");
    expect(clean.$exception_list).toEqual([{ type: "TypeError", value: "[redacted]", stacktrace: {
      type: "raw", frames: [{ platform: "web:javascript", filename: "https://context.lc/_expo/static/js/web/entry-abcdef0123456789.js", function: "?", lineno: 12, colno: 34 }],
    } }]);
    expect(clean.token).toBe("public-project-key");
    expect(clean.distinct_id).toBe("018bcfe5-6800-7000-8000-000000000000");
  });

  test("removes OAuth credentials and capability tokens", () => {
    const input =
      "https://context.lc/connect/google?code=secret-code&token=secret-token /invite/unguessable";
    const clean = redactTelemetryText(input);
    expect(clean).not.toContain("secret-code");
    expect(clean).not.toContain("secret-token");
    expect(clean).not.toContain("unguessable");
    expect(clean).toContain("code=[redacted]");
    expect(clean).toContain("/invite/:token");
    expect(redactTelemetryText("https://context.lc/join/referral-secret")).toBe("https://context.lc/join/:token");
    expect(redactTelemetryText("https://context.lc/texts/texted-link-secret")).toBe("https://context.lc/texts/:token");
    expect(redactTelemetryText("https://context.lc/signin/texted-sign-in-secret")).toBe("https://context.lc/signin/:token");
  });

  test("redacts sensitive keys recursively without deleting useful diagnostics", () => {
    expect(
      redactTelemetryValue({
        status: 401,
        request: { authorization: "Bearer abc", url: "/s/abc123" },
        noteContent: "the private note",
      }),
    ).toEqual({
      status: 401,
      request: { authorization: "[redacted]", url: "/s/:token" },
      noteContent: "[redacted]",
    });
  });

  test("keeps PostHog's required public routing token without preserving user tokens", () => {
    const snapshot = { type: 2, data: { node: "already recorder-masked" } };
    const clean = cleanPostHogProperties(
      {
        token: "stale-or-tampered",
        provider: "s3",
        nested: { token: "customer-secret" },
        $snapshot_data: snapshot,
      },
      "public-project-key",
    );

    expect(clean).toEqual({
      provider: "s3",
      nested: { token: "[redacted]" },
      token: "public-project-key",
      $snapshot_data: snapshot,
    });
  });

  test("removes identities and context handles from diagnostic strings", () => {
    const clean = redactTelemetryText(
      "member nora@example.com failed while opening /console/@private-team/settings",
    );
    expect(clean).toBe(
      "member [redacted-email] failed while opening /console/:context/settings",
    );
  });

  /**
   * `/note/@slug/<path>` IS A REAL ROUTE AND IT CARRIES A NOTE PATH.
   *
   * `client.ts` states the rule two lines under `trackScreen`: "Never send
   * email, note path, context slug or name." `telemetryRoute` enumerated the
   * three prefixes known to be sensitive when it was written, and
   * `app/note/[...address].tsx` — the link format anything outside the app can
   * produce — is not one of them. Its pathname therefore reached PostHog as a
   * `$screen_name`, reached Sentry as a navigation breadcrumb, and on web
   * reached `$current_url` on every event via `sanitizedCurrentUrl`, carrying
   * the context handle and the note's full path with it.
   *
   * A filename is the note's title, which is most of what a note discloses
   * without its body. The fix is the shape rather than the case: a segment is
   * kept only if it is a route name this app actually has, so the next dynamic
   * route is low-cardinality by default instead of by somebody remembering.
   */
  test("a note link's address does not become an analytics event", () => {
    expect(telemetryRoute("/mail/supa/1-projects/2026-pay-review.md")).toBe("/mail/:context/:value/:value");
    expect(redactTelemetryText("at /mail/supa/1-projects/pay.md?q=salary now")).not.toMatch(/supa|pay|salary/);
    const route = telemetryRoute("/note/@supa/1-projects/2026-pay-review.md");
    expect(route).not.toContain("supa");
    expect(route).not.toContain("1-projects");
    expect(route).not.toContain("pay-review");
    expect(route.startsWith("/note/")).toBe(true);
  });

  test("a note link's address does not survive in a diagnostic string", () => {
    const clean = redactTelemetryText(
      "failed to open /note/@supa/1-projects/2026-pay-review.md",
    );
    expect(clean).not.toContain("supa");
    expect(clean).not.toContain("pay-review");
  });

  test("a capability parked in ?next= does not reach a vendor", () => {
    // `loginHref` percent-encodes its whole target, so the `/vault/<token>`,
    // `/invite/<token>` and `/console/<handle>?note=` rules never see a slash
    // to anchor on: `%2Fvault%2F…` is one opaque query value to all three. The
    // app builds exactly these URLs — a vault link opened signed out or signed
    // in as the wrong account, and the `(app)` gate's attempted address — and
    // `location.href` is what Sentry reads into `request.url` and into history
    // breadcrumbs. So the token has to die here or it dies nowhere.
    const vault = `https://context.lc${loginHref(vaultLinkHref("unguessable-vault-token"))}`;
    expect(redactTelemetryText(vault)).not.toContain("unguessable-vault-token");

    const invite = `https://context.lc${loginHref(inviteHref("unguessable-invite-token"))}`;
    expect(redactTelemetryText(invite)).not.toContain("unguessable-invite-token");

    const note = `https://context.lc${loginHref("/console/@private-team?note=1-projects%2F2026-pay-review.md")}`;
    const clean = redactTelemetryText(note);
    expect(clean).not.toContain("private-team");
    expect(clean).not.toContain("pay-review");

    // And through the two places Sentry actually puts a URL.
    expect(
      JSON.stringify(
        redactTelemetryValue({
          request: { url: vault },
          breadcrumbs: [{ category: "navigation", data: { from: "/", to: vault } }],
        }),
      ),
    ).not.toContain("unguessable-vault-token");
  });

  test("a draft carried in the address fragment does not reach a vendor", () => {
    // `castPreviewHref` puts an unpublished note in the fragment as base64url.
    // A browser never sends a fragment to a server — but Sentry's web
    // SDK reads `location.href` into `request.url` and into history
    // breadcrumbs, and that is a send.
    const draft = Buffer.from(
      JSON.stringify({ title: "Runway", markdown: "# Runway\n\nWe have four months of cash." }),
    )
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    const href = `https://context.lc/#cast-preview=${draft}`;

    expect(redactTelemetryText(href)).not.toContain(draft);
    expect(
      JSON.stringify(
        redactTelemetryValue({
          request: { url: href },
          breadcrumbs: [{ category: "navigation", data: { from: "/", to: href } }],
        }),
      ),
    ).not.toContain(draft);
  });

  test("an unknown segment is replaced even where no rule names it", () => {
    // A meeting id is an identifier, and the floor has to hold for a route
    // nobody wrote a case for — which is every route added after this one.
    expect(telemetryRoute("/meetings/kx7a9c3")).not.toContain("kx7a9c3");
  });

  test.each([
    ["/", "/"],
    ["/console/@supa", "/console/:context"],
    ["/console/@supa/settings", "/console/:context/settings"],
    ["/invite/a-real-capability", "/invite/:token"],
    ["/texts/a-texted-sign-in-link", "/texts/:token"],
    ["/signin/a-texted-sign-in-link", "/signin/:token"],
    ["/join/a-referral-capability", "/join/:token"],
    ["/s/a-share-capability", "/s/:token"],
    ["/connect/google", "/connect/google"],
  ])("normalizes route %s", (path, expected) => {
    expect(telemetryRoute(path)).toBe(expected);
  });

  /**
   * THE ALLOWLIST IS ONLY A BOUNDARY WHILE IT MATCHES THE ROUTE TREE.
   *
   * A static route missing from `ROUTE_SEGMENTS` is not a leak — it degrades to
   * `:value` and the telemetry is merely blunter. The failure this guards is
   * the one that already happened once: somebody adds a route, nobody adds a
   * case, and the new route's values travel. Walking `app/` makes adding a
   * route the moment this list is wrong, rather than the moment it leaks.
   */
  test("every static route segment is named in the allowlist", () => {
    const root = join(__dirname, "../app");
    const found = new Set<string>();
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const name = entry.name;
        // Expo Router: `(group)` is not a URL segment, `[param]` is the value
        // this whole module exists to replace, and `_layout`/`+not-found`/
        // `index` never appear in a pathname on their own.
        if (name.startsWith("(") || name.startsWith("[") || name.startsWith("_")) {
          if (entry.isDirectory()) walk(join(dir, name));
          continue;
        }
        if (name.startsWith("+")) continue;
        if (entry.isDirectory()) {
          found.add(name);
          walk(join(dir, name));
          continue;
        }
        const base = name.replace(/\.[jt]sx?$/, "");
        if (base !== "index") found.add(base);
      }
    };
    walk(root);

    // Non-vacuity: the walk really found the tree, not an empty directory.
    expect(found.has("console")).toBe(true);
    expect(found.size).toBeGreaterThan(10);
    expect([...found].filter((segment) => !ROUTE_SEGMENTS.has(segment))).toEqual([]);
  });

  /**
   * THE SWITCH IS READ, NOT GREPPED.
   *
   * This assertion used to be `expect(runtime).toContain(
   * "enableSessionReplay: false")` over the file's **source text**, and it was
   * demonstrated vacuous rather than argued so: adding a docblock to
   * `runtime.ts` that quotes the literal made the string match pass **with the
   * option itself flipped to `true`**. A source-text match holds the presence
   * of characters, not the value the SDK is handed.
   *
   * `postHogNativeOptions` exists so the option can be read. The replay masks
   * on the web side, and the rest of this one, are in
   * `observabilityReplay.test.ts`.
   */
  test("keeps native replay off until rendered text can be globally masked", () => {
    const manifest = JSON.parse(
      readFileSync(join(__dirname, "../package.json"), "utf8"),
    ) as { dependencies: Record<string, string> };

    expect(postHogNativeOptions({ host: "https://telemetry.example" }).enableSessionReplay)
      .toBe(false);
    expect(manifest.dependencies["@posthog/react-native-plugin"]).toBeUndefined();
  });
});
