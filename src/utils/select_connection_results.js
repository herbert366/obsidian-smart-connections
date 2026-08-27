/**
 * Shared sampling knobs for Lookup and Connections. Keep these values together
 * so tuning result diversity does not require changing the selection algorithm.
 */
export const CONNECTIONS_SAMPLING_CONFIG = Object.freeze({
  maxCandidates: 500,
  minimumScore: 0,
  maxResultsPerSource: 2,
});

export const DEFAULT_RESULTS_LIMIT = 20;

function resolve_positive_integer(value, fallback) {
  const n = Number(value);
  if (Number.isInteger(n) && n > 0) return n;
  return fallback;
}

/**
 * Resolves the desired result count from opts, preserving the v3 precedence:
 * `filter.limit` > `opts.limit` > `opts.k` > `smart_view_filter.results_limit` >
 * `lookup_k` > default.
 * @param {Object} [opts={}] - Request options (filter/limit/k).
 * @param {Object} [env={}] - Environment exposing settings.
 * @returns {number} A positive integer desired limit.
 */
export function resolve_desired_limit(opts = {}, env = {}) {
  const raw = opts?.filter?.limit
    ?? opts?.limit
    ?? opts?.k
    ?? env?.settings?.smart_view_filter?.results_limit
    ?? env?.settings?.lookup_k
    ?? DEFAULT_RESULTS_LIMIT;
  return resolve_positive_integer(raw, DEFAULT_RESULTS_LIMIT);
}

/**
 * Produces the candidate count requested from the engine so the selection
 * stage always has enough results to diversify from.
 * @param {Object} [opts={}] - Request options.
 * @param {Object} [env={}] - Environment exposing settings.
 * @returns {number} `max(desired_limit, maxCandidates)`.
 */
export function resolve_candidate_limit(opts = {}, env = {}) {
  return Math.max(
    resolve_desired_limit(opts, env),
    CONNECTIONS_SAMPLING_CONFIG.maxCandidates
  );
}

/**
 * Stable descending score comparator. Returns 0 for near-equal scores so the
 * engine-provided ordering is preserved for equal matches.
 * @param {Object} a - First result with a score.
 * @param {Object} b - Second result with a score.
 * @returns {number} Negative/positive/zero comparison.
 */
export function compare_by_score_descending(a, b) {
  const epsilon = 1e-9;
  const score_diff = (a?.score ?? -Infinity) - (b?.score ?? -Infinity);
  if (Math.abs(score_diff) < epsilon) return 0;
  return score_diff > 0 ? -1 : 1;
}

/**
 * Selects the final connections/lookup results from a larger candidate pool.
 * Sequence per candidate (from a stable descending sort of a defensive copy):
 * skip missing item; skip deleted or is_gone; apply minimumScore; derive the
 * source key; dedup by link/path/key; cap per source; dedup by normalized
 * content (read failures warn and retain the result); stop at the limit.
 *
 * The caller's array is never mutated.
 * @async
 * @param {Array} results - Candidate results `{item, score}`.
 * @param {Object} [opts={}] - `{ limit, minimumScore, maxResultsPerSource, warn }`.
 * @returns {Promise<Array>} The selected results.
 */
export async function select_connection_results(results, opts = {}) {
  const limit = opts.limit != null
    ? resolve_positive_integer(opts.limit, Number.MAX_SAFE_INTEGER)
    : Number.MAX_SAFE_INTEGER;
  const minimumScore = opts.minimumScore ?? CONNECTIONS_SAMPLING_CONFIG.minimumScore;
  const maxResultsPerSource = opts.maxResultsPerSource ?? CONNECTIONS_SAMPLING_CONFIG.maxResultsPerSource;
  const warn = typeof opts.warn === 'function'
    ? opts.warn
    : (...args) => console.warn(...args);

  if (!Array.isArray(results) || results.length === 0) return [];

  const selected = [];
  const source_counts = new Map();
  const content_keys = new Set();
  const result_keys = new Set();

  for (const result of [...results].sort(compare_by_score_descending)) {
    if (selected.length >= limit) break;
    const item = result?.item;
    if (!item) continue; // skip missing item
    if (item.deleted || item.is_gone) continue; // skip deleted / is_gone
    if (typeof result.score === 'number' && result.score < minimumScore) continue;
    const source_key = item.source_key || item.path || String(item.key || '').split('#')[0];
    if (!source_key) continue;
    // A heading and its nested content block can have different embeddings but
    // resolve to the same Obsidian link. Keep the highest-scoring one only.
    const result_key = `${source_key}\0${item.link || item.path || item.key}`;
    if (result_keys.has(result_key)) continue;
    if ((source_counts.get(source_key) || 0) >= maxResultsPerSource) continue;
    let content_key = null;
    if (typeof item.read === 'function') {
      try {
        const content = await item.read();
        if (content) {
          content_key = `${source_key}\0${String(content).replace(/\s+/g, ' ').trim().toLowerCase()}`;
        }
      } catch (error) {
        warn('Smart Connections: could not read match for deduplication', error);
      }
    }
    if (content_key && content_keys.has(content_key)) continue;
    selected.push(result);
    result_keys.add(result_key);
    source_counts.set(source_key, (source_counts.get(source_key) || 0) + 1);
    if (content_key) content_keys.add(content_key);
  }
  return selected;
}

/**
 * Renders the accessible Note/Block/Whole note label for a result item,
 * matching bundle semantics.
 * @param {Object} [item] - Result item.
 * @returns {string} `Whole note`, `Block` or `Note`.
 */
export function get_result_kind(item) {
  if (!item || typeof item.key !== 'string' || !item.key.includes('#')) return 'Note';
  if (item.sub_key === '#') return 'Whole note';
  return 'Block';
}

/**
 * Resolves the score shown by the renderer, honoring `score_display` first.
 * @param {Object} [result] - Result with `score` and optional `score_display`.
 * @returns {number|string|null} The display score.
 */
export function get_result_score(result) {
  return result?.score_display ?? result?.score ?? null;
}