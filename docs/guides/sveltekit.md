# SvelteKit

Run through the [Sentry SvelteKit wizard](https://docs.sentry.io/platforms/javascript/guides/sveltekit/#install),
then add the Supabase integration to each runtime.

SvelteKit can bundle the same package into multiple server chunks. The reliable
pattern is to instrument the client where you create it.

## Supabase client

```ts
// src/lib/supabase/server.ts
import { createServerClient } from "@supabase/ssr";
import * as Sentry from "@sentry/sveltekit";
import { instrumentSupabaseClient } from "@supabase/sentry-js-integration";

export function createSupabaseServerClient(cookies) {
  const client = createServerClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    cookies: {
      getAll: () => cookies.getAll(),
      setAll: (toSet) =>
        toSet.forEach(({ name, value, options }) =>
          cookies.set(name, value, { ...options, path: "/" })
        ),
    },
  });

  instrumentSupabaseClient(client, Sentry, { errors: true });
  return client;
}
```

## Hooks

```ts
// src/hooks.server.ts
import * as Sentry from "@sentry/sveltekit";
import { supabaseIntegration } from "@supabase/sentry-js-integration";
import { supabase } from "$lib/supabase/client";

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

export const handleError = Sentry.handleErrorWithSentry();
export const handleSeq = Sentry.sequence(...);
```

> [!NOTE]
> In `+page.server.ts` / `+server.ts` code paths that create fresh clients per
> request, call `instrumentSupabaseClient(client, Sentry)` right after
> `createServerClient()`.

## Verifying

Run `npx supabase-sentry-doctor` from the project root and check for the
`class-copy-mismatch-risk` finding.
