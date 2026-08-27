import test from 'ava';
import { find_connection_candidates, lookup_candidate_results } from './candidate_sampling.js';

function collection(key, nearest) {
  return { collection_key: key, nearest, settings: { embed_blocks: true } };
}

test('connections passes candidate limit to nearest', async t => {
  let received;
  const source_collection = collection('smart_sources', async (_vec, filter) => {
    received = filter;
    return [];
  });
  const entity = {
    vec: [1], collection: source_collection, data: {},
    env: { smart_blocks: { settings: { embed_blocks: false } }, settings: { smart_view_filter: {} } },
    prepare_find_connections_filter_opts(params) { return { ...params, exclude_key_ends_with_any: [] }; },
  };
  await find_connection_candidates(entity, { filter: { limit: 2 } }, 500);
  t.is(received.limit, 500);
});

test('connections excludes deleted and stale items before nearest', async t => {
  let received;
  const deleted = { key: 'deleted.md', deleted: true };
  const stale = { key: 'stale.md', is_gone: true };
  const source_collection = collection('smart_sources', async (_vec, filter) => {
    received = filter;
    return [];
  });
  source_collection.items = { deleted, stale };
  const entity = {
    vec: [1], collection: source_collection, data: {},
    env: { smart_blocks: { settings: { embed_blocks: false } }, settings: { smart_view_filter: {} } },
    prepare_find_connections_filter_opts(params) { return { ...params, exclude_key_ends_with_any: [] }; },
  };

  await find_connection_candidates(entity, {}, 500);

  t.true(received.exclude_keys.includes('deleted.md'));
  t.true(received.exclude_keys.includes('stale.md'));
});

test('lookup searches sources and blocks, unless skipped', async t => {
  const calls = [];
  const source = collection('smart_sources', async (_vec, filter) => { calls.push(['source', filter.limit]); return []; });
  const block = collection('smart_blocks', async (_vec, filter) => { calls.push(['block', filter.limit]); return []; });
  const env = { smart_blocks: block, chats: {}, settings: {} };
  source.env = env;
  source.embed_model = { embed_batch: async () => [{ vec: [1] }] };
  await lookup_candidate_results(source, { hypotheticals: ['x'] }, 500);
  await lookup_candidate_results(source, { hypotheticals: ['x'], skip_blocks: true }, 500);
  t.deepEqual(calls, [['source', 500], ['block', 500], ['source', 500]]);
});

test('SmartBlock connections do not search sources', async t => {
  const calls = [];
  const block_collection = collection('smart_blocks', async () => { calls.push('block'); return []; });
  const source_collection = collection('smart_sources', async () => { calls.push('source'); return []; });
  const entity = {
    vec: [1], collection: block_collection, data: {},
    env: { smart_sources: source_collection, smart_blocks: block_collection, settings: { smart_view_filter: {} } },
    prepare_find_connections_filter_opts(params) { return params; },
  };
  await find_connection_candidates(entity, {}, 500);
  t.deepEqual(calls, ['block']);
});

test('sampling does not mutate filters', async t => {
  const filter = { exclude_key_ends_with_any: ['keep'], limit: 2 };
  const collection_stub = collection('smart_sources', async () => []);
  const entity = {
    vec: [1], collection: collection_stub, data: {},
    env: { smart_blocks: { settings: { embed_blocks: false } }, settings: { smart_view_filter: {} } },
    prepare_find_connections_filter_opts(params) {
      params.exclude_key_ends_with_any.push('added');
      return params;
    },
  };
  await find_connection_candidates(entity, { ...filter }, 500);
  t.deepEqual(filter, { exclude_key_ends_with_any: ['keep'], limit: 2 });
});

test('lookup copies its filter before nearest', async t => {
  const filter = { exclude_key_ends_with_any: ['keep'] };
  const source = collection('smart_sources', async (_vec, received) => {
    received.exclude_key_ends_with_any.push('changed');
    return [];
  });
  source.env = { smart_blocks: { settings: { embed_blocks: false } }, settings: {} };
  source.embed_model = { embed_batch: async () => [{ vec: [1] }] };
  await lookup_candidate_results(source, { hypotheticals: ['x'], filter }, 500);
  t.deepEqual(filter, { exclude_key_ends_with_any: ['keep'] });
});
