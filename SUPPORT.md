# Support

## Bugs and feature requests

Open a [GitHub issue](https://github.com/supabase-community/sentry-integration-js/issues).
Include:

- Sentry SDK version and package (`@sentry/browser`, `@sentry/node`, `@sentry/nextjs`, ...)
- supabase-js version
- Runtime (browser / Node / edge) and framework (Next.js, SvelteKit, ...)
- Whether you pass a client **instance** or the **class** to the integration
- Output of `npx supabase-sentry-doctor` from your project root, if the issue
  is "nothing shows up in Sentry"

## Usage questions

- [Supabase Discord](https://discord.supabase.com) - `#help` channel
- [Sentry Discord](https://discord.gg/sentry) - for Sentry-side questions
- [GitHub discussions/issues](https://github.com/supabase-community/sentry-integration-js/issues) - anything else

## Common issues, solved first

1. **Instrumentation loads but no spans appear (Next.js/SSR)** - you are
   hitting the supabase-js copy mismatch ([issue #18](https://github.com/supabase-community/sentry-integration-js/issues/18)).
   Use `instrumentSupabaseClient(client, Sentry)` per request. See
   [docs/guides/nextjs.md](docs/guides/nextjs.md).
2. **Duplicate `http.client` + `db.*` spans** - skip `${SUPABASE_URL}/rest`
   requests in your HTTP/fetch integration. See the README section
   "Removing duplicated http/fetch spans".
3. **No errors reported** - set `errors: true` on the integration options.

## Companies

Production teams that need response SLAs and priority fixes: see
[docs/COMMERCIAL-SUPPORT.md](docs/COMMERCIAL-SUPPORT.md).

## Security

See [SECURITY.md](SECURITY.md) for reporting vulnerabilities.
