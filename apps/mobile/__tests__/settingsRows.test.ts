import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test } from "@jest/globals";

/**
 * SETTINGS IS ONE KIND OF ROW, ON THE HOME AND ON EVERY PAGE (Dev, 2026-12-22;
 * docs/decisions/app-and-console/settings-one-page.md).
 *
 * The home became rows in November and its pages kept their own cards, notes,
 * pills and buttons for a month, because nothing tied the two together. This
 * holds the tie: the home and every page draw `rows/SettingsRow`, and the
 * pieces the pages used to be made of do not come back.
 *
 * Sabotage record (temporary local edits, reverted; the named case failed):
 * 1. `import { Card }` added to `ActivityPanel.tsx`: "no settings page…" fails.
 * 2. `SettingsRow` import removed from `SettingsHome.tsx`: "the home…" fails.
 */

const SETTINGS = join(__dirname, "../features/console/settings");
const read = (path: string) => readFileSync(join(SETTINGS, path), "utf8");
const importsRows = (code: string) => /import \{[^}]*\bSettings(Row|Group|Page)\b[^}]*\} from "[^"]*rows\/SettingsRow"/.test(code);

/** What still says more than a row can: a yes to a plugin's access, and a DNS record that is wrong. */
const SAYS_MORE = new Map([
  ["panels/PluginGrantCard.tsx", "the consent before a plugin runs must name what it is given"],
  ["panels/DomainSetup.tsx", "a domain half set up has steps to follow and a problem to name"],
]);

/** Every drawn file under settings and in Organization's own settings, the row pieces themselves aside. */
const drawnIn = (folder: string) => (readdirSync(join(SETTINGS, folder), { recursive: true }) as string[]).map((file) => join(folder, file));
const FILES = [...drawnIn("."), ...drawnIn("../../../../../packages/organization/screens/settings")].filter((file) => file.endsWith(".tsx") && !file.startsWith("rows") && !SAYS_MORE.has(file));

describe("settings rows", () => {
  test("the home and its pages draw the same row", () => {
    const pages = ["home/SettingsHome.tsx", "panels/ActivityPanel.tsx", "panels/StorageCard.tsx", "panels/PluginsPanel.tsx", "panels/OverviewPanel.tsx", "panels/PremiumPanel.tsx"];
    expect(pages.filter((page) => !importsRows(read(page)))).toEqual([]);
  });

  test("no settings page goes back to cards, pills or its own buttons", () => {
    expect(FILES.length).toBeGreaterThan(20);
    expect(FILES.filter((file) => file.includes("organization/screens/settings/")).length).toBeGreaterThan(4);
    const offenders = FILES.flatMap((file) =>
      [...read(file).matchAll(/import \{([^}]*)\} from "[^"]*design\/components[^"]*"/g)]
        .flatMap((match) => match[1]!.split(",").map((name) => name.trim()))
        .filter((name) => ["Card", "Pill", "Hint", "Notice", "Eyebrow"].includes(name))
        .map((name) => `${relative(".", file)}: ${name}`),
    );
    expect(offenders).toEqual([]);
  });
});
