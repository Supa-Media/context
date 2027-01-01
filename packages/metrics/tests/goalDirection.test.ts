import * as rule from "../rules/goalDirection";
import moved from "./moved.cjs";
import { asItWas } from "./asItWas";

asItWas("goalDirection", moved.AREAS, rule);
