/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

// The body now draws its own page (FlowPage's scroll column), which reads the
// safe area; the screen used to provide it. Zero insets, as on a desktop window.
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("expo-router", () => ({
  Redirect: () => null,
  Stack: () => null,
  useLocalSearchParams: () => ({}),
}));
jest.mock("convex/react", () => ({
  useAction: () => async () => null,
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));

import { VaultLinkBody } from "../features/vault/VaultLinkScreen";
import type { VaultDraft } from "../features/vault/VaultAddForm";
import {
  resolveVaultLinkView,
  type Described,
  type Outcome,
  type RevealedEntry,
  type VaultRequest,
} from "../features/vault/vaultLink";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * `/vault/<token>` on the glass: the secret form sends what was typed in the
 * backend's shape, and the view page shows a value only after Reveal and
 * never puts one where the DOM's names live — an accessible name, a test id,
 * a title — because a click breadcrumb and a replay's attribute list are
 * built from exactly those. `vaultLink.test.ts` and `vaultFields.test.ts`
 * prove the rules; this proves the screens use them.
 */

const personal = { handle: "ada", name: "Ada", kind: "personal" as const };
const stripe = {
  type: "secret" as const,
  name: "Stripe",
  sites: ["dashboard.stripe.com"],
  fields: [
    { name: "STRIPE_SECRET_KEY", perEnv: true, set: ["dev", "prod"] },
    { name: "Account id", perEnv: false, set: ["_"] },
  ],
};
const REVEALED: RevealedEntry = {
  type: "secret",
  name: "Stripe",
  sites: ["dashboard.stripe.com"],
  username: "",
  password: "",
  fields: [
    { name: "STRIPE_SECRET_KEY", perEnv: true, values: { dev: "sk_test_fake_dev_111", prod: "sk_test_fake_prod_999" } },
    { name: "Account id", perEnv: false, values: { _: "acct_fake_42" } },
  ],
};
const VALUES = ["sk_test_fake_dev_111", "sk_test_fake_prod_999", "acct_fake_42"];

const add: VaultRequest = { kind: "add", workspace: personal, grantee: null, entry: null, expiresAt: 1 };
const viewLink: VaultRequest = { kind: "view", workspace: personal, grantee: null, entry: stripe, expiresAt: 1 };

let container: HTMLDivElement;
let root: Root;
let copied: string[];

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  copied = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => void copied.push(text) },
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(
  request: VaultRequest,
  outcome: Outcome,
  handlers: { onSave?: (draft: VaultDraft) => Promise<boolean>; onReveal?: () => void } = {},
  prefill = {},
) {
  const described: Described = { kind: "shown", request };
  const view = resolveVaultLinkView({ token: "tok", auth: { isLoading: false, isAuthenticated: true }, prefill, described, outcome });
  act(() =>
    root.render(
      createElement(VaultLinkBody, {
        view,
        onSave: handlers.onSave ?? (async () => true),
        onShare: () => {},
        onReveal: handlers.onReveal ?? (() => {}),
        onDecline: () => {},
        onSwitchAccount: () => {},
      }),
    ),
  );
}

const find = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
function press(id: string) {
  const el = find(id);
  if (el === null) throw new Error(`no ${id}`);
  act(() => el.click());
}
function type(id: string, text: string) {
  const field = find(id);
  if (field === null) throw new Error(`no field called ${id}`);
  act(() => {
    const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
/** The line under the website field: its hint, or its error in place of it. */
const hostNote = () => container.querySelector('[id="vault-proxy-host-note"]')?.textContent ?? null;
async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** Every attribute value in the page, which is where a name ends up and a value must not. */
function attributeText(): string {
  return [...container.querySelectorAll("*")]
    .flatMap((el) => [...el.attributes].filter((attr) => attr.name !== "value" && attr.name !== "style").map((attr) => attr.value))
    .join("\n");
}

describe("the secret form", () => {
  test("a secret link opens on Secret with the agent's fields, per environment", () => {
    render(add, { kind: "idle" }, {}, { type: "secret", name: "Stripe", fields: "STRIPE_SECRET_KEY,WEBHOOK_SECRET" });
    expect(container.textContent).toContain("Save your Stripe keys");
    expect(find("vault-type-secret")?.getAttribute("aria-checked")).toBe("true");
    expect((find("vault-field-0-name") as HTMLInputElement).value).toBe("STRIPE_SECRET_KEY");
    expect(find("vault-field-1-prod")).not.toBeNull();
    expect(find("vault-username")).toBeNull();
  });

  test("Save waits for a value, then sends names and only the values typed", async () => {
    const saved: VaultDraft[] = [];
    render(add, { kind: "idle" }, { onSave: async (draft) => (saved.push(draft), true) }, { type: "secret", name: "Stripe", fields: "STRIPE_SECRET_KEY" });
    expect(find("vault-save")?.getAttribute("aria-disabled")).toBe("true");
    type("vault-field-0-prod", "sk_test_fake_prod_999");
    press("vault-field-add");
    type("vault-field-1-name", "Account id");
    press("vault-field-1-envs");
    type("vault-field-1-value", "acct_fake_42");
    press("vault-save");
    await flush();
    expect(saved).toEqual([
      {
        type: "secret",
        name: "Stripe",
        site: "",
        username: "",
        password: "",
        fields: [
          { name: "STRIPE_SECRET_KEY", perEnv: true, values: { prod: "sk_test_fake_prod_999" } },
          { name: "Account id", perEnv: false, values: { _: "acct_fake_42" } },
        ],
      },
    ]);
  });

  test("the AI switch sends the one website, the guessed style and the ask, and holds Save until a website is typed", async () => {
    const saved: VaultDraft[] = [];
    render(add, { kind: "idle" }, { onSave: async (draft) => (saved.push(draft), true) }, { type: "secret", name: "Anthropic", fields: "ANTHROPIC_API_KEY" });
    type("vault-field-0-prod", "fake-anthropic-value-0001");
    expect(find("vault-proxy-host")).toBeNull();
    press("vault-proxy-on");
    expect(find("vault-save")?.getAttribute("aria-disabled")).toBe("true");
    type("vault-proxy-host", "api.anthropic.com");
    expect(find("vault-proxy-style")?.textContent).toContain("the x-api-key header, found for you");
    expect(find("vault-proxy-ask")?.getAttribute("aria-checked")).toBe("true");
    press("vault-save");
    await flush();
    expect(saved[0].proxy).toEqual({ host: "api.anthropic.com", style: "header", name: "x-api-key", ask: true });
  });

  test("Advanced changes how the site wants it; turning the ask off is sent; switch off sends nothing", async () => {
    const saved: VaultDraft[] = [];
    render(add, { kind: "idle" }, { onSave: async (draft) => (saved.push(draft), true) }, { type: "secret", name: "Maps", fields: "KEY" });
    type("vault-field-0-prod", "fake-maps-value-000001");
    press("vault-proxy-on");
    type("vault-proxy-host", "api.example.com");
    expect(find("vault-proxy-style")?.textContent).toContain("sign-in header");
    press("vault-proxy-advanced");
    press("vault-proxy-kind-query");
    expect(find("vault-save")?.getAttribute("aria-disabled")).toBe("true");
    type("vault-proxy-param", "api_key");
    press("vault-proxy-ask");
    press("vault-save");
    await flush();
    expect(saved[0].proxy).toEqual({ host: "api.example.com", style: "query", name: "api_key", ask: false });
    expect(attributeText().includes("fake-maps-value")).toBe(false);
  });

  test("the key's name offers its API in one tap, and typing a name suggests addresses", async () => {
    const saved: VaultDraft[] = [];
    render(add, { kind: "idle" }, { onSave: async (draft) => (saved.push(draft), true) }, { type: "secret", name: "Stripe", fields: "STRIPE_SECRET_KEY" });
    type("vault-field-0-prod", "sk_test_fake_prod_999");
    press("vault-proxy-on");
    expect(find("vault-proxy-from-name")?.textContent).toContain("api.stripe.com");
    type("vault-proxy-host", "openai");
    expect(find("vault-proxy-from-name")).toBeNull();
    expect(hostNote()).toMatch(/^Context never adds it/);
    press("vault-proxy-suggestion-api.openai.com");
    expect((find("vault-proxy-host") as HTMLInputElement).value).toBe("api.openai.com");
    expect(find("vault-proxy-suggestions")).toBeNull();
    type("vault-proxy-host", "");
    press("vault-proxy-from-name");
    press("vault-save");
    await flush();
    expect(saved[0].proxy).toEqual({ host: "api.stripe.com", style: "bearer", ask: true });
  });

  test("Fills on suggests the site as a name is typed, and a pick fills it", () => {
    render(add, { kind: "idle" }, {}, { type: "secret", name: "Convex", fields: "CONVEX_DEPLOY_KEY" });
    type("vault-site", "convex");
    press("vault-site-suggestion-convex.dev");
    expect((find("vault-site") as HTMLInputElement).value).toBe("convex.dev");
    expect(find("vault-site-suggestions")).toBeNull();
  });

  test("Save says what it waits for, and a website anyone can publish on is refused while typing", () => {
    render(add, { kind: "idle" }, {}, { type: "secret", name: "Hook", fields: "TOKEN" });
    expect(find("vault-save-why")?.textContent).toBe("To save, fill in at least one value.");
    type("vault-field-0-prod", "fake-hook-value-000001");
    expect(find("vault-save-why")).toBeNull();
    press("vault-proxy-on");
    expect(find("vault-save-why")?.textContent).toBe("To save, enter the website the key is for.");
    type("vault-proxy-host", "webhook.site");
    expect(hostNote()).toMatch(/^Anyone can put a page on webhook\.site/);
    expect(find("vault-save-why")?.textContent).toBe("To save, finish the website above.");
    expect(find("vault-save")?.getAttribute("aria-disabled")).toBe("true");
    type("vault-proxy-host", "https://api.example.com/v1/hooks");
    expect(find("vault-proxy-saved-as")?.textContent).toBe("Saved as api.example.com, the whole site.");
    expect(find("vault-save-why")).toBeNull();
  });

  test("with the switch off the draft has no proxy, and a login never shows the switch", async () => {
    const saved: VaultDraft[] = [];
    render(add, { kind: "idle" }, { onSave: async (draft) => (saved.push(draft), true) }, { type: "secret", name: "X", fields: "K" });
    type("vault-field-0-prod", "fake-value-0000000001");
    press("vault-save");
    await flush();
    expect("proxy" in saved[0]).toBe(false);
    press("vault-type-login");
    expect(find("vault-proxy")).toBeNull();
  });

  test("a repeated field name is said beside the row and holds Save", () => {
    render(add, { kind: "idle" }, {}, { type: "secret", name: "Stripe", fields: "KEY" });
    type("vault-field-0-dev", "v");
    press("vault-field-add");
    type("vault-field-1-name", "key");
    expect(container.textContent).toContain("KEY is already a field.");
    expect(find("vault-save")?.getAttribute("aria-disabled")).toBe("true");
  });

  test("pasting a .env fills the chosen environment and drops the pasted text", () => {
    render(add, { kind: "idle" }, {}, { type: "secret", name: "Stripe", fields: "STRIPE_SECRET_KEY" });
    press("vault-dotenv-open");
    press("vault-dotenv-env-staging");
    type("vault-dotenv-text", "export STRIPE_SECRET_KEY=sk_test_fake_staging\nNEW_ONE='n v'\nnot a line");
    press("vault-dotenv-fill");
    expect((find("vault-field-0-staging") as HTMLInputElement).value).toBe("sk_test_fake_staging");
    expect((find("vault-field-1-staging") as HTMLInputElement).value).toBe("n v");
    expect(find("vault-dotenv-text")).toBeNull();
    expect(find("vault-dotenv-said")?.textContent).toBe("Filled 2 values for staging. 1 line was left out.");
  });

  test("values are secure inputs, and no value reaches an attribute", () => {
    render(add, { kind: "idle" }, {}, { type: "secret", name: "Stripe", fields: "STRIPE_SECRET_KEY" });
    type("vault-field-0-prod", "sk_test_fake_prod_999");
    expect(find("vault-field-0-prod")?.getAttribute("type")).toBe("password");
    expect(find("vault-field-0-prod")?.getAttribute("aria-label")).toBe("STRIPE_SECRET_KEY for prod, value");
    expect(attributeText()).not.toContain("sk_test_fake_prod_999");
    press("vault-field-0-prod-reveal");
    expect(find("vault-field-0-prod")?.getAttribute("type")).not.toBe("password");
  });

  test("a login keeps today's form, with fields of its own on request", async () => {
    const saved: VaultDraft[] = [];
    render(add, { kind: "idle" }, { onSave: async (draft) => (saved.push(draft), true) }, { name: "Netflix", site: "netflix.com" });
    expect(container.textContent).toContain("Save your Netflix login");
    type("vault-password", "correct-horse-fake");
    press("vault-field-add");
    expect(find("vault-field-0-value")).not.toBeNull();
    type("vault-field-0-name", "PIN");
    type("vault-field-0-value", "0000");
    press("vault-save");
    await flush();
    expect(saved[0]).toMatchObject({
      type: "login",
      site: "netflix.com",
      password: "correct-horse-fake",
      fields: [{ name: "PIN", perEnv: false, values: { _: "0000" } }],
    });
  });
});

describe("the view page", () => {
  test("names the fields and where they are set, and shows no value before Reveal", () => {
    let revealed = 0;
    render(viewLink, { kind: "idle" }, { onReveal: () => revealed++ });
    const text = container.textContent ?? "";
    expect(text).toContain("STRIPE_SECRET_KEY");
    expect(text).toContain("dashboard.stripe.com");
    for (const value of VALUES) expect(container.innerHTML).not.toContain(value);
    expect(find("vault-view-field-0-hidden")).not.toBeNull();
    press("vault-view-env-staging");
    expect(find("vault-view-field-0-missing")?.textContent).toBe("Not set for staging");
    press("vault-view-reveal");
    expect(revealed).toBe(1);
  });

  test("revealed: values in text only, per environment, never in an attribute", () => {
    render(viewLink, { kind: "revealed", entry: REVEALED });
    expect(find("vault-view-field-0-value")?.textContent).toBe("sk_test_fake_dev_111");
    press("vault-view-env-prod");
    expect(find("vault-view-field-0-value")?.textContent).toBe("sk_test_fake_prod_999");
    expect(find("vault-view-field-1-value")?.textContent).toBe("acct_fake_42");
    expect(find("vault-view-field-0-copy")?.getAttribute("aria-label")).toBe("Copy STRIPE_SECRET_KEY for prod");
    const attributes = attributeText();
    for (const value of VALUES) expect(attributes).not.toContain(value);
  });

  test("Copy writes one value; Copy as .env writes that environment", async () => {
    render(viewLink, { kind: "revealed", entry: REVEALED });
    press("vault-view-env-prod");
    press("vault-view-field-0-copy");
    await flush();
    press("vault-view-dotenv");
    await flush();
    expect(copied).toEqual([
      "sk_test_fake_prod_999",
      "# Stripe (prod)\nSTRIPE_SECRET_KEY=sk_test_fake_prod_999\nACCOUNT_ID=acct_fake_42\n",
    ]);
    expect(find("vault-view-dotenv")?.textContent).toBe("Copied");
  });

  test("Hide covers the values again without asking twice", () => {
    let revealed = 0;
    render(viewLink, { kind: "revealed", entry: REVEALED }, { onReveal: () => revealed++ });
    press("vault-view-hide");
    for (const value of VALUES) expect(container.innerHTML).not.toContain(value);
    press("vault-view-reveal");
    expect(revealed).toBe(0);
    expect(find("vault-view-field-0-value")).not.toBeNull();
  });

  test("a login shows its username and password behind the same Reveal", () => {
    const login: VaultRequest = {
      ...viewLink,
      entry: { type: "login", name: "Netflix", sites: ["netflix.com"], fields: [] },
    };
    render(login, { kind: "idle" });
    expect(container.textContent).toContain("Username");
    expect(container.innerHTML).not.toContain("correct-horse-fake");
    render(login, {
      kind: "revealed",
      entry: { type: "login", name: "Netflix", sites: ["netflix.com"], username: "ada@example.com", password: "correct-horse-fake", fields: [] },
    });
    expect(find("vault-view-password-value")?.textContent).toBe("correct-horse-fake");
    expect(find("vault-view-dotenv")).toBeNull();
    expect(attributeText()).not.toContain("correct-horse-fake");
  });
});

describe("a link for another account", () => {
  function renderFailed(code: string, prefill = {}) {
    const switched: string[] = [];
    const view = resolveVaultLinkView({
      token: "tok",
      auth: { isLoading: false, isAuthenticated: true },
      prefill,
      described: { kind: "failed", error: { data: { code } } },
      outcome: { kind: "idle" },
    });
    act(() =>
      root.render(
        createElement(VaultLinkBody, {
          view,
          onSave: async () => true,
          onShare: () => {},
          onReveal: () => {},
          onDecline: () => {},
          onSwitchAccount: (href: string) => void switched.push(href),
        }),
      ),
    );
    return switched;
  }

  test("offers signing in as someone else, and hands over the way back to this link", () => {
    const switched = renderFailed("VAULT_LINK_NOT_YOURS", { name: "Netflix" });
    expect(find("vault-link-not-yours")).not.toBeNull();
    press("vault-link-switch-account");
    expect(switched).toEqual([`/login?next=${encodeURIComponent("/vault/tok?name=Netflix")}`]);
  });

  test("an expired link has no such button", () => {
    renderFailed("VAULT_LINK_DEAD");
    expect(find("vault-link-dead")).not.toBeNull();
    expect(find("vault-link-switch-account")).toBeNull();
  });
});
