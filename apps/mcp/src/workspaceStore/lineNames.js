/** Every name an `owner:`, `builder:` or `assignee:` value holds: `"Steve Jobs (co-owner Bug Basher)"` → both. */
export function namesIn(value) {
  const text = Array.isArray(value) ? value.filter((each) => typeof each === "string").join(", ") : typeof value === "string" ? value : "";
  return text
    .replace(/[()[\]]/g, ",")
    .split(/,|;|\/|\band\b|\bwith\b|\bco-owner\b|\bco-builder\b/i)
    .map((each) => each.replace(/^\s*@?/, "").trim())
    .filter((each) => each !== "");
}
