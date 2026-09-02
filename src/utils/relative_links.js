/**
 * Convert a Smart Source or Smart Block key to the wikilink format used by
 * the vault's `relative` frontmatter property.
 *
 * @param {object} item
 * @returns {string}
 */
export function item_to_relative_link(item) {
  const key = typeof item?.key === 'string' ? item.key : '';
  if (!key) return '';

  const [source_key, ...block_parts] = key.split('#');
  const filename = source_key
    .replace(/\.md$/i, '')
    .split('/')
    .pop();
  if (!filename) return '';

  const block = block_parts.filter(Boolean).pop();
  if (!block || /^\{\d+\}$/.test(block)) return `[[${filename}]]`;
  return `[[${filename}#${block}]]`;
}

/**
 * Add wikilinks to a frontmatter relative list without changing existing
 * links or accepting malformed values.
 *
 * @param {object} frontmatter
 * @param {string[]} links
 * @returns {number} Number of links added.
 */
export function add_relative_links(frontmatter, links = []) {
  if (!frontmatter || !Array.isArray(links)) return 0;

  const current = Array.isArray(frontmatter.relative)
    ? frontmatter.relative.filter((link) => typeof link === 'string')
    : [];
  const existing = new Set(current);
  const additions = links.filter((link) => link && !existing.has(link));

  if (!additions.length) {
    if (!Array.isArray(frontmatter.relative)) frontmatter.relative = current;
    return 0;
  }

  frontmatter.relative = [...current, ...additions];
  return additions.length;
}

export function relative_note_name(link) {
  if (typeof link !== 'string') return '';
  const target = link.replace(/^\[\[/, '').replace(/\]\]$/, '').split('|')[0];
  return target.split('#')[0].trim().toLowerCase();
}

export function item_relative_note_name(item) {
  const key = typeof item?.key === 'string' ? item.key : '';
  return key.split('#')[0].replace(/\.md$/i, '').split('/').pop().trim().toLowerCase();
}
