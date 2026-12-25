/** Types for `planModel.cjs`; see that file. */

export type PlanState = "used" | "none" | "refused";
export type PlanWhy = "off" | "no environment" | "bad environment" | "no sign-in" | "resting" | "not a sign-in request" | "bot limit";

export declare const PLAN_MODEL_PATH: string;
export declare const PLAN_MODEL_API_PATHS: readonly string[];
export declare const PLAN_HARNESS_HEADER: string;
export declare const PLAN_HARNESSES: readonly string[];
export declare const PLAN_HEADER: string;
export declare const PLAN_STATES: readonly PlanState[];
export declare const PLAN_FORWARDED_HEADERS: readonly string[];
export declare const PLAN_SIGN_IN_BETA: string;
export declare const PLAN_WHYS: readonly PlanWhy[];
