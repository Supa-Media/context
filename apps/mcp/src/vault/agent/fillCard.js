/**
 * `fill_card`: PAY WITH A SAVED CARD, WITHOUT THE MODEL EVER HOLDING IT.
 *
 * `fillLogin.js`'s sibling. The model names a card (an id from `fetch
 * vault:`), the checkout's total and its boxes by their numbers. The gateway
 * asks the person first, once a purchase (`vault/pay.js`): the yes names the
 * card, the total, and the site the browser is on, read from the browser and
 * never from the model. Tex asks by text, with its answer; any other AI's ask waits
 * in the Context app. On a yes, each part is opened through the vault's one door
 * (`vault/fill.js`) and handed to the browser's fill step, which checks the
 * site and the kind of box again as it types (`infra/site-shots`). What comes
 * back is which parts were filled; never a digit of the card.
 *
 * It fills; it never presses Pay. The model presses the checkout's button
 * with send action browse, after telling the person the total.
 */

import { openForFill, VaultRefused } from "../fill.js";
import { isEntryId, readMeta, siteMatches } from "../entries.js";
import { CARD_PARTS, cardLabel, cardPartValue } from "../../../../../packages/shared/src/vaultShapes.cjs";
import { payAllowed, payTotal } from "../pay.js";
import { actorMayUse } from "../access.js";
import { vaultHolding } from "../reach.js";
import { FILL_CARD_TOOL, MAX_CARD_FILLS_PER_TURN, FILL_CARD_DEFINITION } from "../../../../../packages/shared/src/texContract/vaultTools.cjs";

export { FILL_CARD_TOOL, MAX_CARD_FILLS_PER_TURN, FILL_CARD_DEFINITION };

/** The boxes a call may name, by part: `number_ref`, `exp_ref` (one MM/YY box), `exp_month_ref`, and so on. */
const REF_ARGS = Object.fromEntries(CARD_PARTS.map((part) => [`${part}_ref`, part]));





const REFUSED = {
  no_key: "Saved cards are not set up in that workspace. Give the person a link to save one: manage action vault_add with type card.",
  not_found: "There is no such card. Check fetch vault:.",
  not_yours: "There is no such card. Check fetch vault:.",
  wrong_site: "That card is saved for different sites than the page your browser is on.",
  no_field: "That card has no value for one of those boxes.",
};

function text(value, isError = false) {
  return { content: [{ type: "text", text: value }], ...(isError ? { isError: true } : {}) };
}

const isRef = (value) => Number.isInteger(value) && value > 0;

/**
 * `browser` is the page Tex's browser is on and the step that types into it
 * (`browserTyper.js`); `store` the turn's own; `asks` a texted turn's ledger,
 * so the payment ask goes out with its answer. `used` is the question's fills
 * so far, counted by Tex across calls. `payment` is the id of the payment this
 * is part of (`vault/pay.js`), or null when Tex sent none.
 */
export function fillCardTool(browser, store, { asks = null, used = 0, payment = null } = {}) {
  let fills = used;
  let inApp = false;
  return {
    definition: FILL_CARD_DEFINITION,
    used: () => fills,
    /** Whether the last call left a payment waiting for a yes only the app can take. */
    inApp: () => inApp,
    async call(args) {
      inApp = false;
      if (!isEntryId(args?.entry)) return text("entry must be a card id from fetch vault:.", true);
      const total = payTotal(args?.total);
      if (total === null) return text("total must be the checkout's total as the page shows it, like $131.50.", true);
      const boxes = [];
      for (const [arg, part] of Object.entries(REF_ARGS)) {
        if (args?.[arg] === undefined) continue;
        if (!isRef(args[arg])) return text(`${arg} must be a box's number from the last reading.`, true);
        boxes.push({ part, ref: args[arg] });
      }
      if (!boxes.some((box) => box.part === "number")) return text("number_ref must be the card number box's number.", true);
      if (new Set(boxes.map((box) => box.ref)).size !== boxes.length) return text("Each box is named once.", true);
      if (fills >= MAX_CARD_FILLS_PER_TURN) return text("That's all the card filling one question gets. Answer with what you have.", true);
      // Where the browser actually is: the yes and the fill are for this site, never one the model names.
      const origin = browser.currentOrigin();
      if (origin === null || !origin.startsWith("https://")) return text("Open the checkout's payment page with send action browse first.", true);
      const host = new URL(origin).hostname;

      // Whichever vault the turn reaches holds it, the named one first (`vault/reach.js`): a login saved in the group's
      // shared workspace was "no such login" from the chat's own home (Dev2, 2026-11-12).
      const vault = await vaultHolding(store, args.entry, args.context);
      if (!vault) return text(REFUSED.not_found, true);
      const meta = vault?.encryptionKey ? await readMeta(vault, vault.encryptionKey, vault.actor?.workspaceId, args.entry) : null;
      if (meta === null || meta.type !== "card" || !actorMayUse(meta, vault.actor)) return text(REFUSED.not_found, true);
      // A card saved for its sites is never asked about anywhere else; `fill.js` checks again as it opens.
      const sites = Array.isArray(meta.sites) ? meta.sites : [];
      if (sites.length > 0 && !siteMatches(sites, origin)) return text(REFUSED.wrong_site, true);
      const saved = new Set((Array.isArray(meta.fields) ? meta.fields : []).map((field) => field?.name));
      const missing = boxes.find(({ part }) => !(part === "exp" ? saved.has("exp_month") && saved.has("exp_year") : saved.has(part)));
      if (missing) return text(`${cardLabel(meta)} has nothing saved for the ${missing.part.replace("_", " ")} box; leave that box for the person.`, true);
      // Nothing is opened before the person's yes for this card on this site.
      // Only the turn's own vault is asked about by text: a yes texted to Tex settles in the turn's store (`textedPay.js`).
      const elsewhere = vault !== store;
      const yes = await payAllowed(vault, { entryId: args.entry, meta, host, total, asks: elsewhere ? null : asks, appOnly: elsewhere && asks !== null, payment });
      inApp = yes.inApp === true;
      if (!yes.allowed) return text(yes.message, true);
      fills += 1;

      const opened = {};
      try {
        for (const part of ["number", "exp_month", "exp_year", "cvc", "name", "postal_code"]) {
          if (!boxes.some((box) => box.part === part || (box.part === "exp" && (part === "exp_month" || part === "exp_year")))) continue;
          opened[part] = (await openForFill(vault, undefined, { entryId: args.entry, origin, field: part })).value;
        }
      } catch (error) {
        return text(error instanceof VaultRefused ? (REFUSED[error.code] ?? REFUSED.not_found) : "The card could not be opened right now.", true);
      }
      const done = [];
      for (const { part, ref } of boxes) {
        const value = cardPartValue(part, (name) => opened[name] ?? null);
        if (!value) return text(`${cardLabel(meta)} has nothing saved for the ${part.replace("_", " ")} box.`, true);
        const filled = await browser.fillSecret({ ref, value, origin, field: `cc-${part.replace(/_/g, "-")}` });
        if (!filled.ok) {
          const again =
            yes.left > 0
              ? `Their yes still covers ${yes.left === 1 ? "one more fill" : `${yes.left} more fills`} of this ${total} purchase: fix what's wrong and fill again, without asking them.`
              : payment !== null
                ? "That was the last fill their yes covered, so stop here: tell them it didn't work, and to check with the shop before paying again."
                : "That was the last fill their yes covered, so filling again asks them again.";
          return text(`Couldn't fill the ${part.replace("_", " ")} box: ${filled.reason}. Read the page again. ${again}`, true);
        }
        done.push(part.replace("_", " "));
      }
      return text(
        `Filled ${done.join(", ")} with ${cardLabel(meta)}. Press the page's pay button with send action browse; if the page resets first, fill again on the same yes. ` +
          "It covers this one purchase only: never pay twice with it.",
      );
    },
  };
}
