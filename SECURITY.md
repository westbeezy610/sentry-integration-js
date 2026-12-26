# Security policy

## Reporting

Please report security vulnerabilities privately using
[GitHub Security Advisories](https://github.com/supabase-community/sentry-integration-js/security/advisories/new)
(Report a vulnerability). Do not open public issues for exploitable bugs.

Include: affected versions, reproduction steps, impact assessment.

## Scope and design guarantees

This package wraps `@supabase/supabase-js` methods to emit Sentry telemetry.
Its security-relevant guarantees:

1. **Data exposure**: query bodies are only captured when tracing/breadcrumbs
   are enabled and are passed through your `sanitizeBody` first. Auth,
   storage, functions and realtime instrumentation never capture request
   bodies, credentials, emails or user content - only structural identifiers.
2. **No exfiltration**: nothing is ever sent anywhere except to the Sentry SDK
   you already configured. The insights layer only emits data when you call
   `flushSupabaseInsights`, enable `flushIntervalMs`, or subscribe via
   `onFlush`.
3. **Prototype patching**: instrumentation wraps methods on prototypes of the
   supabase-js classes you pass in. It mutates nothing global and no other
   libraries. `_restore`/disposers revert everything.

Out of scope: vulnerabilities in Sentry SDKs themselves or in
`@supabase/supabase-js` - report those upstream.

## Supported versions

Latest published minor of `0.x` receives security fixes. Given the small
maintenance surface, upgrades should be mechanical.
