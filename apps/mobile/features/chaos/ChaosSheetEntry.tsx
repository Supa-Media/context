import { lazyView } from "../app/lazyView";
import { useChaosView } from "./ChaosContext";
import { scoreShown } from "./chaosModel";

const Sheet = process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
  ? lazyView(() => import("./ChaosPopover").then((m) => m.ChaosSheet), NoPlaceholder)
  : // eslint-disable-next-line @typescript-eslint/no-require-imports
    require("./ChaosPopover").ChaosSheet;

function NoPlaceholder() { return null; }

export function ChaosSheet() {
  const view = useChaosView();
  if (view === undefined || view.panel !== "sheet" || !scoreShown(view.result)) return null;
  return <Sheet />;
}
