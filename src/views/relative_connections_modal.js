import { Modal, Notice } from 'obsidian';
import {
  add_relative_links,
  item_relative_note_name,
  item_to_relative_link,
  relative_note_name,
} from '../utils/relative_links.js';
import { lookup_candidate_results } from '../utils/candidate_sampling.js';
import { select_connection_results } from '../utils/select_connection_results.js';

export class RelativeConnectionsModal extends Modal {
  constructor(app, plugin, file, query) {
    super(app);
    this.plugin = plugin;
    this.file = file;
    this.query = query;
    this.results = [];
    this.selected = new Set();
  }

  async onOpen() {
    this.titleEl.setText('Notas relacionadas');
    this.contentEl.setText('Procurando notas relacionadas...');

    try {
      const collection = this.plugin.env?.smart_sources;
      const settings = this.plugin.env?.settings?.smart_view_filter || {};
      const existing_relative = new Set(
        (this.plugin.app.metadataCache.getFileCache(this.file)?.frontmatter?.relative || [])
          .map(relative_note_name)
          .filter(Boolean)
      );
      const lookup_params = {
        hypotheticals: [this.query],
        filter: { limit: 60, exclude_keys: [this.file.path] },
        ...(settings.exclude_blocks_from_source_connections ? { skip_blocks: true } : {}),
      };
      const candidates = await lookup_candidate_results(collection, lookup_params, 60);
      const results = await select_connection_results(candidates, { limit: 20 });
      const current_key = this.file.path;
      const unique_results = new Map();
      (Array.isArray(results) ? results : [])
        .filter((result) => {
          if (!result?.item?.key) return false;
          if (result.item.key.split('#')[0] === current_key) return false;
          return !existing_relative.has(item_relative_note_name(result.item));
        })
        .forEach((result) => {
          const link = item_to_relative_link(result.item);
          if (!link || unique_results.has(link)) return;
          unique_results.set(link, {
            link,
            title: get_link_title(link),
            score: result.score,
            source_key: result.item.key.split('#')[0],
          });
        });
      this.results = [...unique_results.values()]
        .sort((left, right) => (right.score ?? -Infinity) - (left.score ?? -Infinity));
      this.render_results();
    } catch (error) {
      console.error('[Smart Connections] relative lookup failed', error);
      this.contentEl.setText('Não foi possível buscar notas relacionadas.');
    }
  }

  render_results() {
    this.contentEl.empty();
    if (!this.results.length) {
      this.contentEl.setText('Nenhuma nota relacionada encontrada.');
      return;
    }

    const distinct_notes = new Set(this.results.map((result) => result.source_key)).size;
    this.contentEl.createEl('p', {
      text: `${this.results.length} resultados de ${distinct_notes} notas. Selecione os que devem entrar em relative:`,
      cls: 'sc-relative-instructions',
    });
    const list = this.contentEl.createEl('div', { cls: 'sc-relative-results' });

    this.results.forEach((result, index) => {
      const label = list.createEl('label', { cls: 'sc-relative-result' });
      const checkbox = label.createEl('input', { type: 'checkbox' });
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) this.selected.add(index);
        else this.selected.delete(index);
      });
      const title = label.createDiv({ cls: 'sc-relative-result-title' });
      title.setText(result.title.note);
      if (result.title.block) {
        label.createDiv({
          cls: 'sc-relative-result-block',
          text: `Bloco: ${result.title.block}`,
        });
      }
      const score = Number.isFinite(result.score) ? result.score.toFixed(2) : '';
      if (score) label.createDiv({ cls: 'sc-relative-result-score', text: `similaridade ${score}` });
    });

    const actions = this.contentEl.createDiv({ cls: 'modal-button-container' });
    const add_button = actions.createEl('button', {
      text: 'Adicionar ao relative',
      cls: 'mod-cta',
    });
    add_button.addEventListener('click', () => this.add_links());
  }

  async add_links() {
    const links = [...this.selected].map((index) => this.results[index].link);
    if (!links.length) {
      new Notice('Selecione pelo menos uma nota.');
      return;
    }

    try {
      let added = 0;
      await this.app.fileManager.processFrontMatter(this.file, (frontmatter) => {
        added = add_relative_links(frontmatter, links);
      });
      new Notice(added ? `${added} relação adicionada(s).` : 'Essas relações já existem.');
      this.close();
    } catch (error) {
      console.error('[Smart Connections] relative frontmatter update failed', error);
      new Notice('Não foi possível atualizar o relative.');
    }
  }
}

function get_link_title(link) {
  const value = link.replace(/^\[\[/, '').replace(/\]\]$/, '');
  const separator = value.indexOf('#');
  if (separator < 0) return { note: value, block: '' };
  return {
    note: value.slice(0, separator),
    block: value.slice(separator + 1),
  };
}
