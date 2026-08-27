import test from 'ava';
import { ensure_protocol_handlers } from './ensure_protocol_handlers.js';

test('preserves an existing plural protocolHandlers collection', t => {
  const existing = new Set(['sc-op/callback']);
  const app = { workspace: { protocolHandlers: existing } };
  const result = ensure_protocol_handlers(app);
  t.is(result, existing);
  t.is(app.workspace.protocolHandlers, existing);
});

test('reuses the singular protocolHandler.handlers collection', t => {
  const handlers = new Set(['sc-op/callback']);
  const app = { workspace: { protocolHandler: { handlers } } };
  const result = ensure_protocol_handlers(app);
  t.is(result, handlers);
  t.is(app.workspace.protocolHandlers, handlers);
});

test('creates a new Set when no compatible collection exists', t => {
  const app = { workspace: {} };
  const result = ensure_protocol_handlers(app);
  t.true(result instanceof Set);
  t.is(app.workspace.protocolHandlers, result);
});

test('returns null and does not throw when workspace is missing', t => {
  t.is(ensure_protocol_handlers(null), null);
  t.is(ensure_protocol_handlers(undefined), null);
  t.is(ensure_protocol_handlers({}), null);
  t.is(ensure_protocol_handlers({ workspace: null }), null);
});

test('is safe when protocolHandlers exists without a has method', t => {
  const app = { workspace: { protocolHandlers: {} } };
  const result = ensure_protocol_handlers(app);
  t.true(result instanceof Set);
  t.is(app.workspace.protocolHandlers, result);
});
