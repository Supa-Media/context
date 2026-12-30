# Separate notes and image downloads

Chromium ran the signed-in Settings fixture with synthetic authentication, note reads and image responses. It used the live row commands, progress stores, ZIP writer and browser handoff. The workspace contained 30,000 notes, each with 1 KiB of text and one reference to one of 100 distinct uploaded PNGs.

| Step | Observed result |
| --- | --- |
| [Settings](01-start-390-dark.png) | Two filenames, contents and browser destination before either click |
| [Double-click images](02-images-1440-light.png) | One scan of 30,000 notes. After 8 images, four requests were held open. |
| [Double-click notes](03-both-390-dark.png) | Two listings total and 600 batches per archive |
| [Notes delivered](04-notes-1440-light.png) | 30,000 unchanged notes, access.md and one Tex ledger while four image reads were still pending |
| [Cancel from Storage and return](05-canceled-390-light.png) | No late image download. The notes receipt remained. |
| [Retry with one missing image](06-partial-390-dark.png) | 99 PNGs, one omission reported |
| [Retry with all images](07-images-1440-light.png) | 100 PNGs and no other files |

Python zipfile checked all entry names, CRCs, note bytes and PNG signatures across three browser downloads. Notes retain their original references. Extracting both ZIPs does not rewrite those links for an offline viewer. The browser can still decline a handoff after the app sends it. See [the earlier export tests](../workspace-export/README.md) for restriction and navigation cases.

During a separate notes run alongside local checks, Chromium handed off the ZIP in about 2.4 s from the visible Building ZIP stage. The largest renderer went from 236 to 328 MiB peak sampled RSS. A 5 ms timer that also read rendered text observed a maximum 135 ms gap. Sampling includes concurrent CPU load and browser overhead. This is an in-memory ZIP, and the small synthetic PNGs do not model the memory cost of a large photo collection.
