/**
 * @jest-environment jsdom
 */

/**
 * A BOT'S WEBHOOK IS TYPED ONCE, SEALED, AND NEVER SHOWN AGAIN.
 *
 * The owner, 2026-11-25, chose to keep a bot's webhook like an app connection:
 * sealed on the account server. The panel sends the address, an optional
 * header and a signing key it made, shows that key once to copy into the bot,
 * and afterwards shows only the host, the header's last four characters, who
 * set it and how the last call went.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { BotHookView, type HookRow } from "../features/console/files/folderPage/areas/PanelBotHook";
import { one, all, press, type } from "./projectPage/fixtures";

const unmounts: Array<() => void> = [];
afterEach(() => {
  while (unmounts.length > 0) unmounts.pop()!();
});

async function show(props: Parameters<typeof BotHookView>[0]) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  unmounts.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  await act(async () => root.render(createElement(BotHookView, props)));
}

const ROW: HookRow = { bot: "finance", host: "bot.example.com", headerEnds: "1234", setByName: "seyi", lastCallAt: 1, lastCallOk: true, lastCallStatus: 200, canReplace: true };

describe("a bot's webhook on its page", () => {
  test("by hand, saving sends the address, header and a fresh signing key; the key is shown once only with no header", async () => {
    const save = jest.fn(async (_address: string, _header: string, _key: string) => {});
    await show({ bot: "Finance", row: null, canEdit: true, save, test: async () => ({ ok: true, status: 200 }) });
    // The bot sets its own from its setup prompt: the form is behind a link.
    expect(all("area-panel-hook-address")).toHaveLength(0);
    await press(one("area-panel-hook-by-hand"));
    await type(one("area-panel-hook-address"), "https://bot.example.com/context");
    await type(one("area-panel-hook-header"), "Authorization: Bearer abc");
    await press(one("area-panel-hook-save"));
    expect(save).toHaveBeenCalledTimes(1);
    const [address, header, key] = save.mock.calls[0]!;
    expect(address).toBe("https://bot.example.com/context");
    expect(header).toBe("Authorization: Bearer abc");
    expect(key).toMatch(/^ctxbot_[0-9a-f]{64}$/);
    // A header already proves the call is ours (the owner, 2026-11-25: "why do we get a signing secret when grokbot doesnt need it").
    expect(all("area-panel-hook-key")).toHaveLength(0);
    // The typed address is gone from the screen once it is sealed.
    expect(all("area-panel-hook-address")).toHaveLength(0);
    unmounts.pop()!();

    await show({ bot: "Finance", row: null, canEdit: true, save, test: async () => ({ ok: true, status: 200 }) });
    await press(one("area-panel-hook-by-hand"));
    await type(one("area-panel-hook-address"), "https://bot.example.com/context");
    await press(one("area-panel-hook-save"));
    const [, , second] = save.mock.calls[1]!;
    expect(one("area-panel-hook-key").textContent).toContain(second);
  });

  test("once saved it shows the host alone, never the address or the header, and sends a test", async () => {
    const test_ = jest.fn(async () => ({ ok: false, status: 503 }));
    await show({ bot: "Finance", row: ROW, canEdit: true, save: async () => {}, test: test_ });
    expect(one("area-panel-hook-saved").textContent).toBe("Webhook at bot.example.com");
    // Dev, 2026-11-27: "what does this mean? and why do we have to show it", of "Header ends … · set by @seyi".
    expect(all("area-panel-hook-detail")).toHaveLength(0);
    expect(document.body.textContent).not.toContain("1234");
    expect(all("area-panel-hook-address")).toHaveLength(0);
    await press(one("area-panel-hook-test"));
    expect(test_).toHaveBeenCalled();
    expect(one("area-panel-hook-last").textContent).toBe("Finance answered 503.");
  });

  test("someone who did not set it cannot replace it, and a reader sees no buttons", async () => {
    await show({ bot: "Finance", row: { ...ROW, canReplace: false }, canEdit: true, save: async () => {}, test: async () => ({ ok: true, status: 200 }) });
    expect(all("area-panel-hook-replace")).toHaveLength(0);
    unmounts.pop()!();
    await show({ bot: "Finance", row: ROW, canEdit: false, save: async () => {}, test: async () => ({ ok: true, status: 200 }) });
    expect(all("area-panel-hook-test")).toHaveLength(0);
  });

  // Seyi, 2026-11-30, through Grok Bot: a stale webhook had no way down from the bot's page.
  test("Remove webhook asks once more, then takes it down; only whoever may replace it sees it", async () => {
    const remove = jest.fn(async () => {});
    await show({ bot: "Finance", row: ROW, canEdit: true, save: async () => {}, test: async () => ({ ok: true, status: 200 }), remove });
    await press(one("area-panel-hook-remove"));
    expect(remove).not.toHaveBeenCalled();
    expect(one("area-panel-hook-remove-confirm").textContent).toContain("Remove Finance's webhook?");
    await press(one("area-panel-hook-remove-no"));
    expect(all("area-panel-hook-remove-confirm")).toHaveLength(0);
    expect(remove).not.toHaveBeenCalled();
    await press(one("area-panel-hook-remove"));
    await press(one("area-panel-hook-remove-yes"));
    expect(remove).toHaveBeenCalledTimes(1);
    expect(all("area-panel-hook-remove-confirm")).toHaveLength(0);
    unmounts.pop()!();

    // Someone who neither set it nor owns the workspace sees no Remove, and a refusal is said in words.
    await show({ bot: "Finance", row: { ...ROW, canReplace: false }, canEdit: true, save: async () => {}, test: async () => ({ ok: true, status: 200 }), remove });
    expect(all("area-panel-hook-remove")).toHaveLength(0);
    unmounts.pop()!();
    const refused = jest.fn(async () => {
      throw Object.assign(new Error("refused"), { data: { message: "Only whoever set this webhook, or an owner, can remove it." } });
    });
    await show({ bot: "Finance", row: ROW, canEdit: true, save: async () => {}, test: async () => ({ ok: true, status: 200 }), remove: refused });
    await press(one("area-panel-hook-remove"));
    await press(one("area-panel-hook-remove-yes"));
    expect(document.body.textContent).toContain("Only whoever set this webhook, or an owner, can remove it.");
  });
});
