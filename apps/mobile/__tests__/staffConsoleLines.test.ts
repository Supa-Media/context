/**
 * @jest-environment jsdom
 */
/**
 * The Lines page of the staff console (`pages/Lines.web.tsx`): "Tell everyone" opens Tex's tell-everyone run form only
 * after the confirm, the dry run opens it with Send left off, and the retired old-number switch and per-chat moves are
 * gone (the Tex/Context split, 2026-11-30).
 */
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { linesPage, TELL_NEW_NUMBER_URL } from "../features/admin/console/pages/Lines.web";
import { S, toastState } from "../features/admin/console/state";

const acts = linesPage.acts!;
const asD = (x: unknown) => x as never;
const el = () => document.createElement("button");

beforeEach(() => {
  document.body.innerHTML = "";
  toastState.text = "";
  S.confirm = null;
});

describe("Lines page", () => {
  it("draws both tell buttons, and no old-number switch, fields or move list", () => {
    const html = linesPage.render!(asD(undefined));
    expect(html).toContain('data-act="lndry">Tell everyone (dry run)');
    expect(html).toContain('data-act="lnask">Tell everyone');
    for (const gone of ['data-act="lnmode"', 'id="lnnum"', 'id="lnday"', 'data-act="lnsave"', 'data-act="lnmv']) expect(html).not.toContain(gone);
    expect(linesPage.useData).toBeUndefined();
  });

  it("the dry run opens Tex's tell-everyone run form, with no confirm", () => {
    const open = jest.spyOn(window, "open").mockImplementation(() => null);
    acts.lndry(el(), asD(undefined));
    expect(open).toHaveBeenCalledWith(TELL_NEW_NUMBER_URL, "_blank", "noopener");
    expect(TELL_NEW_NUMBER_URL).toBe("https://github.com/Supa-Media/tex/actions/workflows/tell-texters-new-number.yml");
    expect(toastState.text).toContain("nobody is texted");
    open.mockRestore();
  });

  it("Tell everyone asks first, and only the confirm opens the run form", () => {
    const open = jest.spyOn(window, "open").mockImplementation(() => null);
    acts.lnask(el(), asD(undefined));
    expect(S.confirm).toBe("lntell");
    expect(open).not.toHaveBeenCalled();
    expect(linesPage.render!(asD(undefined))).toContain('data-act="lnsend"');
    acts.lnsend(el(), asD(undefined));
    expect(S.confirm).toBeNull();
    expect(open).toHaveBeenCalledTimes(1);
    open.mockRestore();
  });
});
