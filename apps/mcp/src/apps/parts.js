// A tool Context keeps may have a part only an app can do: `orient` says what an area is, `manage` sets one. The tool asks
// for that part by name, so it imports no app, and does without it (or says so) when no app here has it. The app gets
// what the tool was given and nothing more, so who may read or write what is decided where it always was.
import { partBindings } from "./bindings/parts.js";
import { appSwitches } from "./switch.js";

/** `(name) => {app, part} | null`. Two apps with one name are refused, or a tool would do only one of them. */
function finder(bindings) {
  return (name) => {
    const found = Object.entries(bindings()).filter(([, app]) => typeof app[name] === "function");
    if (found.length > 1) throw new TypeError(`Two apps with a part named ${name}: ${found.map(([id]) => id).join(", ")}`);
    return found.length === 0 ? null : { app: found[0][0], part: found[0][1][name] };
  };
}

/** `(name) => function | null`, whether or not the app is on. */
export const partsOf = (bindings) => (name) => finder(bindings)(name)?.part ?? null;

/** The same for one workspace, `(store, name)`: null too where its owner has the app off. Reads the switch, so ask only when the part is about to be used. */
export function partsHere(bindings, switches = appSwitches) {
  return async (store, name) => {
    const found = finder(bindings)(name);
    return found !== null && (await switches(store)({ id: found.app })()) ? found.part : null;
  };
}

// Read when asked, never as this file loads: a part's own files may reach the tool that asks for it.
export const appPart = partsOf(() => partBindings);
export const appPartHere = partsHere(() => partBindings);
