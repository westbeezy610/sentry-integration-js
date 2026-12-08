import { test } from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { strictEqual, ok, deepStrictEqual as deepStrictEqualEqual } from "node:assert";

import { createMcpHandler, MCP_PROTOCOL_VERSION, TOOL_DEFS } from "../../mcp.js";

function parseText(response) {
  return JSON.parse(response.result.content[0].text);
}

test("MCP server (Model Context Protocol)", async (t) => {
  await t.test("initialize handshake echoes the client protocol version", async () => {
    const handler = createMcpHandler();
    const res = await handler({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } },
    });
    strictEqual(res.result.protocolVersion, "2025-06-18");
    strictEqual(res.result.serverInfo.name, "supabase-observability");
    ok(res.result.capabilities.tools);
  });

  await t.test("initialize falls back to the default protocol version", async () => {
    const handler = createMcpHandler();
    const res = await handler({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    strictEqual(res.result.protocolVersion, MCP_PROTOCOL_VERSION);
  });

  await t.test("tools/list exposes the four tools", async () => {
    const handler = createMcpHandler();
    const res = await handler({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const names = res.result.tools.map((tool) => tool.name);
    ok(names.includes("supabase_observability_insights"));
    ok(names.includes("supabase_observability_diagnose"));
    ok(names.includes("supabase_observability_classify"));
    ok(names.includes("supabase_observability_gate"));
    // Every tool must carry a valid input schema for agents
    for (const tool of res.result.tools) {
      strictEqual(tool.inputSchema.type, "object");
    }
    strictEqual(TOOL_DEFS.length, 4);
  });

  await t.test("tools/call classify returns actionable taxonomy", async () => {
    const handler = createMcpHandler();
    const res = await handler({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "supabase_observability_classify",
        arguments: { code: "42501", message: 'violates row-level security policy', table: "orders" },
      },
    });
    const payload = parseText(res);
    strictEqual(payload.taxonomy.category, "rls_violation");
    ok(payload.taxonomy.hint.length > 20);
    ok(payload.taxonomy.docUrl.startsWith("https://"));
    strictEqual(payload.table, "orders");
  });

  await t.test("tools/call insights uses injected provider", async () => {
    const handler = createMcpHandler({
      getInsights: () => ({ totals: { calls: 7, errors: 0, durationMs: 12 } }),
    });
    const res = await handler({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "supabase_observability_insights", arguments: {} },
    });
    const payload = parseText(res);
    strictEqual(payload.totals.calls, 7);
  });

  await t.test("tools/call insights explains how to enable insights", async () => {
    const handler = createMcpHandler({ getInsights: () => null });
    const res = await handler({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "supabase_observability_insights", arguments: {} },
    });
    ok(parseText(res).note.includes("insights: true"));
  });

  await t.test("tools/call diagnose runs the doctor", async () => {
    const handler = createMcpHandler({
      runDoctor: async () => ({ findings: [{ severity: "warn", id: "test-finding" }], integrationFiles: [] }),
    });
    const res = await handler({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "supabase_observability_diagnose", arguments: { cwd: "/tmp" } },
    });
    const payload = parseText(res);
    strictEqual(payload.findings[0].id, "test-finding");
  });

  await t.test("tools/call gate compares snapshot files", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "mcp-gate-"));
    try {
      await writeFile(
        path.join(dir, "baseline.json"),
        JSON.stringify({
          capturedAt: "b",
          db: { tables: [{ key: "orders", calls: 100, errors: 0, p95Ms: 100 }] },
          issues: [],
        })
      );
      await writeFile(
        path.join(dir, "current.json"),
        JSON.stringify({
          capturedAt: "c",
          db: { tables: [{ key: "orders", calls: 100, errors: 0, p95Ms: 400 }] },
          issues: [],
        })
      );

      const handler = createMcpHandler();
      const res = await handler({
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: {
          name: "supabase_observability_gate",
          arguments: { baselinePath: path.join(dir, "baseline.json"), currentPath: path.join(dir, "current.json") },
        },
      });
      const payload = parseText(res);
      strictEqual(payload.ok, false);
      strictEqual(payload.regressions[0].kind, "p95");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  await t.test("Unknown tool returns a JSON-RPC error", async () => {
    const handler = createMcpHandler();
    const res = await handler({
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: { name: "not_a_tool", arguments: {} },
    });
    strictEqual(res.error.code, -32602);
  });

  await t.test("Unknown method returns -32601", async () => {
    const handler = createMcpHandler();
    const res = await handler({ jsonrpc: "2.0", id: 9, method: "resources/list" });
    strictEqual(res.error.code, -32601);
  });

  await t.test("Notifications produce no response", async () => {
    const handler = createMcpHandler();
    strictEqual(await handler({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
  });

  await t.test("ping responds with an empty result", async () => {
    const handler = createMcpHandler();
    const res = await handler({ jsonrpc: "2.0", id: 10, method: "ping" });
    strictEqual(res.id, 10);
    deepStrictEqualEqual(res.result, {});
  });
});
