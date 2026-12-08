/**
 * Model Context Protocol (MCP) server for Supabase Observability.
 *
 * Exposes this package's telemetry and diagnostics as tools to AI coding
 * agents (Cursor, Claude Code, Copilot Workspace, ...). Agents become
 * first-class consumers of runtime telemetry: they can pull the live
 * insights snapshot, diagnose a project's wiring, classify a Supabase error
 * they just saw in logs, and gate snapshots before/after a change.
 *
 * Dependency-free: implements the MCP JSON-RPC 2.0 message layer by hand
 * (initialize / tools/list / tools/call / ping over stdio), so installing
 * this package adds nothing to a project's dependency tree.
 *
 * Usage: `npx supabase-observability-mcp`
 */

import { getSupabaseInsights } from "./insights.js";
import { classifySupabaseError, TAXONOMY_CATEGORIES } from "./taxonomy.js";
import { run as runDoctor } from "./bin/supabase-sentry-doctor.mjs";
import { runGate } from "./gate.js";

export const MCP_PROTOCOL_VERSION = "2024-11-05";
export const MCP_SERVER_VERSION = "0.4.0";

export const TOOL_DEFS = [
  {
    name: "supabase_observability_insights",
    description:
      "Returns the live Supabase Insights snapshot recorded by @supabase/sentry-js-integration (per-table query volume/errors/latency percentiles, auth method failures, storage/function/realtime activity, error taxonomy issues, N+1 candidates). Requires the host app to run with `insights: true` in its integration options.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "supabase_observability_diagnose",
    description:
      "Scans a project's Sentry + Supabase wiring and reports misconfigurations: duplicate spans, class-copy mismatches (instrumentation silently doing nothing on Next.js/SSR), disabled error capture, missing trace sampling, and SDK version guidance.",
    inputSchema: {
      type: "object",
      properties: {
        cwd: {
          type: "string",
          description: "Project root to scan. Defaults to the current directory.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "supabase_observability_classify",
    description:
      "Classifies a Supabase error (PostgREST/Postgres/GoTrue/storage) into a Supabase-native taxonomy with a human title, root-cause explanation, actionable fix, and documentation URL. Feed it the error object you saw in logs (code/message/status).",
    inputSchema: {
      type: "object",
      properties: {
        code: { type: "string", description: "Postgres or PGRST error code, eg. 42501, PGRST116" },
        message: { type: "string", description: "Error message text" },
        status: { type: "number", description: "HTTP status code, if known" },
        table: { type: "string", description: "Table the operation targeted, if known" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "supabase_observability_gate",
    description:
      "Compares two insights snapshots (baseline vs current) and reports p95 latency regressions, error regressions, new failing keys and taxonomy growth. Use it to validate that a code change did not make a Supabase backend slower or more error-prone. Exit-style report; `ok: false` means the change should not ship.",
    inputSchema: {
      type: "object",
      properties: {
        baselinePath: { type: "string", description: "Path to the baseline snapshot JSON" },
        currentPath: { type: "string", description: "Path to the current snapshot JSON" },
        p95IncreasePct: { type: "number", description: "Allowed p95 increase in percent (default 20)" },
        minCalls: { type: "number", description: "Minimum call volume to consider a key (default 5)" },
      },
      required: ["baselinePath", "currentPath"],
      additionalProperties: false,
    },
  },
];

function rpcResult(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function textResult(id, payload, isError = false) {
  const result = {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
  };
  if (isError) {
    result.isError = true;
  }
  return rpcResult(id, result);
}

function jsonResult(id, payload) {
  return rpcResult(id, payload);
}

/**
 * Creates the stateless MCP message handler.
 *
 * @param {object} [deps] injectable backends (used by tests):
 *   - getInsights(): insights snapshot
 *   - runDoctor(args): doctor findings
 *   - runGate(args): gate report
 */
export function createMcpHandler(deps = {}) {
  const getInsights = deps.getInsights ?? getSupabaseInsights;
  const diagnose = deps.runDoctor ?? runDoctor;
  const gate = deps.runGate ?? runGate;

  async function callTool(id, name, args = {}) {
    switch (name) {
      case "supabase_observability_insights": {
        const snapshot = getInsights();
        if (!snapshot) {
          return textResult(id, {
            note: "No insights recorded yet. The host app must run the integration with `insights: true` (or `insights: { flushIntervalMs, onFlush }`) and execute Supabase operations first.",
            categories: TAXONOMY_CATEGORIES,
          });
        }
        return textResult(id, snapshot);
      }

      case "supabase_observability_diagnose": {
        const report = await diagnose({
          cwd: typeof args.cwd === "string" ? args.cwd : process.cwd(),
          json: true,
          silent: true,
          strict: false,
        });
        return textResult(id, report);
      }

      case "supabase_observability_classify": {
        const taxonomy = classifySupabaseError({
          code: args.code,
          message: args.message,
          status: args.status,
        });
        return textResult(id, {
          table: args.table,
          taxonomy: taxonomy ?? {
            note: "Error does not match the known Supabase taxonomy. Attach the raw error and search by message.",
          },
        });
      }

      case "supabase_observability_gate": {
        if (!args.baselinePath || !args.currentPath) {
          return textResult(
            id,
            { error: "baselinePath and currentPath are required" },
            true
          );
        }
        const report = await gate({
          baselinePath: args.baselinePath,
          currentPath: args.currentPath,
          p95IncreasePct: args.p95IncreasePct,
          minCalls: args.minCalls,
          silent: true,
          json: true,
        });
        return textResult(id, report);
      }

      default:
        return textResult(id, { error: `Unknown tool: ${name}` }, true);
    }
  }

  return async function handle(message) {
    if (!message || typeof message !== "object" || Array.isArray(message)) {
      return rpcError(null, -32600, "Invalid Request");
    }

    const { id, method, params } = message;

    // Notifications (no id) get no response.
    if (id === undefined || id === null) {
      return null;
    }

    switch (method) {
      case "initialize":
        return jsonResult(id, {
          protocolVersion:
            typeof params?.protocolVersion === "string"
              ? params.protocolVersion
              : MCP_PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: {
            name: "supabase-observability",
            title: "Supabase Observability",
            version: MCP_SERVER_VERSION,
          },
        });

      case "tools/list":
        return jsonResult(id, { tools: TOOL_DEFS });

      case "tools/call": {
        const name = params?.name;
        if (!TOOL_DEFS.some((t) => t.name === name)) {
          return rpcError(id, -32602, `Unknown tool: ${name}`);
        }
        try {
          return await callTool(id, name, params?.arguments);
        } catch (error) {
          return textResult(id, { error: error?.message ?? String(error) }, true);
        }
      }

      case "ping":
        return jsonResult(id, {});

      default:
        return rpcError(id, -32601, `Method not found: ${method}`);
    }
  };
}
