#!/usr/bin/env node
/**
 * supabase-sentry-doctor
 *
 * Scans a project for its Sentry + Supabase wiring and reports problems,
 * misconfigurations and upgrade opportunities - the most common ones being:
 *
 *   - duplicate HTTP/DB spans (Supabase REST calls traced twice)
 *   - the Next.js/SSR class-copy mismatch that leaves instrumentation dead
 *     (https://github.com/supabase-community/sentry-integration-js/issues/18)
 *   - Sentry SDK versions that already ship a built-in Supabase integration
 *   - error capture left disabled
 *
 * Usage:
 *   npx supabase-sentry-doctor [cwd] [--json] [--strict]
 *
 * Exit codes:
 *   0 - no blocking findings (or none at all)
 *   1 - `--strict` and at least one `warn`/`error` finding was reported
 */

import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

const SCAN_EXTENSIONS = new Set([
  ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs",
]);
const SKIP_DIRS = new Set([
  "node_modules", ".next", ".git", "dist", "build", "out", "coverage",
  ".turbo", ".cache", ".output", ".nuxt", ".svelte-kit", "vendor",
]);
const MAX_FILES = 5000;

function parseArgs(argv) {
  const args = { cwd: process.cwd(), json: false, strict: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") args.json = true;
    else if (arg === "--strict") args.strict = true;
    else if (arg === "--cwd" && argv[i + 1]) args.cwd = path.resolve(argv[++i]);
    else if (!arg.startsWith("-") && !args._positional) {
      args.cwd = path.resolve(arg);
    }
  }
  return args;
}

async function walk(dir, state) {
  if (state.files.length >= MAX_FILES) return;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (state.files.length >= MAX_FILES) return;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) {
        await walk(path.join(dir, entry.name), state);
      }
    } else if (SCAN_EXTENSIONS.has(path.extname(entry.name))) {
      state.files.push(path.join(dir, entry.name));
    }
  }
}

function detectSentrySdk(dependencies = {}, devDependencies = {}) {
  const all = { ...dependencies, ...devDependencies };
  const pkgs = Object.entries(all).filter(([name]) =>
    name.startsWith("@sentry/")
  );
  if (!pkgs.length) {
    return { found: false, major: null, packages: [] };
  }
  let major = null;
  for (const [, version] of pkgs) {
    const match = /^[\^~]?(\d+)\./.exec(version);
    if (match) {
      const parsed = Number(match[1]);
      if (major === null || parsed < major) major = parsed;
    }
  }
  return { found: true, major, packages: pkgs.map(([name]) => name) };
}

async function run(args = parseArgs(process.argv.slice(2))) {
  const findings = [];
  const add = (severity, id, message, fix) =>
    findings.push({ severity, id, message, ...(fix ? { fix } : {}) });

  // 1. Read package.json
  let pkg;
  try {
    pkg = JSON.parse(await readFile(path.join(args.cwd, "package.json"), "utf8"));
  } catch {
    add(
      "error",
      "no-package-json",
      `Could not read package.json in ${args.cwd}.`,
      "Run the doctor from your project root, or pass the path as the first argument."
    );
    return finish(args, findings, []);
  }

  const sentry = detectSentrySdk(pkg.dependencies, pkg.devDependencies);
  const hasSupabase = {
    js: Boolean((pkg.dependencies ?? {})["@supabase/supabase-js"] ?? (pkg.devDependencies ?? {})["@supabase/supabase-js"]),
    ssr: Boolean((pkg.dependencies ?? {})["@supabase/ssr"] ?? (pkg.devDependencies ?? {})["@supabase/ssr"]),
  };

  // 2. Scan source files
  const state = { files: [] };
  await walk(args.cwd, state);

  const integrationFiles = [];
  let classPassedPattern = false;
  let perRequestInstrumentation = false;
  let dedupFilters = false;
  let errorsEnabled = false;
  let tracesSampleRate = false;

  for (const file of state.files) {
    let content;
    try {
      content = await readFile(file, "utf8");
    } catch {
      continue;
    }

    const hasInit = /Sentry\.init\(/.test(content);
    const hasIntegration =
      /supabaseIntegration\(/.test(content) ||
      /new SupabaseIntegration\(/.test(content);

    if (hasIntegration) {
      integrationFiles.push(path.relative(args.cwd, file));
      if (/supabaseIntegration\(\s*SupabaseClient\b/.test(content)) {
        classPassedPattern = true;
      }
      if (/instrumentSupabaseClient\(/.test(content)) {
        perRequestInstrumentation = true;
      }
      if (
        /ignoreOutgoingRequests|shouldCreateSpanForRequest|tracesIgnoreRequests/.test(content)
      ) {
        dedupFilters = true;
      }
      if (/errors:\s*true/.test(content)) {
        errorsEnabled = true;
      }
    }
    if (hasInit && /tracesSampleRate|tracesSampler/.test(content)) {
      tracesSampleRate = true;
    }
  }

  // 3. Findings
  if (!sentry.found) {
    add(
      "warn",
      "no-sentry-sdk",
      "No @sentry/* package found in package.json.",
      "Install one first: https://docs.sentry.io/platforms/javascript/"
    );
  }

  if (!integrationFiles.length && sentry.found) {
    add(
      "info",
      "no-supabase-integration",
      "No `supabaseIntegration(...)` usage found in your source files.",
      "Add it to your Sentry.init() integrations - see the README for a copy-paste setup."
    );
  }

  if (integrationFiles.length && classPassedPattern && !perRequestInstrumentation) {
    add(
      "warn",
      "class-copy-mismatch-risk",
      "`supabaseIntegration(SupabaseClient, ...)` passes the class. In Next.js App Router, SvelteKit and @supabase/ssr setups, the Sentry config file and the application code can resolve to *different copies* of supabase-js, which silently dead-ends the instrumentation (issue #18).",
      "Pass an initialized client instance instead, or call `instrumentSupabaseClient(client, Sentry)` for per-request clients. See docs/guides/nextjs.md."
    );
  }

  if (integrationFiles.length && !dedupFilters) {
    add(
      "warn",
      "duplicate-spans",
      "Supabase REST calls will be traced twice: once as `db.*` spans by the Supabase integration and once as `http.client` spans by Sentry's HTTP/Fetch tracing.",
      "Skip the `${SUPABASE_URL}/rest` requests in your http/fetch integration - copy the snippet from the README section 'Removing duplicated http/fetch spans'."
    );
  }

  if (integrationFiles.length && !errorsEnabled) {
    add(
      "info",
      "errors-disabled",
      "`errors: true` is not set on the Supabase integration - non-throwable Supabase errors (eg. PostgREST 4xx responses) will not be reported as exceptions.",
      "Add `errors: true` to the integration options."
    );
  }

  if (integrationFiles.length && !tracesSampleRate) {
    add(
      "info",
      "no-trace-sampling",
      "No `tracesSampleRate`/`tracesSampler` found in your Sentry.init() calls - tracing may be inactive.",
      "Set `tracesSampleRate: 1` (dev) or a lower production rate."
    );
  }

  if (sentry.found && sentry.major >= 9) {
    add(
      "info",
      "sentry-v9-builtin",
      "Sentry SDK v9.14+ ships a built-in Supabase integration (`Sentry.supabaseIntegration` / `Sentry.instrumentSupabaseClient`).",
      "Consider migrating: https://supabase.com/docs/guides/telemetry/sentry-monitoring. The community package remains the choice for v7/v8 SDKs and for options the built-in integration does not expose (sanitizeBody, operation filters, insights)."
    );
  }

  if (sentry.found && sentry.major === 7) {
    add(
      "info",
      "sentry-v7",
      "Sentry SDK v7 detected - use the `SupabaseIntegration` class from this package (see README-v7.md)."
    );
  }

  if (hasSupabase.ssr && integrationFiles.length && !perRequestInstrumentation) {
    add(
      "info",
      "supabase-ssr",
      "`@supabase/ssr` detected. Per-request clients created by `createServerClient()` need instrumentation too.",
      "Call `instrumentSupabaseClient(client, Sentry)` right after each `createServerClient()` call (or pass the client instance to `supabaseIntegration`)."
    );
  }

  return finish(args, findings, integrationFiles);
}

function finish(args, findings, integrationFiles) {
  const blockers = findings.filter((f) => f.severity !== "info");

  // `silent` mode (used by the MCP server) returns the report without
  // printing - stdout belongs to the JSON-RPC protocol there.
  if (!args.silent) {
    printReport(args, findings, integrationFiles, blockers);
  }

  if (args.strict && blockers.length > 0) {
    process.exitCode = 1;
  }
  return { findings, integrationFiles, blockers: blockers.length };
}

function printReport(args, findings, integrationFiles, blockers) {
  if (args.json) {
    console.log(
      JSON.stringify(
        { cwd: args.cwd, integrationFiles, findings, blockers: blockers.length },
        null,
        2
      )
    );
    return;
  }

  const icons = { error: "\u2716", warn: "\u25B2", info: "\u2139" };
  console.log(`\n  supabase-sentry-doctor \u2014 ${args.cwd}\n`);
  if (integrationFiles.length) {
    console.log(
      `  Supabase integration found in: ${integrationFiles.slice(0, 5).join(", ")}${integrationFiles.length > 5 ? ` (+${integrationFiles.length - 5} more)` : ""}\n`
    );
  }
  if (!findings.length) {
    console.log("  \u2714 No findings. Your Supabase + Sentry wiring looks clean.\n");
  }
  for (const f of findings) {
    console.log(`  ${icons[f.severity]} [${f.severity}] ${f.id}`);
    console.log(`     ${f.message}`);
    if (f.fix) {
      console.log(`     \u21B3 Fix: ${f.fix}`);
    }
    console.log();
  }
  const errorCount = findings.filter((f) => f.severity === "error").length;
  const warnCount = findings.filter((f) => f.severity === "warn").length;
  console.log(
    `  ${findings.length} finding(s): ${errorCount} error(s), ${warnCount} warning(s), ${findings.length - errorCount - warnCount} info\n`
  );
}

// Run when executed directly (not when imported by tests)
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  await run();
}

export { run, detectSentrySdk, parseArgs };
