Implemented on my fork — [PR #1](https://github.com/westbeezy610/sentry-integration-js/pull/1). The integration now covers all the Supabase surfaces, not just PostgREST:

- **Auth (GoTrue)** — spans/breadcrumbs for the lifecycle methods: `signUp`, `signInWithPassword`, `signInWithOtp`, `signInWithOAuth`, `verifyOtp`, `signOut`, `updateUser`, `refreshSession`, ... Hot-path cache reads (`getSession`/`getUser`) are opt-in so SSR apps don't multiply span volume. Credentials, emails and request bodies are never captured.
- **Storage** — `upload`, `download`, `move`, `copy`, `remove`, signed URLs, ... with bucket + path identifiers only.
- **Edge Functions** — `invoke(name)` spans.
- **Realtime** — channel subscribe lifecycle (span ends when the status callback fires) plus removal breadcrumbs.
- **`rpc()` and `schema()`** — these were previously invisible (`rpc` bypasses `from()` entirely); they are now instrumented with `rpc` as a first-class operation, and `sanitizeBody` applies to RPC bodies too.

Each domain is individually controllable (`auth`, `storage`, `functions`, `realtime` as booleans or explicit method arrays), and there is a `spans: "minimal" | "standard" | "full"` preset for span-budget control. Domain instrumentation activates when an **initialized client instance** is passed — storage/functions are getters that build a fresh client per access, so class-level patching alone can't cover them.

Happy to walk through any of the design decisions — the README has per-domain tables (span names, ops, captured data) and the privacy policy is documented in SECURITY.md.
