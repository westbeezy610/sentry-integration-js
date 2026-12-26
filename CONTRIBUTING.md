# Contributing

Thank you for considering contributing to `@supabase/sentry-js-integration`!

## Development setup

```sh
npm install
npm run lint
npm run test
```

Tests use the Node test runner against a real `@supabase/supabase-js` client
with a mocked `fetch` - no network access needed.

Run types tests:

```sh
cd tests-types/v8 && npm install && npm run test
cd tests-types/v7 && npm install && npm run test
```

## Architecture notes (worth reading before PRs)

- `common.js` - shared options, validation, registry (tracks patched methods,
  globally guards against double instrumentation), filter translation.
- `v8.js` / `v7.js` - Sentry SDK adapters. The query (`from`/`rpc`/`schema`)
  instrumentation is version-specific; domain instrumentation is shared.
- `domains.js` - auth/storage/functions/realtime instrumentation, shared by
  both SDK versions through a small `capture` adapter.
- `insights.js` - standalone aggregation layer; has **zero** SDK coupling.
- `bin/supabase-sentry-doctor.mjs` - dependency-free diagnostic CLI.

Key constraints:

1. **Never double-patch.** Instrumentation must be idempotent per supabase-js
   copy (see `createRegistry` in common.js and the `patchedProtos` guards).
2. **Never capture user data** in auth/storage/functions/realtime domains -
   only structural identifiers (names, paths, topics). Query bodies remain
   controlled by `sanitizeBody`.
3. **No timers by default.** Anything scheduled (eg. insights flush intervals)
   must be explicitly enabled and `unref`'d where supported - serverless
   runtimes must not be kept alive.
4. **v7 and v8 parity.** New features land in both integrations unless
   technically impossible (state why in the PR).

## Workflow

1. Fork, branch, implement with tests.
2. `npm run lint && npm run test` must pass.
3. If your change adds options, update `index.d.ts` and the README table.
4. Open a PR describing the user-visible behavior change.

## Release

Maintainers: bump with `npm version <patch|minor|major>`, push tags, publish -
see README "Publishing" section.
