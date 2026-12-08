import { test } from "node:test";
import { strictEqual, deepStrictEqual, ok } from "node:assert";

import {
  classifySupabaseError,
  TAXONOMY_CATEGORIES,
} from "../taxonomy.js";

test("Supabase error taxonomy", async (t) => {
  await t.test("Classifies Postgres error codes", () => {
    const rls = classifySupabaseError({
      code: "42501",
      message: 'new row violates row-level security policy for table "users"',
    });
    strictEqual(rls.category, "rls_violation");
    ok(rls.hint.includes("policy"));
    strictEqual(rls.docUrl, "https://supabase.com/docs/guides/database/postgres/row-level-security");

    const unique = classifySupabaseError({ code: "23505" });
    strictEqual(unique.category, "unique_violation");

    const pgrst = classifySupabaseError({ code: "PGRST116" });
    strictEqual(pgrst.category, "pgrst_single_mismatch");
    ok(pgrst.hint.includes("maybeSingle"));
  });

  await t.test("Classifies by message when no code is present", () => {
    strictEqual(
      classifySupabaseError({ message: "Invalid login credentials" }).category,
      "invalid_credentials"
    );
    strictEqual(
      classifySupabaseError({ message: "Email not confirmed" }).category,
      "email_not_confirmed"
    );
    strictEqual(
      classifySupabaseError({ message: "JWT expired" }).category,
      "jwt_expired"
    );
    strictEqual(
      classifySupabaseError({ message: "Bucket not found" }).category,
      "storage_bucket_not_found"
    );
    strictEqual(
      classifySupabaseError({
        message: 'relation "public.profiles" does not exist',
      }).category,
      "undefined_table"
    );
    strictEqual(
      classifySupabaseError({
        message: "TypeError: fetch failed",
      }).category,
      "network_error"
    );
  });

  await t.test("Classifies by status for generic HTTP signals", () => {
    strictEqual(
      classifySupabaseError({ status: 429, message: "Too many requests" })
        .category,
      "rate_limited"
    );
    strictEqual(
      classifySupabaseError({ status: 413, message: "Payload too large" })
        .category,
      "payload_too_large"
    );
  });

  await t.test("Specific rules beat generic status codes", () => {
    // 429 + a distinct message still classifies by message content
    const result = classifySupabaseError({
      status: 429,
      message: "row-level security policy blocked this",
    });
    strictEqual(result.category, "rls_violation");
  });

  await t.test("Returns null for unknown errors (nothing attached)", () => {
    strictEqual(classifySupabaseError({ message: "Invalid response" }), null);
    strictEqual(classifySupabaseError({ message: "Edge Function returned a non-2xx status code" }), null);
    strictEqual(classifySupabaseError(null), null);
    strictEqual(classifySupabaseError(undefined), null);
    strictEqual(classifySupabaseError("string"), null);
  });

  await t.test("Taxonomy is part of the data contract", () => {
    ok(TAXONOMY_CATEGORIES.includes("rls_violation"));
    ok(TAXONOMY_CATEGORIES.includes("pgrst_single_mismatch"));
    ok(TAXONOMY_CATEGORIES.length >= 20);

    // Classification results carry a complete, stable shape - consumers
    // (dashboards, agents, CI gates) depend on these fields.
    const samples = [
      { code: "42501", message: "rls" },
      { message: "Invalid login credentials" },
      { code: "PGRST116", message: "multiple rows" },
    ];
    for (const sample of samples) {
      deepStrictEqual(
        Object.keys(classifySupabaseError(sample)),
        ["category", "title", "hint", "severity", "actionable", "docUrl"]
      );
    }
  });
});
