import { useEffect } from "react";
import { ConvexProvider, type ConvexReactClient } from "convex/react";
import { CONSOLE_CSS } from "../admin/console/consoleCss";
import { bars, confirmBox, esc, fitCharts, ic, kpi, legend, panel, pickedIf, pill, seg, spark, sw, who } from "../admin/console/kit";
import { Console } from "../admin/console/StaffConsole.web";

/** A client that never answers: the real shell, with every page still waiting for its data. */
const SILENT = {
  watchQuery: () => ({ onUpdate: () => () => {}, localQueryResult: () => undefined, journal: () => undefined }),
  query: () => new Promise(() => {}),
  mutation: async () => null,
  action: () => new Promise(() => {}),
  connectionState: () => ({}),
} as unknown as ConvexReactClient;

const days = [3, 5, 4, 8, 6, 9, 12, 10, 14, 13, 17, 16, 20, 19];
const person = (name: string, line: string, on: boolean, words: string, tone: string) =>
  `<tr class="click" tabindex="0" aria-selected="${on}"><td><span class="who">${who(name, line).replace(/^<span class="who">/, "").replace(esc(name), pickedIf(on, esc(name)))}</td><td>${pill(words, tone)}</td><td class="r">12</td><td class="r"><button class="ghost">Let in</button></td></tr>`;

/** Every part a page is built from, on made-up data. */
const PARTS = `<div class="phead"><h1>People</h1>${seg("Window", [["1", "24h"], ["7", "7d"], ["30", "30d"], ["90", "90d"]], "30", "")}</div><p class="desc">Everyone with an account, and how they got in.</p>
<div class="kpis">${kpi("Signed up", 128, "12 this week", "", spark(days))}${kpi("Waiting", 9, "3 for over a week", 'aria-pressed="true"')}${kpi("Active", 61, "of 128", 'data-act="none"')}</div>
<div class="tools"><input class="search" placeholder="Name, email or phone">${seg("Show", [["all", "All", 128], ["wait", "Waiting", 9], ["in", "Let in", 119]], "wait", "")}<button class="tgw" aria-pressed="true">${pickedIf(true, "From a friend")}</button><button class="tgw" aria-pressed="false">From search</button><select class="search" aria-label="Order"><option>Newest first</option></select><button class="ghost">Add a person</button><button class="primary">Let 3 in</button><button class="primary" disabled>Save</button></div>
<div class="banner"><span class="tx">Two people have waited more than a week.</span><button class="ghost">See them</button></div>
${panel("f-people", "Accounts", "3 shown", `<div class="tbl"><table><tr><th>Name</th><th>Standing</th><th class="r">Texts</th><th></th></tr>${person("Maya Lin", "@maya", true, "Let in", "ok")}${person("Jon Park", "jon@example.com", false, "Waiting", "warn")}${person("Ada Cole", "+1 555 0100", false, "Text failed", "bad")}</table></div>`)}
<div class="grid2">${panel("f-chart", "Texts a day", "14 days", bars(days) + legend("f-l", [["c1", "Texts"], ["c2", "Calls"]]))}${panel("f-set", "Texting", "", `<div class="tl"><div class="it"><span class="sub">9:41 AM</span><span>Tex may text first</span>${sw(true, "", "a", "Tex may text first")}</div><div class="it"><span class="sub">9:30 AM</span><span>Copy staff on failures</span>${sw(false, "", "b", "Copy staff")}</div></div>${confirmBox("Turn texting off for everyone?", "Turn off", "", "", true)}`)}</div>`;

const PROPS = `<div class="pph"><h3>Maya Lin</h3><button class="ib sm" aria-label="Close">${ic("x")}</button></div><div class="ppb"><div class="h">Account</div><div class="kv"><span class="k">Handle</span><span class="v">@maya</span><span class="k">Joined</span><span class="v">Dec 2, 2026</span></div></div><button class="card">${pill("Tex", "team")}<span class="t">Search finds nothing on the phone</span><span class="sub">Reported twice</span></button><label class="field">Note<textarea></textarea></label>`;

/** The staff console: `at=parts` for its parts on made-up data, else the real shell waiting for its data. */
export function StaffConsoleFixture({ at }: { at: string | undefined }) {
  useEffect(() => fitCharts(document), []);
  return (
    <div className="sc">
      <style href="staff-console-css" precedence="default">
        {CONSOLE_CSS}
      </style>
      {at === "parts" ? (
        <div className="app">
          <div className="bar" />
          <div className="body noside props">
            <main className="main">
              <div className="pg">
                <div className="pgin" dangerouslySetInnerHTML={{ __html: PARTS }} />
              </div>
            </main>
            <aside className="props-pane">
              <div className="pp" dangerouslySetInnerHTML={{ __html: PROPS }} />
            </aside>
          </div>
        </div>
      ) : (
        <ConvexProvider client={SILENT}>
          <Console offerFactor={null} />
        </ConvexProvider>
      )}
    </div>
  );
}
