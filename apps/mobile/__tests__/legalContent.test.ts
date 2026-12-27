import { describe, expect, test } from "@jest/globals";

import { privacyContent, supportContent, termsContent } from "../features/legal/content";

describe("the privacy policy describes connected AI assistants", () => {
  test("names their access, workspace boundary, third-party terms, and training", () => {
    expect(privacyContent.updated).toBe("December 25, 2026");
    expect(privacyContent.intro).toContain(
      "what an AI assistant you connect can see and do",
    );

    const assistants = privacyContent.sections.find(
      (section) => section.title === "AI assistants you connect",
    );

    expect(assistants?.body).toEqual([
      "You can connect AI assistants, such as Claude, ChatGPT, or Codex, to Context.lc. Each one signs in with your permission and gets its own access, which you can revoke at any time from your Context.lc settings.",
      "A connected assistant can read and search only the notes you can already see, in the workspaces you belong to, filtered by each workspace's privacy settings. It can write, move, or comment only where your role allows, and every change it makes is recorded in that workspace's activity under the assistant's name.",
      "Notes reach an assistant only when it asks for them on your behalf. What the assistant's provider does with that content is governed by its own terms and privacy policy, not this one.",
      "We do not use your notes to train AI models, and we do not sell them.",
    ]);
  });
});

/**
 * App Review 5.1.1(i) / 5.1.2(i): the policy names who receives recording
 * audio, that it is asked for first, how to take it back, and only the
 * provider claims we verified (`docs/decisions/meetings/transcription-consent.md`).
 */
describe("the privacy policy describes meeting transcripts and summaries", () => {
  const section = privacyContent.sections.find((entry) => entry.title === "Meeting transcripts and summaries");
  const text = section?.body.join("\n") ?? "";

  test("names the provider, the model's author, and that the audio goes to Cloudflare", () => {
    expect(text).toContain("Cloudflare Workers AI");
    expect(text).toContain("Whisper, a speech recognition model made by OpenAI");
    expect(text).toContain("The audio goes to Cloudflare, not to OpenAI.");
    expect(text).toContain("other people's voices");
  });

  test("says nothing is sent before a yes, Not now records nothing, and how to withdraw", () => {
    expect(text).toContain("Nothing is sent until you allow it.");
    expect(text).toContain("If you choose Not now, no audio is recorded or sent");
    expect(text).toContain("in Settings, under Meetings");
    expect(text).toContain("including from a recording that is already running");
    // Withdrawal reaches other devices and the servers when it arrives, and a
    // request already sent cannot be recalled: said, not promised away.
    expect(text).toContain("Your other devices and our servers stop once the change reaches them");
    expect(text).toContain("cannot be called back");
    expect(text).not.toContain("From then on nothing more is sent");
    expect(text).toContain("We ask again if the provider or what the AI is used for changes.");
    expect(text).toContain("this section always names the ones in use");
  });

  test("names who writes summaries, and that the same yes covers them", () => {
    expect(text).toContain("by Anthropic's Claude");
    expect(text).toContain("which covers both transcripts and summaries");
    expect(text).toContain("no summary is written");
  });

  test("makes only the retention and training claims we verified", () => {
    expect(text).toContain("Context.lc does not store the audio");
    expect(text).toContain("Cloudflare states that it does not use content sent to Workers AI to train AI models.");
    expect(text).not.toMatch(/Cloudflare (deletes|does not (keep|retain|store))/);
  });
});

/**
 * OpenAI's review of the ChatGPT app (4.1, 2026-12-16) asked how long diagnostic data and session recordings are kept.
 * Only periods with a source: PostHog's own project settings, and Sentry's published table.
 */
describe("the privacy policy says how long diagnostics are kept", () => {
  const text = privacyContent.sections.find((section) => section.title === "Retention and deletion")?.body.join(" ") ?? "";

  test("names each period, and claims no more than the sources do", () => {
    expect(text).toContain("PostHog keeps recordings of visits on the web for 30 days");
    expect(text).toContain("is 12 months, and deletion runs on PostHog's schedule");
    expect(text).toContain("Sentry keeps crash reports, and the copy of a feedback report sent to it, for up to 90 days");
    expect(text).toContain("can last longer than the reports themselves");
    // The longest in Sentry's table on any plan: ours could not be read.
    expect(text).toContain("Sentry keeps performance timings for up to 90 days, and may keep a sample of them for up to 13 months.");
  });

  // Nothing deletes a waitlist row (`apps/convex/functions/lib/schema/waitlist.ts`): build that before promising it here.
  test("says the waitlist entry and its ad details have no end date and outlive the account", () => {
    expect(text).toContain("the details of the ad, site and landing page you came from, with no set end date");
    expect(text).toContain("including the email address or phone number you joined with, is not deleted with your account");
    expect(text).toContain("We do not save the click ids of X and Meta ads in our database");
    expect(privacyContent.sections.flatMap((section) => section.body).join(" ")).not.toContain("Nothing else in the address you arrived at is kept");
  });

  // The account's row goes with it (`personalRows.ts`); `data/usage/sign-ups.csv` keeps its copy 400 days (`runUsage.js` in `apps/mcp`).
  test("says the sign-up word and ref label go with the account, and the coded copy lasts 400 days", () => {
    expect(text).toContain(
      "The word and any ref label your account keeps about how you found us are deleted from your account when you delete it. A copy in our sign-up statistics, under a coded ID rather than your account ID, is kept for up to 400 days after you signed up, even if you delete your account.",
    );
    expect(text).not.toContain("The one word your account keeps");
  });
});

describe("the privacy policy describes early-beta diagnostics", () => {
  test("names both vendors, what is never sent, the switches and feedback reports", () => {
    const diagnostics = privacyContent.sections.find(
      (section) => section.title === "Diagnostics and feedback",
    );
    const text = diagnostics?.body.join(" ") ?? "";
    expect(text).toContain("Sentry");
    expect(text).toContain("PostHog");
    // Where a feedback report goes, every place it goes.
    expect(text).toContain("to a private note only our team can read, and to Sentry");
    expect(text).toContain("never include your notes, their titles, your folder names, your links");
    expect(text).toContain("Feedback");
    expect(text).toContain("only the attachments you left ticked");
    // The Usage tab's two additions, said in the policy before they are sent.
    expect(text).toContain("which of the app's buttons are pressed (by a fixed name, never their words)");
    expect(text).toContain("how long the app is in use");
  });
});

describe("the privacy policy describes X ads' pixel", () => {
  test("says where it runs and that only a hash of the address is sent", () => {
    const text = privacyContent.sections.flatMap((section) => section.body).join("\n");
    expect(text).toContain("advertising pixels of X (Twitter) and Meta (Facebook and Instagram)");
    expect(text).toContain("never inside the app or on your notes");
    expect(text).toContain("one-way hash of your email address");
  });
});

describe("the privacy policy matches what the phone app collects", () => {
  const text = privacyContent.sections.flatMap((section) => section.body).join("\n");

  test("names phone numbers, profile photos and meeting audio", () => {
    expect(text).toContain("your phone number if you sign in with one");
    expect(text).toContain("the profile photo you choose");
    expect(text).toContain(
      "If you record a meeting, and only after you allow AI for meeting notes, the audio is sent through Context.lc to an AI provider, today Cloudflare Workers AI",
    );
  });

  test("says app signups are never reported to an advertising network", () => {
    expect(text).toContain("Signups made in the iPhone or Android app are never reported to X, Meta or any other advertising network.");
  });

  test("names the AI built into Context.lc and the providers it uses", () => {
    expect(privacyContent.sections.map((section) => section.title)).toContain("AI built into Context.lc");
    expect(text).toContain("Anthropic and Cloudflare Workers AI");
  });

  test("says deletion erases Context-managed notes, with no request by email", () => {
    expect(text).toContain("Notes and attachments in Context-managed storage for those workspaces are permanently erased");
    expect(text).not.toContain("To have notes in Context-managed storage erased as well, email us");
  });

  test("points to in-app account deletion rather than a request by email", () => {
    expect(text).toContain("You can delete your account yourself in Settings, under Profile");
    expect(text).not.toContain("contact us to request account deletion");
  });
});

describe("the terms and support page cover objectionable content (App Store guideline 1.2)", () => {
  test("the terms say there is no tolerance, how to report, and what happens within 24 hours", () => {
    expect(termsContent.updated).toBe("November 29, 2026");
    const section = termsContent.sections.find((entry) => entry.title === "Objectionable content and abuse");
    const text = section?.body.join(" ") ?? "";
    expect(text).toContain("no tolerance for objectionable or abusive content or behaviour");
    expect(text).toContain("report a note, an invitation, or a public page from inside the app");
    expect(text).toContain("block a person");
    expect(text).toContain("within 24 hours");
    expect(text).toContain("remove the accounts");
  });

  test("support says how to report and block, and where to unblock", () => {
    const section = supportContent.sections.find((entry) => entry.title === "Reporting and blocking");
    const text = section?.body.join(" ") ?? "";
    expect(text).toContain("Report or block");
    expect(text).toContain("context@supa.media");
    expect(text).toContain("unblock people in Settings, under Profile");
    expect(text).toContain("within 24 hours");
  });
});

/**
 * Google verification and CASA: the policy must describe what the requested
 * scopes actually do, writes included (`WRITE_SCOPES` in
 * `apps/convex/functions/lib/googleOAuth.ts`), and name every processor the
 * code sends content to. A policy that says "sync only" while the app asks
 * for gmail.send is the mismatch a reviewer rejects.
 */
describe("the policy describes Google data as the code uses it", () => {
  const privacy = privacyContent.sections.map((section) => section.body.join("\n")).join("\n");
  const googleUse = privacyContent.sections.find((section) => section.title === "How we use Google data")?.body.join("\n") ?? "";
  const termsGoogle = termsContent.sections.find((section) => section.title === "Google integrations")?.body.join("\n") ?? "";

  test("names every write the scopes allow, and that sends wait for a yes", () => {
    expect(googleUse).toContain("create Gmail drafts");
    expect(googleUse).toContain("send email you approve");
    expect(googleUse).toContain("create or change events on your calendar");
    expect(googleUse).toContain("asking you first when a change would notify a guest");
    expect(googleUse).toContain("send Google Chat messages you approve, starting a direct conversation with the person when it is your first message to them");
    // The only creation is the direct conversation a first approved message starts; nothing makes a named space.
    expect(googleUse).not.toMatch(/create Google Chat spaces/);
    expect(googleUse).not.toMatch(/only to provide the integration you requested/);
    expect(termsGoogle).not.toMatch(/only to sync/);
    expect(termsGoogle).toContain("send the email and Chat messages you approve");
  });

  test("says disconnecting and deleting saved notes are separate", () => {
    expect(googleUse).toContain("Disconnecting a Google account stops all future access to it.");
    expect(googleUse).toContain("It does not delete notes already in your workspace");
    expect(googleUse).toContain("Revoking Google access and deleting saved notes are separate controls.");
  });

  /**
   * Mail, calendar and chat are read live since 2026-10-21
   * (`docs/decisions/communications/live-not-copied.md`): no pass copies
   * them, so the policy may not say one does, nor that nothing is kept.
   */
  test("says Google data is read when needed, not synced into notes", () => {
    const google = [privacy, termsGoogle].join("\n");
    expect(googleUse).toContain("from Google when they are needed: when you ask");
    expect(googleUse).toContain("during a check-in or routine Tex runs for you, which you can pause or turn off");
    expect(googleUse).toContain("no background job syncs them into your workspace");
    expect(termsGoogle).toContain("to read the information you enabled from Google when you");
    expect(google).not.toMatch(/read and sync/);
    expect(google).not.toMatch(/forward-only/);
    expect(google).not.toMatch(/sync features you enable/);
    expect(google).not.toMatch(/Calendar sync/);
    expect(google).not.toMatch(/Synced communication/);
    expect(google).not.toMatch(/retain synced files/);
    expect(google).not.toMatch(/sync the information you enabled/);
  });

  test("says what is kept: conversations, quotes, source names and historical copies", () => {
    expect(googleUse).toContain("the quotes, summaries and source names");
    expect(googleUse).toContain("saved in Tex's transcripts and conversation history");
    expect(googleUse).toContain("These notes stay until you delete them.");
    expect(googleUse).toContain("Before October 21, 2026, Context.lc copied Gmail, Calendar and Google Chat into notes");
    expect(googleUse).toContain("are included when you download your workspace, and stay until you delete them");
    // Saved exchanges exist, so no blanket claim that nothing is kept.
    expect(privacy).not.toMatch(/(never|not) (stored|kept|retained)|no Google data is (stored|kept|retained)/i);
  });

  test("keeps the Limited Use, no-sale and no-training commitments", () => {
    expect(googleUse).toContain("We do not sell Google user data, use it for advertising, or use it to train third-party AI models.");
    expect(privacy).toContain("Limited Use requirements");
  });

  test("names the processors the assistant sends content to", () => {
    for (const name of ["Browserbase", "Brave Search", "Photon", "Sendblue", "Linq", "Whapi", "Gemini", "Anthropic", "Cloudflare Workers AI"]) {
      expect(privacy).toContain(name);
    }
  });

  test("says how the companies that carry texts may use what they receive", () => {
    const sharing = privacyContent.sections.find((section) => section.title === "Sharing")?.body.join("\n") ?? "";
    expect(sharing).toContain("Photon, Sendblue, Linq and Whapi (carrying your texts with Tex over iMessage, SMS and WhatsApp)");
    expect(sharing).toContain("Some of them may also use data for their own purposes under their own terms");
    expect(sharing).toContain("once it no longer reasonably identifies you.");
    expect(privacy).not.toContain("permitted to process data only for the service we provide");
    expect(googleUse).toContain("the company that carries the text receives it. That company handles it under its own terms");
  });

  test("contact names: looked up on the phone, only names sent, off until turned on", () => {
    const collected = privacyContent.sections.find((section) => section.title === "Information we collect")!.body.join(" ");
    expect(collected).toContain("Names from my contacts");
    expect(collected).toContain("Your contacts are never uploaded");
    expect(collected).toContain("off until you turn it on");
  });

  test("says what the first touch keeps for a sign-up's channel, and what a waitlist entry keeps", () => {
    const diagnostics = privacyContent.sections.find((section) => section.title === "Diagnostics and feedback")!.body.join(" ");
    expect(diagnostics).toContain("its address only, never the page");
    expect(diagnostics).toContain("utm_source, utm_medium and ref");
    expect(diagnostics).toContain("and your account keeps one word from it, such as search, social or invite, and the link's ref label if it had one.");
    expect(diagnostics).not.toContain("just one word");
    expect(diagnostics).toContain("your waitlist entry keeps the whole record, with the ad campaign labels on the link and the landing page you saw");
  });

  test("says what each web visit sends about its source and whether a person was there", () => {
    const diagnostics = privacyContent.sections.find((section) => section.title === "Diagnostics and feedback")!.body.join(" ");
    expect(diagnostics).toContain("one word for where it came from, picked from a fixed list");
    expect(diagnostics).toContain("first scrolled, tapped or typed, never where or what");
    expect(diagnostics).toContain("opened by a known bot");
  });

  test("both pages carry the date of their last change", () => {
    expect(privacyContent.updated).toBe("December 25, 2026");
    expect(termsContent.updated).toBe("November 29, 2026");
  });
});

/**
 * Tex's group privacy model (Dev2, 2026-11-28; `docs/decisions/texting-assistant/asker-reach.md`): the policy says
 * what a group can read, that the check on Tex's replies can miss things, and that only a person's own yes counts.
 */
describe("the privacy policy describes Tex in texts and group chats", () => {
  const text = privacyContent.sections.find((entry) => entry.title === "Tex, the assistant you text")?.body.join("\n") ?? "";

  test("names what a group can read, and what naming a workspace opens", () => {
    expect(text).toContain("In your own chat, Tex works with your access");
    expect(text).toContain("only the notes there that all of them could open");
    expect(text).toContain("even if someone in the chat isn't in that workspace");
    expect(text).toContain("doesn't open its private notes");
    expect(text).toContain("only if you name that workspace and the note is shared with everyone else in the chat");
    expect(text).toContain("only the people in that chat can read");
  });

  test("says the reply check can miss things, and promises no more than that", () => {
    expect(text).toContain("The check can miss things, so don't rely on it for anything that must stay secret.");
    expect(text).not.toContain("never more");
    expect(text).not.toContain("never posted in a group");
  });

  test("says what the group hints are and how to turn them off", () => {
    expect(text).toContain("in a note called tex/group-card.md");
    expect(text).toContain("If you write \"off\" on a line by itself, Tex stops updating the list and no group uses it.");
  });

  test("names own-yes, shared calendars and mail, and what goes back to the group", () => {
    const privacy = privacyContent.sections.map((section) => section.body.join("\n")).join("\n");
    expect(text).toContain("only your own reply, thumbs up or heart counts as your yes");
    expect(text).toContain("Nobody else's question reaches your calendar unless you share it with that chat.");
    expect(text).toContain("only when you're free or busy");
    expect(text).toContain("Tex can then search and read that mail when anyone there asks");
    expect(text).toContain("back in the group without asking you again");
    expect(privacy).toContain("when someone asks in a group chat you shared that account with");
    expect(privacy).toContain("In a group chat, Tex can also use what \"Tex, the assistant you text\" describes.");
  });

  test("the terms say what adding Tex to a group means", () => {
    expect(termsContent.sections.some((entry) => entry.title === "Tex in group chats")).toBe(true);
  });
});

/** Steve Jobs' condition for phone alerts beyond staff (SUPA-376): the policy names Expo and Apple and what they get. */
describe("the privacy policy describes alerts on an iPhone", () => {
  test("names who carries them, everything they are given, and how to stop them", () => {
    const text = privacyContent.sections.flatMap((section) => section.body).find((body) => body.startsWith("If you turn on alerts for new messages")) ?? "";
    for (const said of ["the app gives Expo your phone's Apple alert address", "when you open the app, until you turn alerts off or sign out", "the sender's name or @handle", "and a random id to Expo, which passes the alert to Apple", "never send them what the message says", "Alerts are off until you turn them on", "signing out or deleting your account deletes the address", "we delete it within 30 days", "a one-way code made from the address, with an id for the account last using that phone", "We keep it after you turn alerts off or sign out, and delete it when that account is deleted"]) {
      expect(text).toContain(said);
    }
    expect(privacyContent.sections.find((section) => section.title === "Sharing")?.body.join("\n")).toContain("Expo and Apple (alerts on your iPhone)");
  });
});
