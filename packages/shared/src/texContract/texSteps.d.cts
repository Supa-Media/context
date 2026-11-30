/** Types for `texSteps.cjs`; see that file. */

export interface TexStepDef {
  /** The Tex config node id. */
  id: string;
  label: string;
  /** The Tex config model key. */
  model: string;
  on: boolean;
}

export declare const TEX_STEPS: readonly TexStepDef[];
export declare const FALLBACKS: readonly (readonly [step: string, model: string])[];
export declare function texStepForModel(model: string): string | null;
