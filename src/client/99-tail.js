    // === SECTION: module-tail — inject/apply registration and __test exports ===
    return {
      inject: ['slots', 'sessions', 'remote', 'remote.session', 'sidebarRight'],
      apply(ctx) {
        try {
        hostCtx = ctx;
        try { ensureStyles(); } catch (_e) { /* ignore */ }
        try { wfInitJobRunner(); } catch (_e) { /* ignore */ }
        workspaceFilesService = null;
        // Left sidebar "queued" panel: icon, live count badge, and its central panel.
        try {
          ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
            name: 'sidebar.panellist', id: WF_QUEUE_PANEL_ID, order: 12,
            label: () => pick('排队中', 'Queued'),
          }, WfQueueIcon));
          ctx.slots.inject('sidebar.panellist.trailing', () => ctx.slots.register({
            name: 'sidebar.panellist.trailing', id: WF_QUEUE_PANEL_ID,
          }, WfQueueCount));
          ctx.slots.inject('main', () => ctx.slots.register({
            name: 'main', key: WF_QUEUE_PANEL_ID,
          }, WfQueuePanel));
          ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
            name: 'sidebar.footer.action', id: WF_QUEUE_PANEL_ID, order: 30,
          }, WfQueueFooterAction));
        } catch (_e) { /* older host without these slots */ }
        ctx.inject(['sidebarRightTabs'], (scope) => {
          scope.effect(() => scope.sidebarRightTabs.register({
            id: TAB_ID,
            kind: KIND,
            // Keep the tab (and its canvas state) alive while the pane is closed.
            keepMounted: true,
            title: () => 'Workflow',
            guide: [{
              id: 'workflow-canvas',
              order: 100,
              title: () => 'Workflow canvas',
              description: () => pick('画一张子代理流程图', 'Sketch a subagent workflow'),
            }],
          }), 'workflow-canvas: tab type');

          scope.effect(() => scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
            name: 'sidebar.right.pane.tab',
            key: TAB_ID,
            // Key by sessionId so keepMounted reuse across session switches can never overwrite another session's storage.
          }, (props) => h(CanvasBoundary, null, h(WorkflowShell, { ...props, key: (props && props.sessionId) || '__global__' })))), 'workflow-canvas: tab body');
          scope.effect(() => scope.slots.inject('conversation.session.header.utilities', () => scope.slots.register({
            name: 'conversation.session.header.utilities',
            id: 'workflow-tasks-entry',
            order: 10,
          }, (props) => h(WfHeaderEntry, { sessionId: props && props.sessionId }))), 'workflow-tasks: session header entry');
        });
        } catch (error) {
          try { console.error('[workflow-canvas] apply failed', error); } catch (_e) { /* ignore */ }
        }
      },
      __test: { I18N, S, canvasActivityKey, WorkflowCanvas, WorkflowShell, WF_QUEUE_PANEL_ID, wfQueuedJobs, WfQueuePanel, WfQueueFooterAction, WfWaitTargetPicker, WfJobComposer, WfTaskModelPicker, wfNormalizeModelSelection, wfModelEntry, wfModelEfforts, wfModelGroupName, wfGetRemoteNamespace, wfAttachmentBadge, wfDragHasFiles, wfReadDshFileDrag, wfWorkspaceSessions, wfFindWorkspaceForSession, wfFindWorkspaceById, wfJobSessionLabel, wfJobSessionOwner, wfJobRelationLabel, wfJobsWithTombstones, wfJobIsReferenced, wfJobIsArchived, wfArchiveFilterMatches, wfArchiveCounts, wfJobPromptShort, wfJobStatusLabel, wfJobStatusClassName, wfJobStatusColor, wfJobAnchorSession, wfAnchorSessionTitle, wfJobRelationValue, wfLinkTargetValue, wfParseLinkTarget, wfFilterChoices, wfJobDependsOn, wfJobDependencyState, wfJobWaitTarget, wfJobQueueTarget, wfFlowAdjacency, wfFlowComponents, wfFlowLevelRows, wfFlowAlignRows, wfFlowNodeCompare, wfQueueFlowGraph, wfQueueFlowLayout, wfQueueFlowFor, wfQueueNodeView, wfRemoveJob, wfFindJob, wfPatchJob, wfReconcileJobsFromStorage, wfReconcileJobTombstonesFromStorage, wfReadJobTombstones, wfClearFinishedJobs, wfJobSessionUsableForInherit, wfMigrateLegacyAfterJobJobs, wfTrimJobs, wfJobTurnOutcome, wfJobPromptTurn, wfJobTurnEnd, wfRadioGroupPrefix, wfJobSeqNumber, wfSortJobsBySeq, wfSortJobsNewestFirst, wfCountBadgeText, wfIsComposingEvent, wfJobComposerDefaults, wfJobComposerInitialState, wfJobRelationInput, wfJobComposerInput, wfJobChainSeed, wfNormalizeJob, wfUpdateWaitingJob, wfStartWaitingJobNow, wfRefreshWorkspaceView, wfRevealTaskSession, wfWorkflowPanelIsOpen, wfCloseWorkflowPanel, wfAttachmentKind, wfNormalizeAttachmentMeta, wfAttachmentSummary, wfWorkspaceLabel, wfSessionLabel, wfIsUserFacingSession, wfConsumePanelIntent, wfSetPanelIntent, wfSubscribePanelIntent, wfRequestPanelIntent, loadLang, mapLocaleToCanvasLang, filterPresetEntries, isDockElementHidden, sanitizeSessionFileBaseUI, extractCanvasJsonFromText, findNearestInputSnap, topoOrder, wouldCycle, classifyCanvasNodes, nodeActivityStyle, soloLeadNodeIds, layoutGraph, builtinTemplates, deadEndNodeIds, nextEffectLevel, nextMaxParallel, dropdownAlign, zoomAroundPoint, scrubZoom, applyPanStep, normalizeDirection, loadDefaultDirection, saveDefaultDirection, loadPresets, savePresets, buildPlan, loadDoc, saveDoc, pruneSessionStorage, storageKey, socketCenterY, nodeHeight, conditionBranchesForUI, distanceToEdge, edgeCurve, compatibleTargetsForWire, conditionVerdictSummary, entryRunButtonState, stopButtonState, deriveLeadStatuses, loopProgressDisplay, formatDurationMs, buildRunSummaryView, formatRunSummaryMarkdown, outputSocketX, inputSocketPos, outputSocketPos, normalizeRefsUI, edgeKeyUI, COMMENT_COLORS, COMMENT_FONT_SIZES, normalizeCommentsUI, nodesInsideComment, boundsForNodes, refitCommentsAfterLayout, commentHeaderScale, resizeCommentBox, mergeCommentsForDoc, clampMenuPos, cloneSelection, nextSelectionOnNodeClick, DEFAULT_SHORTCUTS, normalizeShortcut, formatShortcutFromEvent, matchesShortcut, applyShortcutBinding, normalizeMaxIterationsUI, loopMemberIdsUI, loopGroupsForUI, pruneInvalidLoopEdges, canLinkAsLoop, analyzeLoopSelection, loopEdgeArc, orderModelGroups, modelProviderName },
    };
  },
});
