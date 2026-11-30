/** Types for `labSandboxGate.cjs`; see that file. */

export declare const LAB_SANDBOX_KEY: "LAB_SANDBOX_GATE";
export declare function sandboxGateOf(env: unknown): ({ record: (entry: object) => void } & Record<string, unknown>) | null;
export declare const NO_MACHINE: RegExp;
export declare function sandboxRefusesTool(env: unknown, name: unknown): boolean;
export declare function sandboxPrecheck(env: unknown, precheck: unknown, args: unknown): Promise<unknown>;
export declare function answerSandboxedWith(answerer: ((env: unknown, call: unknown) => Promise<unknown>) | null): void;
export declare function sandboxedTool(env: unknown, call: unknown): Promise<unknown>;
