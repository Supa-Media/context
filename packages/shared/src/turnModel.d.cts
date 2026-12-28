/** Types for `turnModel.cjs`; see that file for the reasons. */
type Props = Record<string, unknown> | null | undefined;
export declare function computerModelOf(props: Props, start: { quick: boolean; person: boolean }, settings?: object): string | null;
export declare function texPlaceOf(props: Props): "computer" | "worker" | null;
export declare function texTurnModelOf(props: Props): string | null;
