/** The project panel's steps, old and rebuilt, drawn from the same props, for a test that runs on both. It goes with the old ones (SUPA-542). */
import { createElement, type ComponentProps } from "react";
import { LifecycleStatus } from "../screens/old/LifecycleStatus";
import { Steps } from "../screens/PanelSteps";

type Props = ComponentProps<typeof LifecycleStatus>;
const OWN = "projects/harbor/lifecycle.csv";

function Rebuilt({ steps, status = "", me = [], problem = null, phone = false, from = null, noInbox = [], onOpen, onEdit, onApprove, onStart, onSkip, onBlock, onUnblock }: Props) {
  const none = async () => false;
  const changes = onStart ?? onSkip ? { onStart: onStart ?? (() => undefined), onSkip: onSkip ?? none, onBlock: onBlock ?? none, onUnblock: onUnblock ?? (() => undefined) } : undefined;
  return createElement(Steps, { steps, status, me, problem, phone, path: from ?? OWN, own: OWN, noInbox, onOpen, onEdit: () => onEdit?.(), onApprove: onApprove ?? (() => undefined), ...(changes === undefined ? {} : { changes }) });
}

export const STEPS_VERSIONS: [string, (props: Props) => ReturnType<typeof LifecycleStatus>][] = [
  ["old", LifecycleStatus],
  ["rebuilt", Rebuilt],
];
