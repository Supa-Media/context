#!/usr/bin/env node
/**
 * Has Anthropic released a Claude model the bot model picker does not list?
 *
 * The picker reads `MODELS` in `packages/shared/src/botRunner.cjs`, kept by hand because every entry carries the price
 * the spend estimate and the helper classes use. Opus 5.6 and Sonnet 5.6 were missing from it until somebody noticed.
 * This compares it with the model table on Anthropic's public pricing page, which needs no key.
 *
 * A model counts as new when it is a later version than any listed model of its family, or its family is not listed.
 * Older models left out on purpose stay quiet, and so do rows marked retired or limited availability.
 *
 * Prints the report as Markdown, or nothing when the list is current. A page it cannot read fails the run: a changed
 * layout must never pass as "nothing new".
 */
import { pathToFileURL } from "node:url";

import botRunner from "../packages/shared/src/botRunner.cjs";

const PRICING_PAGE = "https://platform.claude.com/docs/en/about-claude/pricing.md";

/** `5.10` is later than `5.9`. */
function compareVersions(a, b) {
  const [x, y] = [a, b].map((version) => version.split(".").map(Number));
  return x[0] - y[0] || (x[1] ?? 0) - (y[1] ?? 0);
}

/** The page's generally available models, `{id, label, family, version, inPerM, outPerM}`, or an error if it has no table. */
export function modelsOnPage(markdown) {
  const lines = markdown.split("\n");
  const head = lines.findIndex((line) => /^\|\s*Model\s*\|\s*Base input tokens\s*\|.*\|\s*Output tokens\s*\|\s*$/i.test(line));
  if (head === -1) throw new Error("The pricing page has no model table this check can read.");
  const models = new Map();
  for (const line of lines.slice(head + 2)) {
    if (!line.startsWith("|")) break;
    const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
    if (/retired|limited availability/i.test(cells[0])) continue;
    const name = cells[0].match(/^Claude ([A-Z][a-z]+) (\d+(?:\.\d+)?)(?=\s|$)/);
    const [inPerM, outPerM] = [cells[1], cells.at(-1)].map((cell) => Number(cell.match(/^\$(\d+(?:\.\d+)?) \/ MTok/)?.[1] ?? NaN));
    if (!name || !Number.isFinite(inPerM) || !Number.isFinite(outPerM)) {
      throw new Error("The pricing page has a model row this check can't read.");
    }
    const [, family, version] = name;
    const id = `claude-${family.toLowerCase()}-${version.replace(".", "-")}`;
    // A model priced by prompt length has a row per tier, the base price first.
    if (!models.has(id)) models.set(id, { id, label: `Claude ${family} ${version}`, family: family.toLowerCase(), version, inPerM, outPerM });
  }
  return [...models.values()];
}

/** The models on the page that are newer than everything the picker lists in their family. */
export function newModels(onPage, listed) {
  const claude = listed.filter((model) => model.provider === "anthropic");
  if (!onPage.some((model) => claude.some(({ id }) => id === model.id))) {
    throw new Error("The pricing page names none of the picker's Claude models, so the comparison means nothing.");
  }
  const newest = new Map();
  for (const { id } of claude) {
    const [, family, major, minor] = id.match(/^claude-([a-z]+)-(\d+)(?:-(\d+))?$/) ?? [];
    if (!family) throw new Error(`The picker lists ${id}, which this check can't read.`);
    const version = minor ? `${major}.${minor}` : major;
    if (!newest.has(family) || compareVersions(version, newest.get(family)) > 0) newest.set(family, version);
  }
  return onPage.filter(({ family, version }) => !newest.has(family) || compareVersions(version, newest.get(family)) > 0);
}

export function reportOf(missing) {
  if (missing.length === 0) return "";
  return [
    "Anthropic lists these Claude models, and the bot model picker does not:",
    "",
    ...missing.map(({ id, label, inPerM, outPerM }) => `- ${label} (\`${id}\`), $${inPerM} in / $${outPerM} out per million tokens`),
    "",
    `To add one, put it in \`MODELS\` in \`packages/shared/src/botRunner.cjs\`. Check the model ID and price on ${PRICING_PAGE.replace(/\.md$/, "")} first, and that the Claude Code version in the bot runner's image supports it.`,
    "",
  ].join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const response = await fetch(PRICING_PAGE, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`The pricing page answered ${response.status}.`);
  process.stdout.write(reportOf(newModels(modelsOnPage(await response.text()), botRunner.MODELS)));
}
