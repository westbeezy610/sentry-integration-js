# Remix

Run through the [Sentry Remix wizard](https://docs.sentry.io/platforms/javascript/guides/remix/#install),
then wire the Supabase client.

## Single client

```ts
// app/lib/supabase.ts
import { createClient } from "@supabase/supabase-js";
import * as Sentry from "@sentry/remix";
import { instrumentSupabaseClient } from "@supabase/sentry-js-integration";

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
instrumentSupabaseClient(supabase, Sentry, { errors: true });
```

## Per-request clients (recommended for cookie-based auth)

Remix loaders often create a client per request with cookies. Instrument each
one:

```ts
// app/lib/supabase.server.ts
import { createServerClient } from "@supabase/ssr";
import * as Sentry from "@sentry/remix";
import { instrumentSupabaseClient } from "@supabase/sentry-js-integration";

export function createSupabaseFromRequest(request: Request, cookies) {
  const client = createServerClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    request,
    cookies,
  });
  instrumentSupabaseClient(client, Sentry, { errors: true });
  return client;
}
```

## Sentry config

```ts
// entry.client.tsx / instrument.server.mjs
Sentry.init({
  dsn: SENTRY_DSN,
  tracesSampleRate: 1,
  integrations: [
    Sentry.httpIntegration({
      tracing: {
        ignoreOutgoingRequests: (url) => url.startsWith(`${SUPABASE_URL}/rest`),
      },
    }),
  ],
});
```
