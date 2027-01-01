# App wiring

All three steps passed. Nothing is parked.

- The host registers the sender intent once and preserves existing activity types.
- Camera and audio now use the same full microphone explanation. Only production and the unset production default declare the app link domain. All explicit nonproduction environments omit it, even with an inherited domain list.
- The IPA validator expects Widgets, Messages, Alerts, Share and Live. It checks each plist, bundle ID, extension point, version and build, rejects unexpected extensions, and checks signed and provisioned App Groups for the host and all five targets.

## Proof and review

The three Jest runs passed 6, 45 and 59 tests respectively, with overlapping suites and one existing Android TODO. Syntax, app types and architecture passed. Jest needed local file discovery without Watchman. A case-sensitive APFS worktree resolved filename collisions in the typecheck. Tests and source paths stayed unchanged.

Lead review caught a production domain in development. After the fix, Expo introspection confirmed that development omits both the domain list and its entitlement. The host version comes straight from its plist. The validator requires a nonblank bundle name and checks identity by path and bundle ID. Simulated Apple tools caught all 12 individual App Group mismatches.

No signed release archive or iPhone was tested. Sender pictures, permission prompts and link opening still need device verification.
