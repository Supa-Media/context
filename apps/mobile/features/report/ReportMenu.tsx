import { useState } from "react";
import { MoreMenu } from "../design/components/MoreMenu";
import { ReportDialog } from "./ReportDialog";
import type { ReportPerson, ReportTarget } from "./model";

/**
 * The ••• at the top right of something another person shared with you, which
 * holds "Report or block" (Dev, 2026-12-24: a Report beside every row of the
 * list was in the way). One press opens the menu, the next `ReportDialog`.
 */
export function ReportMenu({ target, person, touch, testID }: { target: ReportTarget; person: ReportPerson | null; touch: boolean; testID: string }) {
  const [reporting, setReporting] = useState(false);
  return (
    <>
      <MoreMenu items={[{ id: "report", label: person === null ? "Report" : "Report or block", testID: `${testID}-report` }]} onSelect={() => setReporting(true)} touch={touch} testID={testID} />
      {reporting ? <ReportDialog target={target} person={person} onClose={() => setReporting(false)} /> : null}
    </>
  );
}
