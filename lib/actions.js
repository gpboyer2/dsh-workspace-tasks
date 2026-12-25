/** Internal Host actions behind the client's sync/stop buttons (no slash commands). */
import {
  normalizeComments,
  parsePayload,
  reconcilePausedLeadState,
} from './graph.js';
import {
  MAX_STORED_SESSIONS,
  touchMapLRU,
} from './telemetry.js';
import {
  activeRunBySession,
  canvasBySession,
  deliveryBySession,
  runBySession,
} from './state.js';
import {
  emitRunStateFor,
  publishRunState,
  readRunStatePayload,
  saveStore,
} from './store.js';
import {
  abortSessionNode,
  abortSessionRun,
} from './executor.js';
import {
  syncPresetsCatalog,
} from './context.js';
import {
  recoverPendingDeliveryForSession,
} from './delivery.js';
import {
  errorText,
  isPlainObject,
  resolveService,
  toIdString,
  toTrimmedIdString,
} from './utils.js';

export const CANVAS_SYNC_PATH = '/api/workflow-canvas/sync';

export const CANVAS_STOP_PATH = '/api/workflow-canvas/stop';

/** Build the session actions once for a Context (or a test service resolver). */
export function createCanvasActions(scope) {
  return {
    sync(sessionId, rawInput) {
      try {
        const id = toIdString(sessionId);
        if (!id) return { kind: 'error', text: 'no session' };
        const prev = canvasBySession.get(id);
        // Preserve a pending delivery marker read from the published `.run.json`.
        let pendingDelivery = deliveryBySession.get(id) || null;
        if (!pendingDelivery) {
          try {
            const snapshot = readRunStatePayload(scope, id);
            if (snapshot && snapshot.delivery && snapshot.delivery.state === 'pending') {
              pendingDelivery = snapshot.delivery;
            }
          } catch (_e) {
            pendingDelivery = null;
          }
        }
        const next = isPlainObject(rawInput)
          ? rawInput
          : parsePayload(rawInput);
        if (next && isPlainObject(next.presets)) {
          syncPresetsCatalog(next.presets);
          delete next.presets;
        }
        if (next && next.comments !== undefined) {
          const normCm = normalizeComments(next.comments);
          if (normCm.length) next.comments = normCm;
          else delete next.comments;
        }
        touchMapLRU(canvasBySession, id, next, MAX_STORED_SESSIONS);
        const curRun = runBySession.get(id);
        const presetSwitched = Boolean(prev && prev.presetName && next && next.presetName && prev.presetName !== next.presetName);
        const sameActivePlan = Boolean(
          !presetSwitched
          && prev && prev.enabled === true && next && next.enabled === true && !next.error
          && prev.plan && next.plan && JSON.stringify(prev.plan) === JSON.stringify(next.plan),
        );
        let pausedPreserved = false;
        if (!activeRunBySession.has(id) && curRun && curRun.waitingLead) {
          if (sameActivePlan) {
            pausedPreserved = true;
          } else {
            const rec = reconcilePausedLeadState(
              curRun.effectivePlan || (prev && prev.plan),
              next,
              curRun,
              {
                prevPresetName: prev && prev.presetName,
                nextPresetName: next && next.presetName,
                prevRawTask: prev && prev.plan ? prev.plan.task : '',
              },
            );
            if (rec.preserved) {
              runBySession.set(id, rec.state);
              emitRunStateFor(scope, id, rec.state, 'need-lead', rec.state.waitingLead);
              pausedPreserved = true;
            }
          }
        }
        if (!activeRunBySession.has(id) && !pausedPreserved && !pendingDelivery) {
          runBySession.delete(id);
          publishRunState(scope, id, { status: 'idle', decisions: {}, pruned: [], blockedEdges: [], waitingLead: null });
        }
        saveStore();
        if (pendingDelivery) {
          Promise.resolve()
            .then(() => recoverPendingDeliveryForSession(scope, id))
            .catch(() => {});
        }
        return { kind: 'success', text: pausedPreserved ? 'canvas synced (paused lead preserved)' : 'canvas synced' };
      } catch (error) {
        return { kind: 'error', text: errorText(error) };
      }
    },
    stop(sessionId, nodeId) {
      try {
        const id = toIdString(sessionId);
        if (!id) return { kind: 'error', text: 'no session' };
        const targetNodeId = toTrimmedIdString(nodeId);
        if (targetNodeId) {
          const res = abortSessionNode(scope, id, targetNodeId);
          return {
            kind: 'success',
            text: res.stopped ? ('node stopped: ' + targetNodeId) : ('node not running: ' + targetNodeId),
            stopped: Boolean(res.stopped),
          };
        }
        const agents = resolveService(scope, 'agents');
        let agent = null;
        if (agents && typeof agents.get === 'function') {
          try { agent = agents.get(id) || null; } catch (_e) { agent = null; }
        }
        abortSessionRun(scope, id, agent);
        return { kind: 'success', text: 'workflow stopped' };
      } catch (error) {
        return { kind: 'error', text: errorText(error) };
      }
    },
  };
}
