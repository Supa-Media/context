import { PhoneShellFixture } from "../features/e2e/PhoneShellFixture";

// SCRATCH (SUPA-409): load only the phone screen; the full fixture list assumes a browser. Never merge.
const eu = (globalThis as { ErrorUtils?: { getGlobalHandler(): (e: Error, f?: boolean) => void; setGlobalHandler(h: (e: Error, f?: boolean) => void): void } }).ErrorUtils;
if (eu) {
  const before = eu.getGlobalHandler();
  eu.setGlobalHandler((e, f) => { console.error("SCRATCH-STACK " + e.message + " :: " + String(e.stack).slice(0, 3000)); before(e, f); });
}

export default function E2EFixtureRoute() {
  return <PhoneShellFixture />;
}
