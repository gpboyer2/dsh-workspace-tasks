/**
 * Host half of the workflow-canvas bundle: internal canvas sync/stop routes
 * and the `canvas_workflow` tool.
 * The browser canvas owns editing; this half runs plans, retries, cancellation,
 * persistence, and state restoration. Optional services degrade per feature.
 */
import {
  readFileSync,
} from 'node:fs';
import {
  fileURLToPath,
} from 'node:url';
import {
  analyzeCanvasWarnings,
  applyCommentPatch,
  applyPatch,
  briefFor,
  clipSafeSlice,
  clipUpstreamOutput,
  downstreamLabels,
  extractJsonObjects,
  isPermissionFailure,
  isTransientFailure,
  loopMemberIds,
  normalizeBranches,
  normalizeCanvas,
  normalizeComments,
  normalizeMaxIterations,
  normalizeRefs,
  orderNodes,
  parseConditionDecision,
  parsePayload,
  parseStrictConditionJson,
  parseStrictJsonObject,
  reconcilePausedLeadState,
  upstreamOf,
  validateLoopEdges,
  withoutEntry,
} from './lib/graph.js';
import {
  buildRunSummarySnapshot,
  cleanupStaleCanvasFiles,
  pruneMapLRU,
  safeSessionFileBase,
  touchMapLRU,
  writeFileAtomic,
} from './lib/telemetry.js';
import {
  deliveryBySession,
} from './lib/state.js';
import {
  bindProfileContext,
  loadStore,
} from './lib/store.js';
import {
  abortSessionNode,
  abortSessionRun,
  executePlan,
  runPlan,
} from './lib/executor.js';
import {
  buildActiveCanvasContext,
  handleCanvasPreset,
  inspectPlan,
  sessionIdFromContext,
  syncPresetsCatalog,
} from './lib/context.js';
import {
  registerCanvasTools,
} from './lib/tools.js';
import {
  recoverPendingDeliveryForSession,
  finalizeDelivery,
  recoverDeliveries,
} from './lib/delivery.js';
import {
  registerCanvasRoutes,
} from './lib/routes.js';

/** Agent-facing guide, shipped as a skill so any agent can load it on demand. */
const SKILL_NAME = 'workflow-canvas';

const SKILL_DESCRIPTION = 'Workflow canvas (画布/工作流/预设/条件分支/回环/注释): inspect, switch presets, toggle, draw, edit, annotate, run or cancel a DSH subagent graph. Load before using canvas_inspect, canvas_preset, canvas_generate, canvas_patch or canvas_workflow.';

function skillPath() {
  try {
    return fileURLToPath(new URL('./skills/workflow-canvas/SKILL.md', import.meta.url));
  } catch (_e) {
    return undefined;
  }
}

function readSkillGuide() {
  try {
    const location = skillPath();
    if (!location) return fallbackGuide();
    const raw = readFileSync(location, 'utf8');
    const match = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(raw);
    return match ? raw.slice(match[0].length).trim() : raw.trim();
  } catch (_e) {
    return fallbackGuide();
  }
}

function fallbackGuide() {
  return '# Workflow canvas\n\nThe bundled guide could not be read from this installation.';
}

export function apply(ctx) {
  bindProfileContext(ctx);
  const storeLoaded = loadStore();
  // Terminal-Lead delivery: the workflow is engine-done at hand-off, but its answer is written
  // by the root conversation afterwards. Reconcile the real `turn/end` outcome when that root
  // Agent goes idle, and recover markers persisted before a Host restart.
  ctx.inject(['sessions'], (scope) => {
    try {
      // The profile context can become resolvable only after services mount; retry once.
      if (!storeLoaded) loadStore();
      if (typeof scope.on === 'function') {
        scope.effect(() => scope.on('agent/status', (payload) => {
          try {
            if (!payload || payload.status !== 'idle') return;
            const sid = payload.agent && payload.agent.id !== undefined ? String(payload.agent.id) : '';
            if (!sid) return;
            if (deliveryBySession.has(sid)) {
              Promise.resolve(finalizeDelivery(scope, sid, { fromIdle: true })).catch(() => {});
              return;
            }
            // HMR/restart can drop the in-memory marker while `.run.json` still says pending.
            Promise.resolve(recoverPendingDeliveryForSession(scope, sid)).catch(() => {});
          } catch (_e) { /* best-effort delivery reconciliation */ }
        }), 'workflow-canvas: delivery finalizer');
      }
      const attemptRecovery = (attempt) => {
        Promise.resolve(recoverDeliveries(scope, { force: attempt >= 4 }))
          .catch(() => {})
          .finally(() => {
            if (deliveryBySession.size && attempt < 4 && typeof setTimeout === 'function') {
              setTimeout(() => attemptRecovery(attempt + 1), 1000);
            }
          });
      };
      attemptRecovery(0);
    } catch (_e) {
      /* delivery reconciliation unavailable */
    }
  });
  ctx.inject(['systemPrompt'], (promptCtx) => {
    try {
      if (promptCtx.systemPrompt && typeof promptCtx.systemPrompt.context === 'function') {
        promptCtx.effect(() => promptCtx.systemPrompt.context({
          name: 'app:workflow-canvas-active',
          order: 950,
          text: (assembleCtx) => buildActiveCanvasContext(sessionIdFromContext(assembleCtx)),
        }), 'workflow-canvas: active context');
      }
    } catch (_e) {
      /* systemPrompt service unavailable */
    }
  });
  ctx.inject(['skills'], (scope) => {
      try {
        scope.effect(() => scope.skills.registerProvider(() => ({
          name: 'dsh-workspace-tasks',
          async list() {
            return {
              candidates: [{
                name: SKILL_NAME,
                description: SKILL_DESCRIPTION,
                invocation: { modelInvocable: true, userInvocable: true },
                provider: 'dsh-workspace-tasks',
                source: 'bundled',
                rank: 0,
                locator: 'dsh-workspace-tasks/skills/workflow-canvas/SKILL.md',
              }],
              complete: true,
            };
          },
          async get(candidate) {
            const { rank, locator, ...summary } = candidate;
            void rank;
            void locator;
            return { ...summary, content: readSkillGuide() };
          },
        })), 'workflow-canvas: skill');
      } catch (_e) {
        /* skill registry unavailable */
      }
    });
  try {
    ctx.inject(['connection'], (scope) => {
      try {
        registerCanvasRoutes(ctx, scope);
      } catch (_e) {
        /* connection routes unavailable */
      }
    });
    registerCanvasTools(ctx);
  } catch (_e) {
    /* never fail the plugin load because of the bridge */
  }
}

export {
  orderNodes,
  upstreamOf,
  downstreamLabels,
  parsePayload,
  clipUpstreamOutput,
  briefFor,
  normalizeBranches,
  normalizeRefs,
  normalizeComments,
  applyCommentPatch,
  normalizeMaxIterations,
  loopMemberIds,
  validateLoopEdges,
  extractJsonObjects,
  parseStrictJsonObject,
  parseStrictConditionJson,
  parseConditionDecision,
  clipSafeSlice,
  withoutEntry,
  analyzeCanvasWarnings,
  normalizeCanvas,
  applyPatch,
  reconcilePausedLeadState,
  inspectPlan,
  syncPresetsCatalog,
  handleCanvasPreset,
  sessionIdFromContext,
  buildActiveCanvasContext,
  isPermissionFailure,
  isTransientFailure,
  safeSessionFileBase,
  writeFileAtomic,
  pruneMapLRU,
  touchMapLRU,
  cleanupStaleCanvasFiles,
  buildRunSummarySnapshot,
  abortSessionRun,
  abortSessionNode,
  runPlan,
  executePlan,
};
