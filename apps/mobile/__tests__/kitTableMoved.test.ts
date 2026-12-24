/**
 * The table family of the UI standardization (SUPA-337): one kit Table. The staff console's own
 * TableHead and TableRow moved into `features/design/components/Table` unchanged, and every table
 * that drew them now takes them from the kit. The list only grows, one batch at a time, until no
 * screen draws its own table.
 */
import { describe, expect, it } from "@jest/globals";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const MOVED = [
  "features/admin/ActivitySection.tsx",
  "features/admin/AgentSection.tsx",
  "features/admin/AiCostsAccount.tsx",
  "features/admin/AiCostsTables.tsx",
  "features/admin/AiKit.tsx",
  "features/admin/AiViews.tsx",
  "features/admin/EncryptionWorkspaces.tsx",
  "features/admin/EstateSection.tsx",
  "features/admin/IndexRows.tsx",
  "features/admin/ReferralsView.tsx",
  "features/admin/RosterCard.tsx",
  "features/admin/SearchSection.tsx",
  "features/admin/TokenUsageSection.tsx",
  "features/admin/UsageParts.tsx",
  "features/admin/WaitlistRows.tsx",
  "features/admin/rosterSort.ts",
];

const root = join(__dirname, "..");
const read = (file: string) => readFileSync(join(root, file), "utf8");

describe("tables moved onto the kit Table", () => {
  it.each(MOVED)("%s takes its table from the kit", (file: string) => {
    expect(read(file)).toMatch(/from "\.\.\/design\/components\/Table"/);
  });

  it("the staff console no longer draws its own table", () => {
    for (const name of readdirSync(join(root, "features/admin"))) {
      if (!/\.tsx?$/.test(name)) continue;
      const source = read(`features/admin/${name}`);
      expect(source).not.toMatch(/export function Table(Head|Row)\b/);
      expect(source).not.toMatch(/export interface Column\b/);
    }
  });

  it("the kit exports the Table", () => {
    const index = read("features/design/index.ts");
    expect(index).toContain(
      'export { TableHead, TableRow } from "./components/Table";',
    );
    expect(read("features/design/components/Table.tsx")).toMatch(
      /export function TableHead\b[\s\S]*export function TableRow\b/,
    );
  });

  it("the roster keeps its sort buttons' testIDs", () => {
    expect(read("features/admin/RosterCard.tsx")).toContain(
      'sortTestID="admin-sort"',
    );
  });

  it("a data source's files and latest rows are the kit table, and the kit list row on a phone", () => {
    const parts = read("features/console/files/data/SourceParts.tsx");
    expect(parts).toMatch(/from "\.\.\/\.\.\/\.\.\/design\/components\/Table"/);
    expect(parts).toMatch(/from "\.\.\/\.\.\/\.\.\/design\/components\/ListRow"/);
    expect(parts).not.toMatch(/\bmini(Row|Head|Th|Td)\b/);
  });

  it("the Indexes rows are kit rows under the kit head, not rows of their own", () => {
    const rows = read("features/admin/IndexRows.tsx");
    expect(rows).toMatch(/<TableRow\b/);
    expect(rows).not.toMatch(/styles\.t[rd]\b/);
  });
});
