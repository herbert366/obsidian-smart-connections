#!/usr/bin/env node
import { readFile, readdir, stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { watch } from 'node:fs';
import path from 'node:path';
import { cos_sim } from 'smart-utils/cos_sim.js';
import { deduplicate_file } from './deduplicate_results.js';

const usage = `Usage:
  node --preserve-symlinks cli/smart-connections.mjs connections --vault <path> --note <path> [--limit N]
  node --preserve-symlinks cli/smart-connections.mjs similarity --vault <path> --note <path> --compare <path>
  node --preserve-symlinks cli/smart-connections.mjs lookup --vault <path> --query <text> [--limit N]
  node --preserve-symlinks cli/smart-connections.mjs semantic-search --vault <path> --query <text> [--limit N]
  node --preserve-symlinks cli/smart-connections.mjs status --vault <path>
  node --preserve-symlinks cli/smart-connections.mjs lookup-stream --vault <path>  # JSON lines stdin/stdout
  node --preserve-symlinks cli/smart-connections.mjs deduplicate --path <file> [--dry-run]

Vault query commands are read-only. deduplicate rewrites the file passed in
--path unless --dry-run is used.
`;

function parse_args(argv) {
  const [command, ...rest] = argv;
  const args = { command };
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (!token.startsWith('--')) throw new Error(`Unexpected argument: ${token}`);
    const key = token.slice(2).replaceAll('-', '_');
    args[key] = rest[i + 1]?.startsWith('--') || rest[i + 1] === undefined
      ? true
      : rest[++i];
  }
  return args;
}

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await walk(full));
    else files.push(full);
  }
  return files;
}

// The AJSON store is append-only, with one property per record line.
// Note lookups only need source vectors, not the much larger block index.
// Fall back to the original full parser on unexpected formatting.
function source_records(raw) {
  const records = {};
  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    const text = line.trim().replace(/^,/, '').replace(/,$/, '').trim();
    if (!text) continue;
    if (/^"(smart_blocks|SmartBlock):/.test(text)) continue;
    if (!/^"(smart_sources|SmartSource):/.test(text)) return null;
    try { Object.assign(records, JSON.parse('{' + text + '}')); }
    catch { return null; }
  }
  return records;
}

async function load_store(vault, sources_only = false) {
  const data_dir = path.join(vault, '.smart-env', 'multi');
  let files;
  try { files = (await walk(data_dir)).filter((file) => file.endsWith('.ajson')); }
  catch { throw new Error(`Smart Connections index not found: ${data_dir}`); }
  const items = new Map();
  let parse_errors = 0;
  for (const file of files) {
    const raw = await readFile(file, 'utf8');
    let records = sources_only ? source_records(raw) : null;
    if (records === null) {
      const json = `{${raw.trim().replace(/^,/, '').replace(/,$/, '')}}`;
      try { records = JSON.parse(json); } catch { parse_errors++; continue; }
    }
    for (const [composite, data] of Object.entries(records)) {
      if (sources_only && !/^(smart_sources|SmartSource):/.test(composite)) continue;
      if (!data) { items.delete(composite); continue; }
      const separator = composite.indexOf(':');
      const raw_collection = composite.slice(0, separator);
      const collection = raw_collection === 'SmartSource' ? 'smart_sources' : raw_collection;
      const key = composite.slice(separator + 1);
      items.set(composite, { ...data, key: data.key || key, collection });
    }
  }
  const settings_path = path.join(vault, '.smart-env', 'smart_env.json');
  let settings = {};
  try { settings = JSON.parse(await readFile(settings_path, 'utf8')); } catch {}
  const live_items = (await Promise.all([...items.values()].map(async (item) => {
    if (item.collection !== 'smart_sources') return item;
    try {
      await stat(path.join(vault, item.path));
      return item;
    } catch {
      return null;
    }
  }))).filter(Boolean);
  return { items: live_items, settings, data_dir, parse_errors };
}

function sources_with_vectors(store) {
  return store.items.filter((item) => item.collection === 'smart_sources' && item.path && item.embeddings);
}

function vector_for(item, model_key) {
  return item.embeddings?.[model_key]?.vec;
}

function result(item, score, source) {
  return { key: item.key, path: item.path, collection: item.collection, score, source };
}

function rank_against(items, query_vec, model_key, limit, exclude_path, source) {
  return items
    .filter((item) => item.path !== exclude_path)
    .map((item) => ({ item, vec: vector_for(item, model_key) }))
    .filter(({ vec }) => Array.isArray(vec) && vec.length === query_vec.length && vec.every(Number.isFinite))
    .map(({ item, vec }) => ({ ...result(item, cos_sim(query_vec, vec), source), model_key }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

async function embed_query(store, query) {
  let SmartEmbedModel;
  let embedAdapters;
  try {
    ({ SmartEmbedModel } = await import('smart-embed-model'));
    embedAdapters = await import('smart-embed-model/adapters.js');
  } catch (error) {
    throw new Error(`Query embedding runtime unavailable: ${error.message}`);
  }
  const config = store.settings.smart_sources?.embed_model || {};
  const adapter = config.adapter;
  const model_key = config[adapter]?.model_key || config.model_key;
  if (!adapter || !model_key) throw new Error('Embedding configuration is unavailable.');
  const api_key = process.env.SMART_CONNECTIONS_API_KEY || config[adapter]?.api_key;
  const settings = { ...config, ...(api_key ? { [adapter]: { ...config[adapter], api_key } } : {}) };
  const model = new SmartEmbedModel({ adapters: embedAdapters, settings, model_key });
  await model.load();
  return { model_key, vec: (await model.embed(query)).vec };
}

function model_key_for(store) {
  const config = store.settings.smart_sources?.embed_model || {};
  return config[config.adapter]?.model_key || config.model_key || Object.keys(store.items[0]?.embeddings || {})[0];
}

// A short-lived parent-owned session reuses the existing source vectors.
// No new on-disk index. The index is invalidated by its own filesystem.
async function lookup_stream(vault) {
  let dirty = true, store = null, load_ms = 0, watcher = null;
  let generation = 0;
  const protocol = value => process.stdout.write(JSON.stringify(value) + '\n');
  const original_log = console.log;
  console.log = (...args) => console.error(...args);
  try {
    watcher = watch(path.join(vault, '.smart-env'), { recursive: true }, () => { dirty = true; generation++; });
    watcher.on('error', () => { dirty = true; generation++; });
    const reader = createInterface({input: process.stdin, crlfDelay: Infinity});
    for await (const line of reader) {
      let id;
      try {
        const req = JSON.parse(line); id = req.id;
        if (typeof id !== 'string' || typeof req.query !== 'string' || !req.query.trim() ||
            !Number.isInteger(req.limit) || req.limit < 1 || req.limit > 201) throw new Error('Invalid lookup request');
        const started = performance.now();
        if (dirty || !store) {
          const before = generation;
          store = await load_store(vault, true);
          load_ms = Math.round(performance.now() - started);
          dirty = generation !== before;
        } else load_ms = 0;
        const before_embed = performance.now();
        const query = await embed_query(store, req.query);
        if (!Array.isArray(query.vec) || !query.vec.length || !query.vec.every(Number.isFinite)) throw new Error('Invalid query embedding');
        const embed_ms = Math.round(performance.now() - before_embed);
        const sources = sources_with_vectors(store);
        const results = rank_against(sources, query.vec, query.model_key, req.limit, undefined, 'lookup');
        const indexed_paths = sources.filter(item => {
          const v = vector_for(item, query.model_key);
          return Array.isArray(v) && v.length === query.vec.length && v.every(Number.isFinite);
        }).map(item => item.path);
        protocol({id, ok:true, result:{model_key:query.model_key,results,coverage:{indexed_paths,parse_errors:store.parse_errors,load_ms},embed_ms}});
      } catch {
        // Never expose provider credentials, response bodies or query text.
        protocol({id,ok:false,error:'Smart Connections lookup failed'});
      }
    }
  } finally {
    watcher?.close();
    console.log = original_log;
  }
}

async function main(argv) {
  const args = parse_args(argv);
  if (!args.command || args.command === '--help' || args.help) return console.log(usage);
  if (args.command === 'deduplicate') {
    if (!args.path || args.path === true) throw new Error('--path is required');
    return console.log(JSON.stringify(await deduplicate_file(args.path, { dry_run: args.dry_run === true }), null, 2));
  }
  if (!args.vault) throw new Error('--vault is required');
  if (args.command === 'lookup-stream') return lookup_stream(path.resolve(args.vault));
  const start = performance.now();
  const store = await load_store(path.resolve(args.vault), args.source_frontier === true);
  const load_ms = Math.round(performance.now() - start);
  const limit = Number(args.limit || 10);
  const model_key = model_key_for(store);
  const coverage = (key) => ({
    parse_errors: store.parse_errors,
    indexed_paths: sources_with_vectors(store).filter(item => {
      const v = vector_for(item, key);
      return Array.isArray(v) && v.length > 0 && v.every(Number.isFinite);
    }).map(item => item.path),
    load_ms
  });
  if (args.command === 'status') {
    const sources = sources_with_vectors(store);
    return console.log(JSON.stringify({ index_dir: store.data_dir, model_key, items: store.items.length, embedded_sources: sources.filter((item) => vector_for(item, model_key)).length, collections: [...new Set(store.items.map((item) => item.collection))], ...(args.source_frontier ? { coverage: coverage(model_key) } : {}) }, null, 2));
  }
  if (args.command === 'connections') {
    if (!args.note) throw new Error('--note is required');
    const note = path.posix.normalize(String(args.note).replaceAll('\\', '/'));
    const item = sources_with_vectors(store).find((candidate) => candidate.path === note);
    if (!item) throw new Error(`Embedded note not found in index: ${note}`);
    const vec = vector_for(item, model_key);
    const results = rank_against(sources_with_vectors(store), vec, model_key, limit, note, 'connections');
    return console.log(JSON.stringify({ mechanism: 'SmartEntity.find_connections -> nearest', model_key, note: note, results }, null, 2));
  }
  if (args.command === 'similarity') {
    if (!args.note || !args.compare) throw new Error('--note and --compare are required');
    const note = path.posix.normalize(String(args.note).replaceAll('\\', '/'));
    const compare = path.posix.normalize(String(args.compare).replaceAll('\\', '/'));
    const left = sources_with_vectors(store).find((item) => item.path === note);
    const right = sources_with_vectors(store).find((item) => item.path === compare);
    if (!left || !right) throw new Error('Both notes must exist in the live embedded index.');
    return console.log(JSON.stringify({ mechanism: 'cos_sim', model_key, note, compare, score: cos_sim(vector_for(left, model_key), vector_for(right, model_key)) }, null, 2));
  }
  if (args.command === 'lookup' || args.command === 'semantic-search') {
    if (!args.query) throw new Error('--query is required');
    const embed_start = performance.now();
    const query = await embed_query(store, args.query);
    if (!Array.isArray(query.vec) || !query.vec.length || !query.vec.every(Number.isFinite)) throw new Error('Invalid query embedding');
    const embed_ms = Math.round(performance.now() - embed_start);
    const results = rank_against(sources_with_vectors(store), query.vec, query.model_key, limit, undefined, 'lookup');
    return console.log(JSON.stringify({ mechanism: 'SmartEntities.lookup -> embed_batch -> nearest', model_key: query.model_key, query: args.query, results, ...(args.source_frontier ? { coverage: coverage(query.model_key), embed_ms } : {}) }, null, 2));
  }
  throw new Error(`Unknown command: ${args.command}\n${usage}`);
}

main(process.argv.slice(2)).catch((error) => {
  console.error(JSON.stringify({ error: error.message }, null, 2));
  process.exitCode = 1;
});
