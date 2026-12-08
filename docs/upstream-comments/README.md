# Upstream issue comments — drafts (not posted)

These are review-ready comments for the open issues on
[`supabase-community/sentry-integration-js`](https://github.com/supabase-community/sentry-integration-js).
Each one links the work on this fork ([PR #1](https://github.com/westbeezy610/sentry-integration-js/pull/1))
and offers a focused upstream contribution rather than presuming a merge.

## Files

| Issue | Comment draft | Status of the work |
| ----- | ------------- | ------------------ |
| [#18](https://github.com/supabase-community/sentry-integration-js/issues/18) | [issue-18.md](issue-18.md) | Fully resolved: `instrumentSupabaseClient` + `debug` + doctor CLI + Next.js guide |
| [#2](https://github.com/supabase-community/sentry-integration-js/issues/2) | [issue-2.md](issue-2.md) | Implemented: `studioLinks` deep links (asks maintainer to confirm the Studio URL format) |
| [#3](https://github.com/supabase-community/sentry-integration-js/issues/3) | [issue-3.md](issue-3.md) | Implemented: auth/storage/functions/realtime + rpc/schema instrumentation |
| [#5](https://github.com/supabase-community/sentry-integration-js/issues/5) | [issue-5.md](issue-5.md) | Partial: `db.operation` attribute; explicitly asks Sentry for the Queries-view attribute spec |

## How to post

From the repository root, run:

```sh
./docs/upstream-comments/post.sh
```

The script confirms each issue individually (`y/N`) before posting, so you can
post any subset in any order. It requires `gh` to be authenticated.

## Before you post

1. **Re-verify the Studio URL format** (issue #2 draft): the draft uses
   `/dashboard/project/<ref>/editor/<schema>.<table>` and explicitly asks the
   maintainer to confirm it. If you can check the live Studio URL bar first,
   adjust the draft and drop that sentence.
2. **Check the issues for new activity** — if someone landed a fix in the
   meantime, trim the draft to credit them.
3. **Tone check**: these go to a community repo maintained by Supabase staff.
   The drafts are written to be modest and contribution-shaped (offer to
   split into focused PRs, ask rather than claim).
4. These drafts (and the strategy/commercial docs) live on your fork. If you
   later open a PR *to the upstream repo*, consider excluding
   `docs/upstream-comments/`, `docs/STRATEGY.md`, `docs/COMMERCIAL-SUPPORT.md`,
   `docs/NEXT-STEPS.md` and `docs/INSIGHTS.md` from that branch — they are
   internal project direction, not upstream contribution material.
