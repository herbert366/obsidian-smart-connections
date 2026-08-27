import test from 'ava';
import {
  format_results_for_clipboard,
  default_get_display_name,
} from './format_results_for_clipboard.js';

function mkItem(title, content) {
  return { title, read: async () => content };
}

function res(score, item) {
  return { score, item };
}

const opts = { get_display_name: (item) => item.title };

test('produces the bundle rich text with notas markers', async t => {
  const out = await format_results_for_clipboard([res(1, mkItem('Alpha', 'first'))], opts);
  t.is(out, '---notas---\ntitulo nota: Alpha\nconteudo:\nfirst\n---\\notas---');
});

test('dedups by display title keeping the longest content', async t => {
  const out = await format_results_for_clipboard([
    res(1, mkItem('A', 'short')),
    res(0.9, mkItem('A', 'much longer content here')),
  ], opts);
  t.is(out.split('titulo nota: A').length - 1, 1);
  t.true(out.includes('conteudo:\nmuch longer content here'));
  t.false(out.includes('conteudo:\nshort'));
});

test('skips empty items', async t => {
  const out = await format_results_for_clipboard([
    res(1, mkItem('Empty', '   \n  ')),
    res(0.9, mkItem('Real', 'stuff')),
  ], opts);
  t.true(out.includes('titulo nota: Real\nconteudo:\nstuff'));
  t.false(out.includes('Empty'));
});

test('joins distinct notes with double newlines', async t => {
  const out = await format_results_for_clipboard([
    res(1, mkItem('A', 'x')),
    res(1, mkItem('B', 'y')),
  ], opts);
  t.true(out.startsWith('---notas---\n'));
  t.true(out.endsWith('---\\notas---'));
  t.true(out.includes('titulo nota: A\nconteudo:\nx\n\ntitulo nota: B\nconteudo:\ny'));
});

test('escapes dataview codeblocks and link embeds before copying', async t => {
  const out = await format_results_for_clipboard([
    res(1, mkItem('A', '```dataview\nlist\n```\n![[img.png]]')),
  ], opts);
  t.true(out.includes('```\\dataview'));
  t.true(out.includes('! [[img.png]]'));
});

test('handles empty results', async t => {
  const out = await format_results_for_clipboard([], opts);
  t.is(out, '---notas---\n\n---\\notas---');
});

test('default_get_display_name uses item display for plain keys', t => {
  const item = {
    key: 'folder/note.md',
    env: { settings: { smart_view_filter: { show_full_path: false } } },
  };
  t.is(default_get_display_name(item), 'note');
});

test('default_get_display_name honors show_full_path', t => {
  const item = {
    key: 'folder/note.md',
    opts: {},
    env: { settings: { smart_view_filter: { show_full_path: true } } },
  };
  t.is(default_get_display_name(item), 'folder > note');
});

test('default_get_display_name uses block display for keys with hashes', t => {
  const item = {
    key: 'folder/note.md#Heading',
    env: { settings: { smart_view_filter: { show_full_path: true } } },
  };
  t.is(default_get_display_name(item), 'folder > note > Heading');
});