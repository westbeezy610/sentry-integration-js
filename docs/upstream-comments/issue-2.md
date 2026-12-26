Implemented on my fork — [PR #1](https://github.com/westbeezy610/sentry-integration-js/pull/1), option `studioLinks`:

```js
supabaseIntegration(client, Sentry, { studioLinks: true });
```

Query spans gain a `db.studio_url` attribute and query breadcrumbs a `url` field, pointing at the Table Editor for the queried table, e.g.:

```
https://supabase.com/dashboard/project/<project-ref>/editor/public.orders
```

Details:

- Schema-qualified (`private.secrets` for non-public schemas), per table.
- Only constructed for `*.supabase.co` hosts unless a base is passed explicitly — self-hosted Studio: `studioUrl: "https://studio.selfhosted.example"`.
- `rpc()` calls are excluded (there is no table to link to).
- Off by default, one flag to enable — so span payloads stay lean for people who don't want them.

One thing I could not verify against the live app: whether `/editor/<schema>.<table>` matches the current Table Editor URL format. If the canonical format differs (or is about to change), tell me and I'll match it exactly.
