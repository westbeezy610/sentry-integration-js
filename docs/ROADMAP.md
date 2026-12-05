# Roadmap

Status legend: ✅ shipped in this branch · 🚧 next · 💭 exploring

## 0.4.x - Full-suite instrumentation (this branch)

- ✅ Auth (GoTrue) instrumentation with privacy-safe defaults
- ✅ Storage instrumentation (upload/download/signed URLs/...)
- ✅ Edge Functions instrumentation (`invoke`)
- ✅ Realtime channel lifecycle spans + breadcrumbs
- ✅ `rpc()` and `schema()` query instrumentation (previously invisible)
- ✅ `instrumentSupabaseClient()` for per-request clients (fixes issue #18)
- ✅ `debug` option for diagnosing SDK copy mismatches
- ✅ Supabase Insights aggregation (`insights: true`, `getSupabaseInsights`, flush APIs)
- ✅ `supabase-sentry-doctor` diagnostic CLI
- ✅ Framework guides (Next.js, SvelteKit, Remix, Nuxt)
- ✅ Double-instrumentation guard (init-time + per-request coexistence)

## 0.5 - Insights depth

- 🚧 Carry Sentry `trace_id` into insight records → per-transaction N+1 detection
- 🚧 `spans: "minimal" | "standard" | "full"` cost presets
- 🚧 RLS failure taxonomy for PostgREST 4xx error groups
- 🚅 Type-level compat tests for supabase-js 2.40+/Sentry 8.x/9.x pairs

## 1.0 - Stability contract

- 💭 Semantic versioning guarantees on options and insight snapshot shape
- 💭 Codemod: community integration → Sentry v9 built-in (and back)
- 💭 Compatibility matrix CI (supabase-js 2.x × Sentry v7/v8/v9)

## Open questions that gate the roadmap

See docs/STRATEGY.md § "The questions that make the difference".
