/**
 * THE VAULT'S BROWSER TOOLS AS TEX OFFERS THEM: `fill_login`, `fill_card` and `make_login`.
 *
 * Tex shows these to its model and counts their calls per question; Context
 * runs them (`apps/mcp/src/vault/agent/`, reached through the `vault_type`
 * tool), opening the saved login or card and typing it into Tex's browser
 * itself, so no username, password or card number ever passes through Tex
 * (docs/decisions/texting-assistant/vault.md). Both sides read the names
 * and caps here.
 */

const FILL_LOGIN_TOOL = "fill_login";

/** Fills in one question: a sign-in, and a retry or a second step. */
const MAX_FILLS_PER_TURN = 3;

const FILL_LOGIN_DEFINITION = {
  name: FILL_LOGIN_TOOL,
  description:
    "Sign in with a login the person saved: fills the username and password boxes on the page your browser is on. " +
    "First open the site's sign-in page with send action browse, then pass the login's id from fetch vault: and the numbers of the boxes. " +
    "A page with both boxes takes username_ref and password_ref in one call. Only a page that asks for the email first, with no password box yet, takes username_ref alone: press its continue button, then fill again with password_ref on the next page. " +
    "Never type an email or username into a sign-in yourself: only the saved one goes in. " +
    "You never see the username or password; press the sign-in button with send action browse afterwards. " +
    "It only works on the login's own site; a Google login (site google.com) fills on Google's sign-in page, which a site's Continue with Google button opens. If there is no saved login, never ask for the password: ask whether they sign in with Gmail or another email and send manage action vault_add's link for it with its site; Context tells you when it's saved, and you sign in yourself then.",
  inputSchema: {
    type: "object",
    properties: {
      entry: { type: "string", description: "The login's id from fetch vault:." },
      password_ref: { type: "integer", description: "The password box's number from the last reading, when this page has one." },
      username_ref: { type: "integer", description: "The username or email box's number, when this page has one." },
      context: { type: "string", description: "The workspace the login is saved in, like @team; left out, the login is found in whichever workspace's vault holds it." },
    },
    required: ["entry"],
  },
  annotations: { openWorldHint: true },
};

const FILL_CARD_TOOL = "fill_card";

/** One checkout gets one fill; a retry after a refused box is the second (and a later turn may fill again on the same yes). */
const MAX_CARD_FILLS_PER_TURN = 2;

const FILL_CARD_DEFINITION = {
  name: FILL_CARD_TOOL,
  description:
    "Pay with a card the person saved: fills the card boxes on the checkout page your browser is on. " +
    "First get to the payment step with send action browse, then pass the card's id from fetch vault:, the total the page shows, and the numbers of the boxes. " +
    "The boxes are often in the payment processor's frame (a card form from another site), read after the page and numbered from 1001: those numbers fill too. " +
    "The person is asked once a purchase to allow that card, that total, on that site; when the answer says they are being asked, tell them what you're buying, and fill again once they allowed it. " +
    "Their yes covers filling again for that purchase (a box refused, a page that reset) while the total stays the same: never ask them again for it. " +
    "You never see the card; it fills and never pays: press the page's pay button with send action browse yourself, after they know the total. " +
    "If there is no saved card, never ask for the number: send manage action vault_add's link with type card.",
  inputSchema: {
    type: "object",
    properties: {
      entry: { type: "string", description: "The card's id from fetch vault:." },
      total: { type: "string", description: "The total to pay, as the checkout shows it, like $131.50." },
      number_ref: { type: "integer", description: "The card number box's number from the last reading." },
      exp_ref: { type: "integer", description: "One expiry box (MM/YY), when the page has one." },
      exp_month_ref: { type: "integer", description: "The expiry month box or menu, when month and year are separate." },
      exp_year_ref: { type: "integer", description: "The expiry year box or menu, when month and year are separate." },
      cvc_ref: { type: "integer", description: "The security code (CVC) box." },
      name_ref: { type: "integer", description: "The name-on-card box, when the page has one." },
      postal_code_ref: { type: "integer", description: "The billing ZIP or postcode box, when the page has one." },
      context: { type: "string", description: "The workspace the card is saved in, like @team; left out, the card is found in whichever workspace's vault holds it." },
    },
    required: ["entry", "total", "number_ref"],
  },
  annotations: { openWorldHint: true },
};

const MAKE_LOGIN_TOOL = "make_login";

/** New accounts per question: a sign-up and the one retry it may need. */
const MAX_NEW_LOGINS_PER_TURN = 2;

const MAKE_LOGIN_DEFINITION = {
  name: MAKE_LOGIN_TOOL,
  description:
    "Only when you are creating a NEW account for the person on the sign-up page your browser is on: makes a strong password, saves the login (this site, the username or email you pass, the password) to their vault first, then types it into the page's boxes. " +
    "You never see the password. Pass username (the email or username the account is made with), the box numbers from the last reading (username_ref, password_ref, and confirm_ref when the page asks for the password twice), and name for the vault entry. " +
    "Press the sign-up button with send action browse afterwards; later sign-ins use fill_login with the id it returns. " +
    "Never for an account they already have: then use fill_login with their saved login, or with none saved send manage action vault_add's link. " +
    "Pass symbols: false only when the site refuses symbols.",
  inputSchema: {
    type: "object",
    properties: {
      username: { type: "string", description: "The email or username the account is made with." },
      username_ref: { type: "integer", description: "The username or email box's number, from the last reading." },
      password_ref: { type: "integer", description: "The password box's number, from the last reading." },
      confirm_ref: { type: "integer", description: "The repeat-password box's number, when the page asks for the password twice." },
      name: { type: "string", description: "The vault entry's name, like the site's name." },
      symbols: { type: "boolean", description: "false only when the site refuses symbols." },
      context: { type: "string", description: "The workspace whose vault keeps it, like @team; left out, the turn's own." },
    },
    required: ["username", "password_ref"],
  },
  annotations: { openWorldHint: true },
};

module.exports = {
  FILL_LOGIN_TOOL,
  MAX_FILLS_PER_TURN,
  FILL_LOGIN_DEFINITION,
  FILL_CARD_TOOL,
  MAX_CARD_FILLS_PER_TURN,
  FILL_CARD_DEFINITION,
  MAKE_LOGIN_TOOL,
  MAX_NEW_LOGINS_PER_TURN,
  MAKE_LOGIN_DEFINITION,
};
