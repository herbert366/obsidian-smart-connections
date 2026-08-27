/**
 * Ensure the legacy plural `protocolHandlers` collection exists on the
 * workspace.
 *
 * Older Obsidian runtimes expose the protocol handler map at
 * `workspace.protocolHandlers` (a Set exposing `has`), while newer runtimes
 * expose the same map at `workspace.protocolHandler?.handlers`. This bridge
 * guarantees the legacy plural property resolves to a compatible map so
 * historical pins keep working without editing the sibling dependency.
 *
 * @param {object} app - Obsidian app instance (may be missing or partial).
 * @returns {Set|object|null} The resolved handlers collection, or `null`
 *   when there is no workspace to attach to.
 */
export function ensure_protocol_handlers(app) {
  if (!app?.workspace) return null;
  const workspace = app.workspace;
  if (workspace.protocolHandlers?.has) return workspace.protocolHandlers;
  if (workspace.protocolHandler?.handlers?.has) {
    workspace.protocolHandlers = workspace.protocolHandler.handlers;
    return workspace.protocolHandlers;
  }
  workspace.protocolHandlers = new Set();
  return workspace.protocolHandlers;
}
