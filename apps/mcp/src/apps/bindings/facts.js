// Apps that answer questions inside the workspace object (`../objectFacts.js`). Kept apart from `object.js`: the gateway
// reads these names too, and must not load what runs only in the object.
import { projectFacts } from "../../projects/object/projectFacts.js";
import { objectFacts } from "../objectFacts.js";

export const appFacts = objectFacts([projectFacts]);
