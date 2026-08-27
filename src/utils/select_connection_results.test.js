import test from 'ava';
import {
  select_connection_results,
  resolve_desired_limit,
  resolve_candidate_limit,
  CONNECTIONS_SAMPLING_CONFIG,
  DEFAULT_RESULTS_LIMIT,
} from './select_connection_results.js';

function item(props = {}) {
  return {
    key: 'a.md',
    path: 'a.md',
    link: 'a',
    deleted: false,
    is_gone: false,
    read: async () => 'default content ' + props.key,
    ...props,
  };
}

function result(score, item) {
  return { item, score };
}

test('resolve_desired_limit preserves v3 limit precedence', t => {
  t.is(resolve_desired_limit({ filter: { limit: 12 } }), 12);
  t.is(resolve_desired_limit({ filter: { limit: 5 }, limit: 2, k: 3 }), 5);
  t.is(resolve_desired_limit({ limit: 3, k: 4 }), 3);
  t.is(resolve_desired_limit({ k: 4 }, { settings: { lookup_k: 2 } }), 4);
  t.is(resolve_desired_limit({}, { settings: { smart_view_filter: { results_limit: 8 } } }), 8);
  t.is(resolve_desired_limit({}, { settings: { lookup_k: 6 } }), 6);
  t.is(resolve_desired_limit({}, {}), DEFAULT_RESULTS_LIMIT);
});

test('resolve_desired_limit ignores non-positive integers', t => {
  t.is(resolve_desired_limit({ filter: { limit: 0 } }), DEFAULT_RESULTS_LIMIT);
  t.is(resolve_desired_limit({ filter: { limit: 'abc' } }), DEFAULT_RESULTS_LIMIT);
  t.is(resolve_desired_limit({ filter: { limit: -3 } }), DEFAULT_RESULTS_LIMIT);
});

test('resolve_candidate_limit is max(desired, maxCandidates)', t => {
  t.is(resolve_candidate_limit({ filter: { limit: 3 } }), CONNECTIONS_SAMPLING_CONFIG.maxCandidates);
  t.is(resolve_candidate_limit({}, {}), CONNECTIONS_SAMPLING_CONFIG.maxCandidates);
  t.is(resolve_candidate_limit({ filter: { limit: 9000 } }), 9000);
  t.is(resolve_candidate_limit({ limit: 700 }), 700);
  t.is(
    resolve_candidate_limit({}, { settings: { smart_view_filter: { results_limit: 700 } } }),
    700
  );
});

test('sorts descending without retaining ties', async t => {
  const a = item({ key: 'a.md', path: 'a.md', link: 'a', read: async () => 'a' });
  const b = item({ key: 'b.md', path: 'b.md', link: 'b', read: async () => 'b' });
  const c = item({ key: 'c.md', path: 'c.md', link: 'c', read: async () => 'c' });
  const results = await select_connection_results([
    result(0.5, a),
    result(0.9, b),
    result(0.9, c),
  ], {});
  t.deepEqual(results.map(r => r.item.path), ['b.md', 'c.md', 'a.md']);
});

test('does not mutate the caller results array', async t => {
  const a = item({ key: 'a.md', path: 'a.md', link: 'a', read: async () => 'aaa' });
  const b = item({ key: 'b.md', path: 'b.md', link: 'b', read: async () => 'bbb' });
  const input = [result(0.5, a), result(0.9, b)];
  const snapshot = JSON.parse(JSON.stringify(input));
  await select_connection_results(input, {});
  t.deepEqual(JSON.parse(JSON.stringify(input)), snapshot);
});

test('skips missing items, deleted items and is_gone items', async t => {
  const deleted_item = item({ key: 'b.md', path: 'b.md', link: 'b', deleted: true });
  const gone_item = item({ key: 'c.md', path: 'c.md', link: 'c', is_gone: true });
  const good = item({ key: 'a.md', path: 'a.md', link: 'a', read: async () => 'good' });
  const results = await select_connection_results([
    result(1, deleted_item),
    result(0.95, gone_item),
    { score: 0.9 },
    result(0.8, good),
  ], {});
  t.deepEqual(results.map(r => r.item.path), ['a.md']);
});

test('dedups results resolving to the same link, keeping the highest score', async t => {
  const note = item({ key: 'a.md', path: 'a.md', link: 'same-link', read: async () => 'note content' });
  const heading = item({ key: 'a.md#Heading', path: 'a.md', link: 'same-link', read: async () => 'heading content' });
  const results = await select_connection_results([result(0.9, note), result(0.99, heading)], {});
  t.is(results.length, 1);
  t.is(results[0].item.key, 'a.md#Heading');
});

test('dedups same-source content normalized by whitespace and case', async t => {
  const block_a = item({ key: 'A.md#x', path: 'A.md', link: 'A.md#x', read: async () => 'Hello   World' });
  const block_b = item({ key: 'A.md#y', path: 'A.md', link: 'A.md#y', read: async () => 'hello world' });
  const results = await select_connection_results([result(0.9, block_a), result(0.8, block_b)], {});
  t.is(results.length, 1);
  t.is(results[0].item.key, 'A.md#x');
});

test('allows different sources with different content', async t => {
  const note_a = item({ key: 'A.md', path: 'A.md', link: 'A.md', read: async () => 'unique one' });
  const note_b = item({ key: 'B.md', path: 'B.md', link: 'B.md', read: async () => 'unique two' });
  const results = await select_connection_results([result(0.9, note_a), result(0.8, note_b)], {});
  t.is(results.length, 2);
});

test('caps at maxResultsPerSource per source', async t => {
  const blocks = ['#h1', '#h2', '#h3', '#h4']
    .map((suffix, i) => item({
      key: 'A.md' + suffix,
      path: 'A.md',
      link: 'A.md' + suffix,
      read: async () => 'block ' + i + ' content',
    }));
  const results = await select_connection_results(
    blocks.map((it, i) => result(1 - i * 0.1, it)),
    { maxResultsPerSource: 2 }
  );
  t.deepEqual(results.map(r => r.item.key), ['A.md#h1', 'A.md#h2']);
});

test('retains results whose read fails and warns', async t => {
  const warned = [];
  const broken = item({ key: 'a.md', path: 'a.md', link: 'a', read: async () => { throw new Error('boom'); } });
  const fine = item({ key: 'b.md', path: 'b.md', link: 'b', read: async () => 'bbb' });
  const results = await select_connection_results(
    [result(0.9, broken), result(0.8, fine)],
    { warn: (message, error) => warned.push(error.message) }
  );
  t.is(results.length, 2);
  t.deepEqual(warned, ['boom']);
});

test('stops at a positive integer limit', async t => {
  const notes = ['a.md', 'b.md', 'c.md']
    .map(k => item({ key: k, path: k, link: k, read: async () => k + ' content' }));
  const results = await select_connection_results(
    notes.map((it, i) => result(1 - i * 0.1, it)),
    { limit: 2 }
  );
  t.deepEqual(results.map(r => r.item.path), ['a.md', 'b.md']);
});

test('skips results below minimumScore', async t => {
  const a = item({ key: 'a.md', path: 'a.md', link: 'a', read: async () => 'a' });
  const b = item({ key: 'b.md', path: 'b.md', link: 'b', read: async () => 'b' });
  const results = await select_connection_results(
    [result(-0.5, a), result(0.2, b)],
    { minimumScore: 0 }
  );
  t.deepEqual(results.map(r => r.item.path), ['b.md']);
});

test('returns an empty array for non-array input', async t => {
  t.deepEqual(await select_connection_results(undefined, {}), []);
  t.deepEqual(await select_connection_results(null, {}), []);
  t.deepEqual(await select_connection_results([], {}), []);
});

test('source_key takes precedence over path split before hash', async t => {
  const with_source = item({ key: 'folder/note.md#h1', path: 'folder/note.md', source_key: 'folder/note.md', link: 'link-a', read: async () => 'x' });
  const other = item({ key: 'folder/note.md#h2', path: 'folder/note.md', source_key: 'folder/note.md', link: 'link-b', read: async () => 'y' });
  const results = await select_connection_results([result(0.9, with_source), result(0.8, other)], { maxResultsPerSource: 1 });
  t.is(results.length, 1);
  t.is(results[0].item.key, 'folder/note.md#h1');
});