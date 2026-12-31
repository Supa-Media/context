/** A project panel's steps with only what a test cares about given, for the tests that draw them without a sheet to read. */
import { createElement } from "react";
import type { LifecycleStep } from "../screens/logic/lifecycle";
import type { StepActions } from "../screens/logic/useLifecycleSheet";
import { Steps, type StepsProps } from "../screens/PanelSteps";

const OWN = "projects/harbor/lifecycle.csv";

interface Props extends Partial<Pick<StepsProps, "status" | "me" | "problem" | "phone" | "noInbox" | "onApprove"> & StepActions> {
  readonly steps: readonly LifecycleStep[];
  readonly onOpen: (path: string) => void;
  /** The folder's sheet, for a project with none of its own. */
  readonly from?: string | null;
  readonly onEdit?: () => void;
  readonly onStart?: () => void;
}

export function LifecycleSteps({ steps, status = "", me = [], problem = null, phone = false, from = null, noInbox = [], onOpen, onEdit, onApprove, onStart, onSkip, onBlock, onUnblock }: Props) {
  const none = async () => false;
  const changes = onStart ?? onSkip ? { onStart: onStart ?? (() => undefined), onSkip: onSkip ?? none, onBlock: onBlock ?? none, onUnblock: onUnblock ?? (() => undefined) } : undefined;
  return createElement(Steps, { steps, status, me, problem, phone, path: from ?? OWN, own: OWN, noInbox, onOpen, onEdit: () => onEdit?.(), onApprove: onApprove ?? (() => undefined), ...(changes === undefined ? {} : { changes }) });
}
