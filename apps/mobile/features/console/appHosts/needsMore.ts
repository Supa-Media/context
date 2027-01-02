/**
 * The props a console component can't do without, and an app's contract (`packages/<app>/host/<group>.d.ts`) doesn't ask for.
 *
 * The `Fits` line in each `appHosts` file shows that what the console supplies can stand in for the contract. A contract
 * declares a component that is handed the console's own values back as a method, which TypeScript compares loosely, so a
 * prop the console starts to need would pass there and be missing when the page is drawn. Here each component's required
 * props have to be props the contract names. Each file here ends with a line of it, and a
 * line that fails names the component.
 *
 * Only types: nothing loads this file. `appBoundary.test.ts` fails when a contract has no line.
 */
type Props<T> = T extends (props: infer Given, ...rest: never[]) => unknown ? Given : never;
type Needed<T> = { [Key in keyof T]-?: object extends Pick<T, Key> ? never : Key }[keyof T];
type Named<T> = T extends unknown ? keyof T : never;
export type NeedsMore<Host, Contract> = {
  [Name in keyof Contract & keyof Host & Capitalize<string>]: [Exclude<Needed<Props<Host[Name]>>, Named<Props<Contract[Name]>>>] extends [never] ? never : Contract[Name] extends (props: never) => unknown ? Name : never;
}[keyof Contract & keyof Host & Capitalize<string>];
export type Nothing<Name extends never> = Name;
