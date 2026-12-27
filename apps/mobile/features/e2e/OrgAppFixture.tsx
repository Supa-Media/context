import { useCallback, useEffect, useMemo, useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { densityFor } from "../app/frame";
import { AsideStrip } from "../console/aside/AsideStrip";
import { OrgAppUnready, OrgAppView } from "../console/orgApp/OrgApp";
import type { OrgMetric } from "../console/orgApp/model";
import { ORG_HOME, orgAddressFrom, type OrgAddress } from "../console/orgApp/orgAddress";
import type { OrgRead } from "../console/orgApp/useOrgData";
import { OrgRouteProvider, type OrgRoute } from "../console/orgPage/OrgRouteContext";
import { useColors } from "../design/theme";
import { COMPANY, COMPANY_HOLDERS, COMPANY_LIVE, COMPANY_NOW, COMPANY_PROJECTS, companyReading, companyReplay } from "./orgAppCompany";

/**
 * `screen=org-app`: the Organization app beside the right rail, on a made-up company (`orgAppCompany.ts`). `view`, `team`,
 * `seat` and `area` are the app's own address (`orgApp/orgAddress.ts`). Publish succeeds and keeps what was published;
 * `at=stuck` makes it fail half way, and `at=reader` is somebody who can only look. `at=day-waits` and `at=day-fails` are
 * a replay whose day never comes, and one that can't be read. `at=numbers-land`
 * has its numbers and projects come in three lots, seconds after the chart. `at=projects-wait` and
 * `at=projects-fail` never have the projects. Nothing here reaches a gateway.
 */
export function OrgAppFixture({ at, address: first = {} }: { at?: string; address?: Record<string, string | undefined> }) {
  const colors = useColors();
  const compact = densityFor(useWindowDimensions().width) === "compact";
  const [address, setAddress] = useState<OrgAddress>(() => orgAddressFrom(first));
  const [model, setModel] = useState(COMPANY);
  const [open, setOpen] = useState(true);
  const [stuck, setStuck] = useState(false);
  const landed = useLanded(at === "numbers-land");
  const reading = useCallback((metric: OrgMetric) => (metric.name.length % 3 < landed ? companyReading(metric) : null), [landed]);
  const route: OrgRoute = useMemo(() => ({ open, workspaceId: "ws-fixture", slug: "lumio", openOrg: () => setOpen(true), closeOrg: () => setOpen(false), toggle: () => setOpen((was) => !was) }), [open]);
  return (
    <OrgRouteProvider value={route}>
      <View style={[styles.page, { backgroundColor: colors.ground }]}>
        <View style={styles.app}>
          {open && at !== undefined && at in UNREAD ? (
            <OrgAppUnready read={UNREAD[at]!} reload={async () => undefined} />
          ) : open ? (
            <OrgAppView
              model={model}
              live={COMPANY_LIVE}
              replay={at === "day-waits" ? waits : at === "day-fails" ? fails : companyReplay}
              holders={COMPANY_HOLDERS}
              reading={reading}
              projects={at === "projects-fail" ? { kind: "failed" } : at === "projects-wait" || landed < 3 ? { kind: "loading" } : COMPANY_PROJECTS}
              readProjects={() => undefined}
              metricNames={COMPANY.areas.flatMap((area) => area.metrics.map((metric) => metric.name))}
              workspace={{ id: "ws-fixture", name: "Lumio" }}
              me="acct-ada"
              address={address ?? ORG_HOME}
              go={setAddress}
              canEdit={at !== "reader"}
              compact={compact}
              now={COMPANY_NOW}
              mail={async () => null}
              openMail={() => undefined}
              openNote={() => undefined}
              publishing={{
                busy: false,
                left: stuck ? 2 : null,
                said: stuck ? "Change DevOps lead didn’t go through. Try again. 2 changes left to publish." : null,
                publish: async (_, next) => (at === "stuck" ? (setStuck(true), false) : (setModel(next), true)),
                drop: async () => setStuck(false),
              }}
              reload={async () => undefined}
            />
          ) : null}
        </View>
        {compact ? null : <AsideStrip tabs={["meetings", "tex", "vault", "computers"]} showing="meetings" recording={false} onUnfold={() => undefined} />}
      </View>
    </OrgRouteProvider>
  );
}

/** How many of three lots of numbers have come. */
function useLanded(slowly: boolean): number {
  const [lots, setLots] = useState(slowly ? 0 : 3);
  useEffect(() => {
    if (lots === 3) return;
    const timer = setTimeout(() => setLots(lots + 1), 2_000);
    return () => clearTimeout(timer);
  }, [lots]);
  return lots;
}
const UNREAD: Record<string, OrgRead> = {
  loading: { kind: "loading" },
  failed: { kind: "failed", said: "The chart couldn’t be read." },
  empty: { kind: "ready", model: { ...COMPANY, seats: [] } },
};
const waits = () => new Promise<null>(() => undefined);
const fails = async () => null;
const styles = StyleSheet.create({ page: { flex: 1, flexDirection: "row" }, app: { flex: 1, minWidth: 0 } });
