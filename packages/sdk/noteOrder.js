const decimal = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?$/;
function numeric(value) {
  if (typeof value !== "string" || !decimal.test(value)) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function matches(value, op, expected) {
  if (op === "exists") return (value !== undefined) === expected;
  if (op === "contains") return Array.isArray(value) ? value.includes(expected) : value?.includes(expected) === true;
  if (typeof value !== "string") return false;
  const actual = typeof expected === "number" ? numeric(value) : value;
  if (actual === null) return false;
  const right = typeof expected === "boolean" ? String(expected) : expected;
  switch (op) {
    case "eq": return actual === right;
    case "ne": return actual !== right;
    case "lt": return actual < right;
    case "lte": return actual <= right;
    case "gt": return actual > right;
    case "gte": return actual >= right;
    default: return false;
  }
}

// A fixed class order keeps mixed columns transitive. Missing values and
// lists come last in both directions. Equal prices break ties by note ID.
function rank(value) {
  if (typeof value !== "string") return [2, ""];
  const number = numeric(value);
  return number === null ? [1, value] : [0, number];
}
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const own = (props, key) => Object.hasOwn(props, key) ? props[key] : undefined;

// Aggregate inside the same bounded, authorized pass, before sorting or paging.
function reduction({ op, field }) {
  let n = 0;
  let value = 0;
  return {
    add(props) {
      if (op === "count") { n++; return; }
      const x = numeric(own(props, field));
      if (x === null) return;
      if (op === "min") value = n ? Math.min(value, x) : x;
      else if (op === "max") value = n ? Math.max(value, x) : x;
      else value += x;
      n++;
    },
    answer() {
      if (op === "count") return n;
      if (!n && op !== "sum") return null;
      return op === "avg" ? value / n : value;
    },
  };
}

export { numeric, matches as valueMatches, rank as sortRank, compare as compareSorted, own as ownValue, reduction };
