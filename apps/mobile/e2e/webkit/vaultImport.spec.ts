import { mkdir, writeFile } from "node:fs/promises";
import { expect, test, type FileChooser } from "@playwright/test";

/**
 * Hands the chooser a folder without waiting for Playwright to say it is done. For a folder, 1.56 starts listening
 * for the page's `input` event and hands the files over at the same time; when the files win it waits for an event
 * that has already been (as its code reads; a run on 2026-12-25 spent 26 s there, over a page that was ready). What the
 * page shows next is the proof: files that never arrive fail the very next line.
 */
function chooseFolder(chooser: FileChooser, folder: string): void {
  void chooser.setFiles(folder).catch(() => undefined);
}

test("a chosen directory reaches the ready state and uploads", async ({
  page,
}, testInfo) => {
  const vault = testInfo.outputPath("My Vault");
  await mkdir(`${vault}/Notes`, { recursive: true });
  await writeFile(`${vault}/Notes/hello.md`, "# Hello\n");
  await writeFile(`${vault}/cover.png`, Buffer.from([137, 80, 78, 71]));

  await page.goto("/e2e-fixture?screen=vault-import");
  const chooserPromise = page.waitForEvent("filechooser");
  await page.getByTestId("fixture-vault-merge").click();
  const chooser = await chooserPromise;
  await expect(page.getByText("Reading…", { exact: true })).toBeVisible();
  chooseFolder(chooser, vault);

  await expect(
    page.getByText("Ready to import", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/2 files ·/)).toBeVisible();
  await expect(
    page.getByText("Add to my notes", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/Keep this tab open while it uploads/),
  ).toBeVisible();

  await page.getByTestId("fixture-vault-upload").click();
  await expect(page.getByText("Import complete", { exact: true })).toBeVisible();
  await expect(page.getByText("2 files uploaded", { exact: true })).toBeVisible();
});

test("replacement accepts the destructive acknowledgement regardless of casing", async ({
  page,
}, testInfo) => {
  const vault = testInfo.outputPath("Replacement Vault");
  await mkdir(vault, { recursive: true });
  await writeFile(`${vault}/new.md`, "# New\n");

  await page.goto("/e2e-fixture?screen=vault-import");
  await page.getByTestId("fixture-vault-replace").click();

  await expect(page.getByText("Every file here is deleted", { exact: true })).toBeVisible();
  await expect(page.getByText(/This can't be undone/)).toBeVisible();
  await expect(page.getByTestId("fixture-vault-choose")).toBeDisabled();

  const confirmation = page.getByTestId("fixture-vault-replace-confirmation");
  await confirmation.fill("I understand this");
  await expect(page.getByTestId("fixture-vault-choose")).toBeDisabled();
  await confirmation.fill("  i UnDeRsTaNd  ");
  await expect(page.getByTestId("fixture-vault-choose")).toBeEnabled();

  const chooserPromise = page.waitForEvent("filechooser");
  await page.getByTestId("fixture-vault-choose").click();
  const chooser = await chooserPromise;
  chooseFolder(chooser, vault);
  await expect(page.getByText("Replace everything", { exact: true })).toBeVisible();
  await page.getByTestId("fixture-vault-upload").click();
  await expect(page.getByText("1 file uploaded", { exact: true })).toBeVisible();
});
