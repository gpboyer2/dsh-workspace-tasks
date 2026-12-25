/** Internal canvas sync/stop HTTP routes on the DSH connection service. */
import {
  CANVAS_STOP_PATH,
  CANVAS_SYNC_PATH,
  createCanvasActions,
} from './actions.js';
import {
  isPlainObject,
  resolveService,
} from './utils.js';

/** Build a JSON Response with the given status and body. */
export function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** Parse a request body as a plain JSON object; malformed content yields null. */
export async function readJsonObject(request) {
  try {
    const body = await request.json();
    return isPlainObject(body) ? body : null;
  } catch (_e) {
    return null;
  }
}

/** Register the internal canvas sync/stop POST routes for this plugin's connection scope. */
export function registerCanvasRoutes(ctx, scope) {
  const services = { get: (name) => resolveService(scope, name) || resolveService(ctx, name) };
  const connection = resolveService(scope, 'connection') || resolveService(ctx, 'connection');
  if (!connection || !connection.fetch || typeof connection.fetch.register !== 'function') return;
  const actions = createCanvasActions(services);
  connection.fetch.register({
    path: CANVAS_SYNC_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      const body = await readJsonObject(request);
      if (!body || typeof body.sessionId !== 'string' || !body.sessionId) {
        return jsonResponse(400, { ok: false, text: 'invalid request' });
      }
      if (!isPlainObject(body.payload)) {
        return jsonResponse(400, { ok: false, text: 'invalid payload' });
      }
      const result = actions.sync(body.sessionId, body.payload);
      return jsonResponse(result.kind === 'success' ? 200 : 400, {
        ok: result.kind === 'success',
        text: result.text || '',
      });
    },
  });
  connection.fetch.register({
    path: CANVAS_STOP_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      const body = await readJsonObject(request);
      if (!body || typeof body.sessionId !== 'string' || !body.sessionId
        || (body.nodeId !== undefined && typeof body.nodeId !== 'string')) {
        return jsonResponse(400, { ok: false, text: 'invalid request' });
      }
      const result = actions.stop(body.sessionId, body.nodeId || '');
      return jsonResponse(result.kind === 'success' ? 200 : 400, {
        ok: result.kind === 'success',
        text: result.text || '',
        stopped: result.stopped === true,
      });
    },
  });
}
