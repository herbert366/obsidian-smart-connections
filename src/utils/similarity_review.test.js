import test from 'ava';
import {
  is_pending_candidate,
  normalize_review_state,
  pair_key,
  sources_linked,
} from './similarity_review.js';
import { SimilarityReviewManager } from '../similarity_review_manager.js';

const source = (path, links = [], vec = [1]) => ({ path, outlinks: links, vec });

test('pair keys are symmetric and normalized', t => {
  t.is(pair_key('b\\note.md', '/a.md'), 'a.md\u0000b/note.md');
  t.is(pair_key('a.md', 'b/note.md'), pair_key('b/note.md', 'a.md'));
});

test('pending candidates enforce threshold, review, and dynamic links', t => {
  const a = source('a.md', ['b.md']);
  const b = source('b.md');
  const key = pair_key(a.path, b.path);
  t.false(is_pending_candidate({ score: 0.69 }, {}, 0.70, a, b));
  t.false(is_pending_candidate({ score: 0.9 }, { [key]: {} }, 0.70, a, b));
  t.false(is_pending_candidate({ score: 0.9 }, {}, 0.70, a, b));
  t.true(is_pending_candidate({ score: 0.9 }, {}, 0.70, source('a.md'), b));
});

test('metadata cache links are resolved defensively', t => {
  const app = { metadataCache: {
    getFileCache: () => ({ links: [{ link: 'Target' }] }),
    getFirstLinkpathDest: link => link === 'Target' ? { path: 'b.md' } : null,
  } };
  t.true(sources_linked(source('a.md'), source('b.md'), app));
  t.false(sources_linked(source('a.md'), source('c.md'), app));
});

test('state normalization migrates legacy unordered records', t => {
  const state = normalize_review_state({ candidates: { 'b.md::a.md': { score: 0.8 } } });
  t.deepEqual(Object.keys(state.candidates), []);
  const migrated = normalize_review_state({ candidates: {
    old: { note_a: 'b.md', note_b: 'a.md', score: 0.8 },
  } });
  t.deepEqual(Object.keys(migrated.candidates), [pair_key('a.md', 'b.md')]);
});

function manager_fixture() {
  const a = source('a.md');
  const b = source('b.md');
  const calls = [];
  const env = { smart_sources: {
    items: { 'a.md': a, 'b.md': b },
    get: path => env.smart_sources.items[path],
    embed_model_key: 'model/test',
    nearest: async (vec, filter) => {
      calls.push({ vec, filter });
      return [{ item: vec === a.vec ? b : a, score: 0.9 }];
    },
  } };
  const saved = [];
  const plugin = { env, app: { vault: {} }, loadData: async () => (saved.at(-1) || {}), saveData: async data => saved.push(data) };
  return { manager: new SimilarityReviewManager(plugin, env), a, b, calls, saved };
}

test('manager delegates discovery to nearest with source filter and reviews remove pending', async t => {
  const { manager, a, calls } = manager_fixture();
  await manager.load();
  await manager.refresh_candidate(a);
  t.is(calls[0].filter.entity, a);
  t.true(calls[0].filter.exclude_blocks_from_source_connections);
  t.is(calls[0].filter.limit, 50);
  const key = pair_key('a.md', 'b.md');
  t.is(manager.get_pending_candidates().length, 1);
  await manager.review_pair(key, 'duplicate');
  t.is(manager.get_pending_candidates().length, 0);
  t.is(manager.state.reviews[key].decision, 'duplicate');
});

test('manager retains discovered scores below the current threshold', async t => {
  const { manager, a } = manager_fixture();
  await manager.set_threshold(0.95);
  await manager.refresh_candidate(a);
  const key = pair_key('a.md', 'b.md');
  t.is(manager.state.candidates[key].score, 0.9);
  t.is(manager.get_pending_candidates().length, 0);
});

test('manager removes stale candidates when a source is refreshed', async t => {
  const { manager, a, b } = manager_fixture();
  await manager.refresh_candidate(a);
  t.is(manager.get_pending_candidates().length, 1);
  manager.env.smart_sources.nearest = async () => [];
  await manager.refresh_candidate(a);
  t.is(manager.get_pending_candidates().length, 0);
});

test('manager hides candidates from a different embedding model', async t => {
  const { manager, a } = manager_fixture();
  await manager.refresh_candidate(a);
  t.is(manager.get_pending_candidates().length, 1);
  manager.env.smart_sources.embed_model_key = 'model/changed';
  t.is(manager.get_pending_candidates().length, 0);
});

test('manager hides legacy candidates without a model key', async t => {
  const { manager, a, b } = manager_fixture();
  const key = pair_key(a.path, b.path);
  manager.state.candidates[key] = { note_a: a.path, note_b: b.path, score: 0.9 };
  t.is(manager.get_pending_candidates().length, 0);
});

test('manager purges candidates when a source loses its vector', async t => {
  const { manager, a } = manager_fixture();
  await manager.refresh_candidate(a);
  a.vec = undefined;
  await manager.refresh_candidate(a);
  t.is(manager.state.candidates[pair_key(a.path, 'b.md')], undefined);
});

test('create events initialize missing sources and queue re-import', async t => {
  const events = new Map();
  const source = { path: 'new.md', vec: [1] };
  let queued;
  const collection = {
    items: {},
    get: path => collection.items[path],
    init_file_path: path => path === source.path ? (collection.items[path] = source) : undefined,
  };
  const vault = { on: (event, handler) => { events.set(event, handler); return { event, handler }; } };
  const plugin = { app: { vault }, env: {
    smart_sources: collection,
    queue_source_re_import: value => { queued = value; },
  } };
  const manager = new SimilarityReviewManager(plugin, plugin.env);
  manager.attach();
  await events.get('create')({ path: source.path });
  t.is(queued, source);
  t.is(manager.source(source.path), source);
});

test('attach registers create and modify and detach removes all vault handlers', t => {
  const events = new Map();
  const vault = {
    on: (event, handler) => { events.set(event, handler); return { event, handler }; },
    off: (event, handler) => { t.is(events.get(event), handler); events.delete(event); },
  };
  const registered = [];
  const plugin = { app: { vault }, registerEvent: ref => registered.push(ref) };
  const manager = new SimilarityReviewManager(plugin, {});
  manager.attach();
  t.deepEqual([...events.keys()], ['create', 'modify', 'rename', 'delete']);
  t.is(registered.length, 4);
  manager.detach();
  t.is(events.size, 0);
});

test('manager migrates rename and purges deletion', async t => {
  const { manager, a, b } = manager_fixture();
  await manager.refresh_candidate(a);
  const key = pair_key(a.path, b.path);
  await manager.rename_path('a.md', 'renamed.md');
  const renamed = pair_key('renamed.md', 'b.md');
  t.falsy(manager.state.candidates[key]);
  t.is(manager.state.candidates[renamed].note_a, 'renamed.md');
  await manager.delete_path('b.md');
  t.falsy(manager.state.candidates[renamed]);
});
