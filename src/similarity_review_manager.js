import {
  DECISIONS,
  is_pending_candidate,
  normalize_path,
  normalize_threshold,
  normalize_review_state,
  pair_key,
} from './utils/similarity_review.js';

export class SimilarityReviewManager {
  constructor(plugin, env = plugin?.env) {
    this.plugin = plugin;
    this.env = env;
    this.state = normalize_review_state();
    this._save_chain = Promise.resolve();
    this._queued_paths = new Set();
    this._attached = false;
  }

  async load() {
    const data = await this.plugin?.loadData?.();
    this.state = normalize_review_state(data?.similarity_review);
    return this.state;
  }

  _persist() {
    this._save_chain = this._save_chain.then(async () => {
      const data = (await this.plugin?.loadData?.()) || {};
      data.similarity_review = this.state;
      await this.plugin?.saveData?.(data);
    });
    return this._save_chain;
  }

  attach() {
    if (this._attached) return this;
    this._attached = true;
    const vault = this.plugin?.app?.vault;
    this._original_re_import = this.env?.run_re_import;
    if (typeof this._original_re_import === 'function') {
      this.env.run_re_import = async (...args) => {
        const result = await this._original_re_import.apply(this.env, args);
        const paths = [...this._queued_paths];
        this._queued_paths.clear();
        await this.refresh_paths(paths);
        return result;
      };
    }
    this._event_refs = [];
    this._register_vault_event(vault, 'create', (file) => this._queue_file_path(file));
    this._register_vault_event(vault, 'modify', (file) => this._queue_file_path(file));
    this._register_vault_event(vault, 'rename', (file, old_path) => this.rename_path(old_path, file?.path));
    this._register_vault_event(vault, 'delete', (file) => this.delete_path(file?.path));
    return this;
  }

  _queue_file_path(file) {
    const path = normalize_path(file?.path);
    if (path) {
      this._ensure_source(path);
      return this.queue_path(path);
    }
  }

  _ensure_source(path) {
    if (this.source(path)) return this.source(path);
    const init_file_path = this.env?.smart_sources?.init_file_path;
    if (typeof init_file_path !== 'function') return undefined;
    const source = init_file_path.call(this.env.smart_sources, path);
    if (source && typeof this.env?.queue_source_re_import === 'function') {
      this.env.queue_source_re_import(source);
    }
    return source;
  }

  _register_vault_event(vault, event, handler) {
    if (!vault?.on) return;
    const ref = vault.on(event, handler);
    this._event_refs.push({ event, handler, ref });
    if (typeof this.plugin?.registerEvent === 'function' && ref) this.plugin.registerEvent(ref);
  }

  detach() {
    if (!this._attached) return;
    if (this.env && this._original_re_import) this.env.run_re_import = this._original_re_import;
    const vault = this.plugin?.app?.vault;
    for (const { event, handler } of this._event_refs || []) vault?.off?.(event, handler);
    this._event_refs = [];
    this._attached = false;
  }

  source(path) { return this.env?.smart_sources?.get?.(path) || this.env?.smart_sources?.items?.[path]; }

  async queue_path(path) {
    const normalized = normalize_path(path);
    if (!normalized) return;
    this._queued_paths.add(normalized);
    if (!this._original_re_import) {
      this._queued_paths.delete(normalized);
      await this.refresh_paths([normalized]);
    }
  }

  async refresh_paths(paths = []) {
    for (const path of paths) await this.refresh_candidate(this.source(path));
    return this.get_pending_candidates();
  }

  _remove_candidates_for_path(path) {
    const normalized = normalize_path(path);
    for (const [key, candidate] of Object.entries(this.state.candidates)) {
      if ([candidate?.note_a, candidate?.note_b].includes(normalized)) delete this.state.candidates[key];
    }
  }

  async refresh_candidate(source) {
    if (!source) return [];
    if (!Array.isArray(source.vec) || source.is_gone) {
      this._remove_candidates_for_path(source.path);
      await this._persist();
      return [];
    }
    const collection = this.env?.smart_sources;
    if (typeof collection?.nearest !== 'function') return [];
    const results = await collection.nearest(source.vec, {
      entity: source,
      exclude_blocks_from_source_connections: true,
      limit: 50,
    }) || [];
    this._remove_candidates_for_path(source.path);
    for (const result of results) {
      const other = result?.item;
      const key = pair_key(source.path, other?.path);
      if (!key || this.state.reviews[key] || other?.is_gone || !Array.isArray(other?.vec)
        || !Number.isFinite(Number(result?.score))) continue;
      this.state.candidates[key] = {
        note_a: key.split('\u0000')[0], note_b: key.split('\u0000')[1],
        score: Number(result.score), model_key: collection?.embed_model_key,
        discovered_at: Date.now(),
      };
    }
    await this._persist();
    return this.get_pending_candidates();
  }

  async discover_more(limit = 3) {
    const items = Object.values(this.env?.smart_sources?.items || {}).filter(Boolean);
    const start = typeof this.state.backfill_cursor === 'number' ? this.state.backfill_cursor : 0;
    for (const source of items.slice(start, start + Math.max(0, limit))) await this.refresh_candidate(source);
    this.state.backfill_cursor = Math.min(items.length, start + Math.max(0, limit));
    await this._persist();
    return this.get_pending_candidates();
  }

  async set_threshold(value) {
    this.state.threshold = normalize_threshold(value, this.state.threshold);
    await this._persist();
    return this.state.threshold;
  }

  async review_pair(key, decision) {
    if (!DECISIONS.has(decision)) throw new Error(`Invalid similarity review decision: ${decision}`);
    const candidate = this.state.candidates[key];
    if (!candidate) throw new Error(`Unknown similarity review pair: ${key}`);
    this.state.reviews[key] = { ...candidate, decision, reviewed_at: Date.now() };
    delete this.state.candidates[key];
    await this._persist();
    return this.state.reviews[key];
  }

  get_pending_candidates() {
    const model_key = this.env?.smart_sources?.embed_model_key;
    return Object.entries(this.state.candidates).filter(([key, candidate]) => {
      return is_pending_candidate(candidate, this.state.reviews, this.state.threshold,
        this.source(candidate.note_a), this.source(candidate.note_b), this.plugin?.app)
        && (!model_key || candidate.model_key === model_key);
    }).map(([pairKey, candidate]) => ({ pairKey, ...candidate }));
  }

  async rename_path(old_path, new_path) {
    old_path = normalize_path(old_path); new_path = normalize_path(new_path);
    if (!old_path || !new_path || old_path === new_path) return;
    for (const records of [this.state.candidates, this.state.reviews]) {
      for (const [key, record] of Object.entries(records)) {
        if (![record.note_a, record.note_b].includes(old_path)) continue;
        const updated = { ...record, note_a: record.note_a === old_path ? new_path : record.note_a,
          note_b: record.note_b === old_path ? new_path : record.note_b };
        const canonical = pair_key(updated.note_a, updated.note_b);
        delete records[key]; if (canonical) records[canonical] = updated;
      }
    }
    await this._persist();
  }

  async delete_path(path) {
    path = normalize_path(path);
    for (const records of [this.state.candidates, this.state.reviews]) {
      for (const [key, record] of Object.entries(records)) if ([record.note_a, record.note_b].includes(path)) delete records[key];
    }
    await this._persist();
  }
}

export default SimilarityReviewManager;
