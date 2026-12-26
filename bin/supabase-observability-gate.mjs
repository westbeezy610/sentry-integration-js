#!/usr/bin/env node
/**
 * supabase-observability-gate - CI regression gate over insights snapshots.
 *
 *   npx supabase-observability-gate baseline.json current.json [--json]
 *
 * Exit codes: 0 = no regressions, 1 = regressions or new failing keys.
 */

import { runGate, parseGateArgs } from "../gate.js";

const args = parseGateArgs(process.argv.slice(2));

try {
  const report = await runGate(args);
  process.exitCode = report.ok ? 0 : 1;
} catch (error) {
  console.error(`  error: ${error.message}`);
  process.exitCode = 2;
}
