import { createSupaAuth } from "@supa-media/convex/auth";
import { productionOtpGuard, sealDevOtpBypass } from "./functions/lib/otpBypass";
import { APP_REVIEW_PHONE, reviewerTestEmail, directoryReviewTestEmail } from "./functions/lib/reviewerAccount";
import { mayCreateUser } from "./functions/lib/waitlist";
import { limitEmailCodeSends } from "./functions/lib/emailCodeSends";
import { userWithSignInEmail } from "./functions/lib/signInEmails";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { scheduleSignupAlert } from "./functions/signupAlerts";
import { scheduleXConversion } from "./functions/xConversions";
import { scheduleMetaConversion } from "./functions/metaConversions";
import { scheduleSignupChannel } from "./functions/signupChannels";
import { checkCode } from "./functions/phoneCodes";
import { LINK_SIGN_IN_PROVIDER, SIGN_IN_CODE_LENGTH, checkLinkCode, linkSignIn } from "./functions/textSignIn";
import { REVIEWER_PASSWORD_PROVIDER_ID, passwordAccount } from "./functions/lib/reviewerPassword";
import { RENDER_PASS_PROVIDER_ID, spendRenderPass } from "./functions/renderPasses";

// Before the providers are built, because they read `DEV_OTP_BYPASS` while
// they are being built. See `functions/lib/otpBypass.ts` for why this is a
// whitelist of one deployment rather than a list of the deployments it must
// not work on, and why the guard below is not redundant with it.
sealDevOtpBypass();

/**
 * Auth setup for Context.
 *
 * `createSupaAuth` wires up @convex-dev/auth with OTP providers. The enabled
 * methods and their transports (Resend for email, Twilio Verify for phone)
 * are configured here. See @supa-media/convex/auth for all options.
 */
const supaAuth = createSupaAuth({
  appName: "Context",
  methods: ["email"],
  // Invite-only (Dev2, 2026-09-28). A stranger is not mailed a code and not
  // given an account until their address is let in: an existing account, a
  // pending invitation, the staff allowlist or an admitted waitlist row. The
  // page asks `waitlist.enter` first and draws "you're on the list"; these two
  // are what make that answer binding. See `functions/lib/waitlist.ts`.
  admission: {
    canReceiveEmailCode: (ctx, email) =>
      ctx.runQuery(internal.functions.waitlist.admitted, { email }),
    canCreateUser: (ctx, who) => mayCreateUser(ctx.db as never, who),
  },
  // Staff who switched on signup alerts hear about each brand-new account.
  // Same transaction as the user row, so an alert never outlives a failed
  // sign-in. See `functions/signupAlerts.ts`. The same moment is the account
  // conversion X and Meta ads count (`functions/xConversions.ts`,
  // `functions/metaConversions.ts`).
  // An address added on Account settings signs in to that account rather than
  // making a new one (`functions/lib/schema/signInEmails.ts`).
  findUserByEmail: async (ctx, email) => (await userWithSignInEmail(ctx as never, email)) as never,
  onUserCreated: async (ctx, { userId }) => {
    await scheduleSignupAlert(ctx as never, { kind: "account", userId: userId as Id<"users"> });
    await scheduleXConversion(ctx as never, { kind: "account", userId: userId as Id<"users"> });
    await scheduleMetaConversion(ctx as never, { kind: "account", userId: userId as Id<"users"> });
    // Its sign-up channel, from an invitation or the waitlist row's first touch (`functions/signupChannels.ts`).
    await scheduleSignupChannel(ctx as never, userId as Id<"users">);
    // The first accounts are Premium at no charge (`functions/lib/billing/founding.ts`).
    // Scheduled, not inline, so nothing in it can fail a sign-in.
    await ctx.scheduler.runAfter(0, internal.functions.foundingPremium.catchUp, {});
  },
  // Signing in with a phone (Dev2, 2026-10-09). The app texts the code
  // (`functions/phoneSignIn.ts`), `checkCode` checks it, and `signInUser` names the
  // account: the one holding the phone, or a new one for a phone staff let in
  // from the waitlist. Any other phone is refused. `spendCheck` is the guess
  // limit, since `@convex-dev/auth` does not rate-limit a credentials provider.
  phoneVerify: {
    findUserByPhone: (ctx, phone) => ctx.runMutation(internal.functions.phoneSignIn.signInUser, { phone }) as never,
    mayCheck: (ctx, phone) => ctx.runMutation(internal.functions.phoneSignIn.spendCheck, { phone }),
    // Context texts its own codes (`functions/phoneCodes.ts`), so it checks them too.
    // A ten-digit code comes only from opening a link Tex texted
    // (`functions/textSignIn.ts`) and is checked against those alone.
    check: async (phone, code, ctx) => {
      // The retired App Store review alias takes no code at all (`lib/reviewerAccount.ts`).
      if (phone === APP_REVIEW_PHONE) return "wrong";
      if (code.length === SIGN_IN_CODE_LENGTH) return await checkLinkCode(ctx as never, phone, code);
      return await checkCode(ctx as never, phone, code);
    },
  },
  resend: {
    fromAddress: process.env.AUTH_EMAIL_FROM ?? "auth@context.com",
    emailSubject: (code) => `${code} is your Context code`,
  },
  // The link in invitation mail signs its recipient in on click. That needs a
  // second provider, because `@convex-dev/auth`'s `Email()` hardcodes an
  // `authorize` that refuses any verification without a matching
  // `params.email` — right for a code typed off a screen, wrong for a link
  // whose URL is meant to carry everything. Clearing that check on the OTP
  // provider instead is the one-line version and a serious regression:
  // `verifyCodeAndSignIn` derives its rate-limit key from `params.email`, so a
  // verification carrying no email is not rate limited at all — against a
  // six-digit secret. Hence two providers. See MAGIC_LINK_PROVIDER_ID in
  // @supa-media/convex/auth.
  //
  // `maxAge` does NOT bound the invitation link, and it is worth being exact
  // about why, because the obvious reading is wrong and an earlier draft of
  // this comment believed it. `maxAge` is read in one place — `signIn.js` —
  // and only when the *library* generates a code. Redemption checks the stored
  // row instead (`verifyCodeAndSignIn.js`, `verificationCode.expirationTime <
  // Date.now()`). `functions/invitationEmail.ts` mints its own code and passes
  // its own `expirationTime` (SIGNIN_CODE_TTL_MS — seven days, the
  // invitation's own life), so that is what governs the link. A test pins
  // this rather than trusting the reading: "a seven-day link outlives this
  // provider's maxAge, because the app sets its own expiry".
  //
  // What `maxAge` does bound is the one path that reaches this provider
  // without going through us. `api.auth.signIn` is public, so anybody can call
  // signIn("magic-link", { email }) for an address they do not own. Nothing
  // reaches them — no sendVerificationRequest is configured, and a configured
  // one would mail the address that was named — so it is a nuisance rather
  // than a hole, but the code it mints is real. An hour is the shortest useful
  // life for it. Seven days here would lengthen only that code and would buy
  // the invitation link nothing at all.
  magicLink: { maxAge: 60 * 60 },
  // The outside reviewers' accounts each get a provider of their own that
  // refuses every other address. (The CUJ account signs in like a customer,
  // with a mailed code, since 2026-11-30: `functions/lib/testAccount.ts`.) None has a fixed code: the
  // only codes they accept are ones staff issue (`functions/signInCodes.ts`),
  // single-use, expiring and attempt-limited like any customer's, and starting
  // a sign-in through one mints nothing (`patches/@convex-dev__auth.patch`).
  // The YC and Google review accounts sign in with a password staff set,
  // because their reviewers come whenever they get to it
  // (`functions/lib/reviewerPassword.ts`).
  // Every other address is refused before anything is read; `check` holds the
  // expiry and the guess limit, and names only the account it was set for.
  credentials: [
    {
      id: REVIEWER_PASSWORD_PROVIDER_ID,
      authorize: async (params, ctx) => {
        const email = passwordAccount(params.email);
        if (email === null || typeof params.password !== "string") return null;
        const userId = await ctx.runMutation(internal.functions.reviewerPasswords.check, { email, password: params.password });
        return userId === null ? null : { userId: userId as never };
      },
    },
    // The page a link Tex texted opens signs in with the link and the code typed back; the phone comes from the link's row (`functions/textSignIn.ts`).
    {
      id: LINK_SIGN_IN_PROVIDER,
      authorize: async (params, ctx) => await linkSignIn(ctx as never, params.token, params.code) as never,
    },
    // The page-picture browser, opening the app as the person whose AI connection asked for a picture
    // (`functions/renderPasses.ts`): a one-time pass the gateway minted a minute ago, spent here once.
    {
      id: RENDER_PASS_PROVIDER_ID,
      authorize: async (params, ctx) => {
        const userId = await spendRenderPass(ctx as never, params.pass);
        return userId === null ? null : { userId: userId as never };
      },
    },
  ],
  testEmail: [...reviewerTestEmail(), ...directoryReviewTestEmail()],
  // The framework honours `DEV_OTP_BYPASS` — which changes what the ORDINARY
  // customer provider mints, for every address — unless this is truthy and
  // `CONVEX_SITE_URL` contains it. Passing nothing is not "no opinion": it is
  // the guard disabled, because `undefined && …` is false for every input.
  // Absent only on the isolated staging deployment, which is the one place
  // the bypass is for.
  productionIdentifier: productionOtpGuard(),
});

export const { auth, signIn, signOut, isAuthenticated } = supaAuth;
// Every new email code spends one of its address's sends, in the transaction
// that writes it. The library's store, under a name of its own, and `auth:store` (the name the
// library calls) spending the email code send budget first. See
// `functions/lib/emailCodeSends.ts`.
export const libraryStore = supaAuth.store;
export const store = limitEmailCodeSends();
