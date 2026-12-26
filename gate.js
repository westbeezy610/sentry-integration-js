/**
 * Insights regression gate - makes the insights data contract load-bearing in
 * CI. Compares two insights snapshots (a baseline, usually from a
 * representative production window, and the current one) and reports:
 *
 *   - p95 latency regressions per key (tables, auth methods, buckets,
 *     functions, channels)
 *   - error-count regressions per key
 *   - brand-new failing keys
 *   - growing error taxonomies (eg. RLS violations doubling)
 *
 * Designed for `npx supabase-observability-gate baseline.json current.json`
 * in CI: exit code 0 = pass, 1 = regressions found.
 */

const SECTIONS = [
  ["db", "tables"],
  ["auth", "methods"],
  ["storage", "buckets"],
  ["functions", "invocations"],
  ["realtime", "channels"],
];

function flattenRecords(snapshot) {
  const records = [];
  if (!snapshot || typeof snapshot !== "object") {
    return records;
  }
  for (const [domain, listKey] of SECTIONS) {
    const list = snapshot[domain]?.[listKey];
    if (Array.isArray(list)) {
      for (const record of list) {
        records.push({
          section: listKey,
          key: record.key,
          calls: record.calls ?? 0,
          errors: record.errors ?? 0,
          p95Ms: record.p95Ms,
        });
      }
    }
  }
  return records;
}

export function compareInsightSnapshots(
  baseline,
  current,
  options = {}
) {
  const p95IncreasePct = options.p95IncreasePct ?? 20;
  const minCalls = options.minCalls ?? 5;

  if (!baseline || typeof baseline !== "object") {
    throw new Error(
      "Baseline snapshot is missing or invalid - capture one with `flushSupabaseInsights()` or `insights: { onFlush }` first."
    );
  }
  if (!current || typeof current !== "object") {
    throw new Error(
      "Current snapshot is missing or invalid - record insights before gating."
    );
  }

  const baselineByKey = new Map(
    flattenRecords(baseline).map((r) => [`${r.section}:${r.key}`, r])
  );
  const currentRecords = flattenRecords(current);

  const regressions = [];
  const newIssues = [];

  for (const record of currentRecords) {
    const id = `${record.section}:${record.key}`;
    const base = baselineByKey.get(id);

    if (
      typeof base?.p95Ms === "number" &&
      typeof record.p95Ms === "number" &&
      record.calls >= minCalls &&
      record.p95Ms > base.p95Ms * (1 + p95IncreasePct / 100)
    ) {
      regressions.push({
        kind: "p95",
        section: record.section,
        key: record.key,
        baselineMs: base.p95Ms,
        currentMs: record.p95Ms,
        increasePct: Math.round(
          ((record.p95Ms - base.p95Ms) / base.p95Ms) * 100
        ),
        calls: record.calls,
      });
    }

    if (base && record.errors > base.errors && record.calls >= minCalls) {
      regressions.push({
        kind: "errors",
        section: record.section,
        key: record.key,
        baselineErrors: base.errors,
        currentErrors: record.errors,
        calls: record.calls,
      });
    }

    if (record.errors > 0 && (!base || base.errors === 0)) {
      newIssues.push({
        section: record.section,
        key: record.key,
        errors: record.errors,
        calls: record.calls,
      });
    }
  }

  // Error taxonomy growth (eg. RLS violations doubling week over week)
  const baselineIssues = new Map(
    (baseline.issues ?? []).map((i) => [i.category, i])
  );
  const taxonomyRegressions = [];
  for (const issue of current.issues ?? []) {
    const base = baselineIssues.get(issue.category);
    const baseErrors = base?.errors ?? 0;
    if (issue.errors - baseErrors >= 3) {
      taxonomyRegressions.push({
        category: issue.category,
        baselineErrors: baseErrors,
        currentErrors: issue.errors,
        keys: (issue.keys ?? []).map((k) => k.key),
      });
    }
  }

  regressions.push(
    ...taxonomyRegressions.map((t) => ({ kind: "taxonomy", ...t }))
  );

  return {
    ok: regressions.length === 0 && newIssues.length === 0,
    regressions,
    newIssues,
    summary: {
      checked: currentRecords.length,
      regressions: regressions.length,
      newIssues: newIssues.length,
      baselineAt: baseline.capturedAt,
      currentAt: current.capturedAt,
      thresholds: { p95IncreasePct, minCalls },
    },
  };
}

export function parseGateArgs(argv) {
  const args = {
    baselinePath: undefined,
    currentPath: undefined,
    p95IncreasePct: 20,
    minCalls: 5,
    json: false,
    silent: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") args.json = true;
    else if (arg === "--silent") args.silent = true;
    else if (arg === "--p95-increase" && argv[i + 1])
      args.p95IncreasePct = Number(argv[++i]);
    else if (arg === "--min-calls" && argv[i + 1])
      args.minCalls = Number(argv[++i]);
    else if (!arg.startsWith("-") && args.baselinePath === undefined)
      args.baselinePath = arg;
    else if (!arg.startsWith("-")) args.currentPath = arg;
  }
  return args;
}

export async function runGate(args) {
  if (!args.baselinePath || !args.currentPath) {
    throw new Error(
      "Usage: supabase-observability-gate <baseline.json> <current.json> [--p95-increase 20] [--min-calls 5] [--json]"
    );
  }

  const { readFile } = await import("node:fs/promises");
  const baseline = JSON.parse(await readFile(args.baselinePath, "utf8"));
  const current = JSON.parse(await readFile(args.currentPath, "utf8"));

  const report = compareInsightSnapshots(baseline, current, {
    p95IncreasePct: args.p95IncreasePct,
    minCalls: args.minCalls,
  });

  if (!args.silent) {
    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`\n  supabase-observability-gate\n`);
      console.log(
        `  checked ${report.summary.checked} keys | baseline ${report.summary.baselineAt ?? "?"} → current ${report.summary.currentAt ?? "?"}\n`
      );
      for (const r of report.regressions) {
        if (r.kind === "p95") {
          console.log(
            `  ✖ p95 ${r.section}:${r.key} ${r.baselineMs}ms → ${r.currentMs}ms (+${r.increasePct}%, ${r.calls} calls)`
          );
        } else if (r.kind === "errors") {
          console.log(
            `  ✖ errors ${r.section}:${r.key} ${r.baselineErrors} → ${r.currentErrors} (${r.calls} calls)`
          );
        } else if (r.kind === "taxonomy") {
          console.log(
            `  ✖ taxonomy ${r.category} ${r.baselineErrors} → ${r.currentErrors} (keys: ${r.keys.join(", ") || "?"})`
          );
        }
      }
      for (const n of report.newIssues) {
        console.log(
          `  ▲ new ${n.section}:${n.key} failing (${n.errors}/${n.calls})`
        );
      }
      console.log(
        report.ok
          ? `\n  ✔ PASS - no regressions detected\n`
          : `\n  ✖ FAIL - ${report.regressions.length} regression(s), ${report.newIssues.length} new issue(s)\n`
      );
    }
  }

  return report;
}
