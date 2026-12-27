import type { LegalPageContent } from "./LegalPage";

export const privacyContent: LegalPageContent = {
  eyebrow: "Privacy",
  title: "Privacy Policy",
  updated: "December 25, 2026",
  intro:
    "Context.lc is a workspace for notes and connected information. This policy explains what we collect, why we collect it, how Google-connected data is used, and what an AI assistant you connect can see and do.",
  sections: [
    {
      title: "Information we collect",
      body: [
        "We collect account information you provide when you sign in, such as your email address, your phone number if you sign in with one, authentication identifiers, the profile photo you choose, workspace memberships, and settings.",
        "If you turn on \"Names from my contacts\" in Tex's settings on your phone, the Context.lc app looks up, on your phone, the numbers of people in your Tex group chats who have no Context.lc account and no name yet, and sends us only the names it finds for those numbers, which are kept in that chat for everyone in it. Your contacts are never uploaded. It is off until you turn it on, and you can turn it off at any time.",
        "If you record a meeting, and only after you allow AI for meeting notes, the audio is sent through Context.lc to an AI provider, today Cloudflare Workers AI, to be turned into text, and the transcript and your typed notes are sent to Anthropic to write a summary. The transcript and its summary are saved in your workspace like any other note. See \"Meeting transcripts and summaries\" below.",
        "If you turn on alerts for new messages on your iPhone, we keep the address Expo uses to reach that phone, linked to your sign-in. To make that address, the app gives Expo your phone's Apple alert address and an id for this copy of the app, and may do so again when you open the app, until you turn alerts off or sign out. When someone sends you a message, or mentions you or answers you in a comment, we send the address Expo uses, the sender's name or @handle, a short line such as \"Sent you a message\" or \"Sent you 2 messages\", and a random id to Expo, which passes the alert to Apple to show on your phone. We never send them what the message says, or the name of the note or workspace it is in. Alerts are off until you turn them on. Turning them off in Context.lc's Settings, signing out or deleting your account deletes the address. If we don't hear that you signed out, for example because your phone was offline, or you stop opening the app, we delete it within 30 days. We also keep a one-way code made from the address, with an id for the account last using that phone, so that a phone passed to someone else doesn't get your alerts. It can't be used to send alerts. We keep it after you turn alerts off or sign out, and delete it when that account is deleted.",
        "When you connect storage or an integration, we store the configuration needed to operate that connection, including encrypted OAuth tokens or provider credentials where applicable.",
        "When you connect Google, Context.lc receives your Google account identity and, at the moment it is asked for, Gmail message metadata and content, Google Calendar event details, and Google Chat spaces and messages, depending on the scopes you approve.",
      ],
    },
    {
      title: "How we use Google data",
      body: [
        "When you connect Google, Context.lc and its assistant, Tex, use the permissions you approve to read Gmail messages, Calendar events and Google Chat spaces and messages from Google when they are needed: when you ask, when an AI assistant you connected asks for you, when someone asks in a group chat you shared that account with, or during a check-in or routine Tex runs for you, which you can pause or turn off. Your mail, calendar and chat are not copied into your notes in bulk, and no background job syncs them into your workspace.",
        "Where you turn the matching features on, we also use those permissions to act for you: to create Gmail drafts, to send email you approve, to create or change events on your calendar (asking you first when a change would notify a guest), and to send Google Chat messages you approve, starting a direct conversation with the person when it is your first message to them. Read-only permissions cannot do any of these.",
        "Some Google data is kept in your personal workspace as part of your conversations with Tex. What you asked, Tex's answers, and the quotes, summaries and source names (such as a sender, a subject or an event title) those answers use are saved in Tex's transcripts and conversation history, and check-ins keep a record of what they looked at and texted. Anything you, Tex or an assistant you connected save as a note is kept the same way. These notes stay until you delete them.",
        "Before October 21, 2026, Context.lc copied Gmail, Calendar and Google Chat into notes in your workspace. Those historical copies are hidden from search and from AI, are included when you download your workspace, and stay until you delete them, which you can do from Settings.",
        "Google data may be processed by Tex and by AI assistants you connect, within the access you grant them. Disconnecting a Google account stops all future access to it. It does not delete notes already in your workspace, such as saved conversations and historical copies; deleting those is a separate step. Revoking Google access and deleting saved notes are separate controls.",
        "We do not sell Google user data, use it for advertising, or use it to train third-party AI models. When Tex texts something from your mail, calendar or Google Chat, to you or to a group chat, the company that carries the text receives it. That company handles it under its own terms, which may allow uses we don't make ourselves, such as training AI models, as described under \"Sharing\".",
      ],
    },
    {
      title: "Where your data is stored",
      body: [
        "Context.lc stores context as files and folders in the storage connected to your account or in Context-managed storage when you choose that option.",
        "Notes that hold Google data, such as saved Tex conversations and historical copies, are private to your personal workspace by default. Your mail, calendar and chat are read for your personal workspace only, never for a shared workspace.",
        "OAuth tokens are encrypted server-side and are used only to maintain the connection you authorized.",
      ],
    },
    {
      title: "Diagnostics and feedback",
      body: [
        "Context.lc is in early beta. To find and fix problems, the app sends crash reports and a sample of performance timings to Sentry, on the web also sends error reports to PostHog, and counts which screens are opened, which of the app's buttons are pressed (by a fixed name, never their words), how long the app is in use and when it is opened or closed with PostHog, linked to your internal account id rather than your name or email. On the web, PostHog also records some visits with every word, picture and form field hidden.",
        "These never include your notes, their titles, your folder names, your links, your email address or your @handle. Addresses in the app are reduced to the kind of screen before they are sent.",
        "You can turn crash reports, screen counts and recordings off in Settings, under Feedback. The switches follow your account to every device you sign in on.",
        "Our public homepage at context.lc loads the advertising pixels of X (Twitter) and Meta (Facebook and Instagram), so we can tell whether our ads there bring people who join. They run only on that page, never inside the app or on your notes. When you join the waitlist or create an account on the web, we also tell X and Meta about the signup with a one-way hash of your email address and, if you arrived from one of their ads, that ad's click id and their browser id, never the address itself. Signups made in the iPhone or Android app are never reported to X, Meta or any other advertising network.",
        "To learn how people find us, the first time you open Context.lc on the web, before you sign in, your browser keeps where you came from: the site that sent you (its address only, never the page), the utm_source, utm_medium and ref labels a link carried, and which kind of page you landed on. This record is sent only when you sign up, and your account keeps one word from it, such as search, social or invite, and the link's ref label if it had one. If you join the waitlist, your waitlist entry keeps the whole record, with the ad campaign labels on the link and the landing page you saw. \"Retention and deletion\" says for how long.",
        "To see how our sites are doing, each visit on the web also sends PostHog one word for where it came from, picked from a fixed list, such as Google, Instagram or direct, never the address. It also sends that somebody first scrolled, tapped or typed, never where or what, so we can tell people from bots, and that a page was opened by a known bot. Turning off screen counts turns these off too.",
        "When you send a feedback report, it goes through Context.lc to a private note only our team can read, and to Sentry, with what you typed and only the attachments you left ticked: the app version and your browser or system version, a log of the screens and errors from the last ten minutes, and a screenshot, whose words are hidden unless you choose to show them. PostHog is told only that a report was sent. We use reports only to fix Context.lc and to reply to you.",
      ],
    },
    {
      title: "AI assistants you connect",
      body: [
        "You can connect AI assistants, such as Claude, ChatGPT, or Codex, to Context.lc. Each one signs in with your permission and gets its own access, which you can revoke at any time from your Context.lc settings.",
        "A connected assistant can read and search only the notes you can already see, in the workspaces you belong to, filtered by each workspace's privacy settings. It can write, move, or comment only where your role allows, and every change it makes is recorded in that workspace's activity under the assistant's name.",
        "Notes reach an assistant only when it asks for them on your behalf. What the assistant's provider does with that content is governed by its own terms and privacy policy, not this one.",
        "We do not use your notes to train AI models, and we do not sell them.",
      ],
    },
    {
      title: "Meeting transcripts and summaries",
      body: [
        "Recording a meeting or sending a voice message to the assistant you text turns speech into text with an AI provider. Today that is Whisper, a speech recognition model made by OpenAI that runs on Cloudflare Workers AI. The audio goes to Cloudflare, not to OpenAI. A meeting's summary is written from its transcript and your typed notes by Anthropic's Claude, reached through Cloudflare. The recording can include your voice, other people's voices, and anything personal said during it.",
        "Nothing is sent until you allow it. The first time you start a meeting, Context.lc asks once whether to use AI for meeting notes, which covers both transcripts and summaries. The question names Cloudflare for transcripts and Anthropic for summaries before you choose. If you choose Not now, no audio is recorded or sent, no summary is written, and you can still type notes. Your answer is kept on your account, so another person's answer never covers you. We ask again if the provider or what the AI is used for changes. The providers can change; this section always names the ones in use. A voice message you send to the assistant you text is different: sending it is asking the assistant to listen, so it is transcribed without this question, the same way a typed message is read without one.",
        "You can turn it off at any time in Settings, under Meetings. The device you turn it off on stops sending straight away, including from a recording that is already running, and audio still waiting on it to be sent is deleted. No new summaries are written once it is off. Your other devices and our servers stop once the change reaches them, which takes moments when they are online. A piece of audio that was already on its way when you turned it off cannot be called back.",
        "If you dictate a message in the phone app, and only after you allow it, the recording is sent through Context.lc to Cloudflare to be turned into text. We do not store the recording. Cloudflare states that it does not keep it once the text is returned, except where its legal obligations or agreements require it to. This is a separate choice from the one for meetings, and you can turn it off in Settings, under Meetings.",
        "Context.lc does not store the audio: it is passed to Cloudflare for transcription and discarded once the words are in your note. Audio recorded without a connection waits on your device until it can be sent, or until you turn transcription off. Cloudflare states that it does not use content sent to Workers AI to train AI models.",
      ],
    },
    {
      title: "AI built into Context.lc",
      body: [
        "Some features use AI models that Context.lc runs for you: meeting transcripts and summaries, search by meaning, organizing your inbox, and the assistant you can text. They read only the notes and recordings the feature needs, from the workspaces you can see. In a group chat, Tex can also use what \"Tex, the assistant you text\" describes.",
        "These features use Anthropic and Cloudflare Workers AI, which process your content only to answer the request and do not train their models on it. Tex makes pictures with Google's Gemini image model, which receives the description of the picture.",
      ],
    },
    {
      title: "Tex, the assistant you text",
      body: [
        "In your own chat, Tex works with your access: it can use the notes in your workspaces and the accounts you connected. Anything that can't be taken back, such as sending an email, waits for your yes.",
        "In a group chat, Tex reads the workspaces that everyone in the chat belongs to or has been invited to by phone number, and only the notes there that all of them could open. It can read more in two cases. If you name one of your shared workspaces in your message, such as @workspace, Tex can read the notes that workspace's whole team can open and use them in its answer to the group, even if someone in the chat isn't in that workspace. Pasting a link to one of its notes counts as naming it. And if Tex held an answer back from the group and you say yes, in your own chat, to sharing it, the workspace it came from stays open to that group while nobody new is in it.",
        "Naming a shared workspace that someone in the chat isn't in doesn't open its private notes. Apart from the hints described below, Tex reads a note in your personal workspace in a group only if you name that workspace and the note is shared with everyone else in the chat.",
        "Before Tex replies in a group, an automatic check looks for details from private notes you didn't name, and for passwords, codes and other secrets in what Tex read. Using all the words of a note's title counts as naming it. What it finds is held back from the group, and Tex may send it to you in your own chat instead. The check can miss things, so don't rely on it for anything that must stay secret. When Tex isn't sure which note you mean, it is set up to ask first.",
        "Tex also keeps a short list of hints about you for group chats, such as what you eat, when you're usually free and what you like. It writes the list from what it knows about you and keeps it in your personal workspace, in a note called tex/group-card.md. For something sensitive, such as your health, Tex is told to write only what you need, never the reason. When someone asks Tex something in a group where everyone has a Context account, Tex can read the lists of the people there and plan around them. It is told never to repeat a hint or say where it came from, but its suggestions can still reflect one. You can change or delete any line, though Tex may add one back when it updates the list. If you write \"off\" on a line by itself, Tex stops updating the list and no group uses it.",
        "In a group, only your own reply, thumbs up or heart counts as your yes. Nobody else in the chat can approve sharing the notes in your personal workspace, your calendar or your mail, or sending an email for you. Anyone who belongs to a shared workspace can name it, which lets Tex use its team notes in the group, including ones you wrote.",
        "When you ask about your calendar in a group, Tex can use your events, and its answer goes to the group. Nobody else's question reaches your calendar unless you share it with that chat. If you do, Tex sees only when you're free or busy, both when someone else asks and when it checks in on its own. You can also share a Gmail account with a chat. Tex can then search and read that mail when anyone there asks, or when it checks in on its own. You can limit this to mail that matches a search. Sharing ends when you stop it. It pauses if you leave the chat or disconnect the account, and starts again if you come back or reconnect.",
        "When something asked in a group is better said privately, such as something from your notes, your calendar or your saved logins, Tex may text you in your own chat instead. It can then post the answer to what you asked back in the group without asking you again. It is told to share anything else you say there only if you ask it to.",
        "Each group chat has its own memory of what was said there, which only the people in that chat can read. People in a group who aren't on Context are treated like anyone else there: their phone number, and any name the chat uses for them, are kept in that chat's memory. They can't have a private chat with Tex until they set up an account.",
      ],
    },
    {
      title: "Sharing",
      body: [
        "Your private context is not shared with other users unless you explicitly share it, invite someone, publish a note, or move information into a workspace with broader access.",
        "We process data with service providers that help operate Context.lc: Convex (accounts and workspace records), Cloudflare (hosting, storage, transcription and AI), Anthropic and Google (AI), Browserbase (the web browser Tex uses when you ask it to visit a site), Brave Search (Tex's web searches), Photon, Sendblue, Linq and Whapi (carrying your texts with Tex over iMessage, SMS and WhatsApp), Sentry and PostHog (diagnostics), Resend (email), Twilio (text messages and sign-in codes), Expo and Apple (alerts on your iPhone) and Stripe (payments, on the web). We give them data so they can help us run the service. Some of them may also use data for their own purposes under their own terms, such as preventing fraud, improving their products and training machine-learning models. For example, Photon, which carries iMessages, may do this with data from your texts, including anything Tex includes from your notes, mail, calendar or chats, once it no longer reasonably identifies you.",
      ],
    },
    {
      title: "Google API Limited Use",
      body: [
        "Context.lc's use and transfer of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements.",
        "We request only the Google scopes needed for the features you enable, and you can disconnect a Google account from Context.lc or revoke access from your Google Account permissions at any time.",
      ],
    },
    {
      title: "Retention and deletion",
      body: [
        "We retain your notes, including saved Tex conversations and historical Google copies, and your account records while your account or workspace remains active, unless you delete them sooner.",
        "How long diagnostic data is kept depends on what it is. PostHog keeps recordings of visits on the web for 30 days. Its retention period for error reports and for counts of screens and button presses is 12 months, and deletion runs on PostHog's schedule, so some may remain for a time after that. Sentry keeps crash reports, and the copy of a feedback report sent to it, for up to 90 days. Sentry's summary of a problem, which groups the reports about it, can last longer than the reports themselves. Sentry keeps performance timings for up to 90 days, and may keep a sample of them for up to 13 months.",
        "If you joined our waitlist, we keep that entry, including the details of the ad, site and landing page you came from, with no set end date. The word and any ref label your account keeps about how you found us are deleted from your account when you delete it. A copy in our sign-up statistics, under a coded ID rather than your account ID, is kept for up to 400 days after you signed up, even if you delete your account. We do not save the click ids of X and Meta ads in our database, but they can remain for a time in the job records and request logs of the companies that run our servers. Cloudflare keeps those request logs for at most 7 days. X and Meta decide how long they keep what they receive.",
        "You can disconnect an integration, delete saved notes from your workspace, or revoke provider access at any time. You can delete your account yourself in Settings, under Profile; that removes your account, your sign-in details and every workspace you are the only owner of. If you joined our waitlist, your waitlist entry, including the email address or phone number you joined with, is not deleted with your account. Notes in storage you own stay in your storage. Notes and attachments in Context-managed storage for those workspaces are permanently erased, and the storage credentials are revoked; the app offers a download of every note first. Erasure starts when you delete your account and is retried automatically until it completes.",
      ],
    },
    {
      title: "Security",
      body: [
        "We use HTTPS in transit, encrypted credential storage, access controls, and operational monitoring to protect account and integration data.",
        "No system can guarantee perfect security. If we learn of a security incident affecting your data, we will notify affected users when required by law and appropriate for the risk.",
      ],
    },
    {
      title: "Contact",
      body: [
        "For privacy questions, security concerns, or data requests, contact context@supa.media.",
      ],
    },
  ],
};

export const termsContent: LegalPageContent = {
  eyebrow: "Terms",
  title: "Terms of Service",
  updated: "November 29, 2026",
  intro:
    "These terms govern your use of Context.lc, a personal context workspace operated by Supa Media.",
  sections: [
    {
      title: "Using Context.lc",
      body: [
        "You may use Context.lc to create, organize, sync, and share notes, files, and connected personal context.",
        "You are responsible for your account, the content you add or sync, and the people or tools you choose to share it with.",
      ],
    },
    {
      title: "Connected services",
      body: [
        "You can connect services such as Google, S3-compatible storage, or other providers when the product supports them.",
        "By connecting a provider, you authorize Context.lc to access and process the provider data needed to deliver the selected feature. You can disconnect providers through Context.lc settings or revoke access directly with the provider.",
      ],
    },
    {
      title: "Google integrations",
      body: [
        "Google integrations are optional. If you connect Gmail, Google Calendar, or Google Chat, Context.lc uses the scopes you approve to read the information you enabled from Google when you, an assistant you connected, or a check-in or routine you allowed asks for it, and, where you turn those features on, to create drafts, send the email and Chat messages you approve, and create or change your calendar events at your request.",
        "Google-connected communications are meant for personal workspaces, not shared ones. You are responsible for ensuring that any Google content you save and later share is appropriate to share.",
      ],
    },
    {
      title: "Tex in group chats",
      body: [
        "When you add Tex to a group chat, everyone in it can ask Tex things, and Tex answers in the chat. Share in a group only what you're fine with everyone there seeing.",
      ],
    },
    {
      title: "Your content",
      body: [
        "You keep ownership of the notes, files, and source data you add to Context.lc.",
        "You grant Context.lc the limited rights needed to host, process, sync, display, and transmit your content so the service can work.",
      ],
    },
    {
      title: "Acceptable use",
      body: [
        "Do not use Context.lc to violate law, infringe rights, compromise systems, send spam, distribute malware, or access data you are not authorized to access.",
        "We may suspend or limit access when necessary to protect users, the service, connected providers, or the public.",
      ],
    },
    {
      title: "Objectionable content and abuse",
      body: [
        "There is no tolerance for objectionable or abusive content or behaviour on Context.lc. Do not share, invite, publish, or send anything that harasses, threatens, sexually exploits, or demeans another person, promotes violence or hate, or is otherwise illegal.",
        "You can report a note, an invitation, or a public page from inside the app, and you can block a person so that nothing they share with you or invite you to reaches you.",
        "We review reported content within 24 hours. We remove content that breaks these terms and remove the accounts of people who post it or behave abusively.",
      ],
    },
    {
      title: "Availability",
      body: [
        "Context.lc is provided as-is. We work to keep the service reliable, but we do not guarantee uninterrupted availability, error-free syncing, or compatibility with every provider configuration.",
        "Third-party services may change their APIs, limits, pricing, or policies, and those changes can affect integrations.",
      ],
    },
    {
      title: "Privacy",
      body: [
        "Our Privacy Policy explains how we collect, use, store, and protect data. It is part of these terms.",
      ],
    },
    {
      title: "Changes",
      body: [
        "We may update these terms as the product changes. When changes are material, we will make reasonable efforts to notify users or make the update clear in the product.",
      ],
    },
    {
      title: "Contact",
      body: ["Questions about these terms can be sent to context@supa.media."],
    },
  ],
};

export const supportContent: LegalPageContent = {
  eyebrow: "Support",
  title: "Support",
  updated: "October 15, 2026",
  intro:
    "Questions, problems, or something that doesn't work the way you expected? Email context@supa.media and a person will answer, usually within a day.",
  sections: [
    {
      title: "Contact us",
      body: [
        "Email context@supa.media. Tell us what you were doing, what you expected, and what happened instead. Say which device you use and whether it was the app or the website.",
        "You can also send a report from inside the app, in Settings under Feedback. It can attach the app version and a log of recent screens and errors, so we can find the problem faster.",
      ],
    },
    {
      title: "Reporting and blocking",
      body: [
        "To report a note someone shared with you, or an invitation, choose Report or block beside it. You can say what is wrong, and block the person in the same step. Public pages have a Report link at the bottom; if you are not signed in, it opens an email to context@supa.media.",
        "Blocking someone means nothing they share with you or invite you to reaches you. They are not told. You can unblock people in Settings, under Profile.",
        "We review every report within 24 hours.",
      ],
    },
    {
      title: "Your account and your notes",
      body: [
        "To download every note as plain Markdown folders, use Download everything in Settings. It is free, always.",
        "To delete your account, open Settings, then Profile, then Delete account.",
        "For privacy questions or data requests, see the Privacy Policy or email the same address.",
      ],
    },
  ],
};
