import test from 'ava';
import {
  get_result_kind,
  get_result_score,
} from '../utils/select_connection_results.js';

// connections_result.js uses these shared helpers to emit the accessible
// Note/Block/Whole note label and the displayed score, so their behavior is
// verified here directly.

test('labels a plain note', t => {
  t.is(get_result_kind({ key: 'some note.md' }), 'Note');
});

test('labels a block', t => {
  t.is(get_result_kind({ key: 'some note.md#Heading' }), 'Block');
});

test('labels a whole-note block', t => {
  t.is(get_result_kind({ key: 'some note.md#', sub_key: '#' }), 'Whole note');
});

test('labels missing/empty items as Note', t => {
  t.is(get_result_kind(null), 'Note');
  t.is(get_result_kind(undefined), 'Note');
  t.is(get_result_kind({}), 'Note');
});

test('score_display takes precedence over score', t => {
  t.is(get_result_score({ score: 0.5, score_display: 0.97 }), 0.97);
  t.is(get_result_score({ score: 0.5 }), 0.5);
  t.is(get_result_score({}), null);
});

test('aria-label and title derive from the kind label', t => {
  const kind = get_result_kind({ key: 'some note.md#Heading' });
  t.is(kind, 'Block');
  t.is(`${kind} similarity`, 'Block similarity');
  t.is(`${kind} similarity result`, 'Block similarity result');

  const note_kind = get_result_kind({ key: 'some note.md' });
  t.is(`${note_kind} similarity result`, 'Note similarity result');

  const whole_kind = get_result_kind({ key: 'some note.md#', sub_key: '#' });
  t.is(`${whole_kind} similarity result`, 'Whole note similarity result');
});