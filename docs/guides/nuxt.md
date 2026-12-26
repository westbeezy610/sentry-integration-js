# Nuxt

Run through the [Sentry Nuxt wizard](https://docs.sentry.io/platforms/javascript/guides/nuxt/#install),
then wire the Supabase client.

## Nuxt plugin (client)

```ts
// plugins/supabase.client.ts
import { createClient } from "@supabase/supabase-js";
import * as Sentry from "@sentry/nuxt";
import { supabaseIntegration } from "@supabase/sentry-js-integration";

export default defineNuxtPlugin(() => {
  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  Sentry.init({
    dsn: SENTRY_DSN,
    tracesSampleRate: 1,
    integrations: [
      supabaseIntegration(supabase, Sentry, { errors: true }),
      Sentry.browserTracingIntegration({
        shouldCreateSpanForRequest: (url) =>
          !url.startsWith(`${SUPABASE_URL}/rest`),
      }),
    ],
  });

  return { provide: { supabase } };
});
```

## Server-side

Nitro can bundle supabase-js separately from your Sentry config. Initialize
Sentry server-side (the Sentry Nuxt module's generated server plugin), and
instrument the client where it is created:

```ts
// server/utils/supabase.ts
import { createClient } from "@supabase/supabase-js";
import * as Sentry from "@sentry/nuxt";
import { instrumentSupabaseClient } from "@supabase/sentry-js-integration";

export function useSupabaseServer() {
  const client = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  instrumentSupabaseClient(client, Sentry, { errors: true });
  return client;
}
```

## Duplicate span cleanup

```ts
// nuxt.config.ts
sentry: {
  tracing: {
    // or via Sentry config file:
    // ignoreOutgoingRequests: (url) => url.startsWith(`${SUPABASE_URL}/rest`)
  },
}
```
