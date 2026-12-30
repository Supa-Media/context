# Download a copy

These are Chromium screenshots of the shared Settings and Browse export component in a local React Native Web fixture. It mounts the app's theme and row components, switches between two synthetic workspaces, and remounts the row for navigation. It uses the real job, archive collection, image scan, ZIP writer and browser handoff with simulated reads. Telemetry was disabled. No production account or backend was involved.

| Step | Result |
| --- | --- |
| [Settings](01-settings.png) → [double click](02-listing.png) | One listing, 600 batches of 50, one browser download |
| [Progress](03-progress.png) → [Browse](04-browse.png) → [hidden in Settings](05-hidden.png) | Show details restored the running job. Switching workspaces hid the first workspace's job and returning restored it. |
| [Chats](06-chats.png) → [ZIP](06-zip.png) → [sent](07-sent.png) | 30,000 notes, access.md and one Tex ledger |
| [Partial](08-partial.png) · [phone](09-phone-dark.png) | A rejected batch left out exactly 50 notes. The other 29,950 and both additional files were present. |
| [Canceled](10-canceled.png) | A retry canceled during listing scheduled no batches. A separate cancellation during ZIP creation prevented handoff. |
| [Missing browser API](11-restricted.png) · [browser refuses downloads](12-browser-denied.png) | A missing object URL API failed visibly. With downloads disabled in Chromium the click still succeeded, so the receipt directs the person to check Downloads. |

Python's zipfile checked the exact set of paths and every entry's CRC in both downloads. The complete ZIP was 33,818,067 bytes. Each synthetic note was 1 KiB with no image references.

In a separate run, ZIP creation took 758 ms from the building stage until handoff. A 5 ms main-thread timer saw a maximum gap of 34.6 ms. The largest Chromium renderer's sampled resident memory rose from 180 to 263 MiB during this stage (5 ms sampling via procfs). Reported JS heap peaked at 81.7 MiB. While other tests and typechecking ran, the same ZIP took 2.66 s with a 180 ms timer gap. These samples exclude the rest of the browser and may miss short spikes. Larger bodies and binary images require more memory. The archive still needs to fit in memory and within ZIP32 limits.
