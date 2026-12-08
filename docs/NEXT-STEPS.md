# Next steps - the step-by-step playbook

The exact sequence for turning PR #1 into momentum. Every step lists the
command to run and what "done" looks like.

## Step 1 - Verify CI is green on the PR

```sh
gh pr checks 1
```

Done when: the `CI` workflow (test + lint) passes. The local suite is
160 tests, lint clean.

## Step 2 - Map the open upstream issues to this PR

The branch already resolves four of the five open issues. Comment on each so
maintainers and watchers see it (they are the people most likely to test the
PR):

```sh
gh issue comment 18 -R supabase-community/sentry-integration-js \
  --body "Fixed in https://github.com/westbeezy610/sentry-integration-js/pull/1 via \`instrumentSupabaseClient(client, Sentry)\` - instruments per-request clients on their own supabase-js copy. Root cause: the Sentry config file and app code resolve to different copies of supabase-js in Next.js/SSR bundles, so patching one class prototype does nothing for the other. Also adds a \`debug\` option and \`npx supabase-sentry-doctor\` to diagnose it. Framework guides: docs/guides/nextjs.md."
```

Repeat for:

- **#2** (Table Editor deep links) - resolved by `studioLinks: true`.
- **#3** (track all Supabase servers) - resolved by the new auth/storage/functions/realtime instrumentation.
- **#5** (Queries view adaptation) - partially addressed via the `db.operation` span attribute; say so explicitly and ask what the Queries view needs beyond it.

Done when: all four issues have a comment linking the PR.

## Step 3 - Merge the PR

```sh
gh pr checks 1 && gh pr merge 1 --squash
```

(Or keep commits if the maintainer prefers history - their call, since it is
their upstream repo. Ask via a comment before merging.)

## Step 4 - Release 0.4.0

Follow the existing publishing flow from the README:

```sh
npm version minor   # 0.3.0 -> 0.4.0
git push --follow-tags
npm publish
```

Then create the GitHub release **from CHANGELOG.md** (the 0.4.0 section is
already written):

```sh
gh release create v0.4.0 --notes-file <(sed -n '/## \[0.4.0\]/,/## \[0.3.0\]/p' CHANGELOG.md | head -n -1)
```

## Step 5 - Announce where the users are

1. Supabase Discord `#showcase` - one paragraph + the release link.
2. Reddit r/Supabase - "Full auth/storage/functions/realtime observability for supabase-js" + OTel/MCP angle.
3. Hacker News "Show HN" - the MCP + OTLP story is the differentiated hook ("your backend's telemetry as tools for AI agents").
4. Update the Supabase docs PR pipeline: their telemetry guide links the built-in integration; propose a link to this package for v7/v8 users and for the advanced options table.

Done when: at least two channels posted; watch stars/issues for a week.

## Step 6 - Add repository protections

```sh
gh api -X PUT repos/westbeezy610/sentry-integration-js/branches/master/protection \
  --input - <<< '{"required_status_checks":{"strict":true,"contexts":["CI / CI"]},"enforce_admins":false,"required_pull_request_reviews":null,"restrictions":null,"allow_force_pushes":true,"allow_deletions":false}'
```

Done when: pushes to `master` require the CI check.

## Step 7 - Start the Phase 2 build (already scoped)

In priority order (see docs/PLATFORM.md § Phased roadmap):

1. **OTLP sink end-to-end proof** - already implemented (`otlpSink`); the
   follow-up is a docs snippet + docker-compose for the OTel Collector so
   users can run Datadog/Grafana ingestion locally in one command.
2. **`init` command** - `npx supabase-observability init` detects the
   framework (reuse the doctor's detector) and prints/copies the exact
   integration snippet for it.
3. **Local insights dashboard** - `npx supabase-observability-dashboard`
   serves the snapshot as a single-page HTML table (zero deps, `node:http`).
4. **Trace-id in OTLP contexts** - join OTLP spans with Sentry traces by
   propagating `traceparent` when both sinks are configured.

## Step 8 - The partner pitch (after Step 5 traction)

With a working OTel story, the one-page proposal to Supabase (and Sentry):

- What: vendor-neutral Supabase observability - engine + schema + sinks, MIT.
- Proof: N+1/taxonomy/insights shipped, tests, doctor adoption.
- Ask: adopt `supabase.telemetry` namespace (Path B) or fund maintenance
  (GitHub Sponsors / OSS program).
- Alternative stated openly: build the hosted control plane independently
  (Path A) - the walk-away is the leverage.

## Weekly cadence after launch

- Triage new issues within 48h (the SLA tier in docs/COMMERCIAL-SUPPORT.md
  exists precisely because of this).
- Publish the insights adoption funnel monthly: installs -> `insights: true`
  usage (anonymous, opt-in telemetry on the package itself only if asked).
- Revisit docs/STRATEGY.md § open questions quarterly.
