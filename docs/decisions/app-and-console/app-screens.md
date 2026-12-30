# An app's screens draw with the SDK's controls

SUPA-542, 2026-12-30. An app such as Projects has to be a package that Context
can ship without, so its screens can't import the console. They still have to
look like the console.

- **The SDK holds the contract and the host holds the code.** App screens import
  `@context/sdk/screens`. `packages/sdk/screens/index.d.ts` says what is there.
  `apps/mobile/features/sdk/screens.ts` supplies the app's own design controls,
  and `apps/mobile/sdkHost.js` tells every builder of the console to use it:
  Metro, jest and the Mac app's on-device console. There is one copy
  of each control, so a design change reaches every app, and no wrapper is added
  around it. A host that supplies nothing fails with a sentence.
- **A control goes in only when it fits a second app.** On this date the Areas
  and Meetings screens were typechecked against the contract, and what both
  asked for was added. Dialogs, switches and notices are left for the first app
  that moves and needs them.
- **Nothing in the contract names an app's fields, statuses or words.**

Copying the design system into the SDK was the other choice. It would have moved
files about 1,200 others import, for the same screens.

Reversing it puts console imports back in the app, and Context stops building
without it. `sdkScreens.test.ts` holds the contract to what the host supplies.
