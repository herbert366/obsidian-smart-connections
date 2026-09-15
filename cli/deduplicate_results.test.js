import test from 'ava';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { deduplicate_results, parse_result_blocks } from './deduplicate_results.js';

const exec_file = promisify(execFile);

const note = (title, content) => `---notas---\ntitulo nota: ${title}\nconteudo: ${content}\n---\\notas---`;

test('mantem a primeira ocorrência e a ordem dos títulos', (t) => {
  const input = [note('A', 'primeiro'), note('B', 'conteudo'), note('A', 'duplicado')].join('\n\n');
  const result = deduplicate_results(input);
  t.is(result.notes_before, 3);
  t.is(result.notes_after, 2);
  t.is(result.removed, 1);
  t.true(result.text.includes('conteudo: primeiro'));
  t.false(result.text.includes('conteudo: duplicado'));
  t.true(result.text.indexOf('titulo nota: A') < result.text.indexOf('titulo nota: B'));
});

test('aceita fechamento com barra normal e normaliza espaços do título', (t) => {
  const input = '--- notas ---\ntitulo nota:  A  \nconteudo: um\n---/notas---\n\n---notas---\ntitulo nota: A\nconteudo: dois\n---/notas---';
  const result = deduplicate_results(input);
  t.is(parse_result_blocks(input).length, 2);
  t.is(result.removed, 1);
  t.true(result.text.includes('conteudo: um'));
  t.false(result.text.includes('conteudo: dois'));
});

test('deduplica várias notas dentro de um único envelope', (t) => {
  const input = [
    '---notas---',
    'titulo nota: A',
    'conteudo: primeiro',
    'titulo nota: B',
    'conteudo: segundo',
    'titulo nota: A',
    'conteudo: duplicado',
    '---\\notas---',
  ].join('\n');
  const result = deduplicate_results(input);
  t.is(result.notes_before, 3);
  t.is(result.notes_after, 2);
  t.true(result.text.startsWith('---notas---'));
  t.true(result.text.endsWith('---\\notas---'));
  t.false(result.text.includes('conteudo: duplicado'));
});

test('deduplica pelo título antes do primeiro marcador de trecho', (t) => {
  const input = [
    '---notas---',
    'titulo nota: Nota original > Primeiro trecho',
    'conteudo: primeiro',
    'titulo nota: Nota original > Outro trecho',
    'conteudo: duplicado',
    '---/notas---',
  ].join('\n');
  const result = deduplicate_results(input);
  t.is(result.removed, 1);
  t.true(result.text.includes('titulo nota: Nota original > Primeiro trecho'));
  t.false(result.text.includes('Outro trecho'));
});

test('remove as notas agregadoras configuradas', (t) => {
  const input = [
    '---notas---',
    'titulo nota: Frases para vida',
    'conteudo: agrupador',
    'titulo nota: Nota útil',
    'conteudo: manter',
    '---/notas---',
  ].join('\n');
  const result = deduplicate_results(input);
  t.is(result.excluded, 1);
  t.is(result.removed, 1);
  t.false(result.text.includes('Frases para vida'));
  t.true(result.text.includes('Nota útil'));
});

test('substitui embeds sem alterar outros code fences', (t) => {
  const input = [
    '---notas---',
    'titulo nota: Nota com embed',
    'conteudo:',
    '```embed',
    'title: "link grande"',
    'url: "https://example.com"',
    '```',
    '```js',
    'const permanece = true;',
    '```',
    '---/notas---',
  ].join('\n');
  const result = deduplicate_results(input);
  t.is(result.embeds_removed, 1);
  t.is(result.text.match(/\[tinha um embed de link aqui tirei\]/g)?.length, 1);
  t.false(result.text.includes('https://example.com'));
  t.true(result.text.includes('const permanece = true;'));
});

test('não engole uma nota após uma abertura de embed malformada', (t) => {
  const input = [
    '---notas---',
    '```embed',
    'titulo nota: Nota preservada',
    'conteudo:',
    '```embed',
    'url: "https://example.com"',
    '```',
    '---/notas---',
  ].join('\n');
  const result = deduplicate_results(input);
  t.is(result.embeds_removed, 1);
  t.true(result.text.includes('titulo nota: Nota preservada'));
  t.true(result.text.includes('conteudo:'));
});

test('resume videos com título e substitui videos sem título', (t) => {
  const input = [
    '---notas---',
    'titulo nota: Videos',
    'conteudo:',
    '```vid',
    'https://youtu.be/with-title',
    'Title: ELE ESTAVA CERTO O TEMPO TODO',
    'Author: ALTIERE (BR)',
    '```',
    '```vid',
    'https://youtu.be/without-title',
    '```',
    '---/notas---',
  ].join('\n');
  const result = deduplicate_results(input);
  t.is(result.videos_removed, 2);
  t.true(result.text.includes('[link do video, ELE ESTAVA CERTO O TEMPO TODO]'));
  t.true(result.text.includes('[tinha um link pra um video aqui]'));
  t.false(result.text.includes('https://youtu.be/'));
});

test('não aceita arquivo sem blocos', (t) => {
  t.throws(() => deduplicate_results('texto sem resultados'), { message: /Nenhum bloco/ });
});

test('falha fechado para bloco sem fechamento ou título', (t) => {
  t.throws(() => deduplicate_results('---notas---\ntitulo nota: A\nconteudo: x'), { message: /sem fechamento/ });
  t.throws(() => deduplicate_results('---notas---\nconteudo: x\n---/notas---'), { message: /titulo nota/ });
});

test('invocação pública informa o relatório e só escreve fora de dry-run', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'smart-connections-deduplicate-'));
  const file_path = path.join(directory, 'results.txt');
  const input = [note('A', 'primeiro'), note('A', 'duplicado')].join('\n\n');
  await writeFile(file_path, input, 'utf8');
  const cli_path = path.resolve('cli/smart-connections.mjs');
  try {
    const dry_run = await exec_file(process.execPath, ['--preserve-symlinks', cli_path, 'deduplicate', '--path', file_path, '--dry-run']);
    t.is(JSON.parse(dry_run.stdout).changed, true);
    t.is(await readFile(file_path, 'utf8'), input);
    const run = await exec_file(process.execPath, ['--preserve-symlinks', cli_path, 'deduplicate', '--path', file_path]);
    t.deepEqual(JSON.parse(run.stdout).removed, 1);
    t.false((await readFile(file_path, 'utf8')).includes('duplicado'));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
