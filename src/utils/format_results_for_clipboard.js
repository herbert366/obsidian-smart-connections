function should_render_embed(entity) {
  if (!entity) return false;
  return Boolean(entity.is_media);
}

function process_for_rendering(content) {
  let processed = content;
  // prevent dataview rendering
  if (processed.includes('```dataview')) processed = processed.replace(/```dataview/g, '```\\dataview');
  // prevent link embedding
  if (processed.includes('![[')) processed = processed.replace(/\!\[\[/g, '! [[');
  return processed;
}

// Local equivalents of the v3 display-name helpers (kept dependency-free so the
// module is testable in isolation and never needs the symlinked jsbrains tree).
function item_display_name(key, show_full_path) {
  const key_str = String(key);
  if (show_full_path) return key_str.split('/').join(' > ').replace('.md', '');
  return key_str.split('/').pop().replace('.md', '');
}

function block_display_name(key, show_full_path) {
  const [source_key, ...path_parts] = String(key).split('#').filter(Boolean);
  const source_name = item_display_name(source_key, show_full_path);
  if (show_full_path) return [source_name, ...path_parts].join(' > ');
  const last_heading = path_parts.findLast(part => part && part[0] !== '{');
  return [source_name, last_heading].join(' > ');
}

/**
 * Default display-name resolver, matching bundle semantics: block display for
 * keys containing `#`, otherwise item display (honoring `show_full_path`).
 * @param {Object} item - The result item.
 * @param {Object} [opts={}] - Options with `connections_settings`.
 * @returns {string} The display title.
 */
export function default_get_display_name(item, opts = {}) {
  if (!item) return '';
  const get_display_name = String(item.key || '').includes('#')
    ? block_display_name
    : item_display_name;
  const show_full_path = opts.connections_settings?.show_full_path
    ?? item.env?.settings?.smart_view_filter?.show_full_path;
  return get_display_name(String(item.key || ''), show_full_path);
}

/**
 * Formats results for the clipboard exactly like the bundle: `---notas---`,
 * `titulo nota`, `conteudo` blocks, closing `---\notas---`. Deduplicates by
 * display title, keeping the longest content, and skips empty notes.
 * @async
 * @param {Array} results - Results `{item, score}` to format.
 * @param {Object} [opts={}] - `{ get_display_name, warn }`.
 * @returns {Promise<string>} The rich text clipboard payload.
 */
export async function format_results_for_clipboard(results, opts = {}) {
  const get_display_name = typeof opts.get_display_name === 'function'
    ? opts.get_display_name
    : default_get_display_name;
  const warn = typeof opts.warn === 'function'
    ? opts.warn
    : (...args) => console.warn(...args);
  const notes_by_title = new Map();

  await Promise.all((Array.isArray(results) ? results : []).map(async (result) => {
    const item = result?.item;
    if (!item) return;
    const title = get_display_name(item, opts);
    let content = '';
    if (typeof item.read === 'function') {
      try {
        const raw_content = await item.read();
        if (raw_content) {
          content = should_render_embed(item) ? raw_content : process_for_rendering(raw_content);
        }
      } catch (error) {
        warn('Smart Connections: could not read content for clipboard', error);
      }
    }
    const trimmed_content = String(content || '').trim();
    if (!trimmed_content) return;
    const formatted_note = `titulo nota: ${title}\nconteudo:\n${trimmed_content}`;
    const existing_note = notes_by_title.get(title);
    if (!existing_note || formatted_note.length > existing_note.length) {
      notes_by_title.set(title, formatted_note);
    }
  }));

  return `---notas---\n${Array.from(notes_by_title.values()).join('\n\n')}\n---\\notas---`;
}