import { CONSOLE_ROUTE } from "../features/auth/redirect";
import { openedWith } from "../features/shareIn/address";
import { shareArrived } from "../features/shareIn/arrived";

export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  const destination = openedWith(path, CONSOLE_ROUTE);
  if (destination.kind === "page") return destination.path;
  shareArrived(destination.url);
  return CONSOLE_ROUTE;
}
