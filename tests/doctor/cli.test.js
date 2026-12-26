import { test } from "node:test";
import { deepStrictEqual as strictEqualDeep, ok as okDeep } from "node:assert";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { run, detectSentrySdk } from "../../bin/supabase-sentry-doctor.mjs";

async function createFixture(files) {
  const dir = await mkdtemp(path.join(tmpdir(), "doctor-fixture-"));
  for (const [file, content] of Object.entries(files)) {
    const filePath = path.join(dir, file);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, content);
  }
  return dir;
}

function runOn(dir) {
  const originalArgv = process.argv;
  process.argv = ["node", "supabase-sentry-doctor", "--json", dir];
  return run().finally(() => {
    process.argv = originalArgv;
  });
}

test("doctor CLI", async (t) => {
  await t.test("detectSentrySdk picks the lowest major version", () => {
    const detected = detectSentrySdk(
      { "@sentry/nextjs": "^8.26.0" },
      { "@sentry/node": "^7.120.0" }
    );
    strictEqualDeep(detected.major, 7);
    strictEqualDeep(detected.found, true);
  });

  await t.test("flags class-passed pattern and duplicate spans", async () => {
    const dir = await createFixture({
      "package.json": JSON.stringify({
        dependencies: {
          "@sentry/nextjs": "^8.26.0",
          "@supabase/supabase-js": "^2.45.0",
        },
      }),
      "app/sentry.config.js": `
import * as Sentry from "@sentry/nextjs";
import { SupabaseClient } from "@supabase/supabase-js";
import { supabaseIntegration } from "@supabase/sentry-js-integration";

Sentry.init({
  dsn: SENTRY_DSN,
  integrations: [supabaseIntegration(SupabaseClient, Sentry)],
});
`,
    });
    try {
      const { findings } = await runOn(dir);
      const ids = findings.map((f) => f.id);
      okDeep(ids.includes("class-copy-mismatch-risk"));
      okDeep(ids.includes("duplicate-spans"));
      okDeep(ids.includes("errors-disabled"));
      okDeep(!ids.includes("sentry-v9-builtin"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  await t.test("clean project produces no warnings", async () => {
    const dir = await createFixture({
      "package.json": JSON.stringify({
        dependencies: {
          "@sentry/node": "^8.26.0",
          "@supabase/supabase-js": "^2.45.0",
        },
      }),
      "src/sentry.ts": `
import * as Sentry from "@sentry/node";
import { supabase } from "./supabase";

Sentry.init({
  dsn: SENTRY_DSN,
  tracesSampleRate: 1,
  integrations: [
    supabaseIntegration(supabase, Sentry, { errors: true }),
    Sentry.httpIntegration({
      tracing: { ignoreOutgoingRequests: (url) => url.startsWith(SUPABASE_URL + "/rest") },
    }),
  ],
});
`,
    });
    try {
      const { findings } = await runOn(dir);
      const warnings = findings.filter((f) => f.severity !== "info");
      strictEqualDeep(warnings.length, 0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  await t.test("suggests per-request instrumentation for @supabase/ssr", async () => {
    const dir = await createFixture({
      "package.json": JSON.stringify({
        dependencies: {
          "@sentry/nextjs": "^8.26.0",
          "@supabase/ssr": "^0.5.0",
          "@supabase/supabase-js": "^2.45.0",
        },
      }),
      "app/sentry.ts": `
import * as Sentry from "@sentry/nextjs";
import { SupabaseClient } from "@supabase/supabase-js";
import { supabaseIntegration } from "@supabase/sentry-js-integration";

Sentry.init({
  dsn: SENTRY_DSN,
  integrations: [supabaseIntegration(SupabaseClient, Sentry, { errors: true })],
});
`,
    });
    try {
      const { findings } = await runOn(dir);
      const ids = findings.map((f) => f.id);
      okDeep(ids.includes("supabase-ssr"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  await t.test("info finding for Sentry v9 built-in integration", async () => {
    const dir = await createFixture({
      "package.json": JSON.stringify({
        dependencies: {
          "@sentry/node": "^9.14.0",
          "@supabase/supabase-js": "^2.45.0",
        },
      }),
      "src/sentry.ts": `
import * as Sentry from "@sentry/node";
Sentry.init({ dsn: SENTRY_DSN, integrations: [Sentry.httpIntegration()] });
`,
    });
    try {
      const { findings } = await runOn(dir);
      const ids = findings.map((f) => f.id);
      okDeep(ids.includes("sentry-v9-builtin"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
