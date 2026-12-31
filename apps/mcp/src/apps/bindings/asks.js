// Apps that keep asks on their own notes (`../objectAsks.js`). Kept apart from `object.js`: mail and Needs you read it.
import { projectAsks } from "../../projects/object/projectAsks.js";
import { objectAsks } from "../objectAsks.js";

export const appAsks = objectAsks([projectAsks]);
