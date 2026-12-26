import { useMemo } from "react";
import { ComputersList } from "../console/computers/ComputersList";
import { computersActionsOf, type ComputersActions } from "../console/computers/computersActions";
import { machineFixtureSource } from "../tex/page/texMachineFixture";

/**
 * The Computers side panel on the offline fixture's machines, for screenshots:
 * `/e2e-fixture?screen=rail-frame&at=computers`. A laptop that is online, a
 * computer that asked to connect and waits for its yes, a server that is
 * asleep, and a code (`KQ7-4MP`) waiting behind Add. Every name is made up,
 * and every answer changes only the fixture's own copy.
 *
 * `&computers=` draws one of the panel's other states:
 *
 * - `empty`: somebody who has never had a computer.
 * - `failed`: the list couldn't be read; Try again is offered.
 * - `states`: one computer in each state that is not plain online (waiting for
 *   its yes, needs a sign-in, paused, offline), and one whose runner is too old
 *   for "When I'm away" and "Whose bots?" (`m-old`).
 * - `long`: a computer with a very long name, online and waiting.
 * - `kept`: a server only for its owner's bots (`m-vm`), and a laptop that isn't (`m-mbp`), with the question drawn.
 * - `shared`, `shared-empty`: a shared workspace's computers, and none yet.
 *
 * `&open=<id>` starts with that computer's row open (`m-mbp`, `m-new`,
 * `m-old`, `m-long`), and `&open=add` starts on Add.
 */
export type ComputersFixtureState = "empty" | "failed" | "states" | "long" | "kept" | "kept-all";

const LONG_NAME = "Juniper's very long named MacBook Pro in the upstairs studio (second desk)";

function actionsFor(state: string | undefined): ComputersActions {
  const through = (source: ReturnType<typeof machineFixtureSource>) => computersActionsOf(source, () => {});
  if (state === "empty") return through(machineFixtureSource("empty", { pairing: true }));
  if (state === "failed") return { ...through(machineFixtureSource("empty")), machines: async () => ({ kind: "failed" }) };
  if (state === "states")
    return through(
      machineFixtureSource("states", {
        pairing: true,
        edit: (page) => {
          const vm = page.machines.find((m) => m.id === "m-vm");
          if (vm) page.machines.push({ ...vm, id: "m-old", name: "old-server", state: "online", since: undefined, when: "always", bots: "none", canAway: false, canBots: false });
        },
      }),
    );
  if (state === "kept" || state === "kept-all")
    return through(
      machineFixtureSource("full", {
        pairing: true,
        edit: (page) => {
          const vm = page.machines.find((m) => m.id === "m-vm");
          if (vm) Object.assign(vm, { name: "bots-server", dedicated: true, canKeepAll: true, bots: state === "kept" ? "mine" : "workspace" });
        },
      }),
    );
  if (state === "long")
    return through(
      machineFixtureSource("full", {
        pairing: true,
        edit: (page) => {
          const [first, second] = page.machines;
          if (first) Object.assign(first, { id: "m-long", name: LONG_NAME, running: [] });
          if (second) Object.assign(second, { id: "m-new", name: `${LONG_NAME} two`, state: "pending", code: "LNG-4MP" });
        },
      }),
    );
  return through(
    machineFixtureSource("offline", {
      pairing: true,
      edit: (page) => {
        const vm = page.machines.find((m) => m.id === "m-vm");
        // After the laptop, before the server that is asleep: the one that needs the person is not last.
        if (vm) page.machines.splice(1, 0, { ...vm, id: "m-new", name: "Juniper's MacBook Air", kind: "mac", os: "macOS", state: "pending", since: undefined, code: "JNP-2AR" });
      },
    }),
  );
}

export function ComputersPanelBody({ state, open }: { state?: string; open?: string }) {
  const shared = state === "shared" || state === "shared-empty";
  const actions = useMemo(() => actionsFor(state === "shared" ? "kept" : state === "shared-empty" ? "empty" : state), [state]);
  return <ComputersList actions={actions} {...(shared ? { sharedName: "Harbor Studio" } : { onOpenSettings: () => {} })} pollMs={0} offerKept={state === "kept" || shared} {...(open === undefined ? {} : { startAt: open === "add" ? { add: true } : { open } })} />;
}
