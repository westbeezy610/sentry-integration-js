Hi all — I dug into this and implemented a fix on my fork:
[PR #1 (branch `arena/158a858d-sentry-integration-js`)](https://github.com/westbeezy610/sentry-integration-js/pull/1).

**Root cause:** `supabaseIntegration` instruments `SupabaseClient.prototype.from` of the *specific copy* of supabase-js that is imported where `Sentry.init` runs. In Next.js (App Router + `instrumentation.ts`) and `@supabase/ssr` setups, the Sentry config bundle and the application code frequently resolve to **different copies** of supabase-js — so the patched prototype is never the one your queries actually run through. The integration loads, `Integration installed: SupabaseIntegration` prints, and nothing ever fires.

@chadfaurie's `addIntegration` workaround above works for exactly this reason: it instruments at client-creation time, on the right copy.

**What the branch adds:**

- `instrumentSupabaseClient(client, Sentry, options)` — instruments an *initialized client instance* directly, on its own copy. Intended to be called right after `createServerClient()` in per-request client factories:

  ```ts
  export function createRequestClient() {
    const client = createServerClient(URL, KEY, { cookies });
    instrumentSupabaseClient(client, Sentry, { errors: true });
    return client;
  }
  ```

  It is idempotent (a module-level guard prevents double-patching), safe to combine with an init-time `supabaseIntegration`, and returns a disposer that unpatches everything it wrapped.
- Passing an **instance** (instead of the class) to `supabaseIntegration(...)` now also covers that copy's auth/storage/functions/realtime.
- A `debug: true` option that logs which supabase-js copy got instrumented — makes this exact failure mode obvious in one glance.
- `npx supabase-sentry-doctor` — scans a project and flags the class-passed pattern as a `class-copy-mismatch-risk` finding.
- A Next.js guide documenting the whole failure mode and both fixes: `docs/guides/nextjs.md`.

Tests cover the double-instrumentation guard and the init-time/per-request coexistence case (`tests/v8/instrument-client.test.js`); the full suite is 164 tests.

Happy to split this into a focused upstream PR (just the #18 fix + tests, without the larger feature set) if that's easier to review — or to adjust naming/defaults. Feedback welcome.
