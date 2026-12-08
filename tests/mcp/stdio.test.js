import { test } from "node:test";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { strictEqual, ok } from "node:assert";

/**
 * End-to-end stdio test: spawns the actual MCP server binary, speaks
 * JSON-RPC to it over stdin/stdout, and verifies the snapshot-file bridge.
 */
function speak(messages, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [path.join(process.cwd(), "bin/supabase-observability-mcp.mjs")],
      { env: { ...process.env, ...env } }
    );

    let stdout = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.on("close", () => {
      const responses = stdout
        .split("\n")
        .filter((line) => line.trim())
        .map((line) => JSON.parse(line));
      resolve(responses);
    });
    child.on("error", reject);

    child.stdin.write(messages.map((m) => JSON.stringify(m)).join("\n") + "\n");
    child.stdin.end();
  });
}

test("MCP stdio server (end-to-end)", async (t) => {
  const initialize = {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "0" } },
  };
  const listTools = { jsonrpc: "2.0", id: 2, method: "tools/list" };
  const callInsights = {
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { name: "supabase_observability_insights", arguments: {} },
  };

  await t.test("Serves the protocol over real stdio", async () => {
    const responses = await speak([initialize, listTools, callInsights]);
    strictEqual(responses.length, 3);
    strictEqual(responses[0].result.serverInfo.name, "supabase-observability");
    strictEqual(responses[1].result.tools.length, 4);

    // No snapshot file, no in-process data -> the helpful enable note.
    const payload = JSON.parse(responses[2].result.content[0].text);
    ok(payload.note.includes("insights: true"));
  });

  await t.test("Reads app snapshots from SUPABASE_OBSERVABILITY_SNAPSHOT_FILE", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "mcp-snap-"));
    try {
      const snapshotPath = path.join(dir, "supabase-insights.json");
      await writeFile(
        snapshotPath,
        JSON.stringify({
          capturedAt: "2026-12-08T00:00:00.000Z",
          totals: { calls: 42, errors: 1, durationMs: 100 },
          db: { tables: [{ key: "orders", calls: 42, errors: 1, operations: { select: 42 } }], slowest: [], repeats: [] },
          auth: { methods: [] },
          storage: { buckets: [] },
          functions: { invocations: [] },
          realtime: { channels: [] },
          issues: [{ category: "rls_violation", errors: 1, keys: [{ key: "orders", count: 1 }] }],
        })
      );

      const responses = await speak([initialize, callInsights], {
        SUPABASE_OBSERVABILITY_SNAPSHOT_FILE: snapshotPath,
      });
      const payload = JSON.parse(responses[1].result.content[0].text);
      strictEqual(payload.totals.calls, 42);
      strictEqual(payload.issues[0].category, "rls_violation");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  await t.test("Also accepts the snapshot path as a CLI argument", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "mcp-snap-"));
    try {
      const snapshotPath = path.join(dir, "snap.json");
      await writeFile(snapshotPath, JSON.stringify({ totals: { calls: 7, errors: 0, durationMs: 1 } }));

      const child = spawn(process.execPath, [
        path.join(process.cwd(), "bin/supabase-observability-mcp.mjs"),
        snapshotPath,
      ]);
      let stdout = "";
      child.stdout.on("data", (chunk) => (stdout += chunk));
      const responses = await new Promise((resolve) => {
        child.on("close", () =>
          resolve(
            stdout
              .split("\n")
              .filter((l) => l.trim())
              .map((l) => JSON.parse(l))
          )
        );
        child.stdin.write(
          JSON.stringify([
            initialize,
            { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "supabase_observability_insights", arguments: {} } },
          ][0]) + "\n"
        );
        child.stdin.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 3,
            method: "tools/call",
            params: { name: "supabase_observability_insights", arguments: {} },
          }) + "\n"
        );
        child.stdin.end();
      });

      const payload = JSON.parse(responses[1].result.content[0].text);
      strictEqual(payload.totals.calls, 7);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
