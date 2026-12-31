// A tool Context keeps may have a part only an app can do: `orient` says what an area is, `manage` sets one. The tool asks
// for that part by name, so it imports no app, and does without it (or says so) when no app here has it. The app gets
// what the tool was given and nothing more, so who may read or write what is decided where it always was.
import { partBindings } from "./bindings/parts.js";

/** `(name) => function | null`. Two apps with one name are refused, or a tool would do only one of them. */
export function partsOf(bindings) {
  return (name) => {
    const found = Object.entries(bindings()).filter(([, app]) => typeof app[name] === "function");
    if (found.length > 1) throw new TypeError(`Two apps with a part named ${name}: ${found.map(([id]) => id).join(", ")}`);
    return found[0]?.[1][name] ?? null;
  };
}

// Read when asked, never as this file loads: a part's own files may reach the tool that asks for it.
export const appPart = partsOf(() => partBindings);
