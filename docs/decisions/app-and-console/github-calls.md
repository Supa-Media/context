# GitHub call allowance

The bot runner keeps a small, per-runner cache and a conservative read reserve for GitHub API calls. Answers are cached for 20 seconds, except workflow lists for one hour. Only successful `GET` responses are cached, keyed by run, full URL, and `Accept`; writes clear cached answers and learned workflow/run identities. GraphQL, search, and `rate_limit` bypass the cache and reserve.

The reserve starts in log mode. It records the remaining count returned by each exact API address, a warning below 200, and every read it would refuse. When enabled, each runner allows 80 reads per reset and at most 30 unidentified run, job, or check reads. Writes, GraphQL, search, `rate_limit`, and reads without a fresh known count pass through. All reads beyond the cap are refused with 429, including main reads. The reserve must remain in log mode until a low spell shows no main, deploy, pre-merge, or rollback read among the would-refuse entries.

The cache and learned identities live only in the bot's runner object, so a runner restart discards them. The feature flags are off in the default and staging configuration. The run instructions point bots to the GitHub allowance playbook to inspect the real remaining header and poll a run at most once every 60 seconds.
