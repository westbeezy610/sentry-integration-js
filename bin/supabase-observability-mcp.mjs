#!/usr/bin/env node
/**
 * supabase-observability-mcp - MCP stdio server exposing Supabase
 * Observability tools (insights, diagnosis, error taxonomy, regression gate)
 * to AI coding agents.
 *
 * Protocol: JSON-RPC 2.0 over stdio, one message per line (as MCP clients
 * speak it). Dependency-free.
 */

import { createMcpHandler } from "../mcp.js";
import readline from "node:readline";

const handler = createMcpHandler();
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
