const DEFAULT_THRESHOLD = 0.70;
const PAIR_SEPARATOR = '\u0000';
const DECISIONS = new Set(['linked/relevant', 'duplicate', 'not-similar', 'ignore']);

export function normalize_path(path) {
  if (typeof path !== 'string') return '';
  return path.replace(/\\/g, '/').replace(/^\/+/, '').trim();
}

export function pair_key(path_a, path_b) {
  const paths = [normalize_path(path_a), normalize_path(path_b)].filter(Boolean).sort();
  return paths.length === 2 && paths[0] !== paths[1] ? paths.join(PAIR_SEPARATOR) : '';
}

export function pair_paths(key, value = {}) {
  const paths = [normalize_path(value.note_a), normalize_path(value.note_b)].filter(Boolean);
  if (paths.length === 2) return paths.sort();
  if (typeof key !== 'string') return [];
  return key.split(PAIR_SEPARATOR).map(normalize_path).filter(Boolean).sort();
}

export function normalize_threshold(value, fallback = DEFAULT_THRESHOLD) {
  const threshold = Number(value);
  return Number.isFinite(threshold) ? Math.min(1, Math.max(0, threshold)) : fallback;
}

export function normalize_review_state(raw = {}) {
  const state = raw && typeof raw === 'object' ? raw : {};
  const candidates = {};
  const reviews = {};
  for (const [key, value] of Object.entries(state.candidates || {})) {
    const [note_a, note_b] = pair_paths(key, value);
    const canonical = pair_key(note_a, note_b);
    if (canonical) candidates[canonical] = { ...(value && typeof value === 'object' ? value : {}), note_a, note_b };
  }
  for (const [key, value] of Object.entries(state.reviews || {})) {
    const [note_a, note_b] = pair_paths(key, value);
    const canonical = pair_key(note_a, note_b);
    if (canonical) reviews[canonical] = { ...(value && typeof value === 'object' ? value : {}), note_a, note_b };
  }
  return {
    threshold: normalize_threshold(state.threshold),
    candidates,
    reviews,
    backfill_cursor: typeof state.backfill_cursor === 'string' || Number.isFinite(state.backfill_cursor)
      ? state.backfill_cursor : 0,
  };
}

function links_for(source, app) {
  const links = new Set();
  try {
    for (const link of source?.outlinks || []) {
      const path = normalize_path(typeof link === 'string' ? link : link?.path);
      if (path) links.add(path);
    }
  } catch (_) { /* defensive for partially initialized source mocks */ }
  const file = source?.file || app?.vault?.getAbstractFileByPath?.(source?.path);
  const cache = app?.metadataCache?.getFileCache?.(file);
  for (const link of [...(cache?.links || []), ...(cache?.frontmatterLinks || [])]) {
    const raw = link?.link || link?.original;
    const target = app?.metadataCache?.getFirstLinkpathDest?.(raw, source?.path)?.path;
    if (target) links.add(normalize_path(target));
  }
  return links;
}

export function sources_linked(source_a, source_b, app) {
  const a = normalize_path(source_a?.path);
  const b = normalize_path(source_b?.path);
  if (!a || !b) return false;
  return links_for(source_a, app).has(b) || links_for(source_b, app).has(a);
}

export function is_pending_candidate(candidate, reviews, threshold, source_a, source_b, app) {
  if (!candidate || !source_a || !source_b || source_a.is_gone || source_b.is_gone) return false;
  if (!Array.isArray(source_a.vec) || !Array.isArray(source_b.vec)) return false;
  return Number(candidate.score) >= normalize_threshold(threshold)
    && !reviews[pair_key(source_a.path, source_b.path)]
    && !sources_linked(source_a, source_b, app);
}

export { DEFAULT_THRESHOLD, DECISIONS };
