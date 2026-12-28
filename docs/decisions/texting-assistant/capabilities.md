# One list of what Tex can do, held in the contract (2026-11-08; moved 2026-11-29)

The owner asked on 2026-11-08 whether Tex, asked to "connect my email to a group chat", would do it and explain who can draft and who can send. It would not. Each feature had added a sentence to the one surface it was built on, so no surface knew the whole of what Tex could do, and Tex refused things it could do. The owner chose "One capability list everywhere".

**The list** is held in `@supa-media/tex-contract`, which Context's CI checks (decided by the owner, 2026-11-29). It has one line per thing Tex can do, saying what it is in a one-to-one text, in a group chat and in a guest chat, and who asks, drafts and approves. Each line may also say what Tex can't do yet, in which places, and the way around it: an agent prompt, an app path, a vault link, a handoff link or words to type. So Tex points a person to where a thing works rather than saying it can't. When a capability lands, the change that adds it removes or narrows the "can't" it replaces.

The [Context SDK](../../../packages/sdk/README.md) checks the app binding and individual operations within a tool against this contract. A registered operation such as editing properties can share the write tool with legacy operations.

**The rule** (owner, 2026-11-08: "how are we making sure these capabilities lists are updated as we build?"): a pull request that adds, removes or changes something a person can get Tex to do, or how they set it up, changes its line in the same pull request. That includes a feature set up only in the app with no tool yet, whose line says exactly what the person does.

**The guard:** Context's CI checks the list against the door's actions. It fails when a write, manage or send action is on no line, and when a line names one that no longer exists. A feature with no tool is the rule's alone, because the check cannot see it.

**What a simplification would cost:** capability sentences written per surface drift from the tools within days, which is how Tex came to refuse something it could do. Dropping the list from the reviewer lets a wrong "I can't" through.
