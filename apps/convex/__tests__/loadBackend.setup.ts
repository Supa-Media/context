/** Loads every function module, once per worker: `cleanup.setup.ts` keeps this file loaded and says why it exists. */
import { modules } from "../test.setup";

await Promise.all(Object.values(modules).map((load) => load()));
export {};
