import { CONNECTIONS_SAMPLING_CONFIG } from './select_connection_results.js';

function copy_filter(filter = {}) {
  const copy = { ...filter };
  for (const [key, value] of Object.entries(copy)) {
    if (Array.isArray(value)) copy[key] = [...value];
    else if (value && typeof value === 'object' && key !== 'entity') copy[key] = { ...value };
  }
  return copy;
}

function copy_params(params = {}) {
  const copy = { ...params, filter: copy_filter(params.filter) };
  for (const [key, value] of Object.entries(copy)) {
    if (key === 'filter') continue;
    if (Array.isArray(value)) copy[key] = [...value];
    else if (value && typeof value === 'object' && key !== 'entity') copy[key] = { ...value };
  }
  return copy;
}

function source_blocks_enabled(entity, params = {}) {
  const block_collection = entity.block_collection || entity.env.smart_blocks;
  return Boolean(block_collection?.settings?.embed_blocks)
    && !(params.exclude_blocks_from_source_connections
      ?? entity.env.settings.smart_view_filter?.exclude_blocks_from_source_connections);
}

function connection_collections(entity, params) {
  if (entity.collection?.collection_key === 'smart_blocks') return [entity.collection];
  if (source_blocks_enabled(entity, params)) return [entity.block_collection || entity.env.smart_blocks];
  return [entity.collection];
}

function add_unavailable_exclusions(filter, collections) {
  const unavailable_keys = collections
    .flatMap((collection) => Object.values(collection?.items || {}))
    .filter((item) => item?.deleted || item?.is_gone)
    .map((item) => item.key)
    .filter(Boolean);
  if (!unavailable_keys.length) return filter;
  filter.exclude_keys = [...new Set([...(filter.exclude_keys || []), ...unavailable_keys])];
  return filter;
}

/**
 * Fetches the full candidate pool without going through APIs that remove limit.
 */
export async function find_connection_candidates(entity, params = {}, candidate_limit = CONNECTIONS_SAMPLING_CONFIG.maxCandidates) {
  const request = copy_params(params);
  const hidden_keys = Object.keys(entity.data?.hidden_connections || {});
  request.exclude_keys = [...new Set([...(request.exclude_keys || []), ...hidden_keys])];

  const prepared = typeof entity.prepare_find_connections_filter_opts === 'function'
    ? entity.prepare_find_connections_filter_opts(request)
    : { ...request, entity };
  const collections = connection_collections(entity, request).filter(Boolean);
  add_unavailable_exclusions(prepared, collections);
  prepared.limit = candidate_limit;
  prepared.filter = undefined;

  const results = await Promise.all(collections.map((collection) =>
    collection.nearest(entity.vec, { ...prepared, limit: candidate_limit })
  ));
  return results.flat().filter((result) => !result?.item?.is_gone);
}

/**
 * Looks up hypotheticals directly against source and optional block vectors.
 */
export async function lookup_candidate_results(collection, params = {}, candidate_limit = CONNECTIONS_SAMPLING_CONFIG.maxCandidates) {
  try {
    const hypotheticals = params.hypotheticals || [];
    if (!hypotheticals.length || !collection.embed_model) return [];
    const embeddings = await collection.embed_model.embed_batch(
      hypotheticals.map((embed_input) => ({ embed_input }))
    );
    const filter = {
      ...(collection.env.chats?.current?.scope || {}),
      ...copy_filter(params.filter),
      limit: candidate_limit,
    };
    const collections = [collection];
    const block_collection = collection.block_collection || collection.env.smart_blocks;
    const blocks_enabled = block_collection?.settings?.embed_blocks;
    if (blocks_enabled && !params.skip_blocks) collections.push(block_collection);
    add_unavailable_exclusions(filter, collections);

    const best_by_path = new Map();
    for (let hypothetical_i = 0; hypothetical_i < embeddings.length; hypothetical_i++) {
      for (const search_collection of collections.filter(Boolean)) {
        const results = await search_collection.nearest(embeddings[hypothetical_i].vec, { ...filter });
        for (const result of results || []) {
          const path = result?.item?.path;
          if (!path) continue;
          const previous = best_by_path.get(path);
          if (!previous || result.score > previous.score) {
            best_by_path.set(path, {
              key: result.item.key,
              score: result.score,
              item: result.item,
              hypothetical_i,
            });
          }
        }
      }
    }
    return [...best_by_path.values()].sort((a, b) => b.score - a.score).slice(0, candidate_limit);
  } catch (error) {
    console.warn('Smart Connections: candidate lookup failed', error);
    return [];
  }
}
