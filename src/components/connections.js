import { Menu, Notice } from 'obsidian';
import { StoryModal } from 'obsidian-smart-env/modals/story.js';
import { SmartNoteInspectModal } from "obsidian-smart-env/views/source_inspector.js";
import { ConnectionsFilterModal } from '../modals/connections_filter.js';
import {
  resolve_desired_limit,
  resolve_candidate_limit,
  select_connection_results,
} from '../utils/select_connection_results.js';
import { format_results_for_clipboard } from '../utils/format_results_for_clipboard.js';
import { copy_to_clipboard } from 'smart-context-obsidian/src/utils/copy_to_clipboard.js';
import { resolve_dropped_connections_targets } from '../utils/resolve_dropped_connections_targets.js';
import { find_connection_candidates } from '../utils/candidate_sampling.js';

function build_top_bar_buttons(view_env, opts = {}) {
  const connections_settings = opts.connections_settings
    ?? view_env.settings.smart_view_filter
  ;
  const expanded_view = connections_settings.expanded_view;

  const buttons = [
    { title: 'Refresh', icon: 'refresh-cw' },
    { title: 'Fold all toggle', icon: expanded_view ? 'fold-vertical' : 'unfold-vertical' },
    { title: 'Copy connections', icon: 'copy' },
    { title: 'Lookup', icon: 'search' },
    { title: 'Settings', icon: 'settings' },
    { title: 'Help', icon: 'help-circle' }
  ];

  if (opts.view) {
    buttons.unshift({
      title: opts.view.paused ? 'Resume auto-refresh' : 'Pause auto-refresh',
      icon: opts.view.paused ? 'play-circle' : 'pause-circle',
      action: 'toggle-pause',
      pressed: opts.view.paused,
    });
  }

  return buttons
    .map(
    (btn) => `
    <button title="${btn.title}" aria-label="${btn.title} button"${btn.action ? ` data-action="${btn.action}" aria-pressed="${btn.pressed}"` : ''}>
      ${this.get_icon_html(btn.icon)}
    </button>`
    )
    .join('');
}

export async function build_html(entity, opts = {}) {
  const top_bar_buttons = build_top_bar_buttons.call(this, entity.env, opts);
  return `<div><div class="sc-connections-view">
    <div class="sc-top-bar">
      <p class="sc-context" data-key=""${opts.view ? ' role="button" tabindex="0" aria-label="Change connections target"' : ''}>Loading…</p>
      ${top_bar_buttons}
    </div>
    <div class="sc-list"></div>
    <div class="sc-bottom-bar">
      <span class="sc-context" data-key="" title="Loading context…">Loading context…</span>
      ${opts.attribution || ''}
    </div>
  </div></div>`;
}

export async function render(entity, opts = {}) {
  const html = await build_html.call(this, entity, opts);
  const frag = this.create_doc_fragment(html);
  const container = frag.querySelector('.sc-connections-view');
  post_process.call(this, entity, container, opts);
  return container;
}

export async function post_process(entity, container, opts = {}) {
  const plugin = entity.env.smart_connections_plugin;
  const list_el = container.querySelector('.sc-list');
  const header_ctx = container.querySelector('.sc-top-bar .sc-context');
  const footer_ctx = container.querySelector('.sc-bottom-bar .sc-context');
  const connections_settings = opts.connections_settings
    ?? entity.env.settings.smart_view_filter
  ;
  let latest_results = [];

  const render_results = async () => {
    const exclude_keys = Object.keys(entity.data.hidden_connections || {});
    // Clone params: the engine deletes filter.limit from the object it receives,
    // so the caller's filter must stay untouched.
    const desired_limit = resolve_desired_limit(opts, entity.env);
    const candidate_limit = resolve_candidate_limit(opts, entity.env);
    const candidates = await find_connection_candidates(entity, {
      exclude_keys,
      ...(opts.filter || {}),
      filter: { ...(opts.filter || {}), limit: candidate_limit },
      limit: candidate_limit,
    }, candidate_limit);
    const selected = await select_connection_results(candidates, {
      ...opts,
      limit: desired_limit,
    });
    latest_results = Array.isArray(selected) ? selected : [];

    const results_frag = await entity.env.render_component(
      'connections_results',
      latest_results,
      opts
    );

    this.empty(list_el);
    Array.from(results_frag.children).forEach((el) => list_el.appendChild(el));

    /* update context labels */
    header_ctx.innerText = entity.path.split('/').pop();
    footer_ctx.innerText = entity.path.split('/').pop();
    header_ctx.dataset.key = entity.key;
    footer_ctx.dataset.key = entity.key;
    list_el.dataset.key = entity.key;
  };

  if(entity.vec) {
    await render_results(); /* initial fetch */
  }else{
    // if no vectorization, show warning
    list_el.createEl('p', {
      text: 'This source is not embedded. Check your Smart Environment settings. For example, the current content may be less than the minimum embedding size.',
      cls: 'sc-warning'
    });
    // button to show source inspector
    const inspect_btn = list_el.createEl('button', {
      text: 'Inspect Source',
      cls: 'sc-inspect-source-btn',
      title: 'Inspect source details'
    });
    inspect_btn.addEventListener('click', async () => {
      new SmartNoteInspectModal(plugin, entity).open();
    });
  }

  const toggle_btn = container.querySelector('[title="Fold all toggle"]');
  toggle_btn.addEventListener('click', () => {
    const expanded = connections_settings.expanded_view;
    connections_settings.expanded_view = !expanded;

    list_el.querySelectorAll('.sc-result').forEach((elm) =>
      expanded ? elm.classList.add('sc-collapsed') : elm.classList.remove('sc-collapsed')
    );

    this.safe_inner_html(
      toggle_btn,
      this.get_icon_html(expanded ? 'unfold-vertical' : 'fold-vertical')
    );
  });

  const refresh_btn = container.querySelector('[title="Refresh"]');
  refresh_btn.addEventListener('click', async () => {
    // Rebuild connections after source/block data changes; cached arrays may contain stale blocks.
    // Blocks import via their source, so refresh resolves to a source-level entity while still
    // rendering results for the original target (source or block).
    const source_entity = entity.source_key
      ? (
        entity.source
        || entity.env.smart_sources.get?.(entity.source_key)
        || entity.env.smart_sources.items?.[entity.source_key]
        || entity
      )
      : entity;
    entity.env.connections_cache = {};
    await source_entity.read();
    source_entity.queue_import();
    await source_entity.collection?.process_source_import_queue?.();
    await render_results();
  });

  /* Copy connections as rich text */
  const copy_connections_button = container.querySelector('[title="Copy connections"]');
  copy_connections_button?.addEventListener('click', async () => {
    if (!latest_results.length) {
      new Notice('No connections to copy.');
      return;
    }
    const formatted_results = await format_results_for_clipboard(latest_results, opts);
    await copy_to_clipboard(formatted_results);
    copy_connections_button.classList.add('sc-copied');
    setTimeout(() => copy_connections_button.classList.remove('sc-copied'), 1000);
  });

  /* Lookup opens Smart Lookup view */
  container
    .querySelector('[title="Lookup"]')
    ?.addEventListener('click', () => plugin.open_lookup_view());

  /* Help */
  container.querySelector('[title="Help"]')?.addEventListener('click', () =>
    StoryModal.open(plugin, {
      title: 'Getting Started With Smart Connections',
      url: 'https://smartconnections.app/story/smart-connections-getting-started/?utm_source=connections-view-help#page=understanding-connections-1'
    })
  );

  /* Settings */
  const settings_btn = container.querySelector('[title="Settings"]');
  settings_btn?.addEventListener('click', async () => {
    if (opts.codeblock) {
      const modal = new ConnectionsFilterModal(plugin.app, entity.env, opts.connections_settings);
      modal.open();
    } else {
      await app.setting.open();
      await app.setting.openTabById('smart-connections');
    }
  });

  if (opts.view) {
    const pause_btn = container.querySelector('[data-action="toggle-pause"]');
    const update_pause_button = (paused) => {
      const title = paused ? 'Resume auto-refresh' : 'Pause auto-refresh';
      pause_btn.title = title;
      pause_btn.setAttribute('aria-label', `${title} button`);
      pause_btn.setAttribute('aria-pressed', String(paused));
      this.safe_inner_html(pause_btn, this.get_icon_html(paused ? 'play-circle' : 'pause-circle'));
    };
    pause_btn?.addEventListener('click', () => opts.view.toggle_paused());
    opts.view._pause_control_update = update_pause_button;

    const show_target_menu = (event) => {
      event.preventDefault();
      event.stopPropagation();
      const menu = new Menu(plugin.app);
      const source_key = String(entity.key).split('#')[0];
      const source = entity.key.includes('#')
        ? (entity.env.smart_sources.get?.(source_key) || entity.env.smart_sources.items?.[source_key])
        : entity;
      const history = Array.from(new Set(opts.view.connections_target_history || []))
        .slice(0, 10)
        .map((key) => entity.env.smart_sources.get?.(key) || entity.env.smart_sources.items?.[key])
        .filter(Boolean);
      const blocks = (Array.isArray(source?.blocks) ? [...source.blocks] : []).sort((left, right) => {
        const left_line = Number.isFinite(left?.lines?.[0]) ? left.lines[0] : Number.POSITIVE_INFINITY;
        const right_line = Number.isFinite(right?.lines?.[0]) ? right.lines[0] : Number.POSITIVE_INFINITY;
        return left_line - right_line || String(left?.key || '').localeCompare(String(right?.key || ''));
      });
      const add_target_group = (title, icon, items, get_title) => {
        menu.addItem((item) => {
          item.setTitle(title).setIcon(icon);
          const submenu = item.setSubmenu();
          item.setDisabled?.(!items.length);
          items.forEach((target) => submenu.addItem((sub_item) => {
            sub_item.setTitle(get_title(target));
            if (title === 'Blocks') sub_item.setDisabled?.(!target?.vec);
            sub_item.onClick(() => opts.view.select_target(target, { event_source: `connections_view.${title.toLowerCase()}` }));
          }));
        });
      };
      add_target_group('History', 'history', history, (target) => target.key);
      add_target_group('Blocks', 'blocks', blocks, (target) => target.key || 'Block');
      menu.addSeparator();
      menu.addItem((item) => item.setTitle('Inspect source').setIcon('file-search').onClick(() => new SmartNoteInspectModal(plugin, entity).open()));
      if (typeof MouseEvent !== 'undefined' && event instanceof MouseEvent) menu.showAtMouseEvent(event);
      else menu.showAtPosition?.({ x: header_ctx.getBoundingClientRect().left, y: header_ctx.getBoundingClientRect().bottom });
    };
    header_ctx.addEventListener('click', show_target_menu);
    header_ctx.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') show_target_menu(event);
    });

    const set_drag_over = (active) => container.classList.toggle('sc-drag-over', Boolean(active));
    container.addEventListener('dragenter', (event) => { event.preventDefault(); set_drag_over(true); });
    container.addEventListener('dragover', (event) => { event.preventDefault(); set_drag_over(true); if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'; });
    container.addEventListener('dragleave', (event) => { if (!event.relatedTarget || !container.contains(event.relatedTarget)) set_drag_over(false); });
    container.addEventListener('drop', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      set_drag_over(false);
      const targets = resolve_dropped_connections_targets(entity.env, event.dataTransfer);
      if (!targets.length) return new Notice('Drop one indexed note or block into Connections.');
      if (targets.length > 1) return new Notice('Drop one Connections target at a time.');
      await opts.view.select_target(targets[0], { event_source: 'connections_view.drop_target' });
    });
  }

  /* make plaintext vs markdown toggle persist */
  if (!connections_settings.render_markdown) list_el.classList.add('sc-result-plaintext');


  container.querySelectorAll(".sc-context").forEach(el => {
    if (!opts.view) el.addEventListener("click", () => new SmartNoteInspectModal(plugin, entity).open());
  });

  return container;
}
