import { readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

const opening_marker = /^---\s*notas\s*---\s*$/i;
const closing_marker = /^---\s*[\\/]\s*notas\s*---\s*$/i;
const title_line = /^titulo nota\s*:\s*(.+?)\s*$/im;
const embed_placeholder = '[tinha um embed de link aqui tirei]';
const video_placeholder = '[tinha um link pra um video aqui]';
const excluded_titles = [
  'Conteúdos pra notas Ⅰ inserts',
  'Frases para vida',
  'Randoms Thoughts or Infos',
];

function split_lines_with_offsets(text) {
  const lines = [];
  const line_pattern = /.*(?:\r\n|\n|\r|$)/g;
  let match;
  while ((match = line_pattern.exec(text)) && match[0] !== '') {
    const line = match[0].replace(/\r?\n|\r$/, '');
    lines.push({ value: line, start: match.index, end: line_pattern.lastIndex });
  }
  return lines;
}

function replace_embed_blocks(text) {
  const lines = split_lines_with_offsets(text);
  const ranges = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!/^```[ \t]*embed\b/i.test(lines[index].value)) continue;
    let closing_index = index + 1;
    let valid = true;
    while (closing_index < lines.length && !/^```[ \t]*$/i.test(lines[closing_index].value)) {
      if (/^```[ \t]*embed\b/i.test(lines[closing_index].value) || title_line.test(lines[closing_index].value)) {
        valid = false;
        break;
      }
      closing_index += 1;
    }
    if (!valid || closing_index === lines.length) continue;
    const closing_line = text.slice(lines[closing_index].start, lines[closing_index].end);
    const line_ending = closing_line.endsWith('\r\n')
      ? '\r\n'
      : closing_line.endsWith('\n')
        ? '\n'
        : closing_line.endsWith('\r')
          ? '\r'
          : '';
    ranges.push({ start: lines[index].start, end: lines[closing_index].end, line_ending });
    index = closing_index;
  }
  let result = text;
  for (const range of ranges.reverse()) {
    result = result.slice(0, range.start) + embed_placeholder + range.line_ending + result.slice(range.end);
  }
  return { text: result, count: ranges.length };
}

function replace_video_blocks(text) {
  const lines = split_lines_with_offsets(text);
  const ranges = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!/^```[ \t]*vid\b/i.test(lines[index].value)) continue;
    let closing_index = index + 1;
    let valid = true;
    while (closing_index < lines.length && !/^```[ \t]*$/i.test(lines[closing_index].value)) {
      if (/^```[ \t]*(?:vid|embed)\b/i.test(lines[closing_index].value) || title_line.test(lines[closing_index].value)) {
        valid = false;
        break;
      }
      closing_index += 1;
    }
    if (!valid || closing_index === lines.length) continue;
    const title_match = text
      .slice(lines[index].end, lines[closing_index].start)
      .match(/^Title\s*:\s*(.+?)\s*$/im);
    const replacement = title_match
      ? `[link do video, ${title_match[1].trim()}]`
      : video_placeholder;
    const closing_line = text.slice(lines[closing_index].start, lines[closing_index].end);
    const line_ending = closing_line.endsWith('\r\n')
      ? '\r\n'
      : closing_line.endsWith('\n')
        ? '\n'
        : closing_line.endsWith('\r')
          ? '\r'
          : '';
    ranges.push({ start: lines[index].start, end: lines[closing_index].end, line_ending, replacement });
    index = closing_index;
  }
  let result = text;
  for (const range of ranges.reverse()) {
    result = result.slice(0, range.start) + range.replacement + range.line_ending + result.slice(range.end);
  }
  return { text: result, count: ranges.length };
}

export function parse_result_blocks(text) {
  const lines = split_lines_with_offsets(text);
  const blocks = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!opening_marker.test(lines[index].value)) continue;
    let closing_index = index + 1;
    while (closing_index < lines.length && !closing_marker.test(lines[closing_index].value)) {
      if (opening_marker.test(lines[closing_index].value)) {
        throw new Error(`Bloco de notas sem fechamento na linha ${index + 1}.`);
      }
      closing_index += 1;
    }
    if (closing_index === lines.length) {
      throw new Error(`Bloco de notas sem fechamento na linha ${index + 1}.`);
    }
    const title_lines = [];
    for (let title_index = index + 1; title_index < closing_index; title_index += 1) {
      const title_match = lines[title_index].value.match(title_line);
      if (title_match) title_lines.push({ line: title_index, title: title_match[1].trim() });
    }
    if (title_lines.length === 0) {
      throw new Error(`Bloco de notas sem linha "titulo nota:" na linha ${index + 1}.`);
    }
    for (let title_index = 0; title_index < title_lines.length; title_index += 1) {
      const current = title_lines[title_index];
      const next = title_lines[title_index + 1];
      blocks.push({
        title: current.title,
        start: lines[current.line].start,
        end: next ? lines[next.line].start : lines[closing_index].start,
      });
    }
    index = closing_index;
  }
  return blocks;
}

export function deduplicate_results(text) {
  const embedded = replace_embed_blocks(text);
  const videos = replace_video_blocks(embedded.text);
  const cleaned_text = videos.text;
  const embeds_removed = embedded.count;
  const videos_removed = videos.count;
  const blocks = parse_result_blocks(cleaned_text);
  if (blocks.length === 0) throw new Error('Nenhum bloco de notas aceito foi encontrado.');

  const seen_titles = new Set();
  const excluded_title_keys = new Set(excluded_titles.map((title) => title.trim()));
  let excluded = 0;
  const duplicate_blocks = blocks.filter((block) => {
    const title_key = block.title.split('>', 1)[0].trim();
    if (excluded_title_keys.has(title_key)) {
      excluded += 1;
      return true;
    }
    if (seen_titles.has(title_key)) return true;
    seen_titles.add(title_key);
    return false;
  });
  let result = cleaned_text;
  for (const block of [...duplicate_blocks].reverse()) {
    result = result.slice(0, block.start) + result.slice(block.end);
  }
  return {
    text: result,
    notes_before: blocks.length,
    notes_after: blocks.length - duplicate_blocks.length,
    removed: duplicate_blocks.length,
    excluded,
    embeds_removed,
    videos_removed,
  };
}

async function atomic_write(file_path, text) {
  const temp_path = `${file_path}.deduplicate-${process.pid}-${Date.now()}.tmp`;
  try {
    await writeFile(temp_path, text, 'utf8');
    await rename(temp_path, file_path);
  } finally {
    await unlink(temp_path).catch(() => {});
  }
}

export async function deduplicate_file(file_path, { dry_run = false } = {}) {
  const absolute_path = path.resolve(file_path);
  const original_text = await readFile(absolute_path, 'utf8');
  const deduplicated = deduplicate_results(original_text);
  if (!dry_run && deduplicated.text !== original_text) {
    await atomic_write(absolute_path, deduplicated.text);
  }
  return {
    path: absolute_path,
    dry_run,
    changed: deduplicated.text !== original_text,
    original_chars: original_text.length,
    current_chars: deduplicated.text.length,
    original_bytes: Buffer.byteLength(original_text, 'utf8'),
    current_bytes: Buffer.byteLength(deduplicated.text, 'utf8'),
    notes_before: deduplicated.notes_before,
    notes_after: deduplicated.notes_after,
    removed: deduplicated.removed,
    excluded: deduplicated.excluded,
    embeds_removed: deduplicated.embeds_removed,
    videos_removed: deduplicated.videos_removed,
  };
}
