# Next.js

Covers App Router, Pages Router, Route Handlers, Server Actions, Middleware and
Edge Functions. First, run through the
[Sentry Next.js wizard](https://docs.sentry.io/platforms/javascript/guides/nextjs/#install)
to generate the base Next.js configuration, then add the Supabase integration
to every `Sentry.init` call.

> [!IMPORTANT]
> This guide fixes the long-standing "integration loads but nothing gets
> instrumented" problem on Next.js 14+ server environments
> ([issue #18](https://github.com/supabase-community/sentry-integration-js/issues/18)).

## Why instrumentation "silently does nothing" server-side

In Next.js, `sentry.server.config.ts` is loaded from `instrumentation.ts`,
while your database code lives in Route Handlers, Server Actions and Server
Components. These can be bundled separately, and **each can end up with its own
copy of `@supabase/supabase-js`** (especially when the package is externalized
in one bundle and bundled in the other, or when using `@supabase/ssr`'s
per-request clients).

The integration works by wrapping `SupabaseClient.prototype.from` - of *one*
copy. If your app calls `client.from()` on a *different* copy, the wrapper
never fires and no spans are created.

Two reliable fixes, below.

## Fix 1 (recommended): instrument per-request clients directly

Pass an **initialized client instance** and/or call `instrumentSupabaseClient`
where you create the client. It is idempotent - the same supabase-js copy is
never patched twice - and it instruments queries, auth, storage, functions and
realtime for that client's exact copy.

### With `@supabase/ssr` (the common case)

```ts
// utils/supabase/server.ts
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import * as Sentry from "@sentry/nextjs";
import { instrumentSupabaseClient } from "@supabase/sentry-js-integration";

export function createSupabaseServerClient() {
  const cookieStore = cookies();

  const client = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Called from a Server Component - safe to ignore when middleware
            // refreshes sessions.
          }
        },
      },
    }
  );

  instrumentSupabaseClient(client, Sentry, { errors: true });

  return client;
}
```

### With plain `supabase-js`

```ts
import { createClient } from "@supabase/supabase-js";
import * as Sentry from "@sentry/nextjs";
import { instrumentSupabaseClient } from "@supabase/sentry-js-integration";

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
instrumentSupabaseClient(supabase, Sentry);
```

## Fix 2: pass the client instance to the init-time integration

If you have a singleton client, pass the instance (not the class) at init:

```ts
import * as Sentry from "@sentry/nextjs";
import { supabase } from "@/utils/supabase/client";
import { supabaseIntegration } from "@supabase/sentry-js-integration";

Sentry.init({
  dsn: SENTRY_DSN,
  integrations: [
    supabaseIntegration(supabase, Sentry, {
      tracing: true,
      breadcrumbs: true,
      errors: true,
    }),
    Sentry.browserTracingIntegration({
      shouldCreateSpanForRequest: (url) =>
        !url.startsWith(`${SUPABASE_URL}/rest`),
    }),
  ],
});
```

If you pass the **class** (`supabaseIntegration(SupabaseClient, ...)`), make
sure the import used in your Sentry config resolves to the same supabase-js
copy your app code uses. When in doubt, prefer Fix 1.

## Browser configuration

```ts
// sentry.client.config.ts
import * as Sentry from "@sentry/nextjs";
import { supabase } from "@/utils/supabase/client";
import { supabaseIntegration } from "@supabase/sentry-js-integration";

Sentry.init({
  dsn: SENTRY_DSN,
  tracesSampleRate: 1,
  integrations: [
    supabaseIntegration(supabase, Sentry, {
      tracing: true,
      breadcrumbs: true,
      errors: true,
    }),
    Sentry.browserTracingIntegration({
      shouldCreateSpanForRequest: (url) =>
        !url.startsWith(`${SUPABASE_URL}/rest`),
    }),
  ],
});
```

## Server configuration

```ts
// sentry.server.config.ts
import * as Sentry from "@sentry/nextjs";
import { supabaseIntegration } from "@supabase/sentry-js-integration";
import { SUPABASE_URL } from "./constants";

Sentry.init({
  dsn: SENTRY_DSN,
  tracesSampleRate: 1,
  integrations: [
    Sentry.httpIntegration({
      tracing: {
        ignoreOutgoingRequests: (url) =>
          url.startsWith(`${SUPABASE_URL}/rest`) ||
          url.startsWith(`${SUPABASE_URL}/auth`) ||
          url.startsWith(`${SUPABASE_URL}/storage`),
      },
    }),
    // If you have a server-side singleton client, also add:
    // supabaseIntegration(supabase, Sentry, { errors: true }),
  ],
});
```

## Edge middleware / edge functions

```ts
// sentry.edge.config.ts
import * as Sentry from "@sentry/nextjs";
import { supabaseIntegration } from "@supabase/sentry-js-integration";

Sentry.init({
  dsn: SENTRY_DSN,
  tracesSampleRate: 1,
  integrations: [
    supabaseIntegration(supabaseClient, Sentry),
    Sentry.winterCGFetchIntegration({
      shouldCreateSpanForRequest: (url) =>
        !url.startsWith(`${SUPABASE_URL}/rest`),
    }),
  ],
});
```

```ts
// instrumentation.ts
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
  }
  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }
}
```

## Verifying it works

1. Run `npx supabase-sentry-doctor` from the project root - it flags the
   class-copy mismatch pattern automatically.
2. Add `debug: true` to the integration options and watch the terminal for
   `[supabaseIntegration] instrumenting SupabaseClient ...` when your server
   code boots.
3. Trigger a query and check Sentry Performance for `from(...)` spans.
