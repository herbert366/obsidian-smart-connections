import test from 'ava';
import { add_relative_links, item_to_relative_link } from './relative_links.js';

test('formats source and block keys as vault relative links', (t) => {
  t.is(item_to_relative_link({ key: 'Mind/Nota.md' }), '[[Nota]]');
  t.is(item_to_relative_link({ key: 'Mind/Nota.md#Meu heading' }), '[[Nota#Meu heading]]');
  t.is(item_to_relative_link({ key: 'Mind/Nota.md#Heading#{1}' }), '[[Nota]]');
});

test('adds only new relative links', (t) => {
  const frontmatter = { relative: ['[[Existente]]'] };
  t.is(add_relative_links(frontmatter, ['[[Existente]]', '[[Nova]]']), 1);
  t.deepEqual(frontmatter.relative, ['[[Existente]]', '[[Nova]]']);
});
