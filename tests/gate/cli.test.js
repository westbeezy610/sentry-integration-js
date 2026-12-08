import { test } from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { strictEqual, ok, throws } from "node:assert";

import {
  compareInsightSnapshots,
  parseGateArgs,
  runGate,
} from "../../gate.js";

function snapshot(records, issues = []) {
  return {
    startedAt: "2026-01-01T00:00:00.000Z",
    capturedAt: "2026-01-01T01:00:00.000Z",
    totals: { calls: 100, errors: 0, durationMs: 10 },
    db: { tables: records, slowest: [], repeats: [] },
    auth: { methods: [] },
    storage: { buckets: [] },
    functions: { invocations: [] },
    realtime: { channels: [] },
    issues,
  };
}

test("insights regression gate", async (t) => {
  await t.test("Passes when nothing regressed", () => {
    const report = compareInsightSnapshots(
      snapshot([{ key: "orders", calls: 100, errors: 0, p95Ms: 100 }]),
      snapshot([{ key: "orders", calls: 100, errors: 0, p95Ms: 110 }])
    );
    strictEqual(report.ok, true);
    strictEqual(report.regressions.length, 0);
  });

  await t.test("Detects p95 regressions beyond the threshold", () => {
    const report = compareInsightSnapshots(
      snapshot([{ key: "orders", calls: 100, errors: 0, p95Ms: 100 }]),
      snapshot([{ key: "orders", calls: 100, errors: 0, p95Ms: 200 }])
    );
    strictEqual(report.ok, false);
    strictEqual(report.regressions[0].kind, "p95");
    strictEqual(report.regressions[0].increasePct, 100);
  });

  await t.test("Ignores low-volume keys below minCalls", () => {
    const report = compareInsightSnapshots(
      snapshot([{ key: "orders", calls: 100, errors: 0, p95Ms: 100 }]),
      snapshot([{ key: "orders", calls: 2, errors: 0, p95Ms: 900 }])
    );
    strictEqual(report.ok, true);
  });

  await t.test("Detects error-count regressions", () => {
    const report = compareInsightSnapshots(
      snapshot([{ key: "users", calls: 50, errors: 1, p95Ms: 40 }]),
      snapshot([{ key: "users", calls: 50, errors: 4, p95Ms: 40 }])
    );
    strictEqual(report.ok, false);
    strictEqual(report.regressions[0].kind, "errors");
    strictEqual(report.regressions[0].baselineErrors, 1);
    strictEqual(report.regressions[0].currentErrors, 4);
  });

  await t.test("Reports brand-new failing keys as newIssues", () => {
    const report = compareInsightSnapshots(
      snapshot([{ key: "users", calls: 50, errors: 0, p95Ms: 40 }]),
      snapshot([{ key: "audit_log", calls: 20, errors: 2, p95Ms: 30 }])
    );
    strictEqual(report.ok, false);
    strictEqual(report.newIssues.length, 1);
    strictEqual(report.newIssues[0].key, "audit_log");
  });

  await t.test("Detects error-taxonomy growth", () => {
    const report = compareInsightSnapshots(
      snapshot([], [{ category: "rls_violation", errors: 1, keys: [] }]),
      snapshot([], [{ category: "rls_violation", errors: 6, keys: [{ key: "users", count: 6 }] }])
    );
    strictEqual(report.ok, false);
    const taxonomy = report.regressions.find((r) => r.kind === "taxonomy");
    ok(taxonomy);
    strictEqual(taxonomy.category, "rls_violation");
  });

  await t.test("Rejects missing snapshots", () => {
    throws(() => compareInsightSnapshots(null, snapshot([])), Error);
  });

  await t.test("CLI runs silently and returns the report", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "gate-"));
    try {
      await writeFile(
        path.join(dir, "baseline.json"),
        JSON.stringify(snapshot([{ key: "orders", calls: 100, errors: 0, p95Ms: 100 }]))
      );
      await writeFile(
        path.join(dir, "current.json"),
        JSON.stringify(snapshot([{ key: "orders", calls: 100, errors: 0, p95Ms: 500 }]))
      );

      const report = await runGate({
        baselinePath: path.join(dir, "baseline.json"),
        currentPath: path.join(dir, "current.json"),
        silent: true,
        json: true,
      });
      strictEqual(report.ok, false);
      strictEqual(report.regressions.length, 1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  await t.test("parseGateArgs reads files and thresholds", () => {
    const args = parseGateArgs(["a.json", "b.json", "--p95-increase", "50", "--min-calls", "10", "--json"]);
    strictEqual(args.baselinePath, "a.json");
    strictEqual(args.currentPath, "b.json");
    strictEqual(args.p95IncreasePct, 50);
    strictEqual(args.minCalls, 10);
    strictEqual(args.json, true);
  });
});
