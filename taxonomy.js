/**
 * Supabase-native error taxonomy.
 *
 * Raw Postgres/PostgREST/GoTrue error codes are noise for most developers
 * ("42501" means nothing to an application engineer). This module classifies
 * errors into a small, stable taxonomy of categories with actionable hints,
 * so that:
 *
 *   - captured Sentry errors carry `err.taxonomy` (category, hint, docUrl)
 *   - the insights layer aggregates `issues` per category
 *   - the MCP server can answer "what does this error mean and how do I fix
 *     it" for humans and AI agents alike
 *
 * Classification only attaches when a *specific* rule matches - unknown
 * errors return `null` and are left untouched.
 */

const DOC_BASE = "https://supabase.com";

const CATALOG = {
  rls_violation: {
    title: "Row-level security violation",
    hint: "Postgres RLS rejected the query. This is almost always a missing policy (SELECT/INSERT/UPDATE/DELETE for the calling role) rather than an application bug. Check auth.uid()/auth.jwt() usage in the table's policies, and that the client is authenticated.",
    docUrl: `${DOC_BASE}/docs/guides/database/postgres/row-level-security`,
  },
  unique_violation: {
    title: "Unique constraint violation",
    hint: "A row with the same unique key already exists. Handle it idempotently (upsert with onConflict, or pre-check), or surface it to the user as a duplicate.",
    docUrl: `${DOC_BASE}/docs/guides/database/postgres/errors`,
  },
  foreign_key_violation: {
    title: "Foreign key constraint violation",
    hint: "The referenced parent row doesn't exist (or is still referenced on delete). Insert parents before children, configure ON DELETE behavior, or order your upserts.",
    docUrl: `${DOC_BASE}/docs/guides/database/postgres/errors`,
  },
  not_null_violation: {
    title: "NOT NULL constraint violation",
    hint: "A required column received NULL. Give the column a DEFAULT, fix the missing value in the payload, or make the column nullable.",
    docUrl: `${DOC_BASE}/docs/guides/database/postgres/errors`,
  },
  check_violation: {
    title: "CHECK constraint violation",
    hint: "The payload violates a CHECK constraint on the table. Validate values client-side or relax the constraint.",
    docUrl: `${DOC_BASE}/docs/guides/database/postgres/errors`,
  },
  undefined_table: {
    title: "Table does not exist",
    hint: "The query targets a table that doesn't exist in the exposed schema - usually a pending migration, a typo, or querying the wrong schema.",
    docUrl: `${DOC_BASE}/docs/guides/database/overview`,
  },
  undefined_column: {
    title: "Column does not exist",
    hint: "The query references a column that doesn't exist - usually a pending migration or a typo in a select/filter.",
    docUrl: `${DOC_BASE}/docs/guides/database/overview`,
  },
  undefined_function: {
    title: "Function does not exist",
    hint: "The rpc() target doesn't exist in the exposed schema, or the argument signature doesn't match. Check the function name, schema exposure, and argument types.",
    docUrl: `${DOC_BASE}/docs/guides/database/functions`,
  },
  syntax_error: {
    title: "Postgres syntax error",
    hint: "The generated SQL was invalid - typically from an interpolated filter value. Use parameterized PostgREST filters.",
    docUrl: `${DOC_BASE}/docs/reference/javascript`,
  },
  statement_timeout: {
    title: "Statement timeout",
    hint: "The query exceeded statement_timeout. Look for missing indexes, unbounded scans (select * without limit), or heavy RPC functions.",
    docUrl: `${DOC_BASE}/docs/guides/database/performance`,
  },
  deadlock: {
    title: "Deadlock detected",
    hint: "Two transactions waited on each other. Retry the transaction and keep lock ordering consistent.",
    docUrl: `${DOC_BASE}/docs/guides/database/postgres/errors`,
  },
  serialization_failure: {
    title: "Serialization failure",
    hint: "A concurrent-write conflict. Safe to retry the operation with backoff.",
    docUrl: `${DOC_BASE}/docs/guides/database/postgres/errors`,
  },
  rate_limited: {
    title: "Rate limited",
    hint: "The server asked the client to slow down (HTTP 429). Back off exponentially and honor Retry-After.",
    docUrl: `${DOC_BASE}/docs/guides/platform/performance`,
  },
  payload_too_large: {
    title: "Payload too large",
    hint: "The request body exceeded the size limit. Chunk the payload, narrow the query, or upload via storage instead.",
    docUrl: `${DOC_BASE}/docs/guides/database/overview`,
  },
  jwt_expired: {
    title: "JWT expired",
    hint: "The access token expired. Refresh the session (supabase-js does this automatically when sessions persist) and check that server-side clients forward fresh tokens.",
    docUrl: `${DOC_BASE}/docs/guides/auth/sessions`,
  },
  invalid_jwt: {
    title: "Invalid JWT",
    hint: "The token is malformed, signed by the wrong key, or for the wrong audience. Verify the key and that the anon/service key wasn't swapped.",
    docUrl: `${DOC_BASE}/docs/guides/auth/sessions`,
  },
  invalid_credentials: {
    title: "Invalid login credentials",
    hint: "The email/password pair was rejected. Distinguish 'wrong password' from 'no such user' carefully in UX, and consider rate limiting.",
    docUrl: `${DOC_BASE}/docs/guides/auth`,
  },
  email_not_confirmed: {
    title: "Email not confirmed",
    hint: "The user exists but hasn't confirmed their email. Route them to the confirmation flow.",
    docUrl: `${DOC_BASE}/docs/guides/auth/auth-email-password`,
  },
  user_already_exists: {
    title: "User already registered",
    hint: "A signup attempt for an existing user. Offer sign-in or password reset instead of a duplicate signup.",
    docUrl: `${DOC_BASE}/docs/guides/auth`,
  },
  weak_password: {
    title: "Password too weak",
    hint: "The password violates the project's password strength settings.",
    docUrl: `${DOC_BASE}/docs/guides/auth/password-security`,
  },
  signup_disabled: {
    title: "Signups not allowed",
    hint: "The project disables new signups (or the invite-only policy blocked this one).",
    docUrl: `${DOC_BASE}/docs/guides/auth`,
  },
  pgrst_single_mismatch: {
    title: "Expected one row, got many (or none)",
    hint: ".single() was used but the query returned multiple (or zero) rows. Use .maybeSingle() when zero rows is valid, or narrow the filter.",
    docUrl: `${DOC_BASE}/docs/reference/javascript/`,
  },
  pgrst_parse_error: {
    title: "PostgREST request parse error",
    hint: "The request URL/querystring couldn't be parsed. Usually a malformed filter or select string.",
    docUrl: `${DOC_BASE}/docs/reference/javascript/`,
  },
  pgrst_schema_not_exposed: {
    title: "Schema not exposed to the API",
    hint: "The schema isn't in the API-exposed schemas list. Add it in the API settings or use client.schema() with an exposed schema.",
    docUrl: `${DOC_BASE}/docs/guides/api`,
  },
  pgrst_invalid_content_type: {
    title: "Unsupported content type",
    hint: "The request body content type isn't supported by PostgREST for this operation.",
    docUrl: `${DOC_BASE}/docs/guides/api`,
  },
  storage_bucket_not_found: {
    title: "Storage bucket not found",
    hint: "The bucket doesn't exist (or the name is wrong). Buckets must be created via the dashboard, SQL, or storage.createBucket.",
    docUrl: `${DOC_BASE}/docs/guides/storage`,
  },
  storage_object_not_found: {
    title: "Storage object not found",
    hint: "No object at the given path in the bucket. Verify the path (including folders) and upload order.",
    docUrl: `${DOC_BASE}/docs/guides/storage`,
  },
  network_error: {
    title: "Network error",
    hint: "The request never reached Supabase (DNS, connectivity, CORS, or runtime network restrictions). Check the project URL and the runtime's egress rules.",
    docUrl: `${DOC_BASE}/docs/guides/troubleshooting`,
  },
};

const CODE_MAPPINGS = {
  "23505": "unique_violation",
  "23503": "foreign_key_violation",
  "23502": "not_null_violation",
  "23514": "check_violation",
  "42501": "rls_violation",
  "42P01": "undefined_table",
  "42703": "undefined_column",
  "42883": "undefined_function",
  "42601": "syntax_error",
  "57014": "statement_timeout",
  "40P01": "deadlock",
  "40001": "serialization_failure",
  PGRST116: "pgrst_single_mismatch",
  PGRST100: "pgrst_parse_error",
  PGRST106: "pgrst_schema_not_exposed",
  PGRST107: "pgrst_invalid_content_type",
};

const MESSAGE_RULES = [
  [/row-level security/i, "rls_violation"],
  [/duplicate key value/i, "unique_violation"],
  [/violates foreign key constraint/i, "foreign_key_violation"],
  [/null value in column .* violates not-null/i, "not_null_violation"],
  [/violates check constraint/i, "check_violation"],
  [/relation .* does not exist/i, "undefined_table"],
  [/column .* does not exist/i, "undefined_column"],
  [/function .* does not exist/i, "undefined_function"],
  [/canceling statement due to statement timeout/i, "statement_timeout"],
  [/deadlock detected/i, "deadlock"],
  [/could not serialize access/i, "serialization_failure"],
  [/JWT expired/i, "jwt_expired"],
  [/invalid JWT|invalid JWS/i, "invalid_jwt"],
  [/Invalid login credentials/i, "invalid_credentials"],
  [/Email not confirmed/i, "email_not_confirmed"],
  [/User already registered/i, "user_already_exists"],
  [/Password should be at least/i, "weak_password"],
  [/Signups not allowed/i, "signup_disabled"],
  [/JSON object requested, multiple \(or no\) rows returned/i, "pgrst_single_mismatch"],
  [/Bucket not found/i, "storage_bucket_not_found"],
  [/Object not found/i, "storage_object_not_found"],
  [/fetch failed|Failed to fetch|ECONNREFUSED|ENOTFOUND|network error/i, "network_error"],
];

function resolveCategory(error) {
  if (typeof error.code === "string" && CODE_MAPPINGS[error.code]) {
    return CODE_MAPPINGS[error.code];
  }

  const message =
    (typeof error.message === "string" ? error.message : "") +
    " " +
    (typeof error.details === "string" ? error.details : "");
  for (const [pattern, category] of MESSAGE_RULES) {
    if (pattern.test(message)) {
      return category;
    }
  }

  if (error.status === 429) {
    return "rate_limited";
  }
  if (error.status === 413) {
    return "payload_too_large";
  }

  return null;
}

/**
 * Classifies a Supabase SDK error object (`{ code?, message?, details?,
 * status? }` - the shape every supabase-js domain resolves with).
 *
 * @returns {{ category: string, title: string, hint: string, severity: string,
 *   actionable: boolean, docUrl: string } | null} `null` when the error does
 *   not match any known Supabase pattern.
 */
export function classifySupabaseError(error) {
  if (!error || typeof error !== "object") {
    return null;
  }

  const category = resolveCategory(error);
  if (!category) {
    return null;
  }

  const meta = CATALOG[category];
  return {
    category,
    title: meta.title,
    hint: meta.hint,
    severity: meta.severity ?? "error",
    actionable: meta.actionable ?? true,
    docUrl: meta.docUrl,
  };
}

/** The stable list of taxonomy categories (part of the data contract). */
export const TAXONOMY_CATEGORIES = Object.keys(CATALOG);
