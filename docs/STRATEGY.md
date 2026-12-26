# Strategy: elevating this repository into a business

Context and decisions behind the `0.4.0` direction. This is the "why" behind
the code in this repo; the "what" lives in the README.

## Positioning

As of **Sentry SDK v9.14.0** (July 2026), Sentry ships a built-in Supabase
integration that is based on this package, and Supabase's official docs point
new users to it. Fighting that is pointless. Instead, this package occupies
the positions the built-in cannot:

1. **Compatibility layer** - the only choice for Sentry v7/v8 SDKs (still the
   majority of installed Sentry base).
2. **Full-suite instrumentation** - `rpc()`, `schema()`, auth, storage, edge
   functions, realtime. The built-in only covers basic query spans.
3. **Control options** - `sanitizeBody`, per-operation filters, per-method
   domain lists - the built-in exposes only `sendOperationData`.
4. **Insights layer** - aggregation that neither Sentry nor Supabase currently
   provides as a Supabase-native UX.

Everything implemented in this branch maps to one of those four pillars:

| Pillar                   | Implementation                                        |
| ------------------------ | ----------------------------------------------------- |
| Full-suite instrumentation | `domains.js` + rpc/schema support + `instrumentSupabaseClient` |
| Reliability              | issue #18 fix (per-request instrumentation), `debug` option, `supabase-sentry-doctor` CLI |
| Insights                 | `insights.js` + docs/INSIGHTS.md                      |
| Monetization scaffolding | commercial support tiers, sponsorship, framework guides, migration positioning |

## Monetization ladder

Monetize the **trust and data**, never the MIT code:

1. **Reputation** (free) - being the project Sentry itself based its built-in
   integration on is the credential. Framework guides + doctor CLI + issue
   responsiveness compound it.
2. **Sponsorship** (free users, paid companies) - GitHub Sponsors, plus
   commercial support tiers (docs/COMMERCIAL-SUPPORT.md).
3. **Insights SaaS** (the real business) - see docs/INSIGHTS.md. The package
   is the distribution wedge: it runs inside the telemetry loop of every
   Supabase app that adopts it.
4. **Services** - migration help (v7→v8→v9, community→built-in), embedded
   observability setups, SLA-backed integrations for Supabase-heavy teams.

## The questions that make the difference

These are the open questions that decide how far this goes. They should be
answered explicitly - ideally with Supabase/Sentry teams on CC:

### Positioning

1. **Does Supabase want this maintained as the "pro" integration, or should it
   wind down in favor of Sentry's built-in?** An explicit answer (a policy
   line in the README) either unblocks funding or clarifies the sunset path.
   Everything else follows from this.
2. **Should the package be renamed/repositioned as** `supabase-observability-js`
   (full suite: queries + auth + storage + functions + realtime + insights)?
   The current name says "sentry integration"; the product is now bigger.
3. **What is the canonical relationship to Sentry's built-in?** Coexistence
   table exists in the README - but who is responsible for the migration
   codemod, and does one live here or in Sentry?

### Product

4. **Which single Insights report would make a team pay?** Candidates: RLS
   failure analytics, slowest-query leaderboards, N+1 detection. Ship one,
   measure conversion. (Working hypothesis: RLS analytics - it is the most
   Supabase-specific pain.)
5. **Do insights belong in the SDK or in Sentry?** `insights.js` is
   deliberately standalone. If Supabase wants it, it can become a
   `supabase.telemetry` API; if Sentry wants it, it can become an integration
   option upstream. Which suitor changes the roadmap materially.
6. **What span budget do we default to?** Auth/storage/function spans are now
   on by default. Should there be a `spans: "minimal" | "standard" | "full"`
   preset that maps over all domain options, to make cost-consciousness a
   first-class choice?

### Trust & operations

7. **Who maintains it day-to-day?** The maintainer said it plainly in
   [issue #18](https://github.com/supabase-community/sentry-integration-js/issues/18):
   this lives in `supabase-community` because nobody had time. Funding tiers
   only work if there is a named maintainer with an SLA. Who is it?
8. **What is the support boundary?** Supabase infra problems vs Sentry SDK
   problems vs this package's problems get confused constantly. A triage doc
   (what belongs here vs Supabase Discord vs Sentry Discord) prevents burnout.
9. **What is the release cadence and compat window?** Sentry SDK majors move
   fast; supabase-js internals (prototype layout) can change. Publish a
   compatibility matrix (currently: supabase-js 2.x, Sentry v7/v8/v9) and a
   policy for how quickly new majors are supported.

### Commercial

10. **Who is the buyer for commercial support?** Teams running many Supabase
    projects (agencies, AI-app builders) feel instrumentation pain most and
    have budgets. Is that the segment, and what exact deliverable do they buy
    (SLA? setup? audits?)
11. **Would Supabase or Sentry fund this via their OSS programs?** Both run
    OSS funding. This integration is strategically theirs. A one-page proposal
    anchored on the maintenance history + adoption funnel is the right ask.
12. **What does the migration funnel look like when Sentry v9 users switch to
    the built-in?** If the built-in absorbs simple cases, the remaining
    community users are *power users* - is the paid tier positioned for them
    (advanced options, insights) rather than the broad base?

## Non-goals

- Wrapping the MIT library in anything non-OSS.
- Sending telemetry anywhere by default.
- Supporting supabase-js v1 or non-JS Supabase SDKs.
