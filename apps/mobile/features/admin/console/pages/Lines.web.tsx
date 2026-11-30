/**
 * Lines: telling the people on Tex's old line about its new number. The two "Tell everyone" buttons open the
 * tell-everyone job's run form on GitHub, the same way Jobs opens its test bench: no token here can start it, and nobody
 * is texted until Send is ticked there. The new number is typed in that form.
 *
 * The old-number switch and the per-chat moves this page used to hold are retired (the Tex/Context split, 2026-11-30):
 * nothing in Tex read them any more.
 */
import { confirmBox, panel } from "../kit";
import { S, render, toast } from "../state";
import type { ConsolePage } from "../types";

/** The run form of Tex's `tell-texters-new-number.yml` workflow: a dry run unless Send is ticked there. */
export const TELL_NEW_NUMBER_URL = "https://github.com/Supa-Media/tex/actions/workflows/tell-texters-new-number.yml";

function tellPanel() {
  const ask =
    S.confirm === "lntell"
      ? confirmBox("Open the run form to tell everyone on the old line? Nobody is texted until Send is ticked there.", "Open the run form", "lnsend")
      : `<button class="primary" data-act="lnask">Tell everyone</button>`;
  const actions = `<div class="row" style="margin-top:10px"><button class="ghost" data-act="lndry">Tell everyone (dry run)</button>${ask}</div>`;
  return panel(
    "ln-tell",
    "Tell everyone",
    "",
    `<div class="sub">Tells each phone whose last chat was on the old line, once, in that chat: "Tex here, on my new number…". The run form opens on GitHub; type the new number there. The dry run leaves Send unticked and texts nobody.</div>${actions}`,
  );
}

export const linesPage: ConsolePage<undefined> = {
  key: "lines",
  filters: {},
  windowed: false,
  render: () => tellPanel(),

  acts: {
    lndry() {
      window.open(TELL_NEW_NUMBER_URL, "_blank", "noopener");
      toast("Opened the run form. Send is unticked there, so nobody is texted.");
    },

    lnask() {
      S.confirm = "lntell";
      render();
    },

    lnsend() {
      S.confirm = null;
      window.open(TELL_NEW_NUMBER_URL, "_blank", "noopener");
      toast("Opened the run form. Tick Send there to text everyone.");
      render();
    },
  },
};
