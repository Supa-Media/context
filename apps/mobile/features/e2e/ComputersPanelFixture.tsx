import { useMemo } from "react";
import { ComputersList } from "../console/computers/ComputersList";
import { computersActionsOf } from "../console/computers/computersActions";
import { machineFixtureSource } from "../tex/page/texMachineFixture";

/**
 * The Computers side panel on the offline fixture's machines, for screenshots:
 * `/e2e-fixture?screen=rail-frame&at=computers`. A laptop that is online and a
 * server that is asleep, and a code (`KQ7-4MP`) waiting behind Add. Every name
 * is made up, and every answer changes only the fixture's own copy.
 */
export function ComputersPanelBody() {
  const actions = useMemo(() => computersActionsOf(machineFixtureSource("offline", { pairing: true }), () => {}), []);
  return <ComputersList actions={actions} onOpenSettings={() => {}} pollMs={0} />;
}
