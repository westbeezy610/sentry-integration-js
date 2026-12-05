# Commercial support

This package is MIT-licensed open source and will stay that way. For teams
that depend on Supabase + Sentry telemetry in production, paid options exist
that fund maintenance directly.

## Community (free)

- Bug reports and feature requests via
  [GitHub issues](https://github.com/supabase-community/sentry-integration-js/issues)
- Usage questions via Supabase/Sentry Discord
- Best-effort maintenance by community maintainers
- Run `npx supabase-sentry-doctor` to self-diagnose common misconfigurations

## Priority support (proposed)

For companies running this integration in production:

|                       | Included                                                        |
| --------------------- | --------------------------------------------------------------- |
| Response SLA          | First response within 2 business days, P1 triage same day       |
| Private channel       | Shared Slack Connect / email thread with a maintainer            |
| Compatibility testing | Your Sentry/supabase-js/Next.js versions tested before each release |
| Config review         | One-off review of your Sentry.init wiring (all runtimes)         |
| Roadmap input         | Vote on roadmap items (see docs/STRATEGY.md)                     |

Pricing: annual retainer. Get in touch through GitHub Sponsors
([sponsors/supabase](https://github.com/sponsors/supabase)) or by opening a
discussion.

## Engagement / consulting (proposed)

- **Migration packages**: v7 → v8 → v9 moves, community package → Sentry
  built-in migration, dual-run validation.
- **Embedded observability setup**: framework guides executed for your repo -
  Next.js/SvelteKit/Remix/Nuxt, edge runtimes, RLS error taxonomy, PII
  scrubbing (`sanitizeBody`) policy, span-budget tuning.
- **Insights rollout**: standing up the `insights: { onFlush }` pipeline into
  your warehouse/dashboards (see docs/INSIGHTS.md).

## Why paid tiers

The maintainer said it in issue #18: *there is a reason this lives under
supabase-community - contributions and time are scarce.* Commercial support
converts corporate dependence into sustained maintenance instead of
abandonware.
