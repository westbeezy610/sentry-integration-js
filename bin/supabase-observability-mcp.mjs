#!/usr/bin/env node
/**
 * supabase-observability-mcp - MCP stdio server exposing Supabase
 * Observability tools (insights, diagnosis, error taxonomy, regression gate)
 * to AI coding agents.
 *
 * Protocol: JSON-RPC 2.0 over stdio, one message per line (as MCP clients
 * speak it). Dependency-free.
 *
 * Because the MCP server runs in its own process, the in-process insights
 * store of your *application* is not visible to it. To expose app telemetry
 * to agents, have the app write snapshots on flush and point the server at
 * the file:
 *
 *   # app side
 *   supabaseIntegration(supabase, Sentry, {
 *     insights: { flushIntervalMs: 30000, onFlush: (snapshot) =>
 *       fs.writeFileSync("supabase-insights.json", JSON.stringify(snapshot)) },
 *   });
 *
 *   # agent side
 *   claude mcp add supabase-observability \
 *     -e SUPABASE_OBSERVABILITY_SNAPSHOT_FILE=./supabase-insights.json \
 *     -- npx supabase-observability-mcp
 *
 * The file is read fresh on every `insights` tool call.
 */

import { createMcpHandler } from "../mcp.js";
import { getSupabaseInsights } from "../insights.js";
import { readFileSync } from "node:fs";
import readline from "node:readline";

function getInsights() {
  const snapshotPath =
    process.env.SUPABASE_OBSERVABILITY_SNAPSHOT_FILE ?? process.argv[2];

  if (snapshotPath) {
    try {
      const parsed = JSON.parse(readFileSync(snapshotPath, "utf8"));
      if (parsed && typeof parsed === "object") {
        return parsed;
      }
    } catch {
      // Missing or corrupt file - fall through to the in-process store.
    }
  }

  // In-process store (covers same-process usage; null when nothing recorded).
  return getSupabaseInsights();
}

const handler = createMcpHandler({ getInsights });

const rl = readline.createInterface({
  input: process.stdin,
  terminal: false,
});

rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) {
    return;
  }

  let message;
  try {
    message = JSON.parse(trimmed);
  } catch {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      }) + "\n"
    );
    return;
  }

  try {
    const response = await handler(message);
    if (response) {
      process.stdout.write(JSON.stringify(response) + "\n");
    }
  } catch (error) {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: message?.id ?? null,
        error: { code: -32603, message: error?.message ?? "Internal error" },
      }) + "\n"
    );
  }
});

rl.on("close", () => {
  process.exit(0);
});
