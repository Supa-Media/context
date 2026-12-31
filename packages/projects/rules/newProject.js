/** What a project's note says of its owner, priority and builder, and the lines a new one's save answers with. Pure. */
import { noteProperties } from "../../sdk/properties.js";
import { setNoteProperty } from "../../sdk/setProperty.js";

/** Whether `path` is under the archive. */
export const archived = (path) => path.toLowerCase().startsWith("archive/");

/** Whether `path` is a project's note that the owner fill and the field check apply to: anywhere but the archive or a `_` folder. */
export function projectFieldsApply(path) {
  return typeof path === "string" && !archived(path) && !path.split("/").slice(0, -1).some((part) => part.startsWith("_"));
}

/** A note's owner, as its front matter names it, or null. */
export function ownerIn(properties, field = "owner") {
  const value = properties?.[field];
  const first = Array.isArray(value) ? value.find((each) => typeof each === "string" && each.trim() !== "") : value;
  return typeof first === "string" && first.trim() !== "" ? first.trim() : null;
}

/** Which of owner, priority (P0 to P4) and builder a project's front matter leaves out, in that order. */
export function missingFields(properties) {
  const text = (value) => (Array.isArray(value) ? value.join(", ") : value === null || value === undefined ? "" : String(value)).trim();
  const missing = [];
  if (ownerIn(properties) === null) missing.push("owner");
  if (!/^p[0-4]$/i.test(text(properties?.priority))) missing.push("priority");
  if (text(properties?.builder) === "") missing.push("builder");
  return missing;
}

/** The answer's line for a project that leaves fields out, or null when none is missing. */
export function missingFieldsLine(missing) {
  if (!Array.isArray(missing) || missing.length === 0) return null;
  const words = missing.map((field) => (field === "priority" ? "priority (P0 to P4)" : field));
  const list = words.length === 1 ? words[0] : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
  return `project: no ${list} yet. Set ${missing.map((field) => `${field}:`).join(", ")} in its front matter.`;
}

/** `text` with a blank or missing `owner:` set to `owner`; unchanged where it names one, or cannot take it safely. */
export function withOwner(text, owner) {
  if (typeof text !== "string" || typeof owner !== "string" || owner.trim() === "") return text;
  if (ownerIn(noteProperties(text)) !== null) return text;
  const set = setNoteProperty(text, "owner", owner.trim());
  return "error" in set ? text : set.text;
}

/** The answer's line for what `writeLifecycleBeside` did, or null. */
export function lifecycleLine(result) {
  if (result === null || result === undefined) return null;
  if ("wrote" in result) return `lifecycle: ${result.wrote} written from the template, brief step active`;
  if (result.skipped === "no_template") return `lifecycle: none written, no lifecycle.csv above ${result.path} to copy`;
  if (result.skipped === "budget") return "lifecycle: no copy made within the template lookup limit. Check the nearest template before running a lifecycle backfill.";
  if (result.skipped === "visibility") return `lifecycle: none written, ${result.path} would not be seen as this note is`;
  return null;
}
