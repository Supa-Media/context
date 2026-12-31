/**
 * The staff console's Storage page (`pages/Storage.web.tsx`): the artifact's `P.storage` drawn from
 * the real encryption rollout, and each act calling the right mutation.
 */
import { beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { RolloutStatus } from "../features/admin/encryption";
import { storagePage, type StorageData } from "../features/admin/console/pages/Storage.web";
import { S, toastState } from "../features/admin/console/state";

const el = (dataset: Record<string, string>, fields: Record<string, string> = {}) =>
  ({
    dataset,
    closest: () => ({
      querySelector: (sel: string) => (sel in fields ? { value: fields[sel], focus: () => undefined } : null),
    }),
  }) as unknown as HTMLElement;

const rollout = {
  state: "paused",
  managedTotal: 3,
  counts: { waiting: 1, encrypting: 1, checking: 0, encrypted: 1, failed: 1, notStarted: 0 },
  files: { done: 2404, total: 3880 },
  workspaces: [{ workspaceId: "w3", slug: "studio-ops", state: "failed", filesDone: 3, updatedAt: 0, errorCode: "STALLED" }],
  changedBy: "staff",
  updatedAt: 0,
  pauseReason: "checking",
} as unknown as RolloutStatus;

function data(over: Partial<StorageData> = {}): StorageData {
  return {
    rollout,
    retry: jest.fn(async () => null),
    pause: jest.fn(async () => null),
    resume: jest.fn(async () => null),
    ...over,
  };
}

const page = storagePage;
const acts = page.acts!;

beforeAll(() => {
  jest.useFakeTimers();
});

beforeEach(() => {
  S.confirm = null;
  toastState.text = "";
});

describe("Storage render", () => {
  it("draws the encryption rollout: pill, key, files done, the failed workspace's Retry", () => {
    const html = page.render!(data());
    expect(html).toContain("Backup encryption");
    expect(html).toMatch(/<span class="stw warn"><svg class="i si"[\s\S]*?<\/svg><span class="w">Paused<\/span><\/span>/);
    expect(html).toContain("Encrypted 1");
    expect(html).toContain("Needs attention 1");
    expect(html).toContain("2,404 of 3,880");
    expect(html).toMatch(/<div class="banner"[^>]*><span class="tx">@studio-ops: <span class="stw bad"><svg class="i si"[\s\S]*?<\/svg><span class="w">Kept stopping partway\. Retry picks up where it left off<\/span><\/span><\/span>/);
    expect(html).toContain('data-act="retry" data-id="w3">Retry');
    expect(html).toContain('data-act="resume">Resume');
  });

  it("shows Loading until the rollout answers", () => {
    expect(page.render!(data({ rollout: undefined }))).toContain('aria-label="Loading"');
  });

  it("escapes a workspace slug from the database", () => {
    const failed = { ...rollout, workspaces: [{ ...rollout.workspaces[0], slug: "<script>x</script>" }] } as RolloutStatus;
    const html = page.render!(data({ rollout: failed }));
    expect(html).not.toContain("<script>x</script>");
    expect(html).toContain("@&lt;script&gt;x&lt;/script&gt;");
  });
});

describe("Storage acts", () => {
  it("retry calls retryWorkspace with the workspace id and toasts Retrying", async () => {
    const d = data();
    await acts.retry(el({ id: "w3" }), d);
    expect(d.retry).toHaveBeenCalledWith({ workspaceId: "w3" });
    expect(toastState.text).toBe("Retrying @studio-ops");
  });

  it("pause refuses without a reason, and pauses with the reason typed", async () => {
    const d = data();
    await acts.pause(el({}, { "#why": "   " }), d);
    expect(d.pause).not.toHaveBeenCalled();
    expect(toastState.text).toBe("Say why, in one line");

    await acts.pause(el({}, { "#why": " backup lag " }), d);
    expect(d.pause).toHaveBeenCalledWith({ reason: "backup lag" });
    expect(toastState.text).toBe("Encryption paused");
  });

  it("resume calls resumeRollout and toasts Encryption resumed", async () => {
    const d = data();
    await acts.resume(el({}), d);
    expect(d.resume).toHaveBeenCalledWith({});
    expect(toastState.text).toBe("Encryption resumed");
  });

  it("askpause sets the console state the artifact sets", () => {
    acts.askpause(el({}), data());
    expect(S.confirm).toBe("pause");
  });
});
