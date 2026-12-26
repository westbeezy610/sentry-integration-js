# AI agent integrations (Model Context Protocol)

Most observability tooling is built for humans staring at dashboards. That is
one consumer short. The same telemetry is far more valuable as **tools for AI
coding agents** - which is where development is happening anyway.

This package ships a dependency-free
[Model Context Protocol](https://modelcontextprotocol.io) server that exposes
its runtime telemetry and diagnostics to agents:

```sh
npx supabase-observability-mcp
```

## The tools

| Tool | What it gives an agent |
| ---- | ---------------------- |
| `supabase_observability_insights` | The live insights snapshot: per-table query volume/errors/latency percentiles, failing auth methods, hot buckets/functions, N+1 candidates, error-taxonomy issues. The agent can *see* the backend's behavior, not guess it. |
| `supabase_observability_diagnose` | Runs the doctor against a project root: duplicate spans, class-copy mismatches ("instrumentation silently does nothing"), disabled error capture, missing trace sampling. The agent can *fix* the wiring, not just describe it. |
| `supabase_observability_classify` | Feed it an error (`code`/`message`/`status`) and get the Supabase-native taxonomy: category, root cause, actionable fix, and a documentation URL. Example: `42501` → "RLS policy gap - add a policy for the calling role; this is not an application bug". |
| `supabase_observability_gate` | Compares two insights snapshots and fails on p95/error regressions. Agents can *prove* their change didn't make the backend slower before shipping it. |

## Setup

Because the MCP server runs in its own process, the `insights` tool needs the
app to publish its snapshot. Two steps:

**1. Publish snapshots from your app** (any frequency you like):

```js
import fs from "node:fs";

supabaseIntegration(supabase, Sentry, {
  insights: {
    flushIntervalMs: 30_000,
    onFlush: (snapshot) =>
      fs.writeFileSync("supabase-insights.json", JSON.stringify(snapshot)),
  },
});
```

**2. Point the server at the file** (read fresh on every tool call):

### Claude Code

```sh
claude mcp add supabase-observability \
  -e SUPABASE_OBSERVABILITY_SNAPSHOT_FILE=./supabase-insights.json \
  -- npx supabase-observability-mcp
```

### Cursor

`.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "supabase-observability": {
      "command": "npx",
      "args": ["supabase-observability-mcp"],
      "env": { "SUPABASE_OBSERVABILITY_SNAPSHOT_FILE": "./supabase-insights.json" }
    }
  }
}
```

(Alternatively pass the path as the server's first CLI argument.)

The `diagnose`, `classify`, and `gate` tools work without any snapshot file -
they inspect your project sources and compare files you pass as arguments.

The server speaks JSON-RPC 2.0 over stdio (one message per line, per the MCP
spec) and is implemented with zero dependencies - installing this package adds
nothing to your dependency tree.

## Agent workflows this enables

1. **Autonomous error triage** - the agent sees `42501` in logs or in a Sentry
   event, calls `classify`, and receives "RLS policy gap + the policy docs" -
   then writes the missing policy instead of asking you what the code means.
2. **Backend-aware refactoring** - before touching a data layer, the agent
   pulls `insights` and sees which tables are hot (`p95`, volume) and which
   patterns are N+1, prioritizing accordingly.
3. **Self-verifying changes** - the agent records a snapshot before a change
   (`flushSupabaseInsights` / `onFlush` → file), makes the change, records
   another, and runs `gate`. Regression? It fixes its own code before you
   ever review it.
4. **Setup repair** - "nothing shows up in Sentry" is the most common issue
   (#18). `diagnose` returns the exact finding and fix; the agent applies it.

## Privacy

The MCP server reads only what this package already produced locally:
aggregated counters, structural identifiers (table/bucket/function/channel
names), and taxonomy categories. It never receives credentials, request
bodies, or user data - those never enter the insights layer.
