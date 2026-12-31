/**
 * @jest-environment jsdom
 */

import { Blob as NodeBlob } from "node:buffer";
import { webcrypto } from "node:crypto";
import { describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

jest.mock("react-native-safe-area-context", () => ({
  ...(jest.requireActual("react-native-safe-area-context") as object),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
const mockFile = (path: string, body: string) => ({
  path,
  size: body.length,
  type: "",
  read: async () => new TextEncoder().encode(body).buffer,
});
let mockPicked = [mockFile("My notes/hello.md", "hello")];
jest.mock("../features/onboarding/vaultPicker", () => ({
  pickObsidianVault: async () => ({
    kind: "selected",
    files: mockPicked,
  }),
}));

import { VaultImportBody } from "../features/console/storage/VaultImport";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function jobStatus(overrides: Partial<{
  completedBatches: number[];
  completedFiles: number;
  createdFiles: number;
  skippedFiles: number;
  totalFiles: number;
  status: "active" | "paused" | "complete";
}> = {}) {
  return {
    jobId: "j1" as never,
    strategy: "merge" as const,
    completedBatches: [],
    completedFiles: 0,
    createdFiles: 0,
    skippedFiles: 0,
    totalFiles: 1,
    status: "active" as const,
    ...overrides,
  };
}

describe("the reusable notes importer", () => {
  test("an established workspace asks how imports should join existing data", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        createElement(VaultImportBody, {
          workspaceId: "w1" as never,
          startJob: jest.fn(async () => jobStatus()),
          importBatch: jest.fn(async () => jobStatus()),
          testIDPrefix: "settings-vault",
        }),
      );
    });

    expect(document.body.textContent ?? "").toContain("Import notes");
    expect(document.body.textContent ?? "").toContain("Add to my notes");
    expect(document.body.textContent ?? "").toContain("Keep in one folder");
    expect(document.body.textContent ?? "").toContain("Replace everything");
    expect(document.body.textContent ?? "").not.toContain("Keep this tab open while files upload");
    expect(document.body.textContent ?? "").not.toMatch(/overwrite existing/i);

    act(() => root.unmount());
    container.remove();
  });

  test("requires the typed acknowledgement before a replacement vault can be chosen", async () => {
    const startJob = jest.fn(async () => ({
      ...jobStatus(),
      strategy: "replace" as const,
      replacement: { phase: "counting" as const, totalObjects: 0, deletedObjects: 0 },
    }));
    const clearReplacementBatch = jest.fn(async () => ({
      ...jobStatus(),
      strategy: "replace" as const,
      replacement: { phase: "uploading" as const, totalObjects: 6, deletedObjects: 6 },
    }));
    const importBatch = jest.fn(async () => ({
      ...jobStatus({ completedBatches: [0], completedFiles: 1, createdFiles: 1, status: "complete" }),
      strategy: "replace" as const,
      replacement: { phase: "uploading" as const, totalObjects: 6, deletedObjects: 6 },
    }));
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(createElement(VaultImportBody, {
        workspaceId: "w1" as never,
        startJob,
        importBatch,
        clearReplacementBatch,
        testIDPrefix: "settings-vault",
      }));
    });

    const replace = document.body.querySelector('[data-testid="settings-vault-replace"]') as HTMLElement;
    await act(async () => replace.click());
    expect(document.body.textContent ?? "").toContain("Every file here is deleted");
    expect(document.body.textContent ?? "").toContain("This can't be undone");
    expect(document.body.textContent ?? "").toContain("Type “I understand”");
    const chooseIsOff = () => (document.body.querySelector('[data-testid="settings-vault-choose"]') as HTMLButtonElement).getAttribute("aria-disabled") === "true";
    expect(chooseIsOff()).toBe(true);

    const input = document.body.querySelector('[data-testid="settings-vault-replace-confirmation"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, "i understand");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(chooseIsOff()).toBe(false);

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, "I UNDERSTAND");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(chooseIsOff()).toBe(false);

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, "  I Understand  ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(chooseIsOff()).toBe(false);

    const choose = document.body.querySelector('[data-testid="settings-vault-choose"]') as HTMLElement;
    await act(async () => {
      choose.click();
      await Promise.resolve();
    });
    const upload = document.body.querySelector('[data-testid="settings-vault-upload"]') as HTMLElement;
    await act(async () => {
      upload.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(startJob).toHaveBeenCalledWith(expect.objectContaining({
      strategy: "replace",
      confirmation: "I understand",
    }));
    expect(clearReplacementBatch).toHaveBeenCalledTimes(1);
    expect(importBatch).toHaveBeenCalledTimes(1);
    expect(document.body.textContent ?? "").toContain("Import complete");

    act(() => root.unmount());
    container.remove();
  });

  test("an established workspace imports without rewriting its privacy map", async () => {
    const startJob = jest.fn(async () => jobStatus());
    const imported = jest.fn(async () => jobStatus({
      completedBatches: [0],
      completedFiles: 1,
      createdFiles: 1,
      status: "complete",
    }));
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        createElement(VaultImportBody, {
          workspaceId: "w1" as never,
          startJob,
          importBatch: imported,
          testIDPrefix: "settings-vault",
        }),
      );
    });

    const click = async (testID: string) => {
      const node = document.body.querySelector(`[data-testid="${testID}"]`) as HTMLElement;
      await act(async () => {
        node.click();
        await Promise.resolve();
      });
    };

    expect(document.body.textContent ?? "").toContain("Keeps folders, skips duplicates");
    await click("settings-vault-merge");
    expect(document.body.textContent ?? "").toContain("Ready to import");
    expect(document.body.textContent ?? "").toContain("Keep this tab open");
    expect(document.body.textContent ?? "").toContain("1 file · 5 B");
    await click("settings-vault-upload");

    expect(imported).toHaveBeenCalledTimes(1);
    expect(startJob).toHaveBeenCalledTimes(1);
    expect(document.body.textContent ?? "").toContain("Import complete");

    act(() => root.unmount());
    container.remove();
  });

  test("shows durable progress from an interrupted import before the folder is selected again", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        createElement(VaultImportBody, {
          workspaceId: "w1" as never,
          existingJob: {
            strategy: "merge",
            completedFiles: 620,
            createdFiles: 600,
            skippedFiles: 20,
            totalFiles: 1800,
            status: "paused",
          },
          startJob: jest.fn(async () => jobStatus()),
          importBatch: jest.fn(async () => jobStatus()),
          testIDPrefix: "settings-vault",
        }),
      );
    });

    expect(document.body.textContent ?? "").toContain("620 of 1800 files uploaded");
    expect(document.body.textContent ?? "").toContain("34%");
    expect(document.body.textContent ?? "").toContain("Choose the same folder to carry on");
    expect(document.body.textContent ?? "").toContain("Choose folder");
    expect(document.body.textContent ?? "").not.toContain("Add to my notes");

    act(() => root.unmount());
    container.remove();
  });

  test("shows replacement deletion progress instead of pretending files already uploaded", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(createElement(VaultImportBody, {
        workspaceId: "w1" as never,
        existingJob: {
          strategy: "replace",
          replacement: {
            phase: "deleting",
            totalObjects: 1800,
            deletedObjects: 620,
          },
          completedFiles: 0,
          createdFiles: 0,
          skippedFiles: 0,
          totalFiles: 1200,
          status: "paused",
        },
        startJob: jest.fn(async () => jobStatus()),
        importBatch: jest.fn(async () => jobStatus()),
        testIDPrefix: "settings-vault",
      }));
    });

    expect(document.body.textContent ?? "").toContain("620 of 1800 files deleted");
    expect(document.body.textContent ?? "").toContain("34%");
    expect(document.body.textContent ?? "").not.toContain("0 of 1200 files");

    act(() => root.unmount());
    container.remove();
  });

  test("closing the page puts it away without stopping an import under way", async () => {
    let finish: (job: ReturnType<typeof jobStatus>) => void = () => {};
    const importBatch = jest.fn(() => new Promise<ReturnType<typeof jobStatus>>((resolve) => (finish = resolve)));
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const draw = (open: boolean) =>
      act(async () => {
        root.render(createElement(VaultImportBody, { workspaceId: "w1" as never, open, startJob: async () => jobStatus(), importBatch, testIDPrefix: "settings-vault" }));
      });
    const click = (testID: string) =>
      act(async () => {
        (document.body.querySelector(`[data-testid="${testID}"]`) as HTMLElement).click();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

    await draw(true);
    await click("settings-vault-merge");
    await click("settings-vault-upload");
    expect(document.body.textContent ?? "").toContain("0 of 1 files uploaded");
    await draw(false);
    expect(document.body.querySelector('[data-testid="settings-vault-import"]')).toBeNull();
    await act(async () => finish(jobStatus({ completedBatches: [0], completedFiles: 1, createdFiles: 1, status: "complete" })));
    await draw(true);
    expect(document.body.textContent ?? "").toContain("Import complete");

    act(() => root.unmount());
    container.remove();
  });

  test("a note's picture is sent as a picture, before the note that now names it", async () => {
    const kept = { picked: mockPicked, crypto: globalThis.crypto, Blob: globalThis.Blob };
    // jsdom has neither of these whole; every browser the picker runs in does.
    Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
    globalThis.Blob = NodeBlob as unknown as typeof Blob;
    mockPicked = [mockFile("Export/a.md", "![plan](z.png)"), mockFile("Export/z.png", "a picture")];
    const importBatch = jest.fn(async (_batch: { files: { path: string; bytes: ArrayBuffer; picture?: true }[] }) =>
      jobStatus({ completedBatches: [0], completedFiles: 2, createdFiles: 2, totalFiles: 2, status: "complete" }));
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(createElement(VaultImportBody, { workspaceId: "w1" as never, startJob: async () => jobStatus(), importBatch, testIDPrefix: "settings-vault" }));
      });
      for (const testID of ["settings-vault-merge", "settings-vault-upload"]) {
        await act(async () => {
          (document.body.querySelector(`[data-testid="${testID}"]`) as HTMLElement).click();
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
      }
      const { files } = importBatch.mock.calls[0]![0];
      expect(files.map((file) => [file.path, file.picture])).toEqual([["z.png", true], ["a.md", undefined]]);
      expect(new TextDecoder().decode(files[1]!.bytes)).toMatch(/^!\[plan\]\(paste-[0-9a-f]{16}\.png\)$/);
    } finally {
      mockPicked = kept.picked;
      Object.defineProperty(globalThis, "crypto", { value: kept.crypto, configurable: true });
      globalThis.Blob = kept.Blob;
      act(() => root.unmount());
      container.remove();
    }
  });
});
