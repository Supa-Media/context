import * as rule from "../rules/targets";
import moved from "./moved.cjs";
import { asItWas } from "./asItWas";

asItWas("targets", moved.DATA, rule);
