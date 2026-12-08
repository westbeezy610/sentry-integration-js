export { SupabaseIntegration } from "./v7.js";
export { supabaseIntegration, instrumentSupabaseClient } from "./v8.js";
export {
  getSupabaseInsights,
  flushSupabaseInsights,
  resetSupabaseInsights,
} from "./insights.js";
export { classifySupabaseError, TAXONOMY_CATEGORIES } from "./taxonomy.js";
export { compareInsightSnapshots } from "./gate.js";
export {
  otlpSink,
  webhookSink,
  consoleSink,
  createSinkRegistry,
  validateSinks,
} from "./sinks.js";
