/**
 * The props a console component can't do without, and an app's contract (`packages/<app>/host/<group>.d.ts`) doesn't ask for.
 *
 * The `Fits` line in each `appHosts` file shows that what the console supplies can stand in for the contract. A contract
 * declares a component that is handed the console's own values back as a method, which TypeScript compares loosely, so a
 * prop the console starts to need would pass there and be missing when the page is drawn. Here each component's required
 * props have to be props the contract names. A line that fails names the component.
 *
 * Only types: nothing loads this file. `appBoundary.test.ts` fails when a contract in an app's own words has no line.
 */
type Props<T> = T extends (props: infer Given, ...rest: never[]) => unknown ? Given : never;
type Needed<T> = { [Key in keyof T]-?: object extends Pick<T, Key> ? never : Key }[keyof T];
type Named<T> = T extends unknown ? keyof T : never;
type NeedsMore<Host, Contract> = {
  [Name in keyof Contract & keyof Host & Capitalize<string>]: [Exclude<Needed<Props<Host[Name]>>, Named<Props<Contract[Name]>>>] extends [never] ? never : Contract[Name] extends (props: never) => unknown ? Name : never;
}[keyof Contract & keyof Host & Capitalize<string>];
type Nothing<Name extends never> = Name;

export type BotsChat = Nothing<NeedsMore<typeof import("./appHosts/bots/chat"), typeof import("@context/bots/host/chat")>>;
export type BotsChecks = Nothing<NeedsMore<typeof import("./appHosts/bots/checks"), typeof import("@context/bots/host/checks")>>;
export type BotsDraw = Nothing<NeedsMore<typeof import("./appHosts/bots/draw"), typeof import("@context/bots/host/draw")>>;
export type BotsFaces = Nothing<NeedsMore<typeof import("./appHosts/bots/faces"), typeof import("@context/bots/host/faces")>>;
export type BotsFolder = Nothing<NeedsMore<typeof import("./appHosts/bots/folder"), typeof import("@context/bots/host/folder")>>;
export type BotsMail = Nothing<NeedsMore<typeof import("./appHosts/bots/mail"), typeof import("@context/bots/host/mail")>>;
export type BotsServer = Nothing<NeedsMore<typeof import("./appHosts/bots/server"), typeof import("@context/bots/host/server")>>;
export type BotsShell = Nothing<NeedsMore<typeof import("./appHosts/bots/shell"), typeof import("@context/bots/host/shell")>>;
export type BotsStart = Nothing<NeedsMore<typeof import("./appHosts/bots/start"), typeof import("@context/bots/host/start")>>;
export type MailApprovals = Nothing<NeedsMore<typeof import("./appHosts/mail/approvals"), typeof import("@context/mail/host/approvals")>>;
export type MailBotCards = Nothing<NeedsMore<typeof import("./appHosts/mail/botCards"), typeof import("@context/mail/host/botCards")>>;
export type MailBots = Nothing<NeedsMore<typeof import("./appHosts/mail/bots"), typeof import("@context/mail/host/bots")>>;
export type MailComments = Nothing<NeedsMore<typeof import("./appHosts/mail/comments"), typeof import("@context/mail/host/comments")>>;
export type MailDraw = Nothing<NeedsMore<typeof import("./appHosts/mail/draw"), typeof import("@context/mail/host/draw")>>;
export type MailEditor = Nothing<NeedsMore<typeof import("./appHosts/mail/editor"), typeof import("@context/mail/host/editor")>>;
export type MailFaces = Nothing<NeedsMore<typeof import("./appHosts/mail/faces"), typeof import("@context/mail/host/faces")>>;
export type MailFiles = Nothing<NeedsMore<typeof import("./appHosts/mail/files"), typeof import("@context/mail/host/files")>>;
export type MailNotes = Nothing<NeedsMore<typeof import("./appHosts/mail/notes"), typeof import("@context/mail/host/notes")>>;
export type MailOffline = Nothing<NeedsMore<typeof import("./appHosts/mail/offline"), typeof import("@context/mail/host/offline")>>;
export type MailPeople = Nothing<NeedsMore<typeof import("./appHosts/mail/people"), typeof import("@context/mail/host/people")>>;
export type MailPictures = Nothing<NeedsMore<typeof import("./appHosts/mail/pictures"), typeof import("@context/mail/host/pictures")>>;
export type MailPlaces = Nothing<NeedsMore<typeof import("./appHosts/mail/places"), typeof import("@context/mail/host/places")>>;
export type MailShell = Nothing<NeedsMore<typeof import("./appHosts/mail/shell"), typeof import("@context/mail/host/shell")>>;
export type MailStart = Nothing<NeedsMore<typeof import("./appHosts/mail/start"), typeof import("@context/mail/host/start")>>;
export type MailTex = Nothing<NeedsMore<typeof import("./appHosts/mail/tex"), typeof import("@context/mail/host/tex")>>;
export type MailTexChat = Nothing<NeedsMore<typeof import("./appHosts/mail/texChat"), typeof import("@context/mail/host/texChat")>>;
export type MailVoice = Nothing<NeedsMore<typeof import("./appHosts/mail/voice"), typeof import("@context/mail/host/voice")>>;
