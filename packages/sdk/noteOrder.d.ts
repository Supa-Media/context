import type { NoteAggregate, NoteRow, PropertyCondition } from "./data.js";

type Properties = NoteRow["properties"];
type Value = Properties[string] | undefined;
type Operator = keyof Extract<PropertyCondition, object>;

export function numeric(value: Value): number | null;
export function valueMatches(value: Value, op: Operator, expected: string | number | boolean): boolean;
export function sortRank(value: Value): [0, number] | [1, string] | [2, ""];
export function compareSorted(a: string | number, b: string | number): -1 | 0 | 1;
export function ownValue(props: Properties, key: string): Value;
export function reduction(aggregate: NoteAggregate): {
  add(props: Properties): void;
  answer(): number | null;
};
