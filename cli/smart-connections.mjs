#!/usr/bin/env node
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { cos_sim } from 'smart-utils/cos_sim.js';
import { deduplicate_file } from './deduplicate_results.js';

const usage = `Usage:
  node --preserve-symlinks cli/smart-connections.mjs connections --vault <path> --note <path> [--limit N]
  node --preserve-symlinks cli/smart-connections.mjs similarity --vault <path> --note <path> --compare <path>
  node --preserve-symlinks cli/smart-connections.mjs lookup --vault <path> --query <text> [--limit N]
  node --preserve-symlinks cli/smart-connections.mjs semantic-search --vault <path> --query <text> [--limit N]
  node --preserve-symlinks cli/smart-connections.mjs status --vault <path>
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

async function load_store(vault) {
  const data_dir = path.join(vault, '.smart-env', 'multi');
  let files;
  try { files = (await walk(data_dir)).filter((file) => file.endsWith('.ajson')); }
  catch { throw new Error(`Smart Connections index not found: ${data_dir}`); }
  const items = new Map();
  for (const file of files) {
    const raw = await readFile(file, 'utf8');
    const json = `{${raw.trim().replace(/^,/, '').replace(/,$/, '')}}`;
    let records;
    try { records = JSON.parse(json); } catch { continue; }
    for (const [composite, data] of Object.entries(records)) {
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
  return { items: live_items, settings, data_dir };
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
    .filter(({ vec }) => Array.isArray(vec))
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

async function main(argv) {
  const args = parse_args(argv);
  if (!args.command || args.command === '--help' || args.help) return console.log(usage);
  if (args.command === 'deduplicate') {
    if (!args.path || args.path === true) throw new Error('--path is required');
    return console.log(JSON.stringify(await deduplicate_file(args.path, { dry_run: args.dry_run === true }), null, 2));
  }
  if (!args.vault) throw new Error('--vault is required');
  const store = await load_store(path.resolve(args.vault));
  const limit = Number(args.limit || 10);
  const model_key = model_key_for(store);
  if (args.command === 'status') {
    const sources = sources_with_vectors(store);
    return console.log(JSON.stringify({ index_dir: store.data_dir, model_key, items: store.items.length, embedded_sources: sources.filter((item) => vector_for(item, model_key)).length, collections: [...new Set(store.items.map((item) => item.collection))] }, null, 2));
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
    const query = await embed_query(store, args.query);
    const results = rank_against(sources_with_vectors(store), query.vec, query.model_key, limit, undefined, 'lookup');
    return console.log(JSON.stringify({ mechanism: 'SmartEntities.lookup -> embed_batch -> nearest', model_key: query.model_key, query: args.query, results }, null, 2));
  }
  throw new Error(`Unknown command: ${args.command}\n${usage}`);
}

main(process.argv.slice(2)).catch((error) => {
  console.error(JSON.stringify({ error: error.message }, null, 2));
  process.exitCode = 1;
});
