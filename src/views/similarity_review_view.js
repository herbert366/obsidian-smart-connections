import { Notice } from 'obsidian';
import { SmartObsidianView } from './smart_view.obsidian.js';

export class SimilarityReviewView extends SmartObsidianView {
  static get view_type() { return 'smart-similarity-review-view'; }
  static get display_text() { return 'Similarity Review'; }
  static get icon_name() { return 'git-compare'; }

  constructor(leaf, plugin) {
    super(leaf, plugin);
    this._render_id = 0;
    this._manager_retry_count = 0;
  }

  async render_view() {
    const container = this.container;
    if (!container) return;
    const render_id = ++this._render_id;
    container.empty();
    container.createEl('h1', { text: 'Similarity Review', cls: 'sc-similarity-review-title' });
    container.createEl('p', {
      text: 'Review possible note pairs. Scores identify candidates, not decisions.',
      cls: 'sc-similarity-review-explanation',
    });

    const manager = this.plugin.similarity_review;
    if (!manager) {
      container.createEl('p', { text: 'Similarity review is unavailable.', cls: 'sc-similarity-review-error' });
      if (this._manager_retry_count++ < 20) {
        setTimeout(() => {
          if (render_id === this._render_id && this.plugin.similarity_review) this.render_view();
        }, 100);
      }
      return;
    }
    this._manager_retry_count = 0;

    const controls = container.createDiv({ cls: 'sc-similarity-review-controls' });
    const threshold_label = controls.createEl('label', { text: 'Minimum score' });
    const threshold = controls.createEl('select', { cls: 'sc-similarity-review-threshold' });
    threshold_label.htmlFor = threshold.id = `sc-similarity-threshold-${render_id}`;
    [[0.9, '>=0.90'], [0.8, '>=0.80'], [0.75, '>=0.75'], [0.7, '>=0.70']].forEach(([value, text]) => {
      threshold.createEl('option', { value: String(value), text });
    });
    const custom = controls.createEl('input', {
      type: 'number', value: String(manager.state?.threshold ?? 0.75),
      attr: { min: '0', max: '1', step: '0.01', 'aria-label': 'Custom minimum score' },
      cls: 'sc-similarity-review-custom-threshold',
    });
    const current = Number(manager.state?.threshold ?? 0.75);
    threshold.value = [0.9, 0.8, 0.75, 0.7].includes(current) ? String(current) : '';
    threshold.addEventListener('change', () => this.change_threshold(Number(threshold.value)));
    custom.addEventListener('change', () => this.change_threshold(custom.value));
    const refresh = controls.createEl('button', { text: 'Refresh' });
    refresh.addEventListener('click', () => this.render_view());
    const discover = controls.createEl('button', { text: 'Discover 3 notes' });
    discover.addEventListener('click', async () => {
      discover.disabled = true;
      discover.setText('Discovering...');
      try { await manager.discover_more(3); await this.render_view(); }
      catch (error) { this.show_error(container, error); discover.disabled = false; discover.setText('Discover 3 notes'); }
    });

    const list = container.createDiv({ cls: 'sc-similarity-review-list' });
    list.createEl('p', { text: 'Loading similarity candidates...', cls: 'sc-similarity-review-loading' });
    try {
      const candidates = manager.get_pending_candidates().sort((a, b) => Number(b.score) - Number(a.score));
      const cards = await Promise.all(candidates.map((candidate) => this.load_card(candidate)));
      if (render_id !== this._render_id) return;
      list.empty();
      if (!cards.length) list.createEl('p', { text: 'No pending similarity candidates.', cls: 'sc-similarity-review-empty' });
      cards.forEach((card) => this.render_card(list, card, manager));
    } catch (error) {
      if (render_id !== this._render_id) return;
      list.empty();
      this.show_error(list, error);
    }
  }

  async change_threshold(value) {
    try { await this.plugin.similarity_review.set_threshold(value); await this.render_view(); }
    catch (error) { new Notice(`Could not save similarity threshold: ${error.message}`); }
  }

  async load_card(candidate) {
    const preview = {};
    for (const path of [candidate.note_a, candidate.note_b]) {
      const source = this.plugin.env?.smart_sources?.get?.(path) || this.plugin.env?.smart_sources?.items?.[path];
      const content = await source?.read?.();
      preview[path] = truncate(strip_frontmatter(typeof content === 'string' ? content : source?.content || source?.text || ''));
    }
    return { candidate, preview };
  }

  render_card(list, { candidate, preview }, manager) {
    const card = list.createEl('article', { cls: 'sc-similarity-review-card' });
    const heading = card.createEl('h2', { cls: 'sc-similarity-review-card-title' });
    [candidate.note_a, candidate.note_b].forEach((path, index) => {
      if (index) heading.createSpan({ text: ' and ' });
      const link = heading.createEl('button', { text: path, cls: 'sc-similarity-review-note-link', attr: { 'aria-label': `Open ${path}` } });
      link.addEventListener('click', (event) => this.plugin.open_note(path, event));
    });
    card.createDiv({ cls: 'sc-similarity-review-meta', text: `Score: ${Number(candidate.score).toFixed(2)} | Not linked` });
    [candidate.note_a, candidate.note_b].forEach((path) => card.createEl('p', { cls: 'sc-similarity-review-preview', text: `${path}: ${preview[path] || 'No preview available.'}` }));
    const select = card.createEl('select', { cls: 'sc-similarity-review-decision', attr: { 'aria-label': `Review ${candidate.note_a} and ${candidate.note_b}` } });
    [['', 'Review...'], ['linked/relevant', 'linked/relevant'], ['duplicate', 'duplicate'], ['not-similar', 'not-similar'], ['ignore', 'ignore']].forEach(([value, text]) => select.createEl('option', { value, text }));
    select.addEventListener('change', async () => {
      if (!select.value) return;
      select.disabled = true;
      try { await manager.review_pair(candidate.pairKey, select.value); await this.render_view(); }
      catch (error) { select.disabled = false; select.value = ''; this.show_error(card, error); }
    });
  }

  show_error(container, error) {
    console.error('[Smart Connections] similarity review failed', error);
    container.createEl('p', { text: `Could not load similarity review: ${error.message}`, cls: 'sc-similarity-review-error' });
  }
}

function strip_frontmatter(text) { return String(text).replace(/^---\s*[\s\S]*?\r?\n---\s*\r?\n?/, '').trim(); }
function truncate(text) { return text.length > 300 ? `${text.slice(0, 300).trim()}...` : text; }
