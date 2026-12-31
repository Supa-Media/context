// What every declaration in an app's manifest is read with (`app.js`, `offers.js`).
export function check(ok, key) {
  if (!ok) throw new TypeError("Invalid app manifest " + key);
}

// Read only own data properties. A manifest carries no handlers or getters.
function read(value, key) {
  const entry = Object.getOwnPropertyDescriptor(value, key);
  check(entry?.enumerable && Object.hasOwn(entry, "value"), key);
  return entry.value;
}

export function record(value, keys) {
  check(value && typeof value === "object" && [null, Object.prototype].includes(Object.getPrototypeOf(value)) &&
    Reflect.ownKeys(value).length === keys.length, "object");
  return Object.fromEntries(keys.map(key => [key, read(value, key)]));
}

export function list(key, items, max, parse, identity = item => typeof item === "string" ? item : item.id) {
  check(Array.isArray(items) && items.length <= max && Reflect.ownKeys(items).length === items.length + 1, key);
  const result = Array.from({ length: items.length }, (_, i) => parse(read(items, i)));
  check(new Set(result.map(identity)).size === result.length, key);
  return Object.freeze(result);
}

export const identifier = id => typeof id === "string" && /^[a-z][a-z0-9_.-]{0,63}$/.test(id);

export const property = key => typeof key === "string" && /^[A-Za-z][A-Za-z0-9_. -]{0,63}$/.test(key) &&
  key.trim() === key && !Object.hasOwn(Object.prototype, key);
