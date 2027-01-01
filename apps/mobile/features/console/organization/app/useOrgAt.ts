import { useOptionalGlobalSearchParams } from "../../../app/useOptionalLocalSearchParams";
import { useFocusedRoute } from "../../../app/useFocusedRoute";
import { orgAddressFrom, orgParamsAt, orgSlugFrom, type OrgAddress } from "./orgAddress";

/** What the address asks the Organization app to show, or null on any other page. */
export function useOrgAt(pathname: string): OrgAddress | null {
  const params = useOptionalGlobalSearchParams<Record<string, string | string[]>>();
  const focused = useFocusedRoute();
  return orgSlugFrom(pathname) === null ? null : orgAddressFrom(orgParamsAt(params, focused()));
}
