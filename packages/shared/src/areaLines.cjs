"use strict";

/**
 * The lines an area's `about.md` is made of, and how a metric is written in one. The words are Context's: the data
 * pages, the org chart and the bots' screens read and write them with no Areas app here. Which folders are areas, and
 * what each one's lines come to, is Areas' (`packages/areas/rules`).
 *
 * Pure and dependency-free beyond the modes, so the app, the gateway and an app package read a line the same way.
 */

const { MODE_ORDER } = require("./areaBots.cjs");

/** Says outright whether a folder is an area: `area: false` keeps a folder in the Areas folder plain. */
const AREA_KEY = "area";

/** The three mode labels, in the order they are drawn. Labels, never rules. */
const MODES = MODE_ORDER;

/**
 * How an area helps the workspace's objective, one word in its `about.md`,
 * `contributes: drives` (Dev2, 2026-11-29: an optional detail in the side
 * panel, never on the card). A word, never a sum: no number is added up
 * from an area into the objective.
 */
const CONTRIBUTIONS = Object.freeze([
  { word: "adds up", detail: "Its number is part of the objective's number." },
  { word: "converts", detail: "Turns people it reaches into the objective's people." },
  { word: "drives", detail: "Should move the objective; a hunch until the numbers show it." },
  { word: "protects", detail: "A limit to keep while chasing the objective, like a margin floor." },
  { word: "comes first", detail: "Has to happen before other areas can move." },
]);

/** A line that says one thing; a list says its first item. */
function text(value) {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return String(value[0] ?? "").trim();
  return "";
}

/** A list line. A plain string is one item: a metric or a rule is a sentence, and its commas are its own. */
function list(value, commas = false) {
  const raw = Array.isArray(value) ? value : typeof value === "string" && value.trim() !== "" ? (commas ? value.split(",") : [value]) : [];
  return raw.map((item) => String(item).trim()).filter((item) => item !== "");
}

/**
 * `Name · target 2 days` → name and target; a line with no target is all name.
 * Also reads `Name, target 2 days`, the form written by hand in a block list.
 */
function parseMetric(line) {
  const at = line.search(/\s*[,·]\s*(proposed\s+)?target\s+/i);
  if (at === -1) return { name: line.trim(), target: null };
  const rest = line.slice(at);
  const proposed = /^\s*[,·]\s*proposed\s/i.test(rest);
  const target = rest.replace(/^\s*[,·]\s*(proposed\s+)?target\s+/i, "").trim();
  const metric = { name: line.slice(0, at).trim(), target: target === "" ? null : target };
  return proposed && metric.target !== null ? { ...metric, proposed: true } : metric;
}

/**
 * The same line as the gateway reads it for bots, where a target follows a middle dot only and a comma is part of the
 * name: `Monthly cost · target under $600` → `{name: "Monthly cost", target: "under $600"}`; null for a blank line. It
 * differs from `parseMetric` until somebody decides otherwise (`packages/areas/tests/bothReadings.test.mjs`).
 */
function metricOfLine(line) {
  const said = text(line);
  if (said === "") return null;
  const match = /^(.*?)\s*·\s*(proposed\s+)?target\s+(.+)$/i.exec(said);
  if (!match) return { name: said, target: null };
  const metric = { name: match[1].trim(), target: match[3].trim() };
  return match[2] ? { ...metric, proposed: true } : metric;
}

/**
 * The line a metric is written as, in the seat's `metrics: [...]`. An inline
 * list item cannot hold a comma (`setProperty.js` refuses it, and the save
 * failed with "cannot hold a comma"), so the target follows a middle dot and
 * a thousands comma is dropped: `under $1,000` is written `under $1000`.
 */
function metricLine(metric) {
  const name = metric.name.trim().replace(/,/g, "");
  const target = (metric.target?.trim() ?? "").replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/,/g, "");
  return target === "" ? name : `${name} · ${metric.proposed === true ? "proposed " : ""}target ${target}`;
}

/**
 * An area's metrics as its `about.md` says them. The seat's own line is
 * `metrics: [Name · target over $5]`, its first item the area's one metric.
 * A `metric:` line (and a `target:` beside it) is read too, as the data
 * sources design review sketches it, and wins over `metrics:`: it is the
 * area's one metric, and any `metrics:` item of another name follows it.
 * Saving the seat writes the `metrics:` line and removes those two
 * (`seatChanges`), so the area says its metric once.
 */
function metricsOf(props) {
  const listed = list(props.metrics).map(parseMetric);
  const single = text(props.metric);
  if (single === "") return listed;
  const said = parseMetric(single);
  const target = text(props.target);
  const first = target === "" ? said : { name: said.name, target };
  const key = first.name.toLowerCase();
  return [first, ...listed.filter((metric) => metric.name.trim().toLowerCase() !== key)];
}

/**
 * A metric's name as it is matched, between an area's line and a metric
 * note's `metric:`: any case, runs of spaces as one, and without commas,
 * which a seat line cannot hold (`metricLine` drops them), so "Revenue, net"
 * picked is still found as "Revenue net".
 */
function metricKey(name) {
  return name.replace(/,/g, "").trim().replace(/\s+/g, " ").toLowerCase();
}

module.exports = { AREA_KEY, CONTRIBUTIONS, MODES, list, metricKey, metricLine, metricOfLine, metricsOf, parseMetric, text };
