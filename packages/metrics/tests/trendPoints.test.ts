import * as rule from "../rules/trendPoints";
import moved from "./moved.cjs";
import { asItWas } from "./asItWas";

asItWas("trendPoints", moved.DATA, rule);
