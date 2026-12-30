import { parseSheet } from "../../sheets/csv.js";

export function sheetWriteProblem(args, content) {
  // A sheet is written whole only when it reads back as one: a broken row is told while the text is in hand
  // (`sheets/csv.js`, `docs/decisions/sheets.md`). Its rows are changed one by one with write action rows.
  if (Array.isArray(args.images) && args.images.length) return "a sheet (.csv) holds no images: save it again without images.";
  const parsed = parseSheet(content);
  if (parsed.tooLarge || parsed.errors.length) {
    const lines = parsed.errors.slice(0, 5).map((e) => (e.line ? `line ${e.line}: ` : "") + e.message).join("; ");
    return `nothing was written: fix the CSV, then save it again. It does not read back whole as a sheet: ${lines}.`;
  }
  return null;
}
