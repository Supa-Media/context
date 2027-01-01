# Notifications

Bot messages and comments can now show the sender’s picture, including when a bot writes from a position. Each recipient gets a separate sealed key that expires after 15 minutes. The service checks membership, card access and the current picture again on every request.

If a picture is missing, private, too large or unavailable, the ordinary alert still works. The service never puts the key in the URL.

## Verification

Both steps passed on the first attempt. The picture proof passed 118 tests and the sender proof passed 191, with some overlap. Neither skipped any tests. Both architecture checks reported zero errors. Reviewers found no functional faults. Nothing is parked.

The tests simulated push delivery. We couldn’t verify the sender picture or fallback on an iPhone. No native code changed and no app was released.
