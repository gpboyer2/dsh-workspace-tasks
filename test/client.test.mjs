import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { inactiveNodeSets } from '../lib/graph.js';
import { loadClientTestExports } from './helpers.mjs';

const client = loadClientTestExports();

test('wouldCycle blocks cycles and edges pointing into entry Lead', () => {
  const nodes = [{ id: 'lead' }, { id: 'a' }, { id: 'b' }, { id: 'c' }];
  const edges = [
    { from: 'lead', to: 'a' },
    { from: 'a', to: 'b' },
    { from: 'b', to: 'c' },
  ];
  assert.equal(client.wouldCycle(nodes, edges, 'c', 'a'), true);
  assert.equal(client.wouldCycle(nodes, edges, 'a', 'lead'), true);
  assert.equal(client.wouldCycle(nodes, edges, 'a', 'a'), true);
  assert.equal(client.wouldCycle(nodes, edges, 'a', 'c'), false);
});

test('soloLeadNodeIds skips blank-role solo chained Leads while keeping role-bearing or subagent-fed Leads active', () => {
  const nodes = [
    { id: 'lead', kind: 'lead', task: 't' },
    { id: 'a1', kind: 'agent', label: 'Agent 1' },
    { id: 'a2', kind: 'agent', label: 'Agent 2' },
    { id: 'l1', kind: 'lead', label: 'Lead 1' },
    { id: 'l2', kind: 'lead', label: 'Lead 2', role: '' },
  ];
  // Solo chain l1 -> l2 with empty role and no subagent into l2: l2 is inactive/skipped
  const soloEdges = [
    { from: 'lead', to: 'a1', type: 'prompt' },
    { from: 'a1', to: 'l1', type: 'prompt' },
    { from: 'l1', to: 'l2', type: 'prompt' },
  ];
  assert.deepEqual(Array.from(client.soloLeadNodeIds(nodes, soloEdges)), ['l2']);
  const builtSolo = client.buildPlan(nodes, soloEdges);
  assert.ok(!builtSolo.error);
  assert.ok(builtSolo.plan.skipped.includes('Lead 2'));
  assert.ok(!builtSolo.plan.nodes.some((n) => n.id === 'l2'));

  // Chained Lead with non-empty role (main-conversation stage) stays active
  const stageNodes = nodes.map((n) => (n.id === 'l2' ? { ...n, role: '确认发布' } : n));
  assert.equal(client.soloLeadNodeIds(stageNodes, soloEdges).size, 0);
  const builtStage = client.buildPlan(stageNodes, soloEdges);
  assert.ok(!builtStage.error);
  assert.ok(builtStage.plan.nodes.some((n) => n.id === 'l2'));

  // Mixed chain l1 -> l2 AND a2 -> l2: l2 has a subagent upstream so it is active even without role
  const mixedEdges = [
    { from: 'lead', to: 'a1', type: 'prompt' },
    { from: 'a1', to: 'l1', type: 'prompt' },
    { from: 'l1', to: 'a2', type: 'prompt' },
    { from: 'l1', to: 'l2', type: 'prompt' },
    { from: 'a2', to: 'l2', type: 'prompt' },
  ];
  assert.equal(client.soloLeadNodeIds(nodes, mixedEdges).size, 0);
  const builtMixed = client.buildPlan(nodes, mixedEdges);
  assert.ok(!builtMixed.error);
  assert.ok(builtMixed.plan.nodes.some((n) => n.id === 'l2'));
});

test('layoutGraph lays out DAG columns cleanly without overlapping nodes', () => {
  const nodes = [
    { id: 'lead', x: 0, y: 0 },
    { id: 'a', x: 0, y: 0 },
    { id: 'b', x: 0, y: 10 },
    { id: 'c', x: 0, y: 0 },
    { id: 'orphan', x: 0, y: 0 },
  ];
  const edges = [
    { from: 'lead', to: 'a' },
    { from: 'lead', to: 'b' },
    { from: 'a', to: 'c' },
    { from: 'b', to: 'c' },
  ];
  const laid = client.layoutGraph(nodes, edges);
  const byId = new Map(laid.map((n) => [n.id, n]));
  assert.ok(byId.get('lead').x < byId.get('a').x);
  assert.equal(byId.get('a').x, byId.get('b').x);
  assert.notEqual(byId.get('a').y, byId.get('b').y);
  assert.ok(byId.get('a').x < byId.get('c').x);
  assert.ok(byId.get('c').x < byId.get('orphan').x);
});

test('builtinTemplates returns valid acyclic templates and buildPlan accepts blank task', () => {
  for (const lang of ['zh', 'en']) {
    const templates = client.builtinTemplates(lang);
    assert.ok(templates.length >= 3);
    const swe = templates.find((t) => t.id === 'tpl-swe');
    assert.ok(swe, 'includes SWE delivery template in ' + lang);
    const types = new Set(swe.edges.map((e) => e.type));
    assert.ok(types.has('prompt') && types.has('structured') && types.has('session-ref'), 'SWE template showcases all 3 link types');
    const byId = new Map(swe.nodes.map((n) => [n.id, n]));
    assert.ok(byId.get('swe_scan').y > byId.get('swe_risk').y, 'scan sits on bottom channel for unobstructed session arc');
    assert.ok(byId.get('swe_impl').y > byId.get('swe_tests').y, 'impl sits on bottom channel for unobstructed session arc');
    for (const tpl of templates) {
      assert.ok(tpl.nodes.some((n) => n.id === 'lead'));
      assert.ok(client.topoOrder(tpl.nodes, tpl.edges), tpl.id + ' is acyclic');
      const built = client.buildPlan(tpl.nodes, tpl.edges);
      assert.ok(!built.error, tpl.id + ' builds cleanly even when task is blank: ' + built.error);
      assert.equal(client.deadEndNodeIds(tpl.nodes, tpl.edges).size, 0, tpl.id + ' has no dead-end warnings');
    }
    const ab = templates.find((t) => t.id === 'tpl-ab');
    assert.ok(ab && ab.nodes.some((n) => n.id === 'n_review' && n.kind === 'lead'), 'AB template ends with a terminal Lead');
  }
});

test('deadEndNodeIds warns on unlinked agents before/beside a Lead, but not on terminal agents after a Lead', () => {
  const withDeadEnd = client.deadEndNodeIds(
    [
      { id: 'lead', kind: 'lead' },
      { id: 'a', kind: 'agent' },
      { id: 'b', kind: 'agent' },
      { id: 'final', kind: 'lead' },
    ],
    [
      { from: 'lead', to: 'a' },
      { from: 'lead', to: 'b' },
      { from: 'a', to: 'final' },
    ],
  );
  assert.deepEqual(Array.from(withDeadEnd), ['b']);

  const leafAfterLead = client.deadEndNodeIds(
    [
      { id: 'lead', kind: 'lead' },
      { id: 'a', kind: 'agent' },
      { id: 'pick', kind: 'lead' },
      { id: 'exec', kind: 'agent' },
    ],
    [
      { from: 'lead', to: 'a' },
      { from: 'a', to: 'pick' },
      { from: 'pick', to: 'exec' },
    ],
  );
  assert.equal(leafAfterLead.size, 0, 'terminal agent strictly downstream of an intermediate Lead is not a dead-end');
});

test('no-outgoing warnings survive sequential cuts without disabling legal terminal agents', () => {
  const nodes = [
    { id: 'lead', kind: 'lead', task: 't' },
    { id: 'a', kind: 'agent' }, { id: 'b', kind: 'agent' },
    { id: 'review', kind: 'lead' },
  ];
  const roots = [{ from: 'lead', to: 'a' }, { from: 'lead', to: 'b' }];
  for (const first of ['a', 'b']) {
    const other = first === 'a' ? 'b' : 'a';
    const oneCut = client.classifyCanvasNodes(nodes, [...roots, { from: other, to: 'review' }]);
    assert.deepEqual([...oneCut.noOutgoing], [first]);
    assert.deepEqual([...oneCut.deadEnds], [first]);
    const bothCut = client.classifyCanvasNodes(nodes, roots);
    assert.deepEqual([...bothCut.noOutgoing].sort(), ['a', 'b']);
    assert.equal(bothCut.deadEnds.size, 0, 'terminal-agent execution remains compatible');
    assert.deepEqual([...client.buildPlan(nodes, roots).plan.nodes].map(n => n.id), ['a', 'b']);
    const last = client.classifyCanvasNodes(nodes, [{ from: 'lead', to: other }]);
    assert.deepEqual([...last.noOutgoing], [other]);
  }
});

test('inactive Leads block descendants but independent paths and role-bearing Lead stages remain valid', () => {
  const nodes = [
    { id: 'lead', kind: 'lead', task: 't' }, { id: 'solo', kind: 'lead' },
    { id: 'tail', kind: 'agent' }, { id: 'review', kind: 'lead' },
  ];
  const edges = [{ from: 'lead', to: 'solo' }, { from: 'solo', to: 'tail' }, { from: 'tail', to: 'review' }];
  const blocked = client.classifyCanvasNodes(nodes, edges);
  assert.deepEqual([...blocked.soloLeads], ['solo']);
  assert.deepEqual([...blocked.reachable], ['lead']);
  assert.ok(client.buildPlan(nodes, edges).error, 'never exports an orphan tail');
  const roleNodes = nodes.map(n => n.id === 'solo' ? { ...n, role: 'Confirm' } : n);
  assert.equal(client.buildPlan(roleNodes, edges).plan.nodes.length, 3);
  const alternate = [...edges, { from: 'lead', to: 'tail' }];
  const plan = client.buildPlan(nodes, alternate).plan;
  assert.deepEqual([...plan.nodes].map(n => n.id), ['tail', 'review']);
  assert.ok(!plan.edges.some(e => e.from === 'solo' || e.to === 'solo'));
  assert.ok(inactiveNodeSets(plan.nodes, plan.edges).reachable.has('review'));
});

test('inactive border stays dashed over selection, warning and historical run borders', () => {
  for (const state of [null, client.S.nodeSel, { border: '1px solid orange' }, { border: '1.5px solid blue' }, { border: '1px solid green' }]) {
    const style = client.nodeActivityStyle(state, true);
    assert.match(style.border, /\bdashed\b/);
    assert.equal(style.borderStyle, undefined, 'no shorthand/longhand conflicts on React updates');
    assert.equal(style.opacity, 0.65);
    if (state?.border) assert.equal(style.border, state.border.replace('solid', 'dashed'), 'state color/width preserved');
    assert.deepEqual({ ...client.nodeActivityStyle(state, false) }, { ...(state || {}) });
  }
});

test('rendered warning and inactive cards agree in zh/en, lr/tb, enabled and disabled canvases', () => {
  const descendants = (tree) => {
    if (Array.isArray(tree)) return tree.flatMap(descendants);
    if (tree && typeof tree === 'object') return [tree, ...descendants(tree.children)];
    return [];
  };
  const textOf = tree => Array.isArray(tree) ? tree.map(textOf).join('') : tree && typeof tree === 'object' ? textOf(tree.children) : typeof tree === 'string' ? tree : '';
  for (const lang of ['zh', 'en']) for (const direction of ['lr', 'tb']) for (const enabled of [false, true]) {
    const sid = 'render-validity';
    const nodes = [
      { id: 'lead', kind: 'lead', task: 't', x: 0, y: 0 },
      { id: 'solo', kind: 'lead', x: 300, y: 0 },
      { id: 'blocked', kind: 'agent', x: 600, y: 0 },
      { id: 'a', kind: 'agent', x: 300, y: 300 },
      { id: 'b', kind: 'agent', x: 300, y: 600 },
    ];
    const edges = [
      { from: 'lead', to: 'solo' }, { from: 'solo', to: 'blocked' },
      { from: 'lead', to: 'a' }, { from: 'lead', to: 'b' },
    ];
    const store = new Map([[client.storageKey(sid), JSON.stringify({ nodes, edges, direction, enabled })]]);
    store.set('dsh-workflow-canvas:v1:lang', lang);
    const c = loadClientTestExports(store);
    const tree = c.WorkflowCanvas({ sessionId: sid });
    const cards = new Map(descendants(tree).filter(el => el.props['data-node']).map(el => [el.props['data-node'], el]));
    assert.equal(cards.size, 5);
    for (const id of ['solo', 'blocked']) assert.match(cards.get(id).props.style.border, /\bdashed\b/);
    for (const id of ['a', 'b']) {
      assert.match(cards.get(id).props.style.border, /\bdashed\b/);
      assert.ok(textOf(cards.get(id)).includes(c.I18N[lang].stDeadEnd));
      const chip = descendants(cards.get(id)).find(el => el.props.title === c.I18N[lang].tipTerminal && el.props.style?.bottom);
      assert.ok(chip, 'terminal warning chip rendered');
      for (const key of ['border', 'background', 'color', 'borderRadius', 'fontSize', 'padding']) {
        assert.equal(chip.props.style[key], c.S.warnChip[key], 'original yellow warning style: ' + key);
      }
      assert.equal(chip.props.style.bottom, direction === 'tb' ? '28px' : '5px');
    }
  }
});

test('entry -> agent -> agent always renders the original yellow no-outgoing badge and dashed terminal border', () => {
  const all = tree => Array.isArray(tree) ? tree.flatMap(all) : tree && typeof tree === 'object' ? [tree, ...all(tree.children)] : [];
  const text = tree => Array.isArray(tree) ? tree.map(text).join('') : tree && typeof tree === 'object' ? text(tree.children) : typeof tree === 'string' ? tree : '';
  for (const lang of ['zh', 'en']) for (const direction of ['lr', 'tb']) for (const enabled of [false, true]) {
    for (const historical of [undefined, 'running', 'done', 'failed']) {
      const sid = 'no-outgoing-chain';
      const nodes = [
        { id: 'lead', kind: 'lead', task: 't', x: 0, y: 0 },
        { id: 'a', kind: 'agent', x: 300, y: 0 },
        { id: 'b', kind: 'agent', x: 600, y: 0 },
      ];
      const edges = [{ from: 'lead', to: 'a' }, { from: 'a', to: 'b' }];
      const store = new Map([
        [client.storageKey(sid), JSON.stringify({ nodes, edges, direction, enabled })],
        ['dsh-workflow-canvas:v1:lang', lang],
      ]);
      const c = loadClientTestExports(store, {
        selectedIds: ['b'], statusById: historical ? { b: historical } : {},
        runsById: historical ? { b: { childId: 'kid-b' } } : {},
      });
      const tree = c.WorkflowCanvas({ sessionId: sid });
      const cards = new Map(all(tree).filter(el => el.props['data-node']).map(el => [el.props['data-node'], el]));
      const b = cards.get('b');
      assert.match(b.props.style.border, /\bdashed\b/);
      assert.equal(b.props.style.opacity, undefined, 'legal terminal stays full brightness (opacity: 1), only dashed border + yellow badge');
      assert.ok(!text(cards.get('a')).includes(c.I18N[lang].stDeadEnd), 'a has an outgoing link');
      const badges = all(b).filter(el => el.props.style?.border === c.S.warnChip.border);
      assert.equal(badges.length, 1, 'exactly one original yellow warning, even with historical state');
      const badge = badges[0];
      const runtimeKey = enabled && historical ? { running: 'stRunning', done: 'stDone', failed: 'stFailed' }[historical] : null;
      assert.equal(text(badge), '⚠ ' + c.I18N[lang].stDeadEnd + (runtimeKey ? ' · ' + c.I18N[lang][runtimeKey] : '') + (historical ? ' ↗' : ''));
      if (runtimeKey) assert.ok(badge.props.title.includes(c.I18N[lang][runtimeKey]));
      assert.equal(badge.props.style.color, c.S.warnChip.color);
      assert.equal(badge.props.style.background, c.S.warnChip.background);
      assert.equal(badge.props.style.bottom, direction === 'tb' ? '28px' : '5px');
      if (historical) {
        assert.equal(badge.type, 'button');
        assert.equal(badge.props.style.outline, 'none');
        assert.equal(typeof badge.props.onClick, 'function', 'history remains accessible');
      }
      assert.deepEqual([...c.buildPlan(nodes, edges).plan.nodes].map(n => n.id), ['a', 'b'], 'execution compatibility preserved');
    }
  }
});

test('terminal and skipped no-outgoing nodes use identical yellow badges, not two status styles', () => {
  const all = tree => Array.isArray(tree) ? tree.flatMap(all) : tree && typeof tree === 'object' ? [tree, ...all(tree.children)] : [];
  const sid = 'no-outgoing-two-styles';
  const nodes = [
    { id: 'lead', kind: 'lead', task: 't' },
    { id: 'review', kind: 'lead', role: 'Confirm' },
    { id: 'terminal', kind: 'agent' }, { id: 'dangling', kind: 'agent' },
  ].map((n, i) => ({ ...n, x: i * 300, y: 0 }));
  const edges = [{ from: 'lead', to: 'review' }, { from: 'review', to: 'terminal' }, { from: 'lead', to: 'dangling' }];
  const c = loadClientTestExports(new Map([[client.storageKey(sid), JSON.stringify({ nodes, edges, enabled: true })]]));
  const activity = c.classifyCanvasNodes(nodes, edges);
  assert.deepEqual([...activity.deadEnds], ['dangling']);
  const cards = new Map(all(c.WorkflowCanvas({ sessionId: sid })).filter(el => el.props['data-node']).map(el => [el.props['data-node'], el]));
  const styles = ['terminal', 'dangling'].map(id => {
    assert.match(cards.get(id).props.style.border, /\bdashed\b/);
    return all(cards.get(id)).find(el => el.props.style?.border === c.S.warnChip.border).props.style;
  });
  assert.equal(cards.get('terminal').props.style.opacity, undefined, 'executable terminal stays full brightness');
  assert.equal(cards.get('dangling').props.style.opacity, 0.65, 'truly skipped dead-end is dimmed');
  assert.deepEqual({ ...styles[0] }, { ...styles[1] });
});

test('buildPlan rejects raw forward cycles before inactive-node filtering', () => {
  const nodes = [{ id: 'lead', kind: 'lead', task: 't' }, { id: 'a' }, { id: 'b' }, { id: 'safe', kind: 'lead', role: 'Confirm' }];
  const edges = [{ from: 'lead', to: 'a' }, { from: 'a', to: 'b' }, { from: 'b', to: 'a' }, { from: 'lead', to: 'safe' }];
  const built = client.buildPlan(nodes, edges);
  assert.match(built.error, /前向环/);
  assert.equal(built.plan, undefined);
});

test('buildPlan reports loops broken only by inactive Lead barriers, never silently drops them', () => {
  const nodes = [{ id: 'lead', kind: 'lead', task: 't' }, { id: 'a', kind: 'agent' }, { id: 'stage', kind: 'lead' }, { id: 'solo', kind: 'lead' }, { id: 'c', kind: 'condition' }];
  const edges = [{ from: 'lead', to: 'a' }, { from: 'a', to: 'stage' }, { from: 'stage', to: 'solo' }, { from: 'solo', to: 'c' }, { from: 'lead', to: 'c' }, { from: 'c', to: 'a', loop: true, branch: 'false' }];
  assert.match(client.buildPlan(nodes, edges).error, /回环.*无效节点/);
  const fixed = nodes.map(n => n.id === 'solo' ? { ...n, role: 'Review' } : n);
  assert.equal(client.buildPlan(fixed, edges).plan.edges.filter(e => e.loop).length, 1);
});

test('classification cache ignores geometry but invalidates roles, kinds, endpoints and loops', () => {
  const nodes = [{ id: 'lead', kind: 'lead' }, { id: 'a', kind: 'agent' }];
  const edges = [{ from: 'lead', to: 'a' }];
  const key = client.canvasActivityKey(nodes, edges);
  assert.equal(client.canvasActivityKey(nodes.map(n => ({ ...n, x: 4, y: 7, label: 'Renamed', task: 'Changed' })), edges), key);
  assert.notEqual(client.canvasActivityKey(nodes.map(n => ({ ...n, role: 'Review' })), edges), key);
  assert.notEqual(client.canvasActivityKey(nodes.map(n => ({ ...n, kind: 'lead' })), edges), key);
  assert.notEqual(client.canvasActivityKey(nodes, [{ from: 'a', to: 'lead' }]), key);
  assert.notEqual(client.canvasActivityKey(nodes, [{ ...edges[0], loop: true }]), key);
});

test('Lead ancestry bitsets support many Leads, preserve terminals and prune long chains', () => {
  const leads = Array.from({ length: 80 }, (_, i) => ({ id: 'l' + i, kind: 'lead', role: 'Review' }));
  const chain = Array.from({ length: 8000 }, (_, i) => ({ id: 'a' + i, kind: 'agent' }));
  const nodes = [{ id: 'lead', kind: 'lead' }, ...leads, { id: 'terminal', kind: 'agent' }, { id: 'beforeLast', kind: 'agent' }, ...chain];
  const edges = [{ from: 'lead', to: 'l0' }, ...leads.slice(1).map((n, i) => ({ from: 'l' + i, to: n.id })), { from: 'l79', to: 'terminal' }, { from: 'l78', to: 'beforeLast' }, { from: 'lead', to: 'a0' }, ...chain.slice(1).map((n, i) => ({ from: 'a' + i, to: n.id }))];
  for (const classify of [client.classifyCanvasNodes, inactiveNodeSets]) {
    const result = classify(nodes, edges);
    assert.equal(result.deadEnds.size, chain.length + 1);
    assert.ok(result.deadEnds.has('beforeLast'), 'missing even one Lead bit above bit 64 prevents terminal exemption');
    assert.ok(!result.deadEnds.has('terminal'), 'all 80 Leads are terminal ancestors');
    assert.ok(result.deadEnds.has('a0') && result.deadEnds.has('a7999'));
  }
});

test('optimized Lead ancestry matches independent full ancestor walks on seeded DAGs', () => {
  let seed = 91;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let sample = 0; sample < 200; sample++) {
    const nodes = [{ id: 'lead', kind: 'lead' }, ...Array.from({ length: 12 }, (_, i) => ({ id: 'n' + i, kind: rnd() < 0.4 ? 'lead' : 'agent', role: rnd() < 0.5 ? 'Review' : '' }))];
    const edges = nodes.flatMap((n, i) => nodes.slice(i + 1).filter(() => rnd() < 0.22).map(to => ({ from: n.id, to: to.id })));
    const result = inactiveNodeSets(nodes, edges);
    const activeLeads = nodes.filter(n => n.id !== 'lead' && n.kind === 'lead' && result.reachable.has(n.id));
    const expected = new Set();
    let changed;
    do {
      changed = false;
      for (const n of nodes) {
        if (n.kind === 'lead' || !result.reachable.has(n.id) || expected.has(n.id)) continue;
        if (edges.some(e => e.from === n.id && result.reachable.has(e.to) && !expected.has(e.to))) continue;
        const ancestors = new Set(), stack = [n.id];
        while (stack.length) {
          const id = stack.pop();
          for (const e of edges) if (e.to === id && result.reachable.has(e.from) && !ancestors.has(e.from)) {
            ancestors.add(e.from); stack.push(e.from);
          }
        }
        if (activeLeads.some(l => !ancestors.has(l.id))) { expected.add(n.id); changed = true; }
      }
    } while (changed);
    assert.deepEqual([...result.deadEnds].sort(), [...expected].sort(), 'sample ' + sample);
    assert.deepEqual([...client.classifyCanvasNodes(nodes, edges).deadEnds].sort(), [...expected].sort());
  }
});

test('yellow warnings retain pruned runtime state and never claim a skipped node will execute', () => {
  const all = tree => Array.isArray(tree) ? tree.flatMap(all) : tree && typeof tree === 'object' ? [tree, ...all(tree.children)] : [];
  const text = tree => Array.isArray(tree) ? tree.map(text).join('') : tree && typeof tree === 'object' ? text(tree.children) : typeof tree === 'string' ? tree : '';
  for (const lang of ['zh', 'en']) for (const direction of ['lr', 'tb']) {
    const sid = 'pruned-warning';
    const doc = { enabled: true, direction, nodes: [{ id: 'lead', kind: 'lead', task: 't', x: 0, y: 0 }, { id: 'b', kind: 'agent', x: 300, y: 0 }], edges: [{ from: 'lead', to: 'b' }] };
    const c = loadClientTestExports(new Map([[client.storageKey(sid), JSON.stringify(doc)], ['dsh-workflow-canvas:v1:lang', lang]]), { statusById: { b: 'done' }, runState: { status: 'done', pruned: ['b'] }, runsById: { b: { childId: 'old' } } });
    const card = all(c.WorkflowCanvas({ sessionId: sid })).find(el => el.props['data-node'] === 'b');
    const badge = all(card).find(el => el.props.style?.border === c.S.warnChip.border);
    assert.ok(text(badge).includes(c.I18N[lang].stPruned));
    assert.ok(!text(badge).includes(c.I18N[lang].stDone));
    assert.ok(badge.props.title.includes(c.I18N[lang].tipPruned));
    assert.ok(!badge.props.title.includes(c.I18N[lang].tipTerminal));
    assert.equal(card.props.style.opacity, 0.65, 'pruned node is dimmed');
    assert.equal(badge.props.style.maxWidth, direction === 'tb' ? 'calc(100% - 20px)' : 'calc(100% - 72px)', 'reserve socket-label room in lr and use full width in tb');
    assert.equal(badge.type, 'button', 'old history stays accessible without implying this run executed');
    assert.ok(text(badge).endsWith(' ↗'), 'clickable yellow history badge shows open-chat arrow');
  }
});

test('buildPlan rejects overlapping/non-condition loops, dead loop islands peel cleanly, and null/duplicate nodes never crash', () => {
  // 1) Non-condition loop source rejected in buildPlan
  const nonCond = client.buildPlan(
    [{ id: 'lead', kind: 'lead', task: 't' }, { id: 'a', kind: 'agent' }, { id: 'b', kind: 'agent' }],
    [{ from: 'lead', to: 'a' }, { from: 'a', to: 'b' }, { from: 'b', to: 'a', loop: true }],
  );
  assert.match(nonCond.error, /条件判断节点/);

  // 2) Overlapping loops rejected in buildPlan
  const overlap = client.buildPlan(
    [
      { id: 'lead', kind: 'lead', task: 't' },
      { id: 'a', kind: 'agent' },
      { id: 'b', kind: 'agent' },
      { id: 'c1', kind: 'condition' },
      { id: 'c2', kind: 'condition' },
      { id: 'end', kind: 'lead', role: 'Done' },
    ],
    [
      { from: 'lead', to: 'a' }, { from: 'a', to: 'b' }, { from: 'b', to: 'c1' },
      { from: 'c1', to: 'c2', branch: 'true' }, { from: 'c2', to: 'end', branch: 'true' },
      { from: 'c1', to: 'a', branch: 'false', loop: true },
      { from: 'c2', to: 'b', branch: 'false', loop: true },
    ],
  );
  assert.match(overlap.error, /交叉或重叠/);

  // 3) Loop-only dead island beside an active Lead is caught by both noOutgoing and deadEnds (client & backend)
  const islandNodes = [
    { id: 'lead', kind: 'lead', task: 't' },
    { id: 'review', kind: 'lead', role: 'Confirm' },
    { id: 'w', kind: 'agent' },
    { id: 'g', kind: 'condition' },
  ];
  const islandEdges = [
    { from: 'lead', to: 'review' },
    { from: 'lead', to: 'w' },
    { from: 'w', to: 'g' },
    { from: 'g', to: 'w', branch: 'false', loop: true },
  ];
  for (const fn of [client.classifyCanvasNodes, inactiveNodeSets]) {
    const cls = fn(islandNodes, islandEdges);
    assert.deepEqual([...cls.noOutgoing], ['g'], 'condition with only a loop back-edge has no forward exit');
    assert.deepEqual([...cls.deadEnds].sort(), ['g', 'w'], 'dead loop island beside active Lead peels cleanly');
  }
  const builtIsland = client.buildPlan(islandNodes, islandEdges);
  assert.ok(!builtIsland.error);
  assert.deepEqual([...builtIsland.plan.nodes].map((n) => n.id), ['review']);

  // 4) Null elements & duplicate Lead IDs never crash or corrupt allLeadBits
  const dirtyNodes = [
    null,
    { id: 'lead', kind: 'lead' },
    { id: 'l1', kind: 'lead', role: 'R' },
    { id: 'l1', kind: 'lead', role: 'R' },
    { id: 'term', kind: 'agent' },
  ];
  const dirtyEdges = [null, { from: 'lead', to: 'l1' }, { from: 'l1', to: 'term' }];
  for (const fn of [client.classifyCanvasNodes, inactiveNodeSets]) {
    const cls = fn(dirtyNodes, dirtyEdges);
    assert.equal(cls.deadEnds.size, 0, 'duplicate Lead ID must not corrupt allLeadBits and misclassify terminal');
    assert.deepEqual([...cls.noOutgoing], ['term']);
  }

  // 5) nodeActivityStyle supports dashed-without-dimming and handles missing border safely
  const brightDashed = client.nodeActivityStyle({ boxShadow: '0 0 4px gold' }, true, false);
  assert.match(brightDashed.border, /\bdashed\b/);
  assert.equal(brightDashed.opacity, undefined);
});

test('findNearestInputSnap magnetically captures nearby input sockets in lr/tb and ignores self or entry Lead', () => {
  const nodes = [
    { id: 'lead', kind: 'lead', x: 0, y: 0 },
    { id: 'a', kind: 'agent', x: 300, y: 100 },
    { id: 'b', kind: 'agent', x: 600, y: 100 },
  ];
  // Horizontal (lr): input socket of `b` is at (600, 100 + socketCenterY(0))
  const inB = client.inputSocketPos(nodes[2], 'lr');
  const hitLR = client.findNearestInputSnap({ x: inB.x - 16, y: inB.y + 12 }, nodes, 'a', 'lr', 1);
  assert.ok(hitLR && hitLR.nodeId === 'b' && hitLR.x === inB.x && hitLR.y === inB.y);

  // Outside 23px radius at 100% zoom -> returns null so blank-space drag stays crisp
  assert.equal(client.findNearestInputSnap({ x: inB.x - 30, y: inB.y }, nodes, 'a', 'lr', 1), null);

  // Never snaps to entry Lead or to source node itself
  const inA = client.inputSocketPos(nodes[1], 'lr');
  assert.equal(client.findNearestInputSnap({ x: inA.x, y: inA.y }, nodes, 'a', 'lr', 1), null);
  const inLead = client.inputSocketPos(nodes[0], 'lr');
  assert.equal(client.findNearestInputSnap({ x: inLead.x, y: inLead.y }, nodes, 'a', 'lr', 1), null);

  // Vertical (tb) + zoomed out (0.5x expands snap radius gently up to 36px)
  const inBTB = client.inputSocketPos(nodes[2], 'tb');
  const hitZoomedOut = client.findNearestInputSnap({ x: inBTB.x + 32, y: inBTB.y }, nodes, 'a', 'tb', 0.5);
  assert.ok(hitZoomedOut && hitZoomedOut.nodeId === 'b' && hitZoomedOut.x === inBTB.x && hitZoomedOut.y === inBTB.y);
  assert.equal(client.findNearestInputSnap({ x: inBTB.x + 42, y: inBTB.y }, nodes, 'a', 'tb', 0.5), null);
});

test('nextEffectLevel cycles minimal -> standard -> vivid -> minimal', () => {
  assert.equal(client.nextEffectLevel('minimal'), 'standard');
  assert.equal(client.nextEffectLevel('standard'), 'vivid');
  assert.equal(client.nextEffectLevel('vivid'), 'minimal');
});

test('nextMaxParallel cycles 1 -> 2 -> 4 -> 6 -> 8 -> 1 and buildPlan carries maxParallel', () => {
  assert.equal(client.nextMaxParallel(1), 2);
  assert.equal(client.nextMaxParallel(2), 4);
  assert.equal(client.nextMaxParallel(4), 6);
  assert.equal(client.nextMaxParallel(6), 8);
  assert.equal(client.nextMaxParallel(8), 1);
  const built = client.buildPlan(
    [{ id: 'lead', kind: 'lead', task: 't' }, { id: 'a', kind: 'agent', label: 'A' }],
    [{ from: 'lead', to: 'a', type: 'prompt' }],
    { maxParallel: 6 },
  );
  assert.equal(built.plan.maxParallel, 6);
});

test('zoomAroundPoint keeps the content point under cursor pinned across rapid ticks', () => {
  const start = { k: 0.75, x: -1200, y: -1100 };
  const mx = 340;
  const my = 220;
  const worldXBefore = (mx - start.x) / start.k;
  const worldYBefore = (my - start.y) / start.k;

  // deltaY === 0 must be a no-op (must not zoom out)
  assert.equal(client.zoomAroundPoint(start, mx, my, 0, 0), start);

  // Simulate 5 rapid consecutive ticks before a React paint
  let cur = start;
  for (let i = 0; i < 5; i += 1) {
    cur = client.zoomAroundPoint(cur, mx, my, -100, 0);
  }
  assert.ok(cur.k > start.k);
  const screenXAfter = cur.x + worldXBefore * cur.k;
  const screenYAfter = cur.y + worldYBefore * cur.k;
  assert.ok(Math.abs(screenXAfter - mx) < 1e-6, 'x stays locked under cursor');
  assert.ok(Math.abs(screenYAfter - my) < 1e-6, 'y stays locked under cursor');

  // Trackpad tiny delta zooms gently rather than jumping 12%
  const gentle = client.zoomAroundPoint(start, mx, my, -6, 0);
  assert.ok(gentle.k > start.k && gentle.k < start.k * 1.02);
});

test('scrubZoom scales smoothly right/left around viewport center and stays clamped', () => {
  const start = { k: 1, x: -1600, y: -1500 };
  const cx = 400;
  const cy = 300;
  const worldX = (cx - start.x) / start.k;
  const worldY = (cy - start.y) / start.k;

  const zoomedIn = client.scrubZoom(start, cx, cy, 140);
  const zoomedOut = client.scrubZoom(start, cx, cy, -140);
  assert.ok(zoomedIn.k > 1.9 && zoomedIn.k < 2.1);
  assert.ok(zoomedOut.k > 0.45 && zoomedOut.k < 0.55);
  assert.ok(Math.abs(zoomedIn.x + worldX * zoomedIn.k - cx) < 1e-6);
  assert.ok(Math.abs(zoomedIn.y + worldY * zoomedIn.k - cy) < 1e-6);
  assert.equal(client.scrubZoom(start, cx, cy, 2000).k, 3);
  assert.equal(client.scrubZoom(start, cx, cy, -2000).k, 0.2);
});

test('vivid edge glow does not use an objectBoundingBox SVG filter (which clips horizontal edges to 0px)', () => {
  const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /url\(#dsh-wc-glow\)/, 'edges must not depend on an objectBoundingBox SVG filter');
  const swe = client.builtinTemplates('zh').find((t) => t.id === 'tpl-swe');
  const byId = new Map(swe.nodes.map((n) => [n.id, n]));
  const blue = swe.edges.find((e) => e.type === 'structured');
  assert.ok(blue, 'SWE template has a structured blue edge');
  const curve = client.edgeCurve(byId.get(blue.from), byId.get(blue.to), blue);
  assert.equal(curve.y1, byId.get(blue.from).y + 2000 + client.socketCenterY(1), 'structured exits Row 1');
  assert.equal(curve.y2, byId.get(blue.to).y + 2000 + client.socketCenterY(0), 'unified left input enters Row 0');
});

test('condition template, switch/case branches, edgeCurve geometry, and buildPlan preserve kind and branches', () => {
  const condTpl = client.builtinTemplates('zh').find((t) => t.id === 'tpl-cond');
  assert.ok(condTpl, 'includes conditional branching starter template');
  const condNode = condTpl.nodes.find((n) => n.kind === 'condition');
  assert.ok(condNode, 'conditional template contains a condition node');
  const trueEdge = condTpl.edges.find((e) => e.from === condNode.id && e.branch === 'true');
  const falseEdge = condTpl.edges.find((e) => e.from === condNode.id && e.branch === 'false');
  assert.ok(trueEdge && falseEdge, 'condition node has both true and false branch edges');

  const from = { x: 100, y: 100 };
  const to = { x: 400, y: 100 };
  const cTrue = client.edgeCurve(from, to, { type: 'prompt', branch: 'true' });
  const cFalse = client.edgeCurve(from, to, { type: 'prompt', branch: 'false' });
  const cSession = client.edgeCurve(from, to, { type: 'session-ref' });
  assert.equal(cTrue.y1, from.y + 2000 + 176 + 10, 'true branch exits Row 0 center (COND_ROW_H=20)');
  assert.equal(cFalse.y1, from.y + 2000 + 176 + 20 + 10, 'false branch exits Row 1 center (COND_ROW_H=20)');
  assert.equal(cTrue.y2, to.y + 2000 + client.socketCenterY(0), 'true branch enters unified input Row 0');
  assert.equal(cFalse.y2, to.y + 2000 + client.socketCenterY(0), 'false branch enters unified input Row 0');
  assert.equal(cSession.y1, from.y + 2000 + client.socketCenterY(2), 'session exits Row 2');
  assert.equal(cSession.y2, to.y + 2000 + client.socketCenterY(0), 'session enters unified input Row 0');

  const switchNode = {
    id: 'sw',
    kind: 'condition',
    label: '多路分流',
    multiMatch: true,
    x: 100,
    y: 100,
    branches: [
      { id: 'c1', label: '前端' },
      { id: 'c2', label: '后端' },
      { id: 'c3', label: '单测' },
      { id: 'c4', label: '文档' },
      { id: 'c5', label: '性能' },
      { id: 'c6', label: '安全' },
    ],
  };
  assert.equal(client.nodeHeight(switchNode), 176 + 6 * 20 + 24, '6-branch switch/case node scales smoothly past 5');
  const cRedo = client.edgeCurve(switchNode, to, { type: 'prompt', branch: 'c3' });
  assert.equal(cRedo.y1, switchNode.y + 2000 + 176 + 2 * 20 + 10, '3rd branch exits Row 2 center');

  const built = client.buildPlan(
    [
      { id: 'lead', kind: 'lead', task: 'switch test' },
      switchNode,
      { id: 'n1', kind: 'agent', label: 'A' },
    ],
    [
      { from: 'lead', to: 'sw', type: 'prompt' },
      { from: 'sw', to: 'n1', type: 'prompt', branch: 'c2' },
    ],
  );
  assert.ok(!built.error);
  const planSw = built.plan.nodes.find((n) => n.id === 'sw');
  assert.equal(planSw.kind, 'condition');
  assert.equal(planSw.branches.length, 6);
  assert.equal(planSw.multiMatch, true);
  assert.equal(built.plan.edges.find((e) => e.from === 'sw').branch, 'c2');
});

test('dropdownAlign flips to left-anchored when trigger wraps to the left edge of the pane', () => {
  const pane = { left: 100, right: 420 };
  // Trigger wrapped to left edge of row 2 (only 42px from pane left -> right-align would clip)
  assert.equal(client.dropdownAlign({ left: 110, right: 142 }, pane, 204), 'left');
  // Trigger sitting near right edge (310px from pane left -> right-align fits cleanly)
  assert.equal(client.dropdownAlign({ left: 378, right: 410 }, pane, 204), 'right');
});

test('compatibleTargetsForWire allows Lead -> Lead stage chains as well as Subagent/Condition targets', () => {
  const fromLead = client.compatibleTargetsForWire({ id: 'lead', kind: 'lead' }, 'prompt');
  assert.deepEqual({ ...fromLead }, { agent: true, lead: true, condition: true, leadBlockedReason: '' });

  const fromAgent = client.compatibleTargetsForWire({ id: 'n1', kind: 'agent' }, 'structured');
  assert.deepEqual({ ...fromAgent }, { agent: true, lead: true, condition: true, leadBlockedReason: '' });

  const fromCond = client.compatibleTargetsForWire({ id: 'c1', kind: 'condition' }, 'prompt');
  assert.deepEqual({ ...fromCond }, { agent: true, lead: true, condition: true, leadBlockedReason: '' });
});

test('conditionVerdictSummary formats matched, unmatched, and failed verdicts in zh/en', () => {
  assert.equal(client.conditionVerdictSummary(null, 'zh'), null);
  assert.deepEqual(
    { ...client.conditionVerdictSummary({ branches: ['c1', 'c2'], branchLabels: ['前端', '单测'], reason: '需同步改' }, 'zh') },
    { tone: 'ok', text: '→ 前端 · 单测' },
  );
  assert.deepEqual(
    { ...client.conditionVerdictSummary({ branches: [], branchLabels: [], fallbackLead: '终审' }, 'zh') },
    { tone: 'warn', text: '⚠ 未命中 → 终审' },
  );
  assert.deepEqual(
    { ...client.conditionVerdictSummary({ branches: [], branchLabels: [], failed: true, fallbackLead: 'Final Lead' }, 'en') },
    { tone: 'failed', text: '⚠ Judge failed → Final Lead' },
  );
});

test('entryRunButtonState covers ready, disabled (off/empty), running, and waitingLead states', () => {
  const off = client.entryRunButtonState({ enabled: false, task: 'do x', sessionRunning: false, waitingLead: null, triggering: false, lang: 'zh' });
  assert.equal(off.state, 'disabled');
  assert.equal(off.disabled, true);
  assert.ok(off.title.includes('ON'));

  // Disabled canvas must stay muted even while an unrelated main chat turn is running
  const offWhileChatRuns = client.entryRunButtonState({ enabled: false, task: 'do x', sessionRunning: true, waitingLead: null, triggering: false, lang: 'zh' });
  assert.equal(offWhileChatRuns.state, 'disabled');
  assert.equal(offWhileChatRuns.disabled, true);
  const stopWhileDisabled = client.stopButtonState({ enabled: false, sessionRunning: true, runningNodesCount: 0, waitingLead: null, triggering: false, stopping: false, lang: 'zh' });
  assert.equal(stopWhileDisabled.active, false);
  assert.equal(stopWhileDisabled.disabled, true);
  assert.equal(stopWhileDisabled.mode, 'idle');

  const empty = client.entryRunButtonState({ enabled: true, task: '   ', sessionRunning: false, waitingLead: null, triggering: false, lang: 'en' });
  assert.equal(empty.state, 'disabled');
  assert.equal(empty.disabled, true);
  assert.ok(empty.title.includes('task'));

  const ready = client.entryRunButtonState({ enabled: true, task: 'review code', sessionRunning: false, waitingLead: null, triggering: false, lang: 'zh' });
  assert.equal(ready.state, 'ready');
  assert.equal(ready.disabled, false);
  assert.ok(ready.title.includes('retryFailed') && ready.title.includes('reset'));

  const running = client.entryRunButtonState({ enabled: true, task: 'review code', sessionRunning: true, waitingLead: null, triggering: false, lang: 'zh' });
  assert.equal(running.state, 'running');
  assert.equal(running.disabled, true);

  const waiting = client.entryRunButtonState({ enabled: true, task: 'review code', sessionRunning: false, waitingLead: { id: 'l2', label: '中审' }, triggering: false, lang: 'zh' });
  assert.equal(waiting.state, 'waiting');
  assert.equal(waiting.disabled, true);
  assert.ok(waiting.title.includes('中审'));
});

test('popup surfaces do not hardcode dark hex fallbacks and explicitly inherit theme foreground color', () => {
  const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /#2a2b2f/i, 'C.elevated must not hardcode a dark hex fallback that breaks light themes');
  assert.match(src, /elevated:\s*'var\(--dsw-alias-bg-elevated,\s*var\(--dsw-alias-bg-popover,/, 'C.elevated chains through host surface tokens');
  assert.match(src, /menu:\s*\{[^}]*background:\s*C\.elevated,\s*color:\s*C\.text/s, 'dropdown menu sets explicit foreground color');
  assert.match(src, /menuRow:\s*\{[^}]*color:\s*C\.text/s, 'dropdown menu rows set explicit foreground color');
});

test('vertical (tb) layout stacks layers top-to-bottom and connects bottom-to-top curves', () => {
  const nodes = [
    { id: 'lead', kind: 'lead', x: 0, y: 0 },
    { id: 'a', kind: 'agent', x: 0, y: 0 },
    { id: 'b', kind: 'agent', x: 100, y: 0 },
    { id: 'c', kind: 'condition', x: 0, y: 0 },
  ];
  const edges = [
    { from: 'lead', to: 'a', type: 'prompt' },
    { from: 'lead', to: 'b', type: 'prompt' },
    { from: 'a', to: 'c', type: 'prompt' },
    { from: 'b', to: 'c', type: 'prompt' },
  ];
  const laid = client.layoutGraph(nodes, edges, 'tb');
  const byId = new Map(laid.map((n) => [n.id, n]));
  assert.ok(byId.get('lead').y < byId.get('a').y, 'layer 1 sits below entry Lead');
  assert.equal(byId.get('a').y, byId.get('b').y, 'parallel siblings share the same vertical layer');
  assert.ok(byId.get('a').x < byId.get('b').x, 'parallel siblings spread horizontally without overlap');
  assert.ok(byId.get('c').y > byId.get('a').y + 230, 'layer 2 clears layer 1 node height');

  const curve = client.edgeCurve(byId.get('lead'), byId.get('a'), { type: 'prompt' }, 'tb');
  assert.equal(curve.c1x, curve.x1, 'vertical curve exits straight downward');
  assert.equal(curve.c2x, curve.x2, 'vertical curve enters straight from above');
  assert.ok(curve.c1y > curve.y1 && curve.c2y < curve.y2, 'vertical control points bend along Y axis');

  const inPos = client.inputSocketPos(byId.get('a'), 'tb');
  assert.equal(inPos.y, byId.get('a').y, 'tb input socket sits on top border');
  const outPos = client.outputSocketPos(byId.get('lead'), 'prompt', '', 'tb');
  assert.equal(outPos.y, byId.get('lead').y + client.nodeHeight(byId.get('lead')), 'tb output socket sits on bottom border');

  const condR = { ...byId.get('c'), tbSide: 'right' };
  const condL = { ...byId.get('c'), tbSide: 'left' };
  const condOutR = client.outputSocketPos(condR, 'prompt', 'true', 'tb');
  const condOutL = client.outputSocketPos(condL, 'prompt', 'true', 'tb');
  assert.equal(condOutR.x, condR.x + 216, 'tb condition right side exits on right border');
  assert.equal(condOutL.x, condL.x, 'tb condition left side exits on left border');
  const curveL = client.edgeCurve(condL, { id: 't', x: condL.x - 100, y: condL.y + 320 }, { type: 'prompt', branch: 'true' }, 'tb');
  assert.ok(curveL.c1x < curveL.x1 && curveL.c2y < curveL.y2, 'tb left-side condition curve exits left then bends downward');
});

test('buildPlan normalizes and serializes global and per-node refs', () => {
  const built = client.buildPlan(
    [
      { id: 'lead', kind: 'lead', task: '审查代码', refs: ['docs/spec.md', '  ', 'docs/spec.md', 'README.md'] },
      { id: 'n1', kind: 'agent', label: '审查', role: '只读检查', refs: ['src/shared.js', 'src/shared.js'] },
    ],
    [{ from: 'lead', to: 'n1', type: 'prompt' }],
  );
  assert.ok(!built.error);
  assert.deepEqual([...built.plan.refs], ['docs/spec.md', 'README.md']);
  const planN = built.plan.nodes.find((n) => n.id === 'n1');
  assert.deepEqual([...planN.refs], ['src/shared.js']);
});

test('clampMenuPos keeps context menus inside canvas bounds and flips near right/bottom edges', () => {
  assert.deepEqual({ ...client.clampMenuPos(60, 80, 400, 500, 180, 160) }, { sx: 60, sy: 80 });
  // Near right & bottom edge -> flips left and up
  const flipped = client.clampMenuPos(380, 470, 400, 500, 180, 160);
  assert.equal(flipped.sx, 200);
  assert.equal(flipped.sy, 310);
  // Tiny viewport -> clamps to safe 8px inset
  const tiny = client.clampMenuPos(20, 20, 160, 120, 180, 160);
  assert.equal(tiny.sx, 8);
  assert.equal(tiny.sy, 8);
});

test('cloneSelection duplicates selected nodes together with internal edges (including type & branch)', () => {
  const nodes = [
    { id: 'lead', kind: 'lead', task: 't', x: 0, y: 0 },
    { id: 'a', kind: 'agent', label: 'A', x: 100, y: 100, refs: ['doc.md'] },
    { id: 'c', kind: 'condition', label: 'C', x: 320, y: 100, branches: [{ id: 'true', label: '是' }, { id: 'false', label: '否' }] },
    { id: 'b', kind: 'agent', label: 'B', x: 540, y: 100 },
    { id: 'outside', kind: 'agent', label: 'Out', x: 760, y: 100 },
  ];
  const edges = [
    { id: 'e0', from: 'lead', to: 'a', type: 'prompt' },
    { id: 'e1', from: 'a', to: 'c', type: 'structured' },
    { id: 'e2', from: 'c', to: 'b', type: 'prompt', branch: 'true' },
    { id: 'e3', from: 'b', to: 'outside', type: 'session-ref' },
  ];
  const { clones, clonedEdges } = client.cloneSelection(nodes, edges, ['lead', 'a', 'c', 'b'], 't1');
  assert.equal(clones.length, 3, 'entry Lead is never cloned');
  assert.equal(clonedEdges.length, 2, 'only internal edges between cloned nodes are copied');
  const byLabel = new Map(clones.map((n) => [n.label, n]));
  const eAC = clonedEdges.find((e) => e.from === byLabel.get('A').id && e.to === byLabel.get('C').id);
  const eCB = clonedEdges.find((e) => e.from === byLabel.get('C').id && e.to === byLabel.get('B').id);
  assert.ok(eAC && eAC.type === 'structured');
  assert.ok(eCB && eCB.branch === 'true');
  // Mutating clone refs/branches does not mutate originals
  byLabel.get('A').refs.push('extra.md');
  byLabel.get('C').branches[0].label = '改名';
  assert.equal(nodes[1].refs.length, 1);
  assert.equal(nodes[2].branches[0].label, '是');
});

test('configurable shortcuts default duplicate to Shift+D, match KeyboardEvents, and clear conflicts', () => {
  assert.equal(client.DEFAULT_SHORTCUTS.duplicate, 'Shift+D');
  assert.equal(client.DEFAULT_SHORTCUTS.addNode, 'Shift+A');
  assert.equal(client.DEFAULT_SHORTCUTS.undo, 'Ctrl+Z');
  assert.equal(client.DEFAULT_SHORTCUTS.redo, 'Ctrl+Shift+Z');
  assert.equal(client.DEFAULT_SHORTCUTS.delete, 'Delete');

  assert.equal(client.normalizeShortcut('shift+d'), 'Shift+D');
  assert.equal(client.normalizeShortcut('cmd+shift+z'), 'Ctrl+Shift+Z');
  assert.equal(client.normalizeShortcut('Escape'), '');

  assert.equal(client.formatShortcutFromEvent({ key: 'Shift', shiftKey: true }), null);
  assert.equal(client.formatShortcutFromEvent({ key: 'Escape' }), null);
  assert.equal(client.formatShortcutFromEvent({ key: 'D', code: 'KeyD', shiftKey: true }), 'Shift+D');
  assert.equal(client.matchesShortcut({ key: 'D', code: 'KeyD', shiftKey: true }, 'Shift+D'), true);
  assert.equal(client.matchesShortcut({ key: 'd', code: 'KeyD', ctrlKey: true }, 'Shift+D'), false);
  assert.equal(client.matchesShortcut({ key: 'z', code: 'KeyZ', metaKey: true }, 'Ctrl+Z'), true);

  // Rebinding fitView to Shift+D automatically clears the conflict on duplicate
  const { next, clearedConflict } = client.applyShortcutBinding(client.DEFAULT_SHORTCUTS, 'fitView', 'shift+d');
  assert.equal(clearedConflict, true);
  assert.equal(next.fitView, 'Shift+D');
  assert.equal(next.duplicate, '');
});

test('nextSelectionOnNodeClick supports Shift/Ctrl additive toggle and normal single-click', () => {
  const s1 = client.nextSelectionOnNodeClick(['a'], 'b', true);
  assert.deepEqual([...s1.next], ['a', 'b']);
  assert.equal(s1.toggledOff, false);

  const s2 = client.nextSelectionOnNodeClick(['a', 'b'], 'a', true);
  assert.deepEqual([...s2.next], ['b']);
  assert.equal(s2.toggledOff, true);

  const s3 = client.nextSelectionOnNodeClick(['a', 'b'], 'a', false);
  assert.deepEqual([...s3.next], ['a', 'b'], 'plain click on already-selected node preserves group for drag');
  assert.equal(s3.toggledOff, false);

  const s4 = client.nextSelectionOnNodeClick(['a', 'b'], 'c', false);
  assert.deepEqual([...s4.next], ['c']);
  assert.equal(s4.toggledOff, false);
});

test('controlled loop helpers: membership, validation, multi-select analysis, bypass arc, buildPlan & cloneSelection', () => {
  const nodes = [
    { id: 'lead', kind: 'lead', task: 't', x: 0, y: 100 },
    { id: 'a', kind: 'agent', label: 'A', x: 300, y: 100 },
    { id: 'b', kind: 'agent', label: 'B', x: 600, y: 100 },
    { id: 'c', kind: 'condition', label: 'C', x: 900, y: 100 },
    { id: 'bypass', kind: 'agent', label: 'Bypass', x: 300, y: 400 },
  ];
  const fwdEdges = [
    { id: 'e0', from: 'lead', to: 'a', type: 'prompt' },
    { id: 'e1', from: 'a', to: 'b', type: 'prompt' },
    { id: 'e2', from: 'b', to: 'c', type: 'prompt' },
    { id: 'e3', from: 'lead', to: 'bypass', type: 'prompt' },
  ];

  // canLinkAsLoop allows condition -> strict ancestor, blocks non-condition / entry Lead / non-ancestor
  assert.equal(client.canLinkAsLoop(nodes, fwdEdges, 'c', 'a').ok, true);
  assert.equal(client.canLinkAsLoop(nodes, fwdEdges, 'b', 'a').ok, false);
  assert.equal(client.canLinkAsLoop(nodes, fwdEdges, 'c', 'lead').ok, false);
  assert.equal(client.canLinkAsLoop(nodes, fwdEdges, 'c', 'bypass').ok, false);

  // analyzeLoopSelection: single subagent auto-inserts condition; multi-select ending in condition reuses it
  const singleAgent = client.analyzeLoopSelection(nodes, fwdEdges, ['a']);
  assert.equal(singleAgent.ok, true);
  assert.equal(singleAgent.needsAutoCondition, true);
  assert.equal(client.analyzeLoopSelection(nodes, fwdEdges, ['c']).ok, false);

  const twoAgents = client.analyzeLoopSelection(nodes, fwdEdges, ['a', 'b']);
  assert.equal(twoAgents.ok, true);
  assert.equal(twoAgents.entryId, 'a');
  assert.equal(twoAgents.exitId, 'b');
  assert.equal(twoAgents.needsAutoCondition, true);

  const withCond = client.analyzeLoopSelection(nodes, fwdEdges, ['a', 'b', 'c']);
  assert.equal(withCond.ok, true);
  assert.equal(withCond.entryId, 'a');
  assert.equal(withCond.exitId, 'c');
  assert.equal(withCond.needsAutoCondition, false);

  // Disconnected selection rejected
  assert.equal(client.analyzeLoopSelection(nodes, fwdEdges, ['a', 'bypass']).ok, false);

  // With loop edge added: membership excludes bypass, crossing loop is rejected, bypass arc clears cards
  const loopEdge = { id: 'el', from: 'c', to: 'a', type: 'prompt', branch: 'false', loop: true, maxIterations: 4 };
  const allEdges = fwdEdges.concat([loopEdge]);
  assert.deepEqual(Array.from(client.loopMemberIdsUI(nodes, allEdges, loopEdge)).sort(), ['a', 'b', 'c']);
  assert.equal(client.canLinkAsLoop(nodes, allEdges, 'c', 'b').reason, 'loopOverlap');
  assert.ok(client.topoOrder(nodes, allEdges), 'topoOrder ignores controlled loop back-edges');

  const arcLR = client.loopEdgeArc(nodes[3], nodes[1], loopEdge, 'lr', nodes, allEdges);
  assert.ok(arcLR.midY < nodes[1].y + 2000, 'horizontal loop bypass rail routes above loop cards');
  assert.ok(client.distanceToEdge({ x: arcLR.midX, y: arcLR.midY }, nodes[3], nodes[1], loopEdge, 'lr', nodes, allEdges) <= 1);

  const arcTB = client.loopEdgeArc(nodes[3], nodes[1], loopEdge, 'tb', nodes, allEdges);
  assert.ok(arcTB.midX > nodes[3].x + 2000 + 216, 'vertical loop bypass rail routes outside loop cards');

  const built = client.buildPlan(nodes, allEdges);
  assert.ok(!built.error);
  const builtLoop = built.plan.edges.find((e) => e.loop);
  assert.ok(builtLoop && builtLoop.maxIterations === 4);

  // cloneSelection preserves loop metadata when duplicating the whole loop block
  const { clonedEdges } = client.cloneSelection(nodes, allEdges, ['a', 'b', 'c'], 'lp1');
  const clonedLoop = clonedEdges.find((e) => e.loop);
  assert.ok(clonedLoop && clonedLoop.maxIterations === 4 && clonedLoop.branch === 'false');

  // Breaking an internal forward edge prunes the now-invalid loop edge cleanly
  const brokenEdges = allEdges.filter((e) => e.id !== 'e1');
  const pruned = client.pruneInvalidLoopEdges(nodes, brokenEdges);
  assert.equal(pruned.removedCount, 1);
  assert.equal(pruned.edges.some((e) => e.loop), false);
  const builtBroken = client.buildPlan(nodes, brokenEdges);
  assert.match(builtBroken.error, /回环/, 'stale/imported broken loops must not silently disappear at run time');
  assert.ok(!client.buildPlan(nodes, pruned.edges).error, 'explicit editor pruning still works');

  // Built-in full-showcase retry loop starter template is valid in both zh/en and lr/tb
  for (const lang of ['zh', 'en']) {
    for (const dir of ['lr', 'tb']) {
      const loopTpl = client.builtinTemplates(lang, dir).find((t) => t.id === 'tpl-loop');
      assert.ok(loopTpl, `includes retry loop template in ${lang}/${dir}`);
      const le = loopTpl.edges.find((e) => e.loop === true);
      assert.ok(le && le.maxIterations === 3 && le.branch === 'false');
      const members = client.loopMemberIdsUI(loopTpl.nodes, loopTpl.edges, le);
      assert.equal(members.size, 2, 'loop wraps Core Implement + Quality Gate while bypassing Docs');
      assert.equal(members.has('lp_docs'), false, 'parallel bypass node stays outside loop');
      const byId = new Map(loopTpl.nodes.map((n) => [n.id, n]));
      if (dir === 'lr') {
        assert.ok(byId.get('lp_docs').y > byId.get('lp_gate').y + client.nodeHeight(byId.get('lp_gate')), 'lr: docs clears loop box vertically');
      } else {
        assert.equal(byId.get('lp_impl').x, byId.get('lp_gate').x, 'tb: loop nodes share right lane');
        assert.ok(byId.get('lp_docs').x < byId.get('lp_impl').x, 'tb: docs sits left of loop rail');
      }
    }
  }
});

test('applyPanStep + zoomAroundPoint compose cleanly without viewport snap-back (#10)', () => {
  const client = loadClientTestExports();
  let view = { k: 1, x: 100, y: 80 };
  let pan = { lastX: 300, lastY: 200 };

  // Step 1: pan +20, +10
  let s1 = client.applyPanStep(view, pan, 320, 210);
  view = s1.view;
  pan = s1.pan;
  assert.deepEqual({ ...view }, { k: 1, x: 120, y: 90 });

  // Step 2: wheel zoom around cursor (320, 210) while still panning
  const worldBeforeX = (320 - view.x) / view.k;
  const worldBeforeY = (210 - view.y) / view.k;
  view = client.zoomAroundPoint(view, 320, 210, -120, 0);
  assert.ok(view.k > 1, 'zoomed in');
  assert.ok(Math.abs((320 - view.x) / view.k - worldBeforeX) < 1e-6);
  assert.ok(Math.abs((210 - view.y) / view.k - worldBeforeY) < 1e-6);

  // Step 3: next pan mousemove (+5, -3) applies ONLY the delta on top of post-zoom view (zero jump!)
  const afterZoomX = view.x;
  const afterZoomY = view.y;
  const s3 = client.applyPanStep(view, pan, 325, 207);
  assert.ok(Math.abs(s3.view.x - (afterZoomX + 5)) < 1e-6, 'preserves zoom anchor x');
  assert.ok(Math.abs(s3.view.y - (afterZoomY - 3)) < 1e-6, 'preserves zoom anchor y');
  assert.equal(s3.view.k, view.k);
});

test('default direction persistence (#9) and preset change event dispatch (#12)', () => {
  const store = new Map();
  const events = [];
  let loaded = null;
  const sandbox = {
    window: {
      __ModuleLoader__: { load(mod) { loaded = mod; } },
      localStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { store.set(k, String(v)); },
      },
      dispatchEvent: (ev) => { events.push(ev && ev.type); },
    },
    console, Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, RegExp, Infinity,
    encodeURIComponent, decodeURIComponent,
  };
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), sandbox);
  const c = loaded.factory((name) => (name === 'react'
    ? { createElement: () => null, useState: (v) => [typeof v === 'function' ? v() : v, () => {}], useRef: (v) => ({ current: v }), useEffect: () => {}, Component: class {} }
    : {}
  )).__test;

  assert.equal(c.loadDefaultDirection(), 'lr');
  c.saveDefaultDirection('tb');
  assert.equal(c.loadDefaultDirection(), 'tb');
  c.saveDefaultDirection('invalid');
  assert.equal(c.loadDefaultDirection(), 'lr');

  assert.equal(c.savePresets({ demo: { nodes: [], edges: [], direction: 'tb' } }), true);
  assert.ok(events.includes('dsh-wc-presets-changed'), 'notifies other mounted tabs on preset save');
  assert.equal(c.loadPresets().demo.direction, 'tb');
});

test('stopButtonState & deriveLeadStatuses unlock waitingLead cleanly on halted (#11 & #13)', () => {
  const client = loadClientTestExports();
  const idle = client.stopButtonState({ sessionRunning: false, runningNodesCount: 0, waitingLead: null, triggering: false, stopping: false, lang: 'zh' });
  assert.equal(idle.visible, true);
  assert.equal(idle.active, false);
  assert.equal(idle.disabled, true);
  assert.equal(idle.mode, 'idle');
  assert.equal(idle.label, '⏹ 终止');

  const running = client.stopButtonState({ sessionRunning: true, runningNodesCount: 1, waitingLead: null, triggering: false, stopping: false, lang: 'zh' });
  assert.equal(running.visible, true);
  assert.equal(running.active, true);
  assert.equal(running.disabled, false);
  assert.equal(running.mode, 'running');
  assert.equal(running.label, '⏹ 终止');

  const waiting = client.stopButtonState({ sessionRunning: false, runningNodesCount: 0, waitingLead: { id: 'gate', label: 'Lead 拍板' }, triggering: false, stopping: false, lang: 'en' });
  assert.equal(waiting.visible, true);
  assert.equal(waiting.active, true);
  assert.equal(waiting.disabled, false);
  assert.equal(waiting.mode, 'waiting');
  assert.equal(waiting.label, '⏹ Stop');

  // Authoritative `halted` runState prevents stale child statusById from falsely re-locking Lead as Ready!
  const nodes = [
    { id: 'lead', kind: 'lead', label: 'Lead' },
    { id: 'a', kind: 'agent', label: '调研' },
    { id: 'gate', kind: 'lead', label: 'Lead 拍板', role: '决策' },
    { id: 'b', kind: 'agent', label: '执行' },
  ];
  const edges = [
    { id: 'e1', from: 'lead', to: 'a', type: 'prompt' },
    { id: 'e2', from: 'a', to: 'gate', type: 'prompt' },
    { id: 'e3', from: 'gate', to: 'b', type: 'prompt' },
  ];
  const paused = client.deriveLeadStatuses({
    enabled: true,
    nodes,
    edges,
    statusById: { a: 'done' },
    sessionRunning: false,
    runState: { status: 'need-lead', waitingLead: { id: 'gate', label: 'Lead 拍板' }, done: ['a'] },
  });
  assert.equal(paused.leadReadyIds.has('gate'), true);

  const halted = client.deriveLeadStatuses({
    enabled: true,
    nodes,
    edges,
    statusById: { a: 'done' },
    sessionRunning: false,
    runState: { status: 'halted', waitingLead: null, done: ['a'] },
  });
  assert.equal(halted.leadReadyIds.size, 0, 'halted runState must never re-enter awaiting Lead');
});

test('analyzeLoopSelection rejects full-graph overlap & layoutGraph(lr) spaces tall condition nodes without overlap', () => {
  const client = loadClientTestExports();
  // Full-graph overlap: A -> B -> C and A -> X -> C; X already belongs to another loop (X -> X_cond -> X)
  const nodes = [
    { id: 'lead', kind: 'lead', x: 0, y: 0 },
    { id: 'a', kind: 'agent', x: 100, y: 0 },
    { id: 'b', kind: 'agent', x: 200, y: 0 },
    { id: 'x', kind: 'agent', x: 200, y: 200 },
    { id: 'xc', kind: 'condition', x: 300, y: 200 },
    { id: 'c', kind: 'condition', x: 400, y: 0 },
  ];
  const edges = [
    { id: 'e0', from: 'lead', to: 'a' },
    { id: 'e1', from: 'a', to: 'b' },
    { id: 'e2', from: 'b', to: 'c' },
    { id: 'e3', from: 'a', to: 'x' },
    { id: 'e4', from: 'x', to: 'xc' },
    { id: 'e5', from: 'xc', to: 'c', branch: 'true' },
    { id: 'elx', from: 'xc', to: 'x', branch: 'false', loop: true, maxIterations: 2 },
  ];
  // Selecting only {a, b, c} would implicitly pull x & xc into descendants(a) ∩ ancestors(c)
  const check = client.analyzeLoopSelection(nodes, edges, ['a', 'b', 'c']);
  assert.equal(check.ok, false);
  assert.equal(check.reason, 'loopOverlap');

  // Horizontal layoutGraph('lr') must not overlap a tall 10-branch condition node with its column sibling
  const tallNodes = [
    { id: 'lead', kind: 'lead', x: 0, y: 0 },
    {
      id: 'tall', kind: 'condition', x: 100, y: 0,
      branches: ['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8', 'b9', 'b10'],
    },
    { id: 'sib', kind: 'agent', x: 100, y: 50 },
  ];
  const tallEdges = [
    { id: 't1', from: 'lead', to: 'tall' },
    { id: 't2', from: 'lead', to: 'sib' },
  ];
  const laid = client.layoutGraph(tallNodes, tallEdges, 'lr');
  const tallOut = laid.find((n) => n.id === 'tall');
  const sibOut = laid.find((n) => n.id === 'sib');
  assert.ok(sibOut.y >= tallOut.y + client.nodeHeight(tallOut) + 20, 'tall condition card must not overlap sibling below it');
});

test('formatDurationMs, buildRunSummaryView & formatRunSummaryMarkdown cover v1.6 summary and legacy .run.json', () => {
  const client = loadClientTestExports();
  assert.equal(client.formatDurationMs(null), '—');
  assert.equal(client.formatDurationMs(-5), '—');
  assert.equal(client.formatDurationMs(420), '420ms');
  assert.equal(client.formatDurationMs(4250), '4.3s');
  assert.equal(client.formatDurationMs(84000), '1m 24s');
  assert.equal(client.formatDurationMs(3720000), '1h 2m');

  assert.equal(client.buildRunSummaryView({ runState: null, nodes: [] }).hasData, false);
  assert.equal(client.buildRunSummaryView({ runState: { status: 'idle' }, nodes: [] }).hasData, false);

  const canvasNodes = [
    { id: 'lead', kind: 'lead', label: 'Lead' },
    { id: 'impl', kind: 'agent', label: '核心实现' },
    { id: 'gate', kind: 'condition', label: '质量门禁' },
    { id: 'skip', kind: 'agent', label: '备选分支' },
    { id: 'final', kind: 'lead', label: '终审' },
  ];

  // Live running summary computes elapsed & active node live duration
  const liveView = client.buildRunSummaryView({
    runState: {
      status: 'running',
      summary: {
        status: 'running',
        startedAt: 1000,
        endedAt: null,
        maxParallel: 4,
        totalLoops: 1,
        nodes: [
          { id: 'impl', label: '核心实现', kind: 'agent', status: 'running', startedAt: 2000, endedAt: null, durationMs: 3000, runs: 2, model: 'DeepSeek-V4-Pro', fallbackUsed: true, sessionContinued: true, childId: 'c1', reason: '' },
          { id: 'gate', label: '质量门禁', kind: 'condition', status: 'pending', startedAt: null, endedAt: null, durationMs: 500, runs: 1, model: '', fallbackUsed: false, sessionContinued: false, childId: 'c2', reason: '打回修复 — 单测未过' },
          { id: 'skip', label: '备选分支', kind: 'agent', status: 'pruned', startedAt: null, endedAt: null, durationMs: 0, runs: 0, model: '', fallbackUsed: false, sessionContinued: false, childId: '', reason: '' },
        ],
        loops: [
          { fromLabel: '质量门禁', toLabel: '核心实现', used: 1, max: 3, exhausted: false, rounds: [{ round: 1, reason: '单测未过' }] },
        ],
      },
    },
    nodes: canvasNodes,
    runsById: { skip: { childId: 'stale-old-run-kid' } },
    now: 4500,
  });
  assert.equal(liveView.hasData, true);
  assert.equal(liveView.isLive, true);
  assert.equal(liveView.elapsedMs, 3500);
  assert.equal(liveView.nodes[0].durationMs, 5500, 'accumulates previous round 3000ms + live 2500ms');
  assert.equal(liveView.nodes[2].durationMs, null, 'pruned node shows no duration');
  assert.equal(liveView.nodes[2].childId, '', 'pruned node must not inherit stale childId from an earlier run');
  assert.equal(liveView.totalLoops, 1);

  // Terminal Lead delivery: while the root answer is still being written the summary stays live,
  // and once it settles the total includes the delivery wait.
  const deliveryNodes = [{ id: 'final', label: '终审', kind: 'lead', status: 'done', startedAt: 1500, endedAt: 4000, durationMs: 2500, runs: 1 }];
  const pendingDeliveryView = client.buildRunSummaryView({
    runState: {
      status: 'done',
      summary: { status: 'done', startedAt: 1000, endedAt: 4000, nodes: deliveryNodes },
      delivery: { state: 'pending', leadId: 'final', startedAt: 4000 },
    },
    nodes: canvasNodes,
    now: 7000,
  });
  assert.equal(pendingDeliveryView.isLive, true, 'pending delivery keeps elapsed live');
  assert.equal(pendingDeliveryView.elapsedMs, 6000);

  const deliveredView = client.buildRunSummaryView({
    runState: {
      status: 'done',
      summary: { status: 'done', startedAt: 1000, endedAt: 4000, nodes: deliveryNodes },
      delivery: { state: 'delivered', leadId: 'final', startedAt: 4000, endedAt: 9000 },
    },
    nodes: canvasNodes,
    now: 12000,
  });
  assert.equal(deliveredView.isLive, false);
  assert.equal(deliveredView.elapsedMs, 8000, 'total uses the later delivery end');

  const unknownView = client.buildRunSummaryView({
    runState: {
      status: 'done',
      summary: { status: 'done', startedAt: 1000, endedAt: 4000, nodes: deliveryNodes },
      delivery: { state: 'unknown', leadId: 'final', startedAt: 4000, endedAt: 9000 },
    },
    nodes: canvasNodes,
    now: 12000,
  });
  assert.equal(unknownView.elapsedMs, 3000, 'unknown delivery has no trustworthy end, so keep engine time');

  const mdZh = client.formatRunSummaryMarkdown(liveView, 'zh');
  assert.ok(mdZh.includes('### 执行复盘摘要'));
  assert.ok(mdZh.includes('| 核心实现 | 子代理 | 运行中 | 5.5s | 2 |'));
  assert.ok(mdZh.includes('备用回退') && mdZh.includes('续接会话'));
  assert.ok(mdZh.includes('质量门禁 ↺ 核心实现'));

  const mdEn = client.formatRunSummaryMarkdown(liveView, 'en');
  assert.ok(mdEn.includes('### Run Summary'));
  assert.ok(mdEn.includes('| Node | Type | Status | Duration | Runs | Notes |'));
  assert.ok(mdEn.includes('Fallback') && mdEn.includes('Continued'));

  // Backward compatibility: older .run.json without `summary` field still builds cleanly
  // and derives elapsedMs from client-side fallbackTiming when available
  const legacyView = client.buildRunSummaryView({
    runState: {
      status: 'done',
      done: ['impl', 'gate'],
      pruned: ['skip'],
      decisions: { gate: { branchLabels: ['通过'], reason: 'ok' } },
    },
    nodes: canvasNodes,
    runsById: { impl: { childId: 'legacy-kid' } },
    fallbackTiming: { startedAt: 10000, endedAt: 22400 },
  });
  assert.equal(legacyView.hasData, true);
  assert.equal(legacyView.doneCount, 2);
  assert.equal(legacyView.prunedCount, 1);
  assert.equal(legacyView.elapsedMs, 12400);
  assert.equal(legacyView.nodes.find((n) => n.id === 'impl').childId, 'legacy-kid');

  // Regression: opening an old finished legacy .run.json (no `summary`, no observed live start)
  // must return elapsedMs=null ('—'), NEVER fabricate `now - runState.at` (e.g. 10m 0s).
  const staleLegacyView = client.buildRunSummaryView({
    runState: {
      status: 'done',
      at: 1000,
      done: ['impl'],
      pruned: [],
      decisions: {},
    },
    nodes: canvasNodes,
    now: 601000,
    fallbackTiming: { startedAt: null, endedAt: null },
  });
  assert.equal(staleLegacyView.elapsedMs, null);
  assert.equal(client.formatDurationMs(staleLegacyView.elapsedMs), '—');
});

test('pruneSessionStorage evicts oldest session canvas docs while preserving reserved settings keys and keepKey', () => {
  const store = new Map();
  const c = loadClientTestExports(store);
  const prefix = c.storageKey('x').slice(0, -1);
  // Reserved settings keys + unrelated host key must never be evicted
  const reserved = ['presets', 'direction', 'shortcuts', 'lang', 'cut', 'fx', 'maxParallel'];
  for (const r of reserved) store.set(prefix + r, JSON.stringify({ v: r }));
  store.set('unrelated-host-key', 'keep-me');

  // Seed 6 session canvas entries with distinct timestamps
  store.set(c.storageKey('s-old-1'), JSON.stringify({ at: 100, nodes: [] }));
  store.set(c.storageKey('s-corrupt'), '{not-json');
  store.set(c.storageKey('s-old-2'), JSON.stringify({ at: 200, nodes: [] }));
  store.set(c.storageKey('s-mid'), JSON.stringify({ at: 300, nodes: [] }));
  store.set(c.storageKey('s-new'), JSON.stringify({ at: 400, nodes: [] }));
  store.set(c.storageKey('s-keep'), JSON.stringify({ at: 50, nodes: [] })); // oldest, but explicitly protected by keepKey

  // Cap at 3 sessions total -> keepKey ('s-keep') + 2 newest others ('s-new', 's-mid') survive; 3 oldest evicted
  const dropped = c.pruneSessionStorage(c.storageKey('s-keep'), 3);
  assert.equal(dropped, 3);
  assert.equal(store.has(c.storageKey('s-keep')), true, 'keepKey must survive even if oldest');
  assert.equal(store.has(c.storageKey('s-new')), true);
  assert.equal(store.has(c.storageKey('s-mid')), true);
  assert.equal(store.has(c.storageKey('s-corrupt')), false, 'corrupt entry treated as at=0 and evicted first');
  assert.equal(store.has(c.storageKey('s-old-1')), false);
  assert.equal(store.has(c.storageKey('s-old-2')), false);
  for (const r of reserved) {
    assert.equal(store.has(prefix + r), true, 'reserved key ' + r + ' must never be evicted');
  }
  assert.equal(store.get('unrelated-host-key'), 'keep-me');

  // Long-running Electron session: saveDoc re-prunes automatically once localStorage.length > 96
  c.saveDoc('s-trigger-first', { nodes: [], edges: [], enabled: false }, 500);
  for (let i = 0; i < 100; i += 1) {
    store.set(c.storageKey('bulk-' + i), JSON.stringify({ at: 1000 + i, nodes: [] }));
  }
  assert.ok(store.size > 96);
  c.saveDoc('s-latest', { nodes: [], edges: [], enabled: false }, 999999);
  assert.ok(store.size <= 90, 'saveDoc re-triggers prune when session count grows over cap in long-lived process');
  assert.equal(store.has(c.storageKey('s-latest')), true);
});

test('isDockElementHidden detects collapsed DSH right sidebar (aria-hidden/inert even when offsetParent !== null)', () => {
  const c = loadClientTestExports();
  // 1) Visible dockkit pane
  const visibleEl = {
    offsetParent: {},
    closest: (sel) => (sel === '[data-dockkit-content]' ? { getAttribute: () => 'false', inert: false } : null),
    checkVisibility: () => true,
  };
  assert.equal(c.isDockElementHidden(visibleEl), false);

  // 2) Collapsed right sidebar: DSH uses transform + visibility:hidden so offsetParent is non-null,
  //    but [data-dockkit-content] sets aria-hidden="true" and inert=true.
  const collapsedSidebarEl = {
    offsetParent: {},
    closest: (sel) => (sel === '[data-dockkit-content]' ? { getAttribute: () => 'true', inert: true } : null),
    checkVisibility: () => false,
  };
  assert.equal(c.isDockElementHidden(collapsedSidebarEl), true, 'detects collapsed right sidebar via dockkit aria-hidden');

  // 3) Tab/session hidden via display:none (offsetParent === null)
  assert.equal(c.isDockElementHidden({ offsetParent: null }), true);

  // 4) checkVisibility fallback when outside dockkit shell
  assert.equal(c.isDockElementHidden({ offsetParent: {}, closest: () => null, checkVisibility: () => false }), true);

  // 5) Frame-0 dockkit contract: when [data-dockkit-content] reports visible, do NOT let CSS transition checkVisibility lag override it
  const expandingSidebarEl = {
    offsetParent: {},
    closest: (sel) => (sel === '[data-dockkit-content]' ? { getAttribute: () => null, inert: false, hidden: false } : null),
    checkVisibility: () => false,
  };
  assert.equal(c.isDockElementHidden(expandingSidebarEl), false, 'trusts dockkit aria-hidden/inert directly on frame 0');
});

test('client hardening: null/blank defaults, Windows reserved id sanitizer, multi-object clipboard extraction, and legacy summary runs/reason', () => {
  const c = loadClientTestExports();
  assert.equal(c.normalizeMaxIterationsUI(null), 3);
  assert.equal(c.normalizeMaxIterationsUI(''), 3);
  assert.equal(c.normalizeMaxIterationsUI(false), 3);

  const planRes = c.buildPlan(
    [
      { id: 'lead', kind: 'lead', task: 't', x: 0, y: 0 },
      { id: 'n1', kind: 'agent', label: 'A', role: 'r', x: 200, y: 0 },
    ],
    [{ id: 'e1', from: 'lead', to: 'n1', type: 'prompt' }],
    { maxParallel: null },
  );
  assert.equal(planRes.plan.maxParallel, 4, 'null maxParallel defaults to 4 instead of clamping to 1');

  // Windows reserved names prefixed identically to backend safeSessionFileBase
  assert.equal(c.sanitizeSessionFileBaseUI('CON'), '_CON');
  assert.equal(c.sanitizeSessionFileBaseUI('nul.txt'), '_nul.txt');
  assert.equal(c.sanitizeSessionFileBaseUI('   '), '');

  // Clipboard extraction handles prose with earlier `{...}` snippets + fenced json canvas block
  const pasted = '节点说明里包含 { filesToChange } 示例。\n```json canvas\n{"nodes":[{"id":"lead","kind":"lead"},{"id":"n1","kind":"agent"}],"edges":[{"from":"lead","to":"n1"}]}\n```';
  const extracted = c.extractCanvasJsonFromText(pasted);
  assert.ok(extracted && Array.isArray(extracted.nodes) && extracted.nodes.length === 2);

  // Legacy .run.json fallback: pruned node gets runs: 0 and empty branchLabels has no leading ' — '
  const legacyView = c.buildRunSummaryView({
    runState: {
      status: 'done',
      done: ['c1', 'skipped_n'],
      pruned: ['skipped_n'],
      decisions: { c1: { branchLabels: [], reason: '条件执行失败' } },
    },
    nodes: [
      { id: 'lead', kind: 'lead', label: 'Lead' },
      { id: 'c1', kind: 'condition', label: '判断' },
      { id: 'skipped_n', kind: 'agent', label: '跳过节点' },
    ],
  });
  const condRow = legacyView.nodes.find((n) => n.id === 'c1');
  const skippedRow = legacyView.nodes.find((n) => n.id === 'skipped_n');
  assert.equal(condRow.reason, '条件执行失败', 'no leading em-dash when branchLabels is empty');
  assert.equal(skippedRow.runs, 0, 'pruned node reports 0 runs even if present in done');
});

test('comment box helpers: normalizeCommentsUI, geometric membership, layout refit, header zoom scale & WorkflowCanvas render (#15)', () => {
  const store = new Map();
  const c = loadClientTestExports(store);

  assert.equal(c.DEFAULT_SHORTCUTS.addComment, 'C');
  assert.equal(c.COMMENT_COLORS.length, 6);

  // Sanitization & clamping
  const normalized = c.normalizeCommentsUI([
    null,
    { id: 'c1', x: 10.4, y: -20.6, w: 50, h: 20, title: '第一阶段', body: '并行调研', color: 'invalid', fontSize: 'xl', zoomScale: false },
    { id: 'c1', x: 99, y: 99, w: 300, h: 200 }, // duplicate id skipped
    { id: 'c2', x: 500, y: 500, w: 260, h: 148, title: '独立便签', body: '记得检查权限', color: 'amber', fontSize: 'lg' },
  ]);
  assert.equal(normalized.length, 2);
  assert.deepEqual({ ...normalized[0] }, {
    id: 'c1',
    x: 10,
    y: -21,
    w: 180,
    h: 96,
    title: '第一阶段',
    body: '并行调研',
    color: 'blue',
    fontSize: 'md',
    zoomScale: false,
  });
  assert.equal(normalized[1].color, 'amber');
  assert.equal(normalized[1].fontSize, 'lg');
  assert.equal(normalized[1].zoomScale, true);

  // Real-time geometric membership + boundsForNodes + refitCommentsAfterLayout
  const nodesLR = [
    { id: 'lead', kind: 'lead', x: 40, y: 100, label: 'Lead', task: 'demo' },
    { id: 'a', kind: 'agent', x: 340, y: 40, label: 'A', role: 'r1' },
    { id: 'b', kind: 'agent', x: 340, y: 320, label: 'B', role: 'r2' },
    { id: 'out', kind: 'agent', x: 700, y: 180, label: 'Out', role: 'r3' },
  ];
  const edges = [
    { id: 'e1', from: 'lead', to: 'a', type: 'prompt' },
    { id: 'e2', from: 'lead', to: 'b', type: 'prompt' },
    { id: 'e3', from: 'a', to: 'out', type: 'prompt' },
    { id: 'e4', from: 'b', to: 'out', type: 'prompt' },
  ];
  const groupBox = c.boundsForNodes([nodesLR[1], nodesLR[2]]);
  assert.ok(groupBox.x < 340 && groupBox.y < 40 - 40, 'boundsForNodes adds side + header padding');
  assert.ok(groupBox.x + groupBox.w > 340 + 216 && groupBox.y + groupBox.h > 320 + 234);

  const groupComment = { id: 'cg', ...groupBox, title: '并行阶段', body: '互不依赖', color: 'blue', fontSize: 'md', zoomScale: true };
  const noteComment = { id: 'cn', x: -300, y: -200, w: 240, h: 140, title: '备忘', body: '仅作说明', color: 'amber', fontSize: 'sm', zoomScale: true };

  assert.deepEqual(c.nodesInsideComment(groupComment, nodesLR).map((n) => n.id), ['a', 'b']);
  assert.deepEqual(c.nodesInsideComment(noteComment, nodesLR).map((n) => n.id), []);

  // Flip to vertical (tb) layout -> group comment refits around new positions of [a, b], standalone note stays put
  const nodesTB = c.layoutGraph(nodesLR, edges, 'tb');
  const refitted = c.refitCommentsAfterLayout([groupComment, noteComment], nodesLR, nodesTB);
  assert.deepEqual(c.nodesInsideComment(refitted[0], nodesTB).map((n) => n.id).sort(), ['a', 'b'], 'refitted group still contains a & b after tb layout');
  assert.equal(refitted[1].x, -300, 'standalone note keeps original x');
  assert.equal(refitted[1].y, -200, 'standalone note keeps original y');

  // Zoom readability scaling
  assert.equal(c.commentHeaderScale(1.2, true), 1);
  assert.equal(c.commentHeaderScale(0.5, false), 1);
  assert.equal(c.commentHeaderScale(0.5, true), 2);
  assert.ok(Math.abs(c.commentHeaderScale(0.2, true) - (1 / 0.38)) < 1e-6, 'caps extreme zoom-out scale cleanly');

  // 3-edge + 4-corner window-style resizing (clamping pins opposite edge without sliding)
  const baseRect = { x: 100, y: 200, w: 300, h: 200 };
  assert.deepEqual({ ...c.resizeCommentBox(baseRect, 'w', -40, 0) }, { x: 60, y: 200, w: 340, h: 200 });
  assert.deepEqual({ ...c.resizeCommentBox(baseRect, 'w', 250, 0) }, { x: 220, y: 200, w: 180, h: 200 }, 'west clamp pins right edge at 400');
  assert.deepEqual({ ...c.resizeCommentBox(baseRect, 'nw', -30, -50) }, { x: 70, y: 150, w: 330, h: 250 });
  assert.deepEqual({ ...c.resizeCommentBox(baseRect, 'ne', 20, 200) }, { x: 100, y: 304, w: 320, h: 96 }, 'north clamp pins bottom edge at 400');
  assert.deepEqual({ ...c.resizeCommentBox(baseRect, 'sw', 50, 40) }, { x: 150, y: 200, w: 250, h: 240 });
  assert.deepEqual({ ...c.resizeCommentBox(baseRect, 's', 99, 60) }, { x: 100, y: 200, w: 300, h: 260 });

  // Render WorkflowCanvas with both a group comment and a standalone note in localStorage
  c.saveDoc('s-cm-render', { nodes: nodesLR, edges, comments: [groupComment, noteComment], enabled: false, direction: 'lr' }, 1000);
  const tree = c.WorkflowCanvas({ sessionId: 's-cm-render' });
  const collectComments = (el, acc = []) => {
    if (!el || typeof el !== 'object') return acc;
    if (Array.isArray(el)) {
      for (const item of el) collectComments(item, acc);
      return acc;
    }
    if (el.props && el.props['data-comment-id']) acc.push(el);
    if (el.children) collectComments(el.children, acc);
    return acc;
  };
  const renderedComments = collectComments(tree);
  assert.equal(renderedComments.length, 2, 'renders both comment boxes');
  const byCid = new Map(renderedComments.map((el) => [el.props['data-comment-id'], el]));
  assert.equal(byCid.get('cg').props['data-comment-mode'], 'group');
  assert.equal(byCid.get('cg').props.style.pointerEvents, 'none', 'group box body stays click-through');
  assert.equal(byCid.get('cg').props.style.border, undefined, 'outer box draws no top border that would slice through a zoomed-out scaled header');
  const bodyEl = byCid.get('cg').children.find((ch) => ch && ch.props && ch.props['data-comment-body'] === 'cg');
  assert.ok(bodyEl && bodyEl.props.style.top === '30px' && bodyEl.props.style.borderTop === 'none', 'body frame starts cleanly below header seam');
  assert.equal(byCid.get('cn').props['data-comment-mode'], 'note');

  // AI mergeCommentsForDoc: generate + tb relayout resolves nodeIds; merge patch updates/adds/removes cleanly
  const genComments = c.mergeCommentsForDoc(
    [],
    [
      { id: 'ai-g', title: '并行阶段', body: '只读调研', color: 'blue', nodeIds: ['a', 'b'] },
      { id: 'ai-n', title: '全局备注', body: '勿动锁文件', color: 'amber' },
    ],
    [],
    nodesTB,
    false,
    true,
  );
  assert.equal(genComments.length, 2);
  assert.deepEqual(c.nodesInsideComment(genComments[0], nodesTB).map((n) => n.id).sort(), ['a', 'b'], 'generated comment refits onto tb-laid-out nodeIds');
  assert.ok(genComments[1].y < nodesTB[0].y, 'standalone AI note places cleanly above graph without overlapping nodes');

  const patchedComments = c.mergeCommentsForDoc(
    genComments,
    [
      { id: 'ai-g', title: '并行调研（更新）', color: 'green' }, // no nodeIds -> preserves geometry
      { id: 'ai-new', title: '终审区', nodeIds: ['out'], color: 'purple' },
    ],
    ['ai-n'],
    nodesTB,
    true,
    false,
  );
  assert.equal(patchedComments.length, 2);
  const updG = patchedComments.find((x) => x.id === 'ai-g');
  const addNew = patchedComments.find((x) => x.id === 'ai-new');
  assert.equal(updG.title, '并行调研（更新）');
  assert.equal(updG.color, 'green');
  assert.equal(updG.x, genComments[0].x, 'updating title/color without nodeIds preserves existing box position');
  assert.deepEqual(c.nodesInsideComment(addNew, nodesTB).map((n) => n.id), ['out'], 'new AI patch comment wraps target nodeIds');

  // Even when a merge patch echoes the same nodeIds, a manually resized box is preserved instead of snapping back
  const manualWide = [{ ...genComments[0], w: genComments[0].w + 140, h: genComments[0].h + 90 }];
  const keptManual = c.mergeCommentsForDoc(
    manualWide,
    [{ id: 'ai-g', title: '保留手动大小', nodeIds: ['a', 'b'] }],
    [],
    nodesTB,
    true,
    false,
  );
  assert.equal(keptManual[0].w, manualWide[0].w, 'same nodeIds set preserves user manual resize');
  assert.equal(keptManual[0].h, manualWide[0].h);
});

test('loopProgressDisplay & WorkflowCanvas unify round/retry/exhausted progress across pill, badge & summary (#17)', () => {
  const c = loadClientTestExports();

  // 1) Idle / legacy `.run.json` without `loopCounts` -> falls back cleanly to design limit `↺ ×3` / `↺1`
  const idle = c.loopProgressDisplay({ maxIterations: 3, live: null, runStatus: 'running', index: 1, lang: 'zh' });
  assert.equal(idle.isLive, false);
  assert.equal(idle.pillText, '↺ ×3');
  assert.equal(idle.nodeTagText, '↺1');

  const idleStatus = c.loopProgressDisplay({ maxIterations: 3, live: { count: 0, max: 3 }, runStatus: 'idle', index: 2, lang: 'en' });
  assert.equal(idleStatus.pillText, '↺ ×3');
  assert.equal(idleStatus.nodeTagText, '↺2');

  // 2) Round 1 in progress -> immediately shows `↺ 0/3` + dual-metric tooltip in zh & en
  const r1Zh = c.loopProgressDisplay({
    maxIterations: 3,
    live: { count: 0, max: 3, round: 1, totalRounds: 4, active: true, exhausted: false },
    runStatus: 'running',
    index: 1,
    lang: 'zh',
  });
  assert.equal(r1Zh.pillText, '↺ 0/3');
  assert.equal(r1Zh.nodeTagText, '↺ 0/3');
  assert.ok(r1Zh.pillTip.includes('当前第 1/4 轮（已重试 0/3 次）'));
  assert.equal(r1Zh.nodeTip, '当前第 1/4 轮（已重试 0/3 次）');

  const r1En = c.loopProgressDisplay({
    maxIterations: 3,
    live: { count: 0, max: 3, round: 1, totalRounds: 4, active: true, exhausted: false },
    runStatus: 'running',
    index: 1,
    lang: 'en',
  });
  assert.equal(r1En.pillText, '↺ 0/3');
  assert.ok(r1En.pillTip.includes('Round 1/4 (0/3 retries)'));

  // 3) Exhausted circuit-break -> explicit exhausted label on pill & `!` on compact node badge
  const exZh = c.loopProgressDisplay({
    maxIterations: 3,
    live: { count: 3, max: 3, round: 4, totalRounds: 4, active: true, exhausted: true },
    runStatus: 'done',
    index: 1,
    lang: 'zh',
  });
  assert.equal(exZh.pillText, '↺ 已用尽 3/3');
  assert.equal(exZh.nodeTagText, '↺ 3/3!');
  assert.ok(exZh.pillTip.includes('已达上限熔断'));

  const exEn = c.loopProgressDisplay({
    maxIterations: 10,
    live: { count: 10, max: 10, round: 11, totalRounds: 11, active: true, exhausted: true },
    runStatus: 'done',
    index: 1,
    lang: 'en',
  });
  assert.equal(exEn.pillText, '↺ Exhausted 10/10');
  assert.equal(exEn.nodeTagText, '↺ 10/10!');

  // 3b) Global-cap exhaustion (< max) explains global cap in tooltip
  const exGlobalZh = c.loopProgressDisplay({
    maxIterations: 3,
    live: { count: 1, max: 3, round: 2, totalRounds: 4, active: true, exhausted: true, globalLimit: 20 },
    runStatus: 'done',
    index: 1,
    lang: 'zh',
  });
  assert.ok(exGlobalZh.pillTip.includes('全局上限（20 次）'));

  // 3c) Unentered / pruned loop on terminal run shows Not entered (round=0) instead of falsely claiming Round 1
  const prunedZh = c.loopProgressDisplay({
    maxIterations: 3,
    live: { count: 0, max: 3, round: 0, totalRounds: 4, active: false, exhausted: false },
    runStatus: 'done',
    index: 2,
    lang: 'zh',
  });
  assert.equal(prunedZh.round, 0);
  assert.equal(prunedZh.pillText, '↺ ×3');
  assert.equal(prunedZh.nodeTagText, '↺2');
  assert.ok(prunedZh.nodeTip.includes('未执行'));
  assert.ok(!prunedZh.nodeTip.includes('第 1/4 轮'));

  // 3d) Editing maxIterations after a terminal run immediately reflects the new design limit instead of locking to stale live.max
  const editedAfterDone = c.loopProgressDisplay({
    maxIterations: 5,
    live: { count: 1, max: 3, round: 2, totalRounds: 4, active: true, exhausted: false },
    runStatus: 'done',
    index: 1,
    lang: 'zh',
  });
  assert.equal(editedAfterDone.isLive, false);
  assert.equal(editedAfterDone.pillText, '↺ ×5');
  assert.equal(editedAfterDone.nodeTagText, '↺1');

  // 4) Run Summary view & Markdown show round + retry consistently even at used=0 (Round 1) and mark unentered loops
  const sumView = c.buildRunSummaryView({
    runState: {
      status: 'running',
      summary: {
        status: 'running',
        startedAt: 1000,
        nodes: [{ id: 'a', label: 'A', kind: 'agent', status: 'running', startedAt: 1000, durationMs: 0, runs: 1 }],
        loops: [
          { fromLabel: '门禁', toLabel: 'A', used: 0, max: 3, round: 1, totalRounds: 4, active: true, exhausted: false, rounds: [] },
          { fromLabel: '旁路门禁', toLabel: 'B', used: 0, max: 2, round: 0, totalRounds: 3, active: false, exhausted: false, rounds: [] },
        ],
      },
    },
    nodes: [{ id: 'lead', kind: 'lead' }, { id: 'a', kind: 'agent', label: 'A' }],
    now: 2000,
  });
  assert.equal(sumView.loops.length, 2);
  assert.equal(sumView.loops[0].round, 1);
  assert.equal(sumView.loops[0].totalRounds, 4);
  assert.equal(sumView.loops[1].round, 0);
  assert.equal(sumView.loops[1].active, false);
  const mdZh = c.formatRunSummaryMarkdown(sumView, 'zh');
  const mdEn = c.formatRunSummaryMarkdown(sumView, 'en');
  assert.ok(mdZh.includes('第 1/4 轮 · 重试 0/3'));
  assert.ok(mdZh.includes('未执行 · 重试 0/2'));
  assert.ok(mdEn.includes('Round 1/4 · 0/3 retries'));
  assert.ok(mdEn.includes('Not entered · 0/2 retries'));

  // 5) Rendered WorkflowCanvas shows matching pill & node tag during Round 1 and on Exhausted in lr & tb
  const loopNodes = [
    { id: 'lead', kind: 'lead', x: 40, y: 100, label: 'Lead', task: 'loop ui' },
    { id: 'impl', kind: 'agent', x: 340, y: 100, label: '实现', role: 'code' },
    { id: 'gate', kind: 'condition', x: 640, y: 100, label: '门禁', role: 'check' },
  ];
  const loopEdges = [
    { id: 'e0', from: 'lead', to: 'impl', type: 'prompt' },
    { id: 'e1', from: 'impl', to: 'gate', type: 'prompt' },
    { id: 'el', from: 'gate', to: 'impl', type: 'prompt', branch: 'false', loop: true, maxIterations: 3 },
  ];
  const findByAttr = (el, attr, val) => {
    if (!el || typeof el !== 'object') return null;
    if (Array.isArray(el)) {
      for (const ch of el) { const hit = findByAttr(ch, attr, val); if (hit) return hit; }
      return null;
    }
    if (el.props && el.props[attr] === val) return el;
    return el.children ? findByAttr(el.children, attr, val) : null;
  };
  for (const dir of ['lr', 'tb']) {
    const storeR1 = new Map();
    const cR1 = loadClientTestExports(storeR1, {
      enabled: true,
      direction: dir,
      runState: {
        status: 'running',
        loopCounts: { el: { count: 0, max: 3, round: 1, totalRounds: 4, active: true, exhausted: false } },
        nodeAttempts: { impl: { retry: 0, max: 3, round: 1, totalRounds: 4, active: true, exhausted: false } },
      },
    });
    cR1.saveDoc('s-lp-r1', { nodes: loopNodes, edges: loopEdges, enabled: true, direction: dir }, 1000);
    const treeR1 = cR1.WorkflowCanvas({ sessionId: 's-lp-r1' });
    const pillEl = findByAttr(treeR1, 'data-loop-pill', 'el');
    const tagEl = findByAttr(treeR1, 'data-loop-tag', 'impl');
    assert.ok(pillEl && pillEl.children[0].children[0] === '↺ 0/3', `Round 1 pill shows ↺ 0/3 in ${dir}`);
    assert.ok(tagEl && tagEl.children[0] === '↺ 0/3', `Round 1 node badge shows ↺ 0/3 in ${dir}`);
  }

  // 6) Run Summary pill stays visible and muted (idle) before the canvas has been run
  const storeIdle = new Map();
  const cIdle = loadClientTestExports(storeIdle, { enabled: true });
  cIdle.saveDoc('s-sum-idle', { nodes: loopNodes, edges: loopEdges, enabled: true }, 1000);
  const treeIdle = cIdle.WorkflowCanvas({ sessionId: 's-sum-idle' });
  const idleSumPill = findByAttr(treeIdle, 'data-summary-pill', 'idle');
  assert.ok(idleSumPill, 'Run Summary pill renders in muted idle state before any run');
  assert.equal(idleSumPill.props.style.opacity, 0.6);
});

test('interaction matrix (UI): comment frame wrapping loop & condition nodes survives lr <-> tb auto-layout refit and plan serialization', () => {
  const c = loadClientTestExports();
  const baseNodes = [
    { id: 'lead', kind: 'lead', label: 'Lead', task: 'comment+loop matrix', x: 0, y: 0 },
    { id: 'impl', kind: 'agent', label: '实现', role: 'code', x: 0, y: 0 },
    { id: 'gate', kind: 'condition', label: '门禁', role: 'check', x: 0, y: 0 },
    { id: 'final', kind: 'lead', label: '终审', role: 'ship', x: 0, y: 0 },
  ];
  const baseEdges = [
    { id: 'e0', from: 'lead', to: 'impl', type: 'prompt' },
    { id: 'e1', from: 'impl', to: 'gate', type: 'prompt' },
    { id: 'e2', from: 'gate', to: 'final', type: 'prompt', branch: 'true' },
    { id: 'el', from: 'gate', to: 'impl', type: 'prompt', branch: 'false', loop: true, maxIterations: 3 },
  ];

  // Layout in lr and wrap loop members (`impl`, `gate`) with a comment frame
  const lrNodes = [...c.layoutGraph(baseNodes, baseEdges, 'lr')];
  const bLr = c.boundsForNodes(lrNodes.filter((n) => n.id === 'impl' || n.id === 'gate'));
  const cmLr = [{ id: 'cm_loop', title: '回环修复区', body: '最多 3 次', color: 'amber', fontSize: 'md', x: bLr.x, y: bLr.y, w: bLr.w, h: bLr.h }];
  assert.deepEqual([...c.nodesInsideComment(cmLr[0], lrNodes)].map((n) => n.id).sort(), ['gate', 'impl']);

  // Flip to vertical (`tb`) and refit comments: wrapped loop nodes stay strictly inside, final stays outside
  const tbNodes = [...c.layoutGraph(lrNodes, baseEdges, 'tb')];
  const cmTb = [...c.refitCommentsAfterLayout(cmLr, lrNodes, tbNodes)];
  assert.deepEqual([...c.nodesInsideComment(cmTb[0], tbNodes)].map((n) => n.id).sort(), ['gate', 'impl']);

  // Flip back to `lr` and verify buildPlan keeps the loop edge while mergeCommentsForDoc preserves comment bounds
  const lrNodes2 = [...c.layoutGraph(tbNodes, baseEdges, 'lr')];
  const cmLr2 = [...c.refitCommentsAfterLayout(cmTb, tbNodes, lrNodes2)];
  assert.deepEqual([...c.nodesInsideComment(cmLr2[0], lrNodes2)].map((n) => n.id).sort(), ['gate', 'impl']);
  const built = c.buildPlan(lrNodes2, baseEdges, { direction: 'lr' });
  assert.ok(!built.error);
  assert.equal(built.plan.edges.filter((e) => e.loop).length, 1);
  const merged = [...c.mergeCommentsForDoc(cmLr2, [{ id: 'cm_loop', title: '回环修复区 v2', nodeIds: ['impl', 'gate'] }], [], lrNodes2, true, true)];
  assert.equal(merged.length, 1);
  assert.equal(merged[0].title, '回环修复区 v2');
  assert.deepEqual([...c.nodesInsideComment(merged[0], lrNodes2)].map((n) => n.id).sort(), ['gate', 'impl']);
});

test('authoritative idle runState never re-locks deriveLeadStatuses or entryRunButtonState into Awaiting Lead', () => {
  const c = loadClientTestExports();
  const nodes = [
    { id: 'lead', kind: 'lead', label: 'Lead', task: 'run me', x: 0, y: 0 },
    { id: 'a', kind: 'agent', label: 'A', role: 'r1', x: 200, y: 0 },
    { id: 'l1', kind: 'lead', label: '拍板', role: 'decide', x: 400, y: 0 },
    { id: 'b', kind: 'agent', label: 'B', role: 'r2', x: 600, y: 0 },
  ];
  const edges = [
    { id: 'e1', from: 'lead', to: 'a', type: 'prompt' },
    { id: 'e2', from: 'a', to: 'l1', type: 'prompt' },
    { id: 'e3', from: 'l1', to: 'b', type: 'prompt' },
  ];
  const reachableIds = new Set(['lead', 'a', 'l1', 'b']);

  // While backend reports authoritative `idle` (e.g. after an invalidating edit or stop),
  // even if historical `statusById` still has `a: 'done'`, Lead l1 MUST NOT re-lock into ready!
  const idleDerived = c.deriveLeadStatuses({
    enabled: true,
    nodes,
    edges,
    statusById: { a: 'done' },
    sessionRunning: false,
    runState: { status: 'idle', waitingLead: null },
    reachableIds,
  });
  assert.equal(idleDerived.leadReadyIds.size, 0, 'authoritative idle prevents stale upstream done from re-locking Lead');

  const btn = c.entryRunButtonState({
    enabled: true,
    task: 'run me',
    sessionRunning: false,
    waitingLead: null,
    triggering: false,
    lang: 'en',
  });
  assert.equal(btn.disabled, false, 'Entry Run button stays enabled when runState is authoritative idle');

  // Meanwhile, authoritative `need-lead` still highlights waitingLead cleanly
  const pausedDerived = c.deriveLeadStatuses({
    enabled: true,
    nodes,
    edges,
    statusById: { a: 'done' },
    sessionRunning: false,
    runState: { status: 'need-lead', waitingLead: { id: 'l1', label: '拍板' } },
    reachableIds,
  });
  assert.equal(pausedDerived.leadReadyIds.has('l1'), true);
});

test('loadLang auto-detects DSH locale service, falls back to zh/en mapping, and respects manual localStorage override', () => {
  const store = new Map();
  const c = loadClientTestExports(store);

  // BCP-47 mapping: zh / zh-CN / zh-TW -> zh; en / ja / fr -> en; empty -> ''
  assert.equal(c.mapLocaleToCanvasLang('zh'), 'zh');
  assert.equal(c.mapLocaleToCanvasLang('zh-CN'), 'zh');
  assert.equal(c.mapLocaleToCanvasLang('zh-Hant-TW'), 'zh');
  assert.equal(c.mapLocaleToCanvasLang('en'), 'en');
  assert.equal(c.mapLocaleToCanvasLang('ja'), 'en');
  assert.equal(c.mapLocaleToCanvasLang(''), '');

  // Follows DSH `ctx.get('locale').getSnapshot().active` when no manual override is saved
  assert.equal(c.loadLang({ get: (k) => (k === 'locale' ? { getSnapshot: () => ({ active: 'en' }) } : undefined) }), 'en');
  assert.equal(c.loadLang({ get: (k) => (k === 'locale' ? { getSnapshot: () => ({ active: 'ja' }) } : undefined) }), 'en');
  assert.equal(c.loadLang({ get: (k) => (k === 'locale' ? { getSnapshot: () => ({ active: 'zh' }) } : undefined) }), 'zh');

  // Manual localStorage preference always overrides DSH locale
  store.set(c.storageKey('lang'), 'zh');
  assert.equal(c.loadLang({ get: (k) => (k === 'locale' ? { getSnapshot: () => ({ active: 'en' }) } : undefined) }), 'zh');
  store.set(c.storageKey('lang'), 'en');
  assert.equal(c.loadLang({ get: (k) => (k === 'locale' ? { getSnapshot: () => ({ active: 'zh' }) } : undefined) }), 'en');

  // Preset & starter template search matches preset names, template ids/names, and inner node labels
  const presetsMap = {
    'PR 审查': { nodes: [{ id: 'n1', label: '安全审计' }] },
    '发版流水线': { nodes: [{ id: 'n2', label: '打包检查' }] },
  };
  const tpls = [...c.builtinTemplates('en', 'lr')];
  const allRes = c.filterPresetEntries(Object.keys(presetsMap), presetsMap, tpls, '');
  assert.equal(allRes.matchedNames.length, 2);
  assert.equal(allRes.matchedTemplates.length, tpls.length);

  const byNode = c.filterPresetEntries(Object.keys(presetsMap), presetsMap, tpls, '安全');
  assert.deepEqual([...byNode.matchedNames], ['PR 审查']);

  const byTpl = c.filterPresetEntries(Object.keys(presetsMap), presetsMap, tpls, 'loop');
  assert.equal(byTpl.matchedNames.length, 0);
  assert.ok(byTpl.matchedTemplates.some((t) => t.id === 'tpl-loop'));
});

test('running nodes render compact per-node stop button beside Running badge (both normal and terminal warning, zh/en, lr/tb) and hide it when idle/done/disabled', () => {
  const all = (node, out = []) => {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) { node.forEach((n) => all(n, out)); return out; }
    out.push(node);
    if (Array.isArray(node.children)) node.children.forEach((ch) => all(ch, out));
    return out;
  };
  for (const lang of ['zh', 'en']) {
    for (const direction of ['lr', 'tb']) {
      const sid = 's-node-stop-' + lang + '-' + direction;
      const nodes = [
        { id: 'lead', kind: 'lead', label: 'Lead', task: 'run', x: 0, y: 0 },
        { id: 'a', kind: 'agent', label: 'A', role: 'r1', x: 260, y: 0 },
        { id: 'b', kind: 'agent', label: 'B', role: 'r2', x: 520, y: 0 },
        { id: 'c', kind: 'agent', label: 'C', role: 'r3', x: 260, y: 200 },
      ];
      const edges = [
        { id: 'e1', from: 'lead', to: 'a', type: 'prompt' },
        { id: 'e2', from: 'a', to: 'b', type: 'prompt' },
        { id: 'e3', from: 'lead', to: 'c', type: 'prompt' },
      ];
      const stateFixture = {
        statusById: { a: 'running', b: 'running', c: 'done' },
        runsById: {
          a: { childId: 'kid-a', label: 'A#a' },
          b: { childId: 'kid-b', label: 'B#b' },
          c: { childId: 'kid-c', label: 'C#c' },
        },
      };

      const store = new Map();
      const c = loadClientTestExports(store, stateFixture);
      store.set(c.storageKey('lang'), lang);
      store.set(c.storageKey(sid), JSON.stringify({ enabled: true, direction, nodes, edges }));
      const tree = c.WorkflowCanvas({ sessionId: sid });
      const cards = new Map(all(tree).filter((el) => el.props && el.props['data-node']).map((el) => [el.props['data-node'], el]));

      // Normal running node 'a' -> has compact stop button with tooltip
      const stopA = all(cards.get('a')).find((el) => el.props && el.props['data-stop-node'] === 'a');
      assert.ok(stopA, `normal running node renders stop button (${lang}/${direction})`);
      assert.equal(stopA.props.title, c.I18N[lang].stopNodeTip);

      // Running terminal warning node 'b' -> keeps warnChip intact AND renders compact stop button
      const stopB = all(cards.get('b')).find((el) => el.props && el.props['data-stop-node'] === 'b');
      const warnB = all(cards.get('b')).find((el) => el.props && el.props.style?.border === c.S.warnChip.border);
      assert.ok(stopB, `running terminal warning node renders stop button (${lang}/${direction})`);
      assert.ok(warnB, `running terminal warning node preserves warnChip (${lang}/${direction})`);

      // Done node 'c' -> NO per-node stop button
      const stopC = all(cards.get('c')).find((el) => el.props && el.props['data-stop-node'] === 'c');
      assert.equal(stopC, undefined, `finished node must not render stop button (${lang}/${direction})`);

      // Disabled canvas -> NO per-node stop button even if child status exists
      const storeOff = new Map();
      const cOff = loadClientTestExports(storeOff, stateFixture);
      storeOff.set(cOff.storageKey('lang'), lang);
      storeOff.set(cOff.storageKey(sid), JSON.stringify({ enabled: false, direction, nodes, edges }));
      const disabledTree = cOff.WorkflowCanvas({ sessionId: sid });
      const disabledStops = all(disabledTree).filter((el) => el.props && el.props['data-stop-node']);
      assert.equal(disabledStops.length, 0, `disabled canvas renders zero node stop buttons (${lang}/${direction})`);
    }
  }
});

test('user-stopped nodes display Stopped (not Failed) and condition cards omit redundant green verdict chip when matched', () => {
  const all = (node, out = []) => {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) { node.forEach((n) => all(n, out)); return out; }
    out.push(node);
    if (Array.isArray(node.children)) node.children.forEach((ch) => all(ch, out));
    return out;
  };
  const textOf = (node) => {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (!node || typeof node !== 'object') return '';
    if (Array.isArray(node)) return node.map(textOf).join('');
    return Array.isArray(node.children) ? node.children.map(textOf).join('') : '';
  };

  for (const lang of ['zh', 'en']) {
    const sid = 's-stopped-verdict-' + lang;
    const nodes = [
      { id: 'lead', kind: 'lead', label: 'Lead', task: 'run', x: 0, y: 0 },
      { id: 'a', kind: 'agent', label: 'A', role: 'r1', x: 260, y: 0 },
      { id: 'c_ok', kind: 'condition', label: 'GateOK', role: 'check', x: 520, y: 0 },
      { id: 'c_err', kind: 'condition', label: 'GateErr', role: 'check2', x: 520, y: 200 },
      { id: 'd', kind: 'agent', label: 'D', role: 'r2', x: 780, y: 0 },
    ];
    const edges = [
      { id: 'e1', from: 'lead', to: 'a', type: 'prompt' },
      { id: 'e2', from: 'a', to: 'c_ok', type: 'prompt' },
      { id: 'e3', from: 'c_ok', to: 'd', type: 'prompt', branch: 'true' },
      { id: 'e4', from: 'lead', to: 'c_err', type: 'prompt' },
    ];
    const store = new Map();
    const c = loadClientTestExports(store, {
      statusById: { a: 'running' }, // even if catalog still lags as running, .run.json stopped wins
      runsById: { a: { childId: 'kid-a', label: 'A#a' } },
      runState: {
        status: 'running',
        summary: {
          status: 'running',
          nodes: [{ id: 'a', status: 'stopped', reason: 'stopped-by-user' }],
        },
        decisions: {
          c_ok: { id: 'c_ok', branch: 'true', branches: ['true'], branchLabels: ['通过'], pass: true, reason: 'ok' },
          c_err: { id: 'c_err', branch: '', branches: [], branchLabels: [], pass: false, failed: true, reason: 'boom' },
        },
      },
    });
    store.set(c.storageKey('lang'), lang);
    store.set(c.storageKey(sid), JSON.stringify({ enabled: true, direction: 'lr', nodes, edges }));
    const tree = c.WorkflowCanvas({ sessionId: sid });
    const cards = new Map(all(tree).filter((el) => el.props && el.props['data-node']).map((el) => [el.props['data-node'], el]));

    // User-stopped node 'a' displays '已终止' / 'Stopped', NOT '失败' / 'Failed', and hides stop button
    const cardAText = textOf(cards.get('a'));
    assert.ok(cardAText.includes(c.I18N[lang].stStopped), `stopped node shows stStopped (${lang})`);
    assert.ok(!cardAText.includes(c.I18N[lang].stFailed), `stopped node does not show stFailed (${lang})`);
    assert.equal(all(cards.get('a')).find((el) => el.props && el.props['data-stop-node']), undefined);

    // Matched condition 'c_ok' omits redundant bottom verdict chip
    const verdictOk = all(cards.get('c_ok')).find((el) => el.props && el.props.style?.position === c.S.verdictChip.position && el.props.style?.top === c.S.verdictChip.top);
    assert.equal(verdictOk, undefined, `matched condition omits redundant bottom verdict chip (${lang})`);

    // Failed condition 'c_err' still displays bottom verdict chip so user can inspect error reason
    const verdictErr = all(cards.get('c_err')).find((el) => el.props && el.props.style?.top === c.S.verdictChip.top && el.props.style?.left === c.S.verdictChip.left);
    assert.ok(verdictErr, `failed condition retains verdict chip (${lang})`);
  }
});

test('stale stoppedByUserIds from Run #1 never masks Run #2 running node, stopped condition returns null verdict, and EN markdown uses Stopped', () => {
  const all = (node, out = []) => {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) { node.forEach((n) => all(n, out)); return out; }
    out.push(node);
    if (Array.isArray(node.children)) node.children.forEach((ch) => all(ch, out));
    return out;
  };
  const textOf = (node) => {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (!node || typeof node !== 'object') return '';
    if (Array.isArray(node)) return node.map(textOf).join('');
    return Array.isArray(node.children) ? node.children.map(textOf).join('') : '';
  };

  // 1) conditionVerdictSummary returns null for stopped condition (never 'No match')
  assert.equal(client.conditionVerdictSummary({ id: 'c1', branches: [], failed: false, stopped: true }, 'zh'), null);
  assert.equal(client.conditionVerdictSummary({ id: 'c1', branches: [], failed: false, stopped: true }, 'en'), null);

  // 2) formatRunSummaryMarkdown renders 'Stopped' for node status 'stopped' in EN (not 'Halted')
  const view = client.buildRunSummaryView({
    runState: {
      status: 'done',
      summary: {
        status: 'done',
        startedAt: 1000,
        endedAt: 2000,
        nodes: [{ id: 'a', label: 'A', kind: 'agent', status: 'stopped', reason: 'stopped-by-user', durationMs: 500, runs: 1 }],
      },
    },
    nodes: [{ id: 'lead', kind: 'lead', task: 't' }, { id: 'a', kind: 'agent', label: 'A' }],
    runsById: {},
  });
  const mdEn = client.formatRunSummaryMarkdown(view, 'en');
  assert.ok(mdEn.includes('| Stopped |'), 'EN markdown table renders Stopped for user-stopped node');

  // 3) Stale Run #1 terminal `.run.json` with stopped node 'a' must NOT mask Run #2 when 'a' is running again
  const sid = 's-run2-unmask';
  const nodes = [
    { id: 'lead', kind: 'lead', label: 'Lead', task: 'run', x: 0, y: 0 },
    { id: 'a', kind: 'agent', label: 'A', role: 'r1', x: 260, y: 0 },
  ];
  const edges = [{ id: 'e1', from: 'lead', to: 'a', type: 'prompt' }];
  const store = new Map();
  const c = loadClientTestExports(store, {
    statusById: { a: 'running' },
    runsById: { a: { childId: 'kid-a-run2', label: 'A#a' } },
    runState: {
      status: 'done',
      summary: {
        status: 'done',
        nodes: [{ id: 'a', status: 'stopped', childId: 'kid-a-run1', reason: 'stopped-by-user' }],
      },
    },
  });
  store.set(c.storageKey('lang'), 'en');
  store.set(c.storageKey(sid), JSON.stringify({ enabled: true, direction: 'lr', nodes, edges }));
  const tree = c.WorkflowCanvas({ sessionId: sid });
  const cardA = all(tree).find((el) => el.props && el.props['data-node'] === 'a');
  assert.ok(textOf(cardA).includes(c.I18N.en.stRunning), 'Run #2 running node is not masked by stale Run #1 stopped status');
  assert.ok(all(cardA).find((el) => el.props && el.props['data-stop-node'] === 'a'), 'Run #2 running node exposes stop button');
});

test('deriveLeadStatuses maps terminal-Lead delivery states', () => {
  const c = loadClientTestExports(new Map());
  const nodes = [
    { id: 'lead', kind: 'lead' },
    { id: 'a', kind: 'agent' },
    { id: 'lead2', kind: 'lead' },
  ];
  const edges = [
    { from: 'lead', to: 'a', type: 'prompt' },
    { from: 'a', to: 'lead2', type: 'prompt' },
  ];
  const base = {
    enabled: true,
    nodes,
    edges,
    statusById: { a: 'done' },
    sessionRunning: true,
    reachableIds: new Set(['lead2', 'a']),
  };
  const run = (delivery) => c.deriveLeadStatuses({
    ...base,
    runState: { status: 'done', done: ['lead2'], delivery },
  });

  const pending = run({ state: 'pending', leadId: 'lead2' });
  assert.equal(pending.leadDoneIds.has('lead2'), false);
  assert.equal(pending.leadDeliveryStates.get('lead2'), 'delivering');

  const delivered = run({ state: 'delivered', leadId: 'lead2' });
  assert.equal(delivered.leadDoneIds.has('lead2'), true);
  assert.equal(delivered.leadDeliveryStates.get('lead2'), 'delivered');

  assert.equal(run({ state: 'aborted', leadId: 'lead2' }).leadDeliveryStates.get('lead2'), 'aborted');
  assert.equal(run({ state: 'failed', leadId: 'lead2' }).leadDeliveryStates.get('lead2'), 'failed');
  assert.equal(run({ state: 'incomplete', leadId: 'lead2' }).leadDeliveryStates.get('lead2'), 'failed');
  assert.equal(run({ state: 'empty', leadId: 'lead2' }).leadDeliveryStates.get('lead2'), 'empty');
  assert.equal(run({ state: 'unknown', leadId: 'lead2' }).leadDeliveryStates.get('lead2'), 'unknown');
  assert.equal(run(null).leadDoneIds.has('lead2'), true);
});

test('entryRunButtonState waits for the reply while a terminal-Lead delivery is pending', () => {
  const c = loadClientTestExports(new Map());
  const zh = c.entryRunButtonState({
    enabled: true, task: 'x', sessionRunning: true, waitingLead: null, triggering: false, deliveryPending: true, lang: 'zh',
  });
  assert.equal(zh.state, 'delivering');
  assert.equal(zh.disabled, true);
  assert.ok(zh.label.includes('等待本轮回复'));
  const en = c.entryRunButtonState({
    enabled: true, task: 'x', sessionRunning: true, waitingLead: null, triggering: false, deliveryPending: true, lang: 'en',
  });
  assert.equal(en.state, 'delivering');
  assert.ok(en.label.includes('Awaiting reply'));
});

test('terminal-Lead delivery renders 交付中 without any stop control, then settles by outcome', () => {
  const all = (node, out = []) => {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) { node.forEach((n) => all(n, out)); return out; }
    out.push(node);
    if (Array.isArray(node.children)) node.children.forEach((ch) => all(ch, out));
    return out;
  };
  const textOf = (node) => {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (!node || typeof node !== 'object') return '';
    if (Array.isArray(node)) return node.map(textOf).join('');
    return Array.isArray(node.children) ? node.children.map(textOf).join('') : '';
  };
  const render = (delivery) => {
    const sid = 's-delivery-' + (delivery ? delivery.state : 'legacy');
    const nodes = [
      { id: 'lead', kind: 'lead', label: 'Lead', task: 'run' },
      { id: 'a', kind: 'agent', label: 'A', role: 'r1' },
      { id: 'lead2', kind: 'lead', label: '终审', role: '终审' },
    ];
    const edges = [
      { id: 'e1', from: 'lead', to: 'a', type: 'prompt' },
      { id: 'e2', from: 'a', to: 'lead2', type: 'prompt' },
    ];
    const store = new Map();
    const c = loadClientTestExports(store, {
      statusById: { a: 'done' },
      runState: {
        status: 'done',
        done: ['a', 'lead2'],
        summary: { status: 'done', nodes: [{ id: 'a', status: 'done' }, { id: 'lead2', status: 'done' }] },
        ...(delivery ? { delivery: { ...delivery, leadId: 'lead2' } } : {}),
      },
    });
    store.set(c.storageKey('lang'), 'zh');
    store.set(c.storageKey(sid), JSON.stringify({ enabled: true, direction: 'lr', nodes, edges }));
    return { c, tree: c.WorkflowCanvas({ sessionId: sid }) };
  };

  const pending = render({ state: 'pending' });
  const leadCard = all(pending.tree).find((el) => el.props && el.props['data-node'] === 'lead2');
  assert.ok(textOf(leadCard).includes(pending.c.I18N.zh.stDelivering), 'Lead shows 交付中 while delivery is pending');
  assert.equal(all(pending.tree).find((el) => el.props && el.props['data-stop-node']), undefined, 'no stop control while delivering');
  const entryCard = all(pending.tree).find((el) => el.props && el.props['data-node'] === 'lead');
  assert.ok(textOf(entryCard).includes('等待本轮回复'), 'entry waits for the reply');

  const aborted = render({ state: 'aborted' });
  const abortedLead = all(aborted.tree).find((el) => el.props && el.props['data-node'] === 'lead2');
  assert.ok(textOf(abortedLead).includes(aborted.c.I18N.zh.stDeliveryAborted));
  assert.equal(all(aborted.tree).find((el) => el.props && el.props['data-stop-node']), undefined);
});

test('a terminal run settles stale running node status and hides its stop control', () => {
  const all = (node, out = []) => {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) { node.forEach((n) => all(n, out)); return out; }
    out.push(node);
    if (Array.isArray(node.children)) node.children.forEach((ch) => all(ch, out));
    return out;
  };
  const textOf = (node) => {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (!node || typeof node !== 'object') return '';
    if (Array.isArray(node)) return node.map(textOf).join('');
    return Array.isArray(node.children) ? node.children.map(textOf).join('') : '';
  };
  const sid = 's-terminal-settle';
  const nodes = [
    { id: 'lead', kind: 'lead', label: 'Lead', task: 'run' },
    { id: 'a', kind: 'agent', label: 'A', role: 'r1' },
  ];
  const edges = [{ id: 'e1', from: 'lead', to: 'a', type: 'prompt' }];
  const store = new Map();
  const c = loadClientTestExports(store, {
    statusById: { a: 'running' },
    runsById: { a: { childId: 'kid-a' } },
    runState: {
      status: 'done',
      done: ['a'],
      summary: { status: 'done', nodes: [{ id: 'a', status: 'done', childId: 'kid-a' }] },
    },
  });
  store.set(c.storageKey('lang'), 'zh');
  store.set(c.storageKey(sid), JSON.stringify({ enabled: true, direction: 'lr', nodes, edges }));
  const tree = c.WorkflowCanvas({ sessionId: sid });
  const cardA = all(tree).find((el) => el.props && el.props['data-node'] === 'a');
  assert.ok(textOf(cardA).includes(c.I18N.zh.stDone), 'stale running status settles to done');
  assert.equal(all(tree).find((el) => el.props && el.props['data-stop-node']), undefined, 'no stop on a terminal run');
});

test('an unset node model renders the default (same as main chat) label', () => {
  const all = (node, out = []) => {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) { node.forEach((n) => all(n, out)); return out; }
    out.push(node);
    if (Array.isArray(node.children)) node.children.forEach((ch) => all(ch, out));
    return out;
  };
  const textOf = (node) => {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (!node || typeof node !== 'object') return '';
    if (Array.isArray(node)) return node.map(textOf).join('');
    return Array.isArray(node.children) ? node.children.map(textOf).join('') : '';
  };
  const sid = 's-model-default';
  const nodes = [
    { id: 'lead', kind: 'lead', label: 'Lead', task: 't' },
    { id: 'a', kind: 'agent', label: '继承默认', role: 'r1' },
    { id: 'b', kind: 'agent', label: '显式模型', role: 'r2', provider: 'p', model: 'm' },
  ];
  const edges = [
    { id: 'e1', from: 'lead', to: 'a', type: 'prompt' },
    { id: 'e2', from: 'lead', to: 'b', type: 'prompt' },
  ];
  const store = new Map();
  const c = loadClientTestExports(store, {
    models: [{ provider: 'p', providerName: 'P', model: 'm', modelName: 'M', efforts: [] }],
    modelsLoading: false,
  });
  store.set(c.storageKey('lang'), 'zh');
  store.set(c.storageKey(sid), JSON.stringify({ enabled: true, direction: 'lr', nodes, edges }));
  const tree = c.WorkflowCanvas({ sessionId: sid });
  const cardA = all(tree).find((el) => el.props && el.props['data-node'] === 'a');
  const cardB = all(tree).find((el) => el.props && el.props['data-node'] === 'b');
  assert.ok(textOf(cardA).includes(c.I18N.zh.modelDefaultShort), 'unset model shows the short default label');
  assert.ok(textOf(cardB).includes('M'), 'explicit model keeps its own label');
});

test('default-model nodes take reasoning levels from the main chat model', () => {
  const all = (node, out = []) => {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) { node.forEach((n) => all(n, out)); return out; }
    out.push(node);
    if (Array.isArray(node.children)) node.children.forEach((ch) => all(ch, out));
    return out;
  };
  const textOf = (node) => {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (!node || typeof node !== 'object') return '';
    if (Array.isArray(node)) return node.map(textOf).join('');
    return Array.isArray(node.children) ? node.children.map(textOf).join('') : '';
  };
  const sid = 's-reasoning-default';
  const nodes = [
    { id: 'lead', kind: 'lead', label: 'Lead', task: 't' },
    { id: 'a', kind: 'agent', label: 'A', role: 'r1' },
  ];
  const edges = [{ id: 'e1', from: 'lead', to: 'a', type: 'prompt' }];
  const store = new Map();
  const c = loadClientTestExports(store, {
    models: [{
      provider: 'p',
      providerName: 'P',
      model: 'm',
      modelName: 'M',
      efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }],
    }],
    modelsLoading: false,
    mainSelection: { provider: 'p', model: 'm' },
    openModelFor: 'r:a',
  });
  store.set(c.storageKey('lang'), 'zh');
  store.set(c.storageKey(sid), JSON.stringify({ enabled: true, direction: 'lr', nodes, edges }));
  const tree = c.WorkflowCanvas({ sessionId: sid });
  const cardA = all(tree).find((el) => el.props && el.props['data-node'] === 'a');
  const text = textOf(cardA);
  assert.ok(text.includes('High'), 'main model effort is offered');
  assert.ok(text.includes('Low'), 'main model effort is offered');
  assert.equal(text.includes('Medium'), false, 'generic fallback levels are not used');
  assert.ok(text.includes(c.I18N.zh.modelDefaultShort), 'model stays on the short default label');
  assert.ok(text.includes(c.I18N.zh.defaultEffort), 'reasoning stays on the short default label');
});

test('DeepSeek default-model nodes hide the off reasoning level like the main chat', () => {
  const all = (node, out = []) => {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) { node.forEach((n) => all(n, out)); return out; }
    out.push(node);
    if (Array.isArray(node.children)) node.children.forEach((ch) => all(ch, out));
    return out;
  };
  const textOf = (node) => {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (!node || typeof node !== 'object') return '';
    if (Array.isArray(node)) return node.map(textOf).join('');
    return Array.isArray(node.children) ? node.children.map(textOf).join('') : '';
  };
  const render = (defaultEffort) => {
    const sid = 's-reasoning-off-' + defaultEffort;
    const nodes = [
      { id: 'lead', kind: 'lead', label: 'Lead', task: 't' },
      { id: 'a', kind: 'agent', label: 'A', role: 'r1' },
    ];
    const edges = [{ id: 'e1', from: 'lead', to: 'a', type: 'prompt' }];
    const store = new Map();
    const c = loadClientTestExports(store, {
      models: [{
        provider: 'deepseek-account',
        providerName: 'DeepSeek',
        model: 'deepseek-flash',
        modelName: 'DeepSeek-V4.1-Flash',
        defaultEffort,
        efforts: [{ id: 'off', name: 'Off' }, { id: 'low', name: 'Low' }, { id: 'high', name: 'High' }],
      }],
      modelsLoading: false,
      mainSelection: { provider: 'deepseek-account', model: 'deepseek-flash' },
      openModelFor: 'r:a',
    });
    store.set(c.storageKey('lang'), 'zh');
    store.set(c.storageKey(sid), JSON.stringify({ enabled: true, direction: 'lr', nodes, edges }));
    return { c, tree: c.WorkflowCanvas({ sessionId: sid }) };
  };

  const hidden = render('high');
  const hiddenText = textOf(all(hidden.tree).find((el) => el.props && el.props['data-node'] === 'a'));
  assert.equal(hiddenText.includes('Off'), false, 'off is hidden when it is not the default effort');
  assert.ok(hiddenText.includes('Low'), 'other efforts stay available');

  const exposed = render('off');
  const exposedText = textOf(all(exposed.tree).find((el) => el.props && el.props['data-node'] === 'a'));
  assert.ok(exposedText.includes('Off'), 'off stays visible when the model default is off');
});

test('explicit models show their declared default reasoning effort instead of a generic default', () => {
  const all = (node, out = []) => {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) { node.forEach((n) => all(n, out)); return out; }
    out.push(node);
    if (Array.isArray(node.children)) node.children.forEach((ch) => all(ch, out));
    return out;
  };
  const textOf = (node) => {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (!node || typeof node !== 'object') return '';
    if (Array.isArray(node)) return node.map(textOf).join('');
    return Array.isArray(node.children) ? node.children.map(textOf).join('') : '';
  };
  const render = (model, efforts, defaultEffort) => {
    const sid = 's-reasoning-explicit-' + model;
    const nodes = [
      { id: 'lead', kind: 'lead', label: 'Lead', task: 't' },
      { id: 'a', kind: 'agent', label: 'A', role: 'r1', provider: 'p', model },
    ];
    const edges = [{ id: 'e1', from: 'lead', to: 'a', type: 'prompt' }];
    const store = new Map();
    const c = loadClientTestExports(store, {
      models: [{
        provider: 'p', providerName: 'P', model, modelName: model,
        ...(defaultEffort ? { defaultEffort } : {}),
        efforts,
      }],
      modelsLoading: false,
      openModelFor: 'r:a',
    });
    store.set(c.storageKey('lang'), 'zh');
    store.set(c.storageKey(sid), JSON.stringify({ enabled: true, direction: 'lr', nodes, edges }));
    return { c, tree: c.WorkflowCanvas({ sessionId: sid }) };
  };

  const deepseek = render('m', [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }], 'high');
  const dsText = textOf(all(deepseek.tree).find((el) => el.props && el.props['data-node'] === 'a'));
  assert.ok(dsText.includes('High'), 'declared default effort is shown');
  assert.equal(dsText.includes(deepseek.c.I18N.zh.providerDefault), false, 'no provider default row for a declared default');

  const openai = render('gpt', [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }], undefined);
  const oaText = textOf(all(openai.tree).find((el) => el.props && el.props['data-node'] === 'a'));
  assert.ok(oaText.includes(openai.c.I18N.zh.providerDefault), 'DSH\'s literal Default remains for models without defaultEffort');
});

test('node model menu mirrors DSH provider labels, casing and ordering', () => {
  const c = loadClientTestExports(new Map());
  const groups = [
    { id: 'openai', name: 'openai', models: [{ id: 'gpt', name: 'GPT' }] },
    { id: 'deepseek-official', name: 'DeepSeek API', models: [{ id: 'api', name: 'API' }] },
    { id: 'deepseek-account', name: 'DeepSeek Account', models: [{ id: 'acct', name: 'Account' }] },
  ];
  assert.deepEqual([...c.orderModelGroups(groups)].map((g) => g.id), ['deepseek-account', 'deepseek-official', 'openai']);
  const t = (key) => c.I18N.zh[key];
  assert.equal(c.modelProviderName(groups[2], t), 'DeepSeek 账号');
  assert.equal(c.modelProviderName(groups[1], t), 'DeepSeek API');
  assert.equal(c.modelProviderName(groups[0], t), 'openai');
  assert.equal(c.S.menuHead.textTransform, undefined, 'group headers are not forced to uppercase');
});

test('provider headers re-localize on locale switch without refetching the model catalog', () => {
  const all = (node, out = []) => {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) { node.forEach((n) => all(n, out)); return out; }
    out.push(node);
    if (Array.isArray(node.children)) node.children.forEach((ch) => all(ch, out));
    return out;
  };
  const textOf = (node) => {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (!node || typeof node !== 'object') return '';
    if (Array.isArray(node)) return node.map(textOf).join('');
    return Array.isArray(node.children) ? node.children.map(textOf).join('') : '';
  };
  const render = (lang) => {
    const sid = 's-provider-locale-' + lang;
    const store = new Map();
    const c = loadClientTestExports(store, {
      lang,
      models: [{
        provider: 'deepseek-account', providerName: 'DeepSeek Account',
        model: 'm', modelName: 'M', efforts: [],
      }],
      modelsLoading: false,
      openModelFor: 'a',
    });
    store.set(c.storageKey(sid), JSON.stringify({
      enabled: true,
      direction: 'lr',
      nodes: [
        { id: 'lead', kind: 'lead', label: 'Lead', task: 't' },
        { id: 'a', kind: 'agent', label: 'A', role: 'r1' },
      ],
      edges: [{ id: 'e1', from: 'lead', to: 'a', type: 'prompt' }],
    }));
    const card = all(c.WorkflowCanvas({ sessionId: sid }))
      .find((el) => el.props && el.props['data-node'] === 'a');
    return { c, text: textOf(card) };
  };
  const en = render('en');
  assert.ok(en.text.includes('DeepSeek Account'));
  assert.equal(en.text.includes('DeepSeek 账号'), false);
  const zh = render('zh');
  assert.ok(zh.text.includes('DeepSeek 账号'));
  assert.equal(zh.text.includes('DeepSeek Account'), false);
});

test('a selected comment box renders the same selection highlight style as nodes', () => {
  const sid = 's-comment-selected';
  const nodes = [{ id: 'lead', kind: 'lead', label: 'Lead', task: 't' }];
  const comments = [{ id: 'cm1', x: 20, y: 20, w: 220, h: 140, title: '注释', body: '', color: 'blue', fontSize: 'md' }];
  const store = new Map();
  const c = loadClientTestExports(store, { selectedCommentIds: ['cm1'] });
  store.set(c.storageKey('lang'), 'zh');
  store.set(c.storageKey(sid), JSON.stringify({ enabled: true, direction: 'lr', nodes, edges: [], comments }));
  const tree = c.WorkflowCanvas({ sessionId: sid });
  const all = (node, out = []) => {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) { node.forEach((n) => all(n, out)); return out; }
    out.push(node);
    if (Array.isArray(node.children)) node.children.forEach((ch) => all(ch, out));
    return out;
  };
  const box = all(tree).find((el) => el.props && el.props['data-comment-id'] === 'cm1');
  assert.ok(box, 'comment box is rendered');
  assert.equal(box.props.style.boxShadow, c.S.commentSel.boxShadow);
});

test('workspace session filtering hides archived, subagent and blank sessions by default and sorts newest first', () => {
  const workspace = { workspaceId: 'w1', path: '/tmp/w1', title: 'W1', sessionIds: ['s1', 's2', 's3', 's4', 's5'] };
  const sessionsSnap = {
    byId: {
      s1: { id: 's1', title: 'one', updatedAt: 10, running: false },
      s2: { id: 's2', title: 'two', updatedAt: 30, running: true },
      s3: { id: 's3', title: 'sub', updatedAt: 40, origin: 'subagent' },
      s4: { id: 's4', title: 'blank', updatedAt: 50, blank: true },
      s5: { id: 's5', title: 'side', updatedAt: 60, origin: 'side' },
    },
  };
  const active = client.wfWorkspaceSessions(workspace, sessionsSnap, 'active', ['s1']);
  assert.deepEqual(Array.from(active, (s) => s.id), ['s2']);
  assert.equal(active[0].archived, false);
  const all = client.wfWorkspaceSessions(workspace, sessionsSnap, 'all', ['s1']);
  assert.deepEqual(Array.from(all, (s) => s.id), ['s2', 's1']);
  assert.equal(all[1].archived, true);
  const archived = client.wfWorkspaceSessions(workspace, sessionsSnap, 'archived', ['s1']);
  assert.deepEqual(Array.from(archived, (s) => s.id), ['s1']);
});

test('workspace lookup finds a session by membership, then by cwd, and labels fall back to basename', () => {
  const snapshot = {
    items: [
      { workspaceId: 'w1', path: '/tmp/w1', title: '', sessionIds: ['s1'] },
      { workspaceId: 'w2', path: '/tmp/w2', title: 'Named', sessionIds: [] },
    ],
  };
  assert.equal(client.wfFindWorkspaceForSession(snapshot, 's1', null).workspaceId, 'w1');
  assert.equal(client.wfFindWorkspaceForSession(snapshot, 's9', { cwd: '/tmp/w2' }).workspaceId, 'w2');
  assert.equal(client.wfFindWorkspaceForSession(snapshot, 's9', { cwd: '/tmp/unknown' }), null);
  assert.equal(client.wfWorkspaceLabel(snapshot.items[0]), 'w1');
  assert.equal(client.wfWorkspaceLabel(snapshot.items[1]), 'Named');
});

test('session job labels express new vs inherited session and parallel vs serial relations', () => {
  const jobs = [
    { id: 'j1', seq: 1, workspaceId: 'w1', prompt: 'first task', sessionMode: 'new', relation: 'now' },
    { id: 'j2', seq: 2, workspaceId: 'w1', prompt: 'second task', sessionMode: 'inherit', inheritJobId: 'j1', relation: 'inherit' },
    { id: 'j3', seq: 3, workspaceId: 'w1', prompt: 'third task', sessionMode: 'new', relation: 'afterJob', afterJobId: 'j1' },
    { id: 'j4', seq: 4, workspaceId: 'w1', prompt: 'fourth task', sessionMode: 'new', relation: 'afterSession', afterSessionId: 's1', afterSessionTitle: 'One' },
    { id: 'j5', seq: 5, workspaceId: 'w1', prompt: 'fifth task', sessionMode: 'inherit', inheritSessionId: 's2', relation: 'inherit' },
    { id: 'j6', seq: 6, workspaceId: 'w1', prompt: 'sixth task', sessionMode: 'new', relation: 'afterTask', afterTaskId: 'j1' },
  ];
  const sessionsSnap = { byId: { s1: { id: 's1', title: 'One' }, s2: { id: 's2', title: 'Two' } } };
  assert.equal(client.wfJobRelationLabel(jobs[0], jobs, sessionsSnap, false), '并行 · 立即开始');
  assert.equal(client.wfJobSessionLabel(jobs[1], jobs, sessionsSnap, false), '原会话（任务 #1 的会话）');
  assert.equal(client.wfJobRelationLabel(jobs[1], jobs, sessionsSnap, false), '串行 · 接在任务 #1 后');
  assert.equal(client.wfJobSessionLabel(jobs[2], jobs, sessionsSnap, false), '新会话');
  assert.equal(client.wfJobRelationLabel(jobs[2], jobs, sessionsSnap, false), '串行 · 等任务 #1 结束');
  assert.equal(client.wfJobRelationLabel(jobs[3], jobs, sessionsSnap, false), '串行 · 等会话「One」结束');
  assert.equal(client.wfJobSessionLabel(jobs[4], jobs, sessionsSnap, false), '原会话「Two」');
  assert.equal(client.wfJobRelationLabel(jobs[4], jobs, sessionsSnap, false), '串行 · 在该会话中排队');
  assert.equal(client.wfJobRelationLabel(jobs[1], jobs, sessionsSnap, true), 'Serial · after task #1');
  assert.equal(client.wfJobRelationLabel(jobs[5], jobs, sessionsSnap, false), '串行 · 等任务 #1 结束后');
  assert.equal(client.wfJobRelationLabel(jobs[5], jobs, sessionsSnap, true), 'Serial · wait for task #1 to finish');
  assert.equal(client.wfJobSessionLabel({ sessionMode: 'inherit', inheritJobId: 'j1' }, jobs, sessionsSnap, true), "Queue in task #1's session");
  assert.equal(client.wfJobPromptShort('  a very long prompt that should be shortened  ', 10), 'a very lon…');
});

test('active task references protect a job from removal', () => {
  const jobs = [
    { id: 'a', status: 'launched' },
    { id: 'b', status: 'waiting', afterJobId: 'a' },
    { id: 'c', status: 'waiting', inheritJobId: 'a' },
    { id: 'd', status: 'failed', afterJobId: 'a' },
    { id: 'e', status: 'waiting', afterTaskId: 'a' },
  ];
  assert.equal(client.wfJobIsReferenced('a', jobs), true);
  assert.equal(client.wfJobIsReferenced('b', jobs), false);
});

test('task dependency chains include afterTask and can be checked for cycles', () => {
  const jobs = [
    { id: 'a', seq: 1, status: 'launched' },
    { id: 'b', seq: 2, status: 'waiting', afterTaskId: 'a' },
    { id: 'c', seq: 3, status: 'waiting', afterTaskId: 'b' },
  ];
  assert.equal(client.wfJobDependsOn('c', 'a', jobs), true);
  assert.equal(client.wfJobDependsOn('c', 'b', jobs), true);
  assert.equal(client.wfJobDependsOn('a', 'c', jobs), false);
});

test('session task outcomes follow the durable turn/end reason', () => {
  assert.deepEqual({ ...client.wfJobTurnOutcome({ kind: 'completed' }, 'zh') }, { status: 'done', error: '' });
  assert.deepEqual({ ...client.wfJobTurnOutcome({ kind: 'aborted' }, 'zh') }, { status: 'cancelled', error: '' });
  const failed = client.wfJobTurnOutcome({ kind: 'error', error: { message: 'quota exhausted' } }, 'en');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'quota exhausted');
  for (const kind of ['blocked', 'max-tokens', 'interrupted', 'forked', 'unknown']) {
    const outcome = client.wfJobTurnOutcome({ kind }, 'zh');
    assert.equal(outcome.status, 'failed', kind + ' must not look completed');
    assert.ok(outcome.error, kind + ' carries a visible reason');
  }
});

test('task prompt correlation uses the request id and its claiming turn', () => {
  const events = [
    { type: 'turn/start', seq: 1, data: { turn: 4 } },
    { type: 'user/message', seq: 2, data: { source: { kind: 'user', rpcId: 'other' } } },
    { type: 'turn/end', seq: 3, data: { turn: 4, reason: { kind: 'completed' } } },
    { type: 'turn/start', seq: 4, data: { turn: 5 } },
    { type: 'user/message', seq: 5, data: { source: { kind: 'user', rpcId: 'mine' } } },
  ];
  assert.deepEqual({ ...client.wfJobPromptTurn(events, 'mine') }, { seq: 5, turn: 5 });
  assert.equal(client.wfJobPromptTurn(events, 'missing'), null);
});

test('completed task records survive normalization with their correlation fields', () => {
  const job = client.wfNormalizeJob({
    id: 'j-done', prompt: 'finished', status: 'done', requestId: 'req-1',
    promptSeq: 7, turnNumber: 3, endedAt: 12345,
  });
  assert.equal(job.status, 'done');
  assert.equal(job.requestId, 'req-1');
  assert.equal(job.promptSeq, 7);
  assert.equal(job.turnNumber, 3);
  assert.equal(job.endedAt, 12345);
});

test('each mounted task composer gets its own radio group', () => {
  const first = client.wfRadioGroupPrefix();
  const second = client.wfRadioGroupPrefix();
  assert.notEqual(first, second);
  assert.match(first, /^wf-radio-/);
});

test('editing a waiting task keeps its identity, persists new fields, and rejects circular waits', async () => {
  const key = 'dsh-workflow-canvas:v1:session-jobs';
  const store = new Map([[key, JSON.stringify([
    { id: 'j1', seq: 1, workspaceId: 'w1', prompt: 'old text', sessionMode: 'new', relation: 'now', status: 'waiting', createdAt: 1 },
    { id: 'j2', seq: 2, workspaceId: 'w1', prompt: 'second', sessionMode: 'new', relation: 'afterTask', afterTaskId: 'j1', status: 'waiting', createdAt: 2 },
  ])]]);
  const c = loadClientTestExports(store);
  await assert.rejects(
    () => c.wfUpdateWaitingJob('j1', { prompt: 'loop', sessionMode: 'new', relation: 'afterTask', afterTaskId: 'j2', lang: 'zh' }),
    /循环等待/,
  );
  await assert.rejects(
    () => c.wfUpdateWaitingJob('j1', { prompt: 'missing target', sessionMode: 'new', relation: 'afterTask', lang: 'zh' }),
    /要等待的任务/,
  );
  const updated = await c.wfUpdateWaitingJob('j1', {
    prompt: 'new text', sessionMode: 'new', relation: 'afterSession', afterSessionId: 's1', afterSessionTitle: 'One', lang: 'zh',
  });
  assert.equal(updated.prompt, 'new text');
  assert.equal(updated.relation, 'afterSession');
  assert.equal(updated.afterSessionId, 's1');
  assert.equal(updated.afterTaskId, '');
  const stored = JSON.parse(store.get(key)).find((j) => j.id === 'j1');
  assert.equal(stored.prompt, 'new text');
  assert.equal(stored.relation, 'afterSession');
  assert.equal(stored.status, 'waiting');
  assert.equal(stored.seq, 1);
});

test('editing a waiting task keeps a model choice only when it runs in a new session', async () => {
  const key = 'dsh-workflow-canvas:v1:session-jobs';
  const store = new Map([[key, JSON.stringify([
    { id: 'j1', seq: 1, workspaceId: 'w1', prompt: 'old text', sessionMode: 'new', relation: 'now', status: 'waiting', createdAt: 1 },
  ])]]);
  const c = loadClientTestExports(store);
  const model = { provider: 'p', model: 'm', reasoningEffort: 'high' };
  const queued = await c.wfUpdateWaitingJob('j1', {
    prompt: 'queue in s1', sessionMode: 'inherit', inheritSessionId: 's1', relation: 'afterSession',
    afterSessionId: 's1', model, lang: 'zh',
  });
  assert.equal(queued.sessionMode, 'inherit');
  assert.equal(queued.model, null);
  let stored = JSON.parse(store.get(key)).find((j) => j.id === 'j1');
  assert.equal(stored.model, null);
  const fresh = await c.wfUpdateWaitingJob('j1', {
    prompt: 'fresh session', sessionMode: 'new', relation: 'afterSession', afterSessionId: 's1',
    model, lang: 'zh',
  });
  assert.equal(fresh.model.provider, 'p');
  assert.equal(fresh.model.model, 'm');
  assert.equal(fresh.model.reasoningEffort, 'high');
  stored = JSON.parse(store.get(key)).find((j) => j.id === 'j1');
  assert.equal(stored.model.reasoningEffort, 'high');
});

test('workspace refresh resolves the existing workspace by path and skips unknown ids', async () => {
  const calls = [];
  const svc = {
    list: { getSnapshot: () => ({ items: [{ workspaceId: 'w1', path: '/tmp/w1' }] }) },
    create: async (input) => { calls.push(input); },
  };
  await client.wfRefreshWorkspaceView('w1', svc);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/tmp/w1');
  await client.wfRefreshWorkspaceView('w2', svc);
  assert.equal(calls.length, 1);
  await client.wfRefreshWorkspaceView('', svc);
  assert.equal(calls.length, 1);
});

test('a new task session goes to the top of the sidebar manual order without staying pinned', async () => {
  const calls = [];
  const ui = {
    pinSession: async (sessionId) => { calls.push(['pin', sessionId]); },
    unpinSession: async (sessionId) => { calls.push(['unpin', sessionId]); },
  };
  assert.equal(await client.wfRevealTaskSession('session-1', ui), true);
  assert.deepEqual(calls.map((call) => call.join(':')), ['pin:session-1', 'unpin:session-1']);
  const denied = {
    pinSession: async () => { throw new Error('denied'); },
    unpinSession: async () => { throw new Error('must not run'); },
  };
  assert.equal(await client.wfRevealTaskSession('session-2', denied), false);
  let unpinAttempts = 0;
  const retryUnpin = {
    pinSession: async () => {},
    unpinSession: async () => {
      unpinAttempts += 1;
      if (unpinAttempts === 1) throw new Error('transient');
    },
  };
  assert.equal(await client.wfRevealTaskSession('session-3', retryUnpin), true);
  assert.equal(unpinAttempts, 2);
  assert.equal(await client.wfRevealTaskSession('session-4', {}), false);
  assert.equal(await client.wfRevealTaskSession('', ui), false);
});

test('wait target search matches labels and IDs and keeps the full list for an empty query', () => {
  const options = [
    { value: 'session:s1', label: '本会话 · 重构公共函数至 utils 模块', id: 'session-5e57cfcd-5c0d-4411-9e3d-4bb453fbb940' },
    { value: 'job:j1', label: '任务 #1（等待中）', id: 'jmxr6hwnt74u3', search: 'jmxr6hwnt74u3 session-08419baf-535c-4f1c-a4eb-80273f2951c3' },
  ];
  assert.equal(client.wfFilterChoices(options, '').length, 2);
  assert.equal(client.wfFilterChoices(options, '   ').length, 2);
  assert.equal(client.wfFilterChoices(options, 'utils')[0].value, 'session:s1');
  assert.equal(client.wfFilterChoices(options, '08419baf')[0].value, 'job:j1');
  assert.equal(client.wfFilterChoices(options, 'jmxr6')[0].value, 'job:j1');
  assert.equal(client.wfFilterChoices(options, 'no-such-target').length, 0);
});

test('workflow tab intent defaults to the workspace home and maps a marked session to its view', () => {
  assert.equal(typeof client.wfSetPanelIntent, 'function');
  assert.equal(typeof client.wfConsumePanelIntent, 'function');
  assert.equal(client.wfConsumePanelIntent('s1'), null);
  client.wfSetPanelIntent('s1', 'board', 'w1');
  const intent = client.wfConsumePanelIntent('s1');
  assert.equal(intent.view, 'board');
  assert.equal(intent.workspaceId, 'w1');
  assert.equal(intent.editJobId, '');
  assert.equal(intent.seed, null);
  const seed = { workspaceId: 'w1', nonce: 1, sessionMode: 'new', relation: 'afterTask', afterTaskId: 'j14' };
  client.wfSetPanelIntent('s1', 'board', 'w1', { editJobId: 'j14', seed });
  const focused = client.wfConsumePanelIntent('s1');
  assert.equal(focused.editJobId, 'j14');
  assert.equal(focused.seed.afterTaskId, 'j14');
  assert.equal(client.wfConsumePanelIntent('s1'), null);
});

test('header icon closes the panel only when this session shows the Workflow tab expanded', () => {
  const calls = [];
  const state = {
    expanded: true,
    mounted: 's1',
    active: { id: 'wf-tab', kind: 'workflow', contentId: 'x', title: 'Workflow' },
  };
  const sr = {
    isExpanded: () => state.expanded,
    active: () => state.active,
    mounted: { getSnapshot: () => state.mounted },
    hide: (id) => { calls.push(['hide', id]); state.expanded = false; },
  };
  assert.equal(client.wfWorkflowPanelIsOpen(sr, 's1'), true);
  assert.equal(client.wfCloseWorkflowPanel(sr, 's1'), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'hide');
  assert.equal(calls[0][1], 'wf-tab');

  state.expanded = true;
  state.active = { id: 'files-tab', kind: 'files' };
  assert.equal(client.wfWorkflowPanelIsOpen(sr, 's1'), false);
  assert.equal(client.wfCloseWorkflowPanel(sr, 's1'), false);
  state.active = { id: 'wf-tab', kind: 'workflow' };
  state.mounted = 's2';
  assert.equal(client.wfWorkflowPanelIsOpen(sr, 's1'), false);
  state.mounted = 's1';
  state.expanded = false;
  assert.equal(client.wfWorkflowPanelIsOpen(sr, 's1'), false);

  state.expanded = true;
  const sr2 = {
    isExpanded: () => true,
    active: () => ({ id: 'wf-tab', kind: 'workflow' }),
    mounted: { getSnapshot: () => 's1' },
    toggleExpanded: () => calls.push(['toggle']),
  };
  assert.equal(client.wfCloseWorkflowPanel(sr2, 's1'), true);
  assert.equal(calls[calls.length - 1][0], 'toggle');
  assert.equal(client.wfCloseWorkflowPanel(null, 's1'), false);
});

test('panel intent requests reach a mounted view and stay consumable for a cold mount', () => {
  const seen = [];
  const off = client.wfSubscribePanelIntent((rec) => seen.push(rec));
  client.wfRequestPanelIntent('s1', 'board', 'w1');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].sessionId, 's1');
  assert.equal(seen[0].view, 'board');
  assert.equal(seen[0].workspaceId, 'w1');
  assert.equal(client.wfConsumePanelIntent('s1').view, 'board');
  off();
  client.wfRequestPanelIntent('s1', 'board', 'w1');
  assert.equal(seen.length, 1);
  client.wfConsumePanelIntent('s1');
  const offAgain = client.wfSubscribePanelIntent((rec) => seen.push(rec));
  const seed = { workspaceId: 'w1', nonce: 2, sessionMode: 'inherit', inheritTarget: 'job:j14', relation: 'afterTask', afterTaskId: 'j14' };
  client.wfRequestPanelIntent('s1', 'board', 'w1', { seed });
  assert.equal(seen.length, 2);
  assert.equal(seen[1].seed.inheritTarget, 'job:j14');
  assert.equal(client.wfConsumePanelIntent('s1').seed.nonce, 2);
  offAgain();
  client.wfConsumePanelIntent('s1');
});

test('the Workflow tab consumes task-focus and chain-seed panel intents', () => {
  const all = (t) => (Array.isArray(t) ? t.flatMap(all) : (t && typeof t === 'object' ? [t, ...all(t.children)] : []));
  const c1 = loadClientTestExports();
  c1.wfSetPanelIntent('s1', 'board', 'w1', { editJobId: 'j14' });
  const tree1 = c1.WorkflowShell({ sessionId: 's1' });
  const board1 = all(tree1).find((e) => e.type && e.type.name === 'WfBoard');
  assert.ok(board1);
  assert.equal(board1.props.editJobId, 'j14');
  const c2 = loadClientTestExports();
  const seed = { workspaceId: 'w1', nonce: 3, sessionMode: 'new', relation: 'afterTask', afterTaskId: 'j14' };
  c2.wfSetPanelIntent('s1', 'board', 'w1', { seed });
  const tree2 = c2.WorkflowShell({ sessionId: 's1' });
  const board2 = all(tree2).find((e) => e.type && e.type.name === 'WfBoard');
  assert.ok(board2);
  assert.equal(board2.props.seed.afterTaskId, 'j14');
});

test('task composer defaults to a new session and serial after the current session', () => {
  const inside = client.wfJobComposerDefaults('s1');
  assert.equal(inside.sessionMode, 'new');
  assert.equal(inside.relation, 'afterSession');
  assert.equal(inside.afterSessionId, 's1');
  assert.equal(inside.inheritTarget, 'session:s1');
  const outside = client.wfJobComposerDefaults('');
  assert.equal(outside.sessionMode, 'new');
  assert.equal(outside.relation, 'now');
  assert.equal(outside.afterSessionId, '');
  assert.equal(outside.inheritTarget, '');
});

test('task composer renders the DSH composer surface with plus/send controls and paste/drop target', () => {
  const tree = client.WfJobComposer({
    workspaceId: 'w1', anchorSessionId: 's1', anchorSessionTitle: 'S', lang: 'zh',
    portal: null, seed: null, onSeedConsumed: null,
  });
  const seen = [];
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(visit); return; }
    seen.push(node);
    if (Array.isArray(node.children)) node.children.forEach(visit);
  };
  visit(tree);
  const textarea = seen.find((el) => el.type === 'textarea');
  assert.ok(textarea, 'textarea rendered');
  assert.equal(textarea.props.className, 'dsh-wc-composer-input');
  assert.equal(textarea.props.rows, 1);
  const card = seen.find((el) => el.type === 'div' && el.props && el.props.className === 'dsh-wc-composer');
  assert.ok(card, 'composer card rendered');
  assert.equal(card.props['data-composer-card'], '', 'card is the drag/paste target');
  assert.equal(typeof card.props.onPaste, 'function');
  assert.equal(typeof card.props.onDrop, 'function');
  const add = seen.find((el) => el.type === 'button' && el.props && el.props.className === 'dsh-wc-composer-add');
  assert.ok(add, 'round plus button rendered');
  const send = seen.find((el) => el.type === 'button' && el.props && el.props.className === 'dsh-wc-composer-primary');
  assert.ok(send, 'round send button rendered');
  assert.equal(add.props['aria-label'], '添加图片或文件');
  assert.equal(send.props['aria-label'], '确认');
  const fileInput = seen.find((el) => el.type === 'input' && el.props && el.props.type === 'file');
  assert.ok(fileInput, 'hidden file input rendered');
  assert.equal(fileInput.props.style.display, 'none');
  const picker = seen.find((el) => el.type === client.WfTaskModelPicker);
  assert.ok(picker, 'model picker wired into the composer toolbar');
  const pickerTree = client.WfTaskModelPicker(picker.props);
  const pickerSeen = [];
  (function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    pickerSeen.push(node);
    if (Array.isArray(node.children)) node.children.forEach(walk);
  })(pickerTree);
  const modelButton = pickerSeen.find((el) => el.type === 'button' && el.props && el.props.className === 'dsh-wc-model-trigger');
  assert.ok(modelButton, 'model picker rendered for a new-session task');
  assert.ok(!modelButton.props.disabled, 'model picker is enabled for a new-session task');
});

test('task model choice is stored for new sessions, dropped when queuing into a session, and survives normalization', () => {
  const sel = { provider: 'p', model: 'm', reasoningEffort: 'high' };
  assert.deepEqual({ ...client.wfNormalizeModelSelection(sel) }, sel);
  assert.equal(client.wfNormalizeModelSelection({ provider: '', model: 'm' }), null);
  assert.equal(client.wfNormalizeModelSelection(null), null);
  const parallel = client.wfJobComposerInput({
    workspaceId: 'w1', prompt: 'p', runMode: 'parallel', sessionMode: 'new', model: sel,
  });
  assert.equal(parallel.model.provider, 'p');
  assert.equal(parallel.model.model, 'm');
  assert.equal(parallel.model.reasoningEffort, 'high');
  const inherit = client.wfJobComposerInput({
    workspaceId: 'w1', prompt: 'p', runMode: 'serial', sessionMode: 'inherit',
    inheritTarget: 'session:s1', relation: 'afterSession', afterSessionId: 's1', model: sel,
  });
  assert.equal(inherit.model, null);
  const job = client.wfNormalizeJob({
    id: 'j1', workspaceId: 'w1', prompt: 'p', status: 'waiting', model: sel,
  });
  assert.equal(job.model.provider, 'p');
  assert.equal(job.model.model, 'm');
  assert.equal(job.model.reasoningEffort, 'high');
  const legacy = client.wfNormalizeJob({ id: 'j2', workspaceId: 'w1', prompt: 'p', status: 'waiting' });
  assert.equal(legacy.model, null);
});

test('task composer shows a read-only follow-session model chip when queuing into a session', () => {
  const tree = client.WfJobComposer({
    workspaceId: 'w1', anchorSessionId: 's1', anchorSessionTitle: 'S', lang: 'zh',
    portal: null,
    seed: { sessionMode: 'inherit', inheritTarget: 'session:s2', relation: 'afterSession', afterSessionId: 's1' },
    onSeedConsumed: null,
  });
  const seen = [];
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(visit); return; }
    seen.push(node);
    if (Array.isArray(node.children)) node.children.forEach(visit);
  };
  visit(tree);
  const picker = seen.find((el) => el.type === client.WfTaskModelPicker);
  assert.ok(picker, 'model picker wired into the composer toolbar');
  const pickerTree = client.WfTaskModelPicker(picker.props);
  const pickerSeen = [];
  (function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    pickerSeen.push(node);
    if (Array.isArray(node.children)) node.children.forEach(walk);
  })(pickerTree);
  const modelButton = pickerSeen.find((el) => el.type === 'button' && el.props && el.props.className === 'dsh-wc-model-trigger');
  assert.ok(modelButton, 'model chip rendered for an inherit task');
  assert.equal(modelButton.props.disabled, true, 'inherit task model chip is not editable');
  const texts = pickerSeen.flatMap((el) => (Array.isArray(el.children) ? el.children : [])).filter((c) => typeof c === 'string');
  assert.ok(texts.includes('跟随会话'), 'inherit chip explains where the model comes from');
});

test('model helpers resolve catalog entries, visible efforts, and provider labels', () => {
  const groups = [
    {
      id: 'openai', name: 'OpenAI',
      models: [{ id: 'gpt', name: 'GPT', reasoning: { efforts: [{ id: 'high', name: 'High' }], defaultEffort: 'high' } }],
    },
    {
      id: 'deepseek-account', name: 'DeepSeek',
      models: [{ id: 'ds', name: 'DeepSeek', reasoning: { efforts: [{ id: 'off' }, { id: 'high', name: 'High' }], defaultEffort: 'high' } }],
    },
  ];
  const openaiEntry = client.wfModelEntry({ provider: 'openai', model: 'gpt' }, groups);
  assert.equal(openaiEntry.modelName, 'GPT');
  assert.equal(openaiEntry.defaultEffort, 'high');
  assert.deepEqual(Array.from(client.wfModelEfforts(openaiEntry), (effort) => effort.id), ['high']);
  const accountEntry = client.wfModelEntry({ provider: 'deepseek-account', model: 'ds' }, groups);
  assert.deepEqual(Array.from(client.wfModelEfforts(accountEntry), (effort) => effort.id), ['high']);
  assert.equal(client.wfModelEntry({ provider: 'missing', model: 'gpt' }, groups), null);
  assert.equal(client.wfModelEntry(null, groups), null);
  assert.equal(client.wfModelGroupName(groups[1], true), 'DeepSeek Account');
  assert.equal(client.wfModelGroupName({ id: 'x', name: 'X' }, false), 'X');
});

test('attachment badge and drag helpers classify files outside the composer component', () => {
  assert.equal(client.wfAttachmentBadge('report.final.pdf'), 'PDF');
  assert.equal(client.wfAttachmentBadge('archive.tar.gz'), 'GZ');
  assert.equal(client.wfAttachmentBadge('.env'), 'FILE');
  assert.equal(client.wfAttachmentBadge('README'), 'FILE');
  assert.equal(client.wfDragHasFiles({ dataTransfer: { types: ['application/x-dsh-file'], files: [] } }), true);
  assert.equal(client.wfDragHasFiles({ dataTransfer: { types: ['Files'], files: [] } }), true);
  assert.equal(client.wfDragHasFiles({ dataTransfer: { types: ['text/plain'], files: [] } }), false);
  assert.equal(client.wfReadDshFileDrag({ types: ['text/plain'] }), null);
});

test('task lists sort newest first while composer option lists stay chronological', () => {
  const jobs = [
    { id: 'j1', seq: 1, workspaceId: 'w1' },
    { id: 'j3', seq: 3, workspaceId: 'w1' },
    { id: 'j2', seq: 2, workspaceId: 'w1' },
  ];
  assert.equal(Array.from(client.wfSortJobsNewestFirst(jobs), (j) => j.seq).join(','), '3,2,1');
  assert.equal(Array.from(client.wfSortJobsBySeq(jobs), (j) => j.seq).join(','), '1,2,3');
});

test('sidebar queued count includes waiting and launching jobs, newest first', () => {
  assert.equal(client.WF_QUEUE_PANEL_ID, 'session-jobs');
  const jobs = [
    { id: 'j1', seq: 1, status: 'waiting' },
    { id: 'j2', seq: 2, status: 'done' },
    { id: 'j3', seq: 3, status: 'launching' },
    { id: 'j4', seq: 4, status: 'launched' },
    { id: 'j5', seq: 5, status: 'waiting' },
    { id: 'j6', seq: 6, status: 'failed' },
    { id: 'j7', seq: 7, status: 'cancelled' },
  ];
  assert.equal(Array.from(client.wfQueuedJobs(jobs), (j) => j.id).join(','), 'j5,j3,j1');
  assert.equal(client.wfQueuedJobs([]).length, 0);
  assert.equal(client.wfQueuedJobs([{ id: 'j8', seq: 8, status: 'launching' }]).length, 1);
});

test('chaining from a waiting task prefills a successor or a queued successor in its future session', () => {
  const waiting = { id: 'j2', seq: 2, workspaceId: 'w1', status: 'waiting', sessionId: '' };
  const after = client.wfJobChainSeed(waiting, 'afterTask', 'w1', 7);
  assert.equal(after.workspaceId, 'w1');
  assert.equal(after.nonce, 7);
  assert.equal(after.sessionMode, 'new');
  assert.equal(after.relation, 'afterTask');
  assert.equal(after.afterTaskId, 'j2');
  assert.equal(after.inheritTarget, '');
  const inherit = client.wfJobChainSeed(waiting, 'inherit', 'w1', 8);
  assert.equal(inherit.sessionMode, 'inherit');
  assert.equal(inherit.inheritTarget, 'job:j2');
  assert.equal(inherit.relation, 'afterTask');
  assert.equal(inherit.afterTaskId, 'j2');
  assert.equal(client.wfJobChainSeed(null, 'afterTask', 'w1', 9), null);
  assert.equal(client.wfJobChainSeed({}, 'inherit', 'w1', 9), null);
});

test('serial queue-in keeps wait target and destination as two independent links', () => {
  const link = client.wfJobRelationInput({
    sessionMode: 'inherit', relation: 'afterTask', afterTaskId: 'j1',
    inheritJobId: 'j2', inheritSessionId: '', afterSessionId: '',
  });
  assert.equal(link.sessionMode, 'inherit');
  assert.equal(link.relation, 'afterTask');
  assert.equal(link.afterTaskId, 'j1');
  assert.equal(link.inheritJobId, 'j2');
  const sessionLink = client.wfJobRelationInput({
    sessionMode: 'inherit', relation: 'afterSession', afterSessionId: 's1',
    inheritSessionId: 's2', inheritJobId: '',
  });
  assert.equal(sessionLink.relation, 'afterSession');
  assert.equal(sessionLink.afterSessionId, 's1');
  assert.equal(sessionLink.inheritSessionId, 's2');
  const restored = client.wfJobComposerInitialState({
    id: 'j10', sessionMode: 'inherit', relation: 'afterTask', afterTaskId: 'j1',
    inheritJobId: 'j2', inheritSessionId: '',
  }, null, 's1');
  assert.equal(restored.sessionMode, 'inherit');
  assert.equal(restored.relation, 'afterTask');
  assert.equal(restored.afterTaskId, 'j1');
  assert.equal(restored.inheritTarget, 'job:j2');
  // Legacy inherit records had no wait target; normalization keeps them runnable.
  const legacy = client.wfNormalizeJob({
    id: 'j9', prompt: 'old queue', sessionMode: 'inherit', relation: 'inherit',
    inheritSessionId: 's1', status: 'waiting',
  });
  assert.equal(legacy.relation, 'now');
});

test('serial queue-in waits for its target before joining the destination session', () => {
  const key = 'dsh-workflow-canvas:v1:session-jobs';
  const queueJob = {
    id: 'q', seq: 3, workspaceId: 'w1', prompt: 'queue',
    status: 'waiting', sessionMode: 'inherit', relation: 'afterTask',
    afterTaskId: 'src', inheritJobId: 'dest', inheritSessionId: '',
  };
  const store = new Map([[key, JSON.stringify([
    { id: 'src', seq: 1, workspaceId: 'w1', prompt: 'source', status: 'launched', sessionId: 's1' },
    { id: 'dest', seq: 2, workspaceId: 'w1', prompt: 'dest', status: 'launched', sessionId: 's2' },
    queueJob,
  ])]]);
  const c = loadClientTestExports(store);
  const state = c.wfJobDependencyState(queueJob);
  assert.equal(state.waiting, true, 'wait target still running blocks the queue-in task');
  assert.ok(!state.ready && !state.idle && !state.failure);
  const missing = c.wfJobDependencyState({ ...queueJob, inheritJobId: '', inheritSessionId: '' });
  assert.ok(missing.failure, 'destination session is required');
  const legacy = c.wfJobDependencyState({ ...queueJob, relation: 'now' });
  assert.equal(legacy.ready, true, 'a legacy inherit without a wait target queues immediately');
});

test('a waiting task treats a missing target session as finished instead of waiting forever', () => {
  const key = 'dsh-workflow-canvas:v1:session-jobs';
  const store = new Map([[key, JSON.stringify([
    { id: 'j7', seq: 7, workspaceId: 'w1', prompt: 'source', sessionMode: 'new', relation: 'now', status: 'done', sessionId: 's-gone', promptSeq: 4, launchedAt: 1 },
    { id: 'j14', seq: 14, workspaceId: 'w1', prompt: 'later', sessionMode: 'new', relation: 'afterTask', afterTaskId: 'j7', status: 'waiting' },
    { id: 'j15', seq: 15, workspaceId: 'w1', prompt: 'after a session', sessionMode: 'new', relation: 'afterSession', afterSessionId: 's-gone', status: 'waiting' },
  ])]]);
  const c = loadClientTestExports(store);
  const jobs = JSON.parse(store.get(key)).map((j) => c.wfNormalizeJob(j));
  const afterTask = jobs.find((j) => j.id === 'j14');
  const afterSession = jobs.find((j) => j.id === 'j15');
  const missing = () => ({ ready: true, known: false, running: false });
  const loading = () => ({ ready: false, known: false, running: false });
  const running = () => ({ ready: true, known: true, running: true });
  assert.equal(c.wfJobDependencyState(afterTask, missing).idle, true, 'a deleted/predecessor session no longer blocks');
  assert.ok(!c.wfJobDependencyState(afterTask, missing).waiting);
  assert.equal(c.wfJobDependencyState(afterSession, missing).idle, true, 'a deleted wait-for session no longer blocks');
  assert.equal(c.wfJobDependencyState(afterTask, loading).waiting, true, 'a loading catalog must not release the task early');
  assert.equal(c.wfJobDependencyState(afterSession, loading).waiting, true);
  assert.equal(c.wfJobDependencyState(afterTask, running).waiting, true, 'a running session still blocks');
  assert.equal(c.wfJobDependencyState(afterTask, () => ({ ready: true, known: true, running: false })).idle, true);
  assert.equal(c.wfJobWaitTarget(afterTask).id, 'j7');
});

test('a task view reconciles storage changes that arrive without a storage event', () => {
  const key = 'dsh-workflow-canvas:v1:session-jobs';
  const store = new Map([[key, JSON.stringify([
    { id: 'j1', seq: 1, workspaceId: 'w1', prompt: 'first', sessionMode: 'new', relation: 'now', status: 'waiting' },
  ])]]);
  const reader = loadClientTestExports(store);
  const writer = loadClientTestExports(store);
  writer.wfPatchJob('j1', { status: 'done' });
  assert.equal(JSON.parse(store.get(key))[0].status, 'done');
  // A second plugin instance in the same document receives no storage event.
  assert.equal(reader.wfFindJob('j1').status, 'waiting', 'stale reader keeps its old snapshot');
  assert.equal(reader.wfReconcileJobsFromStorage(), true);
  assert.equal(reader.wfFindJob('j1').status, 'done');
  assert.equal(reader.wfReconcileJobsFromStorage(), false, 'unchanged storage is not reparsed repeatedly');
  reader.wfRemoveJob('j1');
  assert.ok(!JSON.parse(store.get(key)).some((j) => j.id === 'j1'), 'refreshed reader can remove the completed task');
});

test('deleted masks reconcile storage without an event and are not lost by a stale writer', () => {
  const jobsKey = 'dsh-workflow-canvas:v1:session-jobs';
  const tombstoneKey = 'dsh-workflow-canvas:v1:session-job-tombstones';
  const store = new Map([[jobsKey, JSON.stringify([
    { id: 'a', seq: 1, workspaceId: 'w1', prompt: 'A', sessionMode: 'new', relation: 'now', status: 'done', sessionId: 'sA' },
    { id: 'b', seq: 2, workspaceId: 'w1', prompt: 'B', sessionMode: 'new', relation: 'afterTask', afterTaskId: 'a', status: 'done', sessionId: 'sB' },
    { id: 'c', seq: 3, workspaceId: 'w1', prompt: 'C', sessionMode: 'new', relation: 'afterTask', afterTaskId: 'b', status: 'done', sessionId: 'sC' },
    { id: 'd', seq: 4, workspaceId: 'w1', prompt: 'D', sessionMode: 'new', relation: 'now', status: 'done', sessionId: 'sD' },
  ])]]);
  const reader = loadClientTestExports(store);
  const stale = loadClientTestExports(store);
  const writer = loadClientTestExports(store);
  writer.wfRemoveJob('c');
  assert.deepEqual(JSON.parse(store.get(tombstoneKey)).map((t) => t.id), ['c']);
  assert.equal(reader.wfReconcileJobTombstonesFromStorage(), true);
  assert.equal(reader.wfReconcileJobTombstonesFromStorage(), false);
  stale.wfRemoveJob('d');
  assert.deepEqual(JSON.parse(store.get(tombstoneKey)).map((t) => t.id), ['c'],
    'a stale instance reconciles tombstones before writing the chain it changes');
});

test('the "now" action drops the wait target but refuses an unready queue destination', async () => {
  const key = 'dsh-workflow-canvas:v1:session-jobs';
  const store = new Map([[key, JSON.stringify([
    { id: 'j7', seq: 7, workspaceId: 'w1', prompt: 'source', sessionMode: 'new', relation: 'now', status: 'done', sessionId: 's7' },
    { id: 'j8', seq: 8, workspaceId: 'w1', prompt: 'waiting dest', sessionMode: 'new', relation: 'afterTask', afterTaskId: 'j7', status: 'waiting' },
    { id: 'j14', seq: 14, workspaceId: 'w1', prompt: 'skip wait', sessionMode: 'new', relation: 'afterTask', afterTaskId: 'j7', status: 'waiting' },
    { id: 'j15', seq: 15, workspaceId: 'w1', prompt: 'blocked dest', sessionMode: 'inherit', relation: 'afterTask', afterTaskId: 'j7', inheritJobId: 'j8', status: 'waiting' },
    { id: 'j16', seq: 16, workspaceId: 'w1', prompt: 'ready dest', sessionMode: 'inherit', relation: 'afterTask', afterTaskId: 'j7', inheritJobId: 'j7', status: 'waiting' },
  ])]]);
  const c = loadClientTestExports(store);
  assert.equal(await c.wfStartWaitingJobNow('j14'), true);
  const j14 = JSON.parse(store.get(key)).find((j) => j.id === 'j14');
  assert.equal(j14.relation, 'now');
  assert.equal(j14.afterTaskId, '');
  assert.equal(j14.status, 'waiting');
  assert.equal(await c.wfStartWaitingJobNow('j15'), false, 'a destination task without a session cannot be queued into yet');
  const j15 = JSON.parse(store.get(key)).find((j) => j.id === 'j15');
  assert.equal(j15.relation, 'afterTask');
  assert.equal(await c.wfStartWaitingJobNow('j16'), true);
  const j16 = JSON.parse(store.get(key)).find((j) => j.id === 'j16');
  assert.equal(j16.relation, 'now');
  assert.equal(j16.inheritJobId, 'j7', 'queue destination is kept');
  assert.equal(await c.wfStartWaitingJobNow('j7'), false, 'finished tasks are not affected');
});

test('task flow includes all tasks, prerequisites, sessions and wait/queue arrows', () => {
  const jobs = [
    { id: 'j7', seq: 7, workspaceId: 'w1', status: 'done', sessionMode: 'new', relation: 'now', sessionId: 's7' },
    { id: 'j14', seq: 14, workspaceId: 'w1', status: 'waiting', sessionMode: 'new', relation: 'afterTask', afterTaskId: 'j7' },
    { id: 'j15', seq: 15, workspaceId: 'w1', status: 'waiting', sessionMode: 'inherit', relation: 'afterTask', afterTaskId: 'j14', inheritJobId: 'j7' },
    { id: 'j16', seq: 16, workspaceId: 'w1', status: 'waiting', sessionMode: 'new', relation: 'afterSession', afterSessionId: 's9', afterSessionTitle: 'Nine' },
    { id: 'j21', seq: 21, workspaceId: 'w2', status: 'waiting', sessionMode: 'new', relation: 'now' },
    { id: 'j22', seq: 22, workspaceId: 'w2', status: 'waiting', sessionMode: 'new', relation: 'afterSession', afterSessionId: 's9' },
    { id: 'j20', seq: 20, workspaceId: 'w1', status: 'done', sessionMode: 'new', relation: 'now', sessionId: 's20' },
  ];
  const sessionsSnap = { byId: { s9: { id: 's9', title: 'Nine' }, s7: { id: 's7', title: 'Seven' }, s2: { id: 's2', title: 'Two' } } };
  const wsSnap = {
    items: [
      { workspaceId: 'w1', title: 'One', path: '/tmp/w1', sessionIds: ['s9', 's7'] },
      { workspaceId: 'w2', title: 'Two', path: '/tmp/w2', sessionIds: ['s2'] },
    ],
  };
  const graph = client.wfQueueFlowGraph(jobs, sessionsSnap, wsSnap);
  const keys = graph.nodes.map((n) => n.key);
  assert.ok(keys.includes('j:j7'), 'finished prerequisite is shown');
  assert.ok(keys.includes('j:j14'));
  assert.ok(keys.includes('j:j15'));
  assert.ok(keys.includes('s:s9'), 'wait-for session node is shown');
  assert.ok(keys.includes('j:j20'), 'finished tasks are part of the task flow too');
  const s9 = graph.nodes.find((n) => n.key === 's:s9');
  assert.equal(s9.workspaceId, 'w1', 'a session node belongs to the session workspace, not its waiter workspace');
  const edge = (from, to, kind) => graph.edges.some((e) => e.from === from && e.to === to && e.kind === kind);
  assert.ok(edge('j:j7', 'j:j14', 'wait'));
  assert.ok(edge('j:j14', 'j:j15', 'wait'));
  assert.ok(edge('j:j7', 'j:j15', 'queue'), 'queue destination is its own link');
  assert.ok(edge('s:s9', 'j:j16', 'wait'));
  assert.ok(edge('s:s9', 'j:j22', 'wait'), 'a wait-for session in another workspace still links across lanes');
  const flow = client.wfQueueFlowLayout(graph, {
    workspaceOrder: ['w1', 'w2'],
    workspaceLabel: (id) => (id === 'w1' ? 'One' : (id === 'w2' ? 'Two' : '')),
  });
  assert.equal(flow.nodes.length, graph.nodes.length, 'every node is placed once');
  assert.equal(flow.comments.length, 2, 'one lane frame per workspace');
  assert.equal(flow.comments.map((c) => c.title).join(','), 'One,Two');
  assert.ok(flow.comments.every((c) => c.lane === true), 'lane frames carry the lane marker');
  assert.ok(flow.comments.every((c) => c.w >= 180 && c.h >= 220), 'lane frames use at least the lane minimum size');
  assert.ok(flow.comments[1].x > flow.comments[0].x, 'lanes sit side by side');
  assert.equal(flow.edges.length, graph.edges.length);
  assert.ok(flow.edges.every((e) => e.from && e.to && e.type === 'prompt' && e.id));
  assert.ok(flow.edges.some((e) => e.up), 'upward links use the short upward route');
  const flowNodeIds = new Set(flow.nodes.map((n) => n.id));
  assert.ok(flow.edges.every((e) => flowNodeIds.has(e.from) && flowNodeIds.has(e.to)), 'canvas edge endpoints match canvas node ids');
  assert.ok(flow.edges.every((e) => e.from.startsWith('j:') || e.from.startsWith('s:')));
  const byKey = new Map(flow.nodes.map((n) => [n.key, n]));
  assert.ok(byKey.get('j:j14').y < byKey.get('j:j7').y, 'dependent sits above its prerequisite');
  assert.ok(byKey.get('j:j15').y < byKey.get('j:j14').y);
  assert.equal(byKey.get('j:j14').x, byKey.get('j:j7').x, 'a linear chain stays in its lane column');
  assert.equal(byKey.get('j:j15').x, byKey.get('j:j14').x, 'the same chain stays one vertical band');
  assert.ok(byKey.get('j:j21').x > byKey.get('j:j7').x, 'the second workspace is to the right');
  assert.ok(byKey.get('j:j22').x > byKey.get('s:s9').x, 'cross-workspace dependent stays in its own right-hand lane');
  for (const comment of flow.comments) {
    const lane = comment.title === 'One' ? 'w1' : 'w2';
    for (const n of graph.nodes.filter((x) => x.workspaceId === lane)) {
      const placed = byKey.get(n.key);
      assert.ok(placed.x >= comment.x && placed.x + placed.w <= comment.x + comment.w, 'node fits its lane width');
      assert.ok(placed.y >= comment.y && placed.y + placed.h <= comment.y + comment.h, 'node fits its lane height');
    }
  }
  for (let i = 0; i < flow.nodes.length; i += 1) {
    for (let j = i + 1; j < flow.nodes.length; j += 1) {
      const a = flow.nodes[i];
      const b = flow.nodes[j];
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      assert.equal(overlap, false, 'nodes never overlap');
    }
  }
  const canvasTree = client.WorkflowCanvas({
    sessionId: '',
    flowView: { nodes: flow.nodes, edges: flow.edges, comments: flow.comments, version: 'flow-arrow-test' },
  });
  const flat = (t) => (Array.isArray(t) ? t.flatMap(flat) : (t && typeof t === 'object' ? [t, ...flat(t.children)] : []));
  const arrows = flat(canvasTree).filter((e) => e.props && e.props.className === 'dsh-wc-flow-arrow');
  assert.equal(arrows.length, flow.edges.length, 'every flow edge carries a direction arrow');
  const fromNode = { x: 0, y: 100 + client.nodeHeight({}) + 64 };
  const toNode = { x: 0, y: 100 };
  const upCurve = client.edgeCurve(fromNode, toNode, { type: 'prompt', up: true }, 'tb');
  assert.ok(upCurve.y2 < upCurve.y1, 'an upward edge runs from the lower card top to the upper card bottom');
  assert.ok(upCurve.c1y < upCurve.y1 && upCurve.c2y > upCurve.y2, 'the upward arrow bends toward adjacent card edges');
});

test('task flow lane frames keep their own content size across normalize, resize and merge', () => {
  const wide = client.normalizeCommentsUI([
    { id: 'lane:w1', x: 0, y: 0, w: 6200, h: 5200, title: 'One', color: 'gray', zoomScale: true, lane: true },
    { id: 'lane:w2', x: 0, y: 0, w: 200, h: 40, title: 'Two', color: 'gray' },
    { id: 'cm-1', x: 0, y: 0, w: 9999, h: 9999, title: 'note', color: 'gray' },
  ]);
  assert.equal(wide[0].w, 6200, 'a large workspace lane is not clipped to 4000');
  assert.equal(wide[0].h, 5200);
  assert.equal(wide[0].lane, true);
  assert.equal(wide[1].h, 220, 'a lane stays at or above the minimum height');
  assert.equal(wide[1].lane, true, 'a lane frame is recognized by its id even without the flag');
  assert.equal(wide[2].h, 4000, 'ordinary notes still keep the note cap');
  assert.equal(wide[2].lane, undefined);

  const defaults = client.normalizeCommentsUI([
    { id: ' lane:w3 ', title: 'Three' },
  ]);
  assert.equal(defaults[0].id, 'lane:w3');
  assert.equal(defaults[0].h, 220, 'a lane without a height falls back to its own minimum');
  assert.equal(defaults[0].lane, true, 'a trimmed lane id still marks the frame');

  const resized = client.resizeCommentBox(
    { id: 'lane:w1', x: 0, y: 0, w: 4200, h: 4200 },
    'se',
    100,
    100,
  );
  assert.equal(resized.w, 4300, 'a workspace lane can resize past the note cap');
  assert.equal(resized.h, 4300);
  const shrunk = client.resizeCommentBox(
    { id: 'lane:w2', x: 100, y: 100, w: 200, h: 300 },
    'nw',
    30,
    200,
  );
  assert.deepEqual({ ...shrunk }, { x: 120, y: 180, w: 180, h: 220 });
  const noteResized = client.resizeCommentBox({ id: 'cm-1', x: 0, y: 0, w: 300, h: 300 }, 'se', 5000, 5000);
  assert.equal(noteResized.w, 4000, 'ordinary notes still resize under the note cap');
  assert.equal(noteResized.h, 4000);

  const merged = client.mergeCommentsForDoc(
    [],
    [{ id: 'lane:w4', x: 0, y: 0, w: 6200, h: 5200, title: 'Merged', body: '' }],
    [],
    [],
    false,
    false,
  );
  assert.equal(merged[0].w, 6200, 'merging keeps a lane frame at its content size');
  assert.equal(merged[0].h, 5200);
  assert.equal(merged[0].lane, true, 'merging preserves the lane frame marker');
});

test('task flow aligns branched rows so cross-branch wait links do not cross', () => {
  const jobs = [
    { id: 'j37', seq: 37, workspaceId: 'w1', status: 'done', sessionMode: 'new', relation: 'now' },
    { id: 'j38', seq: 38, workspaceId: 'w1', status: 'done', sessionMode: 'new', relation: 'now' },
    { id: 'j40', seq: 40, workspaceId: 'w1', status: 'done', sessionMode: 'new', relation: 'afterTask', afterTaskId: 'j37' },
    { id: 'j41', seq: 41, workspaceId: 'w1', status: 'done', sessionMode: 'new', relation: 'afterTask', afterTaskId: 'j38' },
    { id: 'j42', seq: 42, workspaceId: 'w1', status: 'done', sessionMode: 'new', relation: 'afterTask', afterTaskId: 'j41' },
    { id: 'j45', seq: 45, workspaceId: 'w1', status: 'waiting', sessionMode: 'new', relation: 'afterTask', afterTaskId: 'j40' },
  ];
  const graph = client.wfQueueFlowGraph(jobs, { byId: {} }, { items: [] });
  const flow = client.wfQueueFlowLayout(graph, { workspaceOrder: ['w1'] });
  const byKey = new Map(flow.nodes.map((n) => [n.key, n]));
  const a = byKey.get('j:j40');
  const b = byKey.get('j:j41');
  const c = byKey.get('j:j42');
  const d = byKey.get('j:j45');
  assert.equal(a.y, b.y, 'branches share the upper prerequisite level');
  assert.equal(c.y, d.y, 'branches share the newest dependent level');
  assert.ok((a.x - b.x) * (d.x - c.x) > 0, 'the two cross-branch wait links keep the same left-right order');
});

test('shared task-flow helpers own graph traversal, node order and archive filtering', () => {
  const nodes = [
    { key: 'j:b', kind: 'job', job: { id: 'b', seq: 2 } },
    { key: 'j:a', kind: 'job', job: { id: 'a', seq: 1 } },
    { key: 's:s', kind: 'session', id: 's', title: 'S' },
  ];
  const edges = [
    { from: 'j:a', to: 'j:b', kind: 'wait' },
    { from: 'j:a', to: 'j:b', kind: 'queue' },
    { from: 'j:b', to: 'missing', kind: 'wait' },
    { from: 'j:b', to: 'j:b', kind: 'wait' },
  ];
  const adj = client.wfFlowAdjacency(nodes, edges);
  assert.deepEqual([...adj.nexts.get('j:a')], ['j:b'], 'duplicate links collapse');
  assert.deepEqual([...adj.neighbors.get('j:b')], ['j:a'], 'dangling and self links are dropped');
  const parts = client.wfFlowComponents(nodes, adj.neighbors);
  assert.deepEqual([...parts.comps.map((comp) => [...comp])], [['j:b', 'j:a'], ['s:s']]);
  const layered = client.wfFlowLevelRows(nodes.slice(0, 2), adj.nexts);
  assert.deepEqual([...layered.levels], [0, 1]);
  assert.deepEqual([...layered.rows.get(1).map((n) => n.key)], ['j:b']);
  assert.ok(client.wfFlowNodeCompare(nodes[1], nodes[0]) < 0, 'tasks order by sequence, not creation order');
  assert.ok(client.wfFlowNodeCompare(nodes[1], nodes[2]) < 0, 'sessions sort after tasks');
  assert.equal(client.wfJobSeqNumber({ seq: '12' }), 12);
  assert.equal(client.wfJobSeqNumber(null), 0);

  const jobs = [
    { id: 'j1', seq: 1, workspaceId: 'w1', status: 'done', sessionMode: 'new', relation: 'now', sessionId: 's1' },
    { id: 'j2', seq: 2, workspaceId: 'w1', status: 'done', sessionMode: 'new', relation: 'now', sessionId: 's2' },
    { id: 'j3', seq: 3, workspaceId: 'w1', status: 'waiting', sessionMode: 'new', relation: 'afterTask', afterTaskId: 'j1' },
  ];
  const wsSnap = {
    items: [{ workspaceId: 'w1', title: 'One', path: '/tmp/w1', sessionIds: [] }],
    archivedSessionIds: ['s1'],
  };
  const active = client.wfQueueFlowFor(jobs, { byId: {} }, wsSnap, [], { filter: 'active', lang: 'en' });
  assert.equal(active.nodes.some((n) => n.key === 'j:j1'), false, 'active filter drops archived tasks');
  assert.ok(active.nodes.some((n) => n.key === 'j:j2'));
  const all = client.wfQueueFlowFor(jobs, { byId: {} }, wsSnap, [], { filter: 'all', lang: 'en' });
  assert.ok(all.nodes.some((n) => n.key === 'j:j1'), 'all filter keeps archived tasks');
  assert.equal(all.comments[0].title, 'One');
  const archived = client.wfQueueFlowFor(jobs, { byId: {} }, wsSnap, [], { filter: 'archived', lang: 'en' });
  assert.ok(archived.nodes.some((n) => n.key === 'j:j1'));
  assert.equal(archived.nodes.some((n) => n.key === 'j:j2'), false);
});

test('one workspace keeps independent chains side by side at the same level', () => {
  const jobs = [
    { id: 'a', seq: 1, workspaceId: 'w1', status: 'done', sessionMode: 'new', relation: 'now' },
    { id: 'b', seq: 2, workspaceId: 'w1', status: 'done', sessionMode: 'new', relation: 'afterTask', afterTaskId: 'a' },
    { id: 'b2', seq: 3, workspaceId: 'w1', status: 'waiting', sessionMode: 'new', relation: 'afterTask', afterTaskId: 'a' },
    { id: 'd', seq: 4, workspaceId: 'w1', status: 'done', sessionMode: 'new', relation: 'now' },
    { id: 'd1', seq: 5, workspaceId: 'w1', status: 'waiting', sessionMode: 'new', relation: 'afterTask', afterTaskId: 'd' },
  ];
  const graph = client.wfQueueFlowGraph(jobs, { byId: {} }, {
    items: [{ workspaceId: 'w1', title: 'One', path: '/tmp/w1', sessionIds: [] }],
  });
  assert.equal(graph.nodes.length, 5, 'finished tasks and all of their chains stay visible');
  assert.equal(graph.edges.length, 3);
  const flow = client.wfQueueFlowLayout(graph, {
    workspaceOrder: ['w1'],
    workspaceLabel: () => 'One',
  });
  assert.equal(flow.comments.length, 1, 'all bands share the workspace lane');
  const byKey = new Map(flow.nodes.map((n) => [n.key, n]));
  const a = byKey.get('j:a');
  const b = byKey.get('j:b');
  const b2 = byKey.get('j:b2');
  const d = byKey.get('j:d');
  const d1 = byKey.get('j:d1');
  assert.equal(b.y, b2.y, 'the two branches sit side by side at the same level');
  assert.notEqual(b.x, b2.x);
  assert.ok(b.y < a.y, 'a dependent branch sits above its prerequisite');
  assert.ok(d1.y < d.y, 'the newest dependent sits at the top of its chain');
  assert.equal(d.y, a.y, 'independent chains align at the same level');
  assert.equal(d1.y, b.y, 'independent chains align their own levels');
  assert.ok(flow.edges.every((e) => e.up), 'vertical chain links use the short upward route');
  assert.ok(d.x + d.w <= Math.min(a.x, b.x, b2.x) || d.x >= Math.max(a.x, b.x, b2.x),
    'independent chains sit side by side');
});

test('waiting and queueing on the same target still draw one link', () => {
  const jobs = [
    { id: 'a', seq: 1, workspaceId: 'w1', status: 'done', sessionMode: 'new', relation: 'now' },
    {
      id: 'b', seq: 2, workspaceId: 'w1', status: 'waiting', sessionMode: 'inherit',
      relation: 'afterTask', afterTaskId: 'a', inheritJobId: 'a',
    },
  ];
  const graph = client.wfQueueFlowGraph(jobs, { byId: {} }, { items: [] });
  assert.equal(graph.edges.length, 1);
  assert.equal(graph.edges[0].kind, 'wait');
});

test('a link to another task session branches from that task node', () => {
  const jobs = [
    { id: 'p', seq: 25, workspaceId: 'w1', status: 'done', sessionMode: 'new', relation: 'now', sessionId: 'sP' },
    { id: 'c1', seq: 26, workspaceId: 'w1', status: 'done', sessionMode: 'new', relation: 'afterTask', afterTaskId: 'p' },
    {
      id: 'c2', seq: 29, workspaceId: 'w1', status: 'waiting', sessionMode: 'new',
      relation: 'afterSession', afterSessionId: 'sP', afterSessionTitle: 'P prompt',
    },
    {
      id: 'c3', seq: 30, workspaceId: 'w1', status: 'waiting', sessionMode: 'inherit',
      relation: 'now', inheritSessionId: 'sP',
    },
  ];
  const graph = client.wfQueueFlowGraph(jobs, { byId: { sP: { id: 'sP', title: 'P prompt' } } }, { items: [] });
  assert.equal(graph.nodes.some((n) => n.key === 's:sP'), false, 'the task session is represented by its task node');
  assert.ok(graph.edges.some((e) => e.from === 'j:p' && e.to === 'j:c1' && e.kind === 'wait'));
  assert.ok(graph.edges.some((e) => e.from === 'j:p' && e.to === 'j:c2' && e.kind === 'wait'));
  assert.ok(graph.edges.some((e) => e.from === 'j:p' && e.to === 'j:c3' && e.kind === 'queue'));
  const flow = client.wfQueueFlowLayout(graph, { workspaceOrder: ['w1'] });
  const byKey = new Map(flow.nodes.map((n) => [n.key, n]));
  assert.equal(byKey.get('j:c1').y, byKey.get('j:c2').y, 'both followers fork at the same level');
  assert.ok(byKey.get('j:c1').x !== byKey.get('j:c2').x);

  const tombstones = [{
    id: 'p', seq: 25, workspaceId: 'w1', status: 'done', sessionMode: 'new',
    relation: 'now', sessionId: 'sP', prompt: 'P prompt', deletedAt: 1,
  }];
  const afterDelete = client.wfQueueFlowGraph(jobs.slice(2), { byId: {} }, { items: [] }, tombstones);
  assert.ok(afterDelete.edges.some((e) => e.from === 'j:p' && e.to === 'j:c2'));
  assert.ok(afterDelete.edges.some((e) => e.from === 'j:p' && e.to === 'j:c3'));
  assert.ok(afterDelete.nodes.find((n) => n.key === 'j:p').deleted);
});

test('shared task helpers resolve workspace, anchor session and queue node presentation', () => {
  const key = 'dsh-workflow-canvas:v1:session-jobs';
  const store = new Map([[key, JSON.stringify([
    { id: 'j7', seq: 7, workspaceId: 'w1', prompt: 'source', sessionMode: 'new', relation: 'now', status: 'done', sessionId: 's7' },
    { id: 'j14', seq: 14, workspaceId: 'w1', prompt: 'later', sessionMode: 'new', relation: 'afterTask', afterTaskId: 'j7', status: 'waiting' },
  ])]]);
  const c = loadClientTestExports(store);
  const jobs = JSON.parse(store.get(key)).map((j) => c.wfNormalizeJob(j));
  const sessionsSnap = {
    phase: 'ready',
    byId: {
      s7: { id: 's7', title: 'Seven', origin: 'user' },
      s8: { id: 's8', title: 'Eight', origin: 'subagent' },
      s9: { id: 's9', title: 'Nine', origin: 'user' },
    },
  };
  const wsSnap = {
    archivedSessionIds: ['s9'],
    items: [
      { workspaceId: 'w1', title: 'One', path: '/tmp/w1', sessionIds: ['s8', 's9', 's7'] },
      { workspaceId: 'w2', title: 'Two', path: '/tmp/w2', sessionIds: [] },
    ],
  };
  assert.equal(c.wfFindWorkspaceById(wsSnap, 'w2').title, 'Two');
  assert.equal(c.wfFindWorkspaceById(wsSnap, 'missing'), null);
  const j14 = jobs.find((j) => j.id === 'j14');
  assert.equal(c.wfJobAnchorSession(j14, jobs, sessionsSnap, wsSnap), 's7', 'a task anchors to its predecessor session');
  const orphan = c.wfNormalizeJob({ id: 'j20', seq: 20, workspaceId: 'w1', prompt: 'orphan', sessionMode: 'new', relation: 'now', status: 'waiting' });
  assert.equal(c.wfJobAnchorSession(orphan, jobs, sessionsSnap, wsSnap), 's7',
    'an unstarted task falls back to a visible workspace session');
  assert.equal(c.wfJobAnchorSession(orphan, jobs, { phase: 'ready', byId: {} }, { items: [] }), '',
    'a ready catalog without the row leaves no anchor');
  assert.equal(c.wfAnchorSessionTitle(sessionsSnap, 's7', ''), 'Seven');
  assert.equal(c.wfAnchorSessionTitle(sessionsSnap, 's-gone', 'Fallback'), 'Fallback');
  assert.equal(c.wfAnchorSessionTitle(sessionsSnap, '', 'x'), '');
  const view = c.wfQueueNodeView({ key: 'j:j14', kind: 'job', job: j14 }, { lang: 'en', jobs, sessionsSnap });
  assert.equal(view.title, 'Task #14');
  assert.equal(view.statusLabel, 'WAITING');
  assert.equal(view.hasActions, true);
  assert.equal(view.statusColor, c.wfJobStatusColor('waiting'));
  assert.equal(c.wfJobStatusColor('done'), '#2da44e');
  assert.equal(view.prompt, 'later');
  const missing = c.wfQueueNodeView({ key: 's:sX', kind: 'session', sessionId: 'sX' }, { lang: 'zh', jobs, sessionsSnap });
  assert.equal(missing.missing, true);
  assert.equal(missing.statusLabel, '已不存在');
  assert.equal(missing.hasActions, false);
});

test('the queued panel mounts the shared workflow canvas instead of a separate flow UI', () => {
  const key = 'dsh-workflow-canvas:v1:session-jobs';
  const store = new Map([[key, JSON.stringify([
    { id: 'j7', seq: 7, workspaceId: 'w1', workspaceTitle: 'One', prompt: 'source', sessionMode: 'new', relation: 'now', status: 'done', sessionId: 's-gone' },
    { id: 'j14', seq: 14, workspaceId: 'w1', workspaceTitle: 'One', prompt: 'later', sessionMode: 'new', relation: 'afterTask', afterTaskId: 'j7', status: 'waiting' },
  ])]]);
  const c = loadClientTestExports(store);
  const tree = c.WfQueuePanel();
  const all = (t) => (Array.isArray(t) ? t.flatMap(all) : (t && typeof t === 'object' ? [t, ...all(t.children)] : []));
  const canvas = all(tree).find((e) => e.type && e.type.name === 'WorkflowCanvas');
  assert.ok(canvas, 'queue panel renders WorkflowCanvas');
  const flow = canvas.props.flowView;
  assert.equal(flow.nodes.length, 2);
  assert.equal(flow.edges.length, 1);
  assert.equal(flow.comments.length, 1);
  assert.equal(flow.comments[0].title, 'One');
  const out = canvas.type(canvas.props);
  const nodes = all(out).filter((e) => e.type && e.type.name === 'WfQueueCanvasNode');
  assert.equal(nodes.length, 2, 'flow nodes go through the canvas node render hook');
  assert.ok(nodes.some((e) => e.props.node.key === 'j:j14'));
  const waitingEl = nodes.find((e) => e.props.node.key === 'j:j14');
  const nodeOut = waitingEl.type(waitingEl.props);
  const actions = all(nodeOut).find((e) => e.type && e.type.name === 'WfJobChainActions');
  assert.ok(actions, 'waiting canvas nodes reuse the three shared actions');
  const actionBar = actions.type(actions.props);
  const buttons = all(actionBar).filter((e) => e.type === 'button');
  assert.equal(buttons.length, 3);
  assert.equal(buttons[2].props.style, buttons[0].props.style, 'Now uses the same quiet button style');
  const seen = [];
  const off = c.wfSubscribePanelIntent((rec) => seen.push(rec));
  waitingEl.props.onOpenJob(waitingEl.props.node.job);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].view, 'board');
  assert.equal(seen[0].workspaceId, 'w1');
  assert.equal(seen[0].editJobId, 'j14', 'clicking a waiting node locates and edits that task');
  assert.equal(seen[0].sessionId, 's-gone');
  waitingEl.props.onChainJob(waitingEl.props.node.job, 'inherit');
  assert.equal(seen.length, 2);
  assert.equal(seen[1].seed.sessionMode, 'inherit');
  assert.equal(seen[1].seed.inheritTarget, 'job:j14');
  off();
  c.wfConsumePanelIntent('s-gone');
});

test('removed tasks keep a mask while the chain is alive and vanish with the whole chain', () => {
  const key = 'dsh-workflow-canvas:v1:session-jobs';
  const store = new Map([[key, JSON.stringify([
    { id: 'a', seq: 1, workspaceId: 'w1', prompt: 'A', sessionMode: 'new', relation: 'now', status: 'done', sessionId: 'sA' },
    { id: 'b', seq: 2, workspaceId: 'w1', prompt: 'B', sessionMode: 'new', relation: 'afterTask', afterTaskId: 'a', status: 'done', sessionId: 'sB' },
    {
      id: 'c', seq: 3, workspaceId: 'w1', prompt: 'secret prompt C', sessionMode: 'new', relation: 'afterTask', afterTaskId: 'b',
      status: 'done', sessionId: 'sC', error: 'kept failure note',
      attachments: [{ id: 'att1', name: 'spec.txt', size: 12, type: 'text/plain' }],
    },
  ])]]);
  const c = loadClientTestExports(store);
  const liveJobs = () => JSON.parse(store.get(key));
  c.wfRemoveJob('c');
  let tombstones = c.wfReadJobTombstones();
  assert.deepEqual(tombstones.map((t) => t.id), ['c']);
  assert.ok(tombstones[0].deletedAt > 0);
  assert.equal(tombstones[0].prompt, 'secret prompt C', 'a tombstone keeps the task content for recall');
  assert.deepEqual([...tombstones[0].attachments].map((a) => ({ ...a })), [{
    id: 'att1', name: 'spec.txt', size: 12, kind: 'file', mediaType: '',
  }]);
  assert.equal(tombstones[0].error, 'kept failure note');
  let graph = c.wfQueueFlowGraph(liveJobs(), { byId: {} }, { items: [] }, tombstones);
  assert.ok(graph.nodes.some((n) => n.key === 'j:c' && n.deleted), 'a removed task stays as a mask');
  assert.ok(graph.edges.some((e) => e.from === 'j:b' && e.to === 'j:c'), 'its chain link is still drawn');
  const view = c.wfQueueNodeView(graph.nodes.find((n) => n.key === 'j:c'), { lang: 'zh', jobs: liveJobs() });
  assert.equal(view.deleted, true);
  assert.equal(view.masked, true);
  assert.equal(view.statusLabel, '已删除');
  assert.equal(view.prompt, 'secret prompt C');
  assert.equal(view.title, '任务 #3');
  assert.equal(view.hasActions, false);
  c.wfRemoveJob('b');
  tombstones = c.wfReadJobTombstones();
  assert.deepEqual(tombstones.map((t) => t.id).sort(), ['b', 'c'], 'the still-live chain keeps both masks');
  graph = c.wfQueueFlowGraph(liveJobs(), { byId: {} }, { items: [] }, tombstones);
  assert.ok(graph.edges.some((e) => e.from === 'j:a' && e.to === 'j:b'));
  assert.ok(graph.edges.some((e) => e.from === 'j:b' && e.to === 'j:c'));
  c.wfRemoveJob('a');
  assert.equal(c.wfReadJobTombstones().length, 0, 'a fully removed chain leaves no masks behind');
  graph = c.wfQueueFlowGraph(liveJobs(), { byId: {} }, { items: [] }, c.wfReadJobTombstones());
  assert.equal(graph.nodes.length, 0);
  assert.equal(graph.edges.length, 0);
});

test('trimming finished history drops tombstones whose chain has no live task', () => {
  const jobsKey = 'dsh-workflow-canvas:v1:session-jobs';
  const tombstoneKey = 'dsh-workflow-canvas:v1:session-job-tombstones';
  const finished = [];
  for (let i = 1; i <= 81; i += 1) {
    finished.push({
      id: 'f' + i, seq: i, workspaceId: 'w1', prompt: 'task ' + i,
      sessionMode: 'new', relation: 'now', status: 'done', sessionId: 's' + i,
    });
  }
  const store = new Map([
    [jobsKey, JSON.stringify(finished)],
    [tombstoneKey, JSON.stringify([{
      id: 't1', seq: 82, workspaceId: 'w1', lang: 'zh', status: 'done',
      sessionMode: 'new', relation: 'afterTask', afterTaskId: 'f1', deletedAt: 1,
    }])],
  ]);
  const c = loadClientTestExports(store);
  c.wfTrimJobs();
  assert.equal(c.wfReadJobTombstones().length, 0, 'the orphaned tombstone is dropped with its last live link');
  assert.equal(JSON.parse(store.get(tombstoneKey)).length, 0, 'the dropped tombstone is removed from storage');
});

test('task archive filtering follows the task session', () => {
  assert.equal(client.wfJobIsArchived({ sessionId: 's1' }, ['s1']), true);
  assert.equal(client.wfJobIsArchived({ sessionId: 's2' }, ['s1']), false);
  assert.equal(client.wfJobIsArchived({ inheritSessionId: 's1' }, new Set(['s1'])), true);
  assert.equal(client.wfJobIsArchived({ sessionId: '' }, ['s1']), false);
});

test('session lists and task flow share one archive filter and count model', () => {
  for (const [filter, archived, expected] of [
    ['active', false, true], ['active', true, false],
    ['archived', false, false], ['archived', true, true],
    ['all', false, true], ['all', true, true],
  ]) {
    assert.equal(client.wfArchiveFilterMatches(filter, archived), expected);
  }
  const counts = client.wfArchiveCounts(
    [{ archived: false }, { archived: true }, { archived: false }],
    (item) => item.archived,
  );
  assert.deepEqual({ ...counts }, { active: 2, all: 3, archived: 1 });
});

test('inherited serial labels show both wait target and destination', () => {
  const jobs = [
    { id: 'j1', seq: 1, workspaceId: 'w1', prompt: 'src' },
    { id: 'j2', seq: 2, workspaceId: 'w1', prompt: 'dest' },
  ];
  const sessionsSnap = { byId: { s3: { id: 's3', title: 'Three' } } };
  const job = {
    id: 'j3', seq: 3, workspaceId: 'w1', prompt: 'q',
    sessionMode: 'inherit', relation: 'afterTask', afterTaskId: 'j1',
    inheritJobId: 'j2', status: 'waiting',
  };
  assert.equal(
    client.wfJobRelationLabel(job, jobs, sessionsSnap, false),
    '串行 · 等任务 #1 结束后 → 在任务 #2 的会话中排队',
  );
  const sessionJob = {
    ...job, relation: 'afterSession', afterSessionId: 's3', afterSessionTitle: 'Three',
    inheritSessionId: 's2', inheritJobId: '',
  };
  assert.ok(client.wfJobRelationLabel(sessionJob, jobs, sessionsSnap, false).includes('等会话「Three」结束'));
});

test('session wait labels name the task that owns the session', () => {
  const jobs = [
    { id: 'p', seq: 25, workspaceId: 'w1', prompt: 'source', sessionMode: 'new', relation: 'now', sessionId: 's25' },
    {
      id: 'c', seq: 29, workspaceId: 'w1', prompt: 'follow', sessionMode: 'new',
      relation: 'afterSession', afterSessionId: 's25', afterSessionTitle: 'P prompt',
    },
    {
      id: 'q', seq: 30, workspaceId: 'w1', prompt: 'queue', sessionMode: 'inherit',
      relation: 'afterSession', afterSessionId: 's25', afterSessionTitle: 'P prompt', inheritSessionId: 's25',
    },
  ];
  const sessionsSnap = { byId: { s25: { id: 's25', title: 'P prompt' } } };
  assert.equal(client.wfJobRelationLabel(jobs[1], jobs, sessionsSnap, false), '串行 · 等任务 #25 结束后');
  assert.equal(client.wfJobSessionLabel(jobs[2], jobs, sessionsSnap, false), '原会话（任务 #25 的会话）');
  assert.equal(
    client.wfJobRelationLabel(jobs[2], jobs, sessionsSnap, false),
    '串行 · 等任务 #25 结束后 → 在任务 #25 的会话中排队',
  );
});

test('live tasks and tombstones share one lookup list for labels', () => {
  const live = [
    { id: 'p', seq: 25, workspaceId: 'w1', status: 'waiting', sessionMode: 'new', relation: 'now', sessionId: 's25' },
    {
      id: 'c', seq: 29, workspaceId: 'w1', status: 'waiting', sessionMode: 'new',
      relation: 'afterSession', afterSessionId: 's25', afterSessionTitle: 'P prompt',
    },
    {
      id: 'q', seq: 30, workspaceId: 'w1', status: 'waiting', sessionMode: 'inherit',
      relation: 'now', inheritSessionId: 's25',
    },
  ];
  const tombstones = [{ ...live[0], prompt: 'source', deletedAt: 1 }];
  const known = client.wfJobsWithTombstones(live, tombstones);
  assert.equal(known.length, 3, 'a live task replaces its tombstone instead of appearing twice');
  assert.equal(known.find((j) => j.id === 'p').deletedAt, undefined, 'the live task wins');
  assert.equal(client.wfJobSessionOwner('s25', known, 'c').id, 'p');
  const sessionsSnap = { byId: { s25: { id: 's25', title: 'P prompt' } } };
  assert.equal(client.wfJobRelationLabel(live[1], known, sessionsSnap, false), '串行 · 等任务 #25 结束后');
  assert.equal(client.wfJobSessionLabel(live[2], known, sessionsSnap, false), '原会话（任务 #25 的会话）');

  // After the owner is removed, its tombstone still names it so the board and the flow agree.
  const withoutOwner = client.wfJobsWithTombstones(live.slice(1), tombstones);
  assert.equal(withoutOwner.length, 3);
  assert.equal(client.wfJobRelationLabel(live[1], withoutOwner, sessionsSnap, false), '串行 · 等任务 #25 结束后');
  assert.equal(
    client.wfJobRelationLabel(live[1], live.slice(1), sessionsSnap, false),
    '串行 · 等会话「P prompt」结束',
    'without the merged list the label falls back to the session title',
  );
});

test('composer helpers own link parsing, input assembly and run-mode defaults', () => {
  assert.equal(client.wfLinkTargetValue('session', 's1'), 'session:s1');
  assert.equal(client.wfLinkTargetValue('job', 'j1'), 'job:j1');
  assert.equal(client.wfLinkTargetValue('session', ''), '');
  assert.deepEqual({ ...client.wfParseLinkTarget('job:j1') }, { kind: 'job', id: 'j1' });
  assert.deepEqual({ ...client.wfParseLinkTarget('session:s1') }, { kind: 'session', id: 's1' });
  assert.deepEqual({ ...client.wfParseLinkTarget('elsewhere') }, { kind: '', id: '' });
  assert.equal(client.wfJobRelationValue('afterJob'), 'now');
  assert.equal(client.wfJobRelationValue('afterJob', { legacyAfterJob: true }), 'afterJob');
  assert.equal(client.wfJobComposerDefaults('s1').runMode, 'serial');
  assert.equal(client.wfJobComposerDefaults('').runMode, 'parallel');
  assert.equal(client.wfJobStatusLabel('launching', false), '启动中');
  assert.equal(client.wfJobStatusLabel('waiting', true), 'WAITING');
  assert.equal(client.wfJobStatusClassName('launched'), 'dsh-wc-status-started');
  assert.equal(client.wfJobStatusClassName('done'), undefined);
  const parallel = client.wfJobComposerInput({
    workspaceId: 'w1', workspaceTitle: 'Workspace', prompt: 'p', attachments: [],
    runMode: 'parallel', sessionMode: 'inherit', inheritTarget: 'job:j9',
    relation: 'afterTask', afterTaskId: 'j2', lang: 'en', sourceSessionId: 's1',
  });
  assert.equal(parallel.sessionMode, 'new');
  assert.equal(parallel.relation, 'now');
  assert.equal(parallel.inheritJobId, '');
  assert.equal(parallel.afterTaskId, '');
  const serial = client.wfJobComposerInput({
    workspaceId: 'w1', workspaceTitle: 'Workspace', prompt: 'p', attachments: [],
    runMode: 'serial', sessionMode: 'inherit', inheritTarget: 'job:j2',
    relation: 'afterSession', afterSessionId: 's1', afterSessionTitle: 'One',
    afterTaskId: 'j1', lang: 'zh', sourceSessionId: 's0',
  });
  assert.equal(serial.sessionMode, 'inherit');
  assert.equal(serial.relation, 'afterSession');
  assert.equal(serial.inheritJobId, 'j2');
  assert.equal(serial.inheritSessionId, '');
  assert.equal(serial.afterSessionId, 's1');
  assert.equal(serial.afterSessionTitle, 'One');
  assert.equal(serial.afterTaskId, '');
  assert.equal(serial.sourceSessionId, 's0');
});

test('wait-target picker stops clicks from activating the enclosing radio row', () => {
  let loaded = null;
  const states = [
    [true, () => {}],
    ['', () => {}],
    [{ left: 10, top: 10, width: 200, maxHeight: 200 }, () => {}],
    [0, () => {}],
  ];
  const sandbox = {
    window: {
      __ModuleLoader__: { load(mod) { loaded = mod; } },
      localStorage: { getItem: () => null, setItem: () => {} },
    },
    console, Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, RegExp, Infinity,
    encodeURIComponent, decodeURIComponent, setTimeout, clearTimeout,
  };
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), sandbox);
  const c = loaded.factory((name) => {
    if (name !== 'react') throw new Error('unexpected require: ' + name);
    return {
      createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
      Fragment: Symbol('Fragment'),
      useState: () => states.shift() || [null, () => {}],
      useRef: (v) => ({ current: v }),
      useEffect: () => {},
      Component: class {},
    };
  }).__test;
  let picked = '';
  const tree = c.WfWaitTargetPicker({
    value: 'session:s1',
    options: [
      { value: 'session:s1', label: 'Session one', id: 's1' },
      { value: 'job:j1', label: 'Task #1', id: 'j1' },
    ],
    onChange: (value) => { picked = value; },
    disabled: false,
    placeholder: 'Pick',
    searchPlaceholder: 'Search',
    noResultsText: 'None',
    unavailableText: 'Unavailable',
  });
  const all = (node) => (Array.isArray(node) ? node.flatMap(all)
    : node && typeof node === 'object' ? [node, ...all(node.children)] : []);
  const textOf = (node) => (Array.isArray(node) ? node.map(textOf).join('')
    : node && typeof node === 'object' ? textOf(node.children) : String(node ?? ''));
  const nodes = all(tree);
  const trigger = nodes.find((el) => el.type === 'button' && el.props['aria-haspopup'] === 'listbox');
  const menu = nodes.find((el) => el.props && el.props.style && el.props.style.zIndex === 9000);
  const backdrop = nodes.find((el) => el.props && el.props.style && el.props.style.zIndex === 8990);
  const option = nodes.find((el) => el.type === 'button' && el.props.role === 'option' && textOf(el).includes('Task #1'));
  assert.ok(trigger && menu && backdrop && option, 'picker renders its trigger, menu, backdrop and options');
  for (const [label, el] of [['trigger', trigger], ['menu', menu], ['backdrop', backdrop]]) {
    let stopped = 0;
    el.props.onClick({ stopPropagation: () => { stopped += 1; } });
    assert.equal(stopped, 1, label + ' click must not reach the radio row label');
  }
  option.props.onClick();
  assert.equal(picked, 'job:j1');
});

test('attachment-only jobs normalise and retain attachment metadata', () => {
  const job = client.wfNormalizeJob({
    id: 'j1', prompt: '   ', workspaceId: 'w1', sessionMode: 'new', relation: 'now', status: 'waiting',
    attachments: [{ id: 'a1', kind: 'image', name: 'shot.png', mediaType: 'image/png', size: 10 }],
  });
  assert.ok(job);
  assert.equal(job.prompt, '');
  assert.equal(job.attachments.length, 1);
  assert.equal(job.attachments[0].name, 'shot.png');
  assert.equal(client.wfNormalizeJob({ id: 'j2', prompt: '', attachments: [] }), null);
  const textOnly = client.wfNormalizeJob({ id: 'j3', prompt: 'do it', sessionMode: 'new', relation: 'now', status: 'waiting' });
  assert.equal(textOnly.attachments.length, 0);
  const downgraded = client.wfNormalizeJob({
    id: 'j4', prompt: '', sessionMode: 'new', relation: 'now', status: 'waiting',
    attachments: [{ id: 'a2', kind: 'image', name: 'blob.bin', mediaType: 'application/octet-stream', size: 2 }],
  });
  assert.equal(downgraded.attachments[0].kind, 'file');
  const afterTask = client.wfNormalizeJob({
    id: 'j5', prompt: 'wait for the previous task', sessionMode: 'new', relation: 'afterTask', afterTaskId: 'j1', status: 'waiting',
  });
  assert.equal(afterTask.relation, 'afterTask');
  assert.equal(afterTask.afterTaskId, 'j1');
});

test('attachment summaries and image kind detection use DSH image media types', () => {
  assert.equal(client.wfAttachmentKind({ type: 'image/png' }), 'image');
  assert.equal(client.wfAttachmentKind({ type: 'image/jpeg' }), 'image');
  assert.equal(client.wfAttachmentKind({ type: 'image/svg+xml' }), 'file');
  assert.equal(client.wfAttachmentKind({}), 'file');
  assert.equal(client.wfAttachmentSummary(
    [{ name: 'a.png' }, { name: 'b.pdf' }, { name: 'c.txt' }, { name: 'd.md' }], false, 3,
  ), 'a.png、b.pdf、c.txt 等 4 个');
  assert.equal(client.wfAttachmentSummary([{ name: 'a.png' }, { name: 'b.pdf' }], true, 3), 'a.png, b.pdf');
});

test('legacy afterJob migrates to afterTask so a launching source cannot release the wait early', () => {
  const key = 'dsh-workflow-canvas:v1:session-jobs';
  const store = new Map([[key, JSON.stringify([
    { id: 'src', seq: 1, workspaceId: 'w1', prompt: 'source', sessionMode: 'new', relation: 'now', status: 'launched', sessionId: 's1', requestId: 'r1', sessionTitle: 'S1' },
    { id: 'dep', seq: 2, workspaceId: 'w1', prompt: 'dependent', sessionMode: 'new', relation: 'afterJob', afterJobId: 'src', status: 'waiting' },
  ])]]);
  const c = loadClientTestExports(store);
  const changed = c.wfMigrateLegacyAfterJobJobs();
  assert.equal(changed, true);
  const jobs = JSON.parse(store.get(key));
  const dep = jobs.find((j) => j.id === 'dep');
  assert.equal(dep.relation, 'afterTask');
  assert.equal(dep.afterTaskId, 'src');
  assert.equal(dep.afterJobId, '');
  // afterTask must keep waiting while the source is not terminal, even though it has a sessionId.
  const state = c.wfJobDependencyState({ ...c.wfNormalizeJob(dep) });
  assert.equal(state.waiting, true, 'a launched source with a sessionId is not an idle session');
  assert.ok(!state.ready && !state.idle && !state.failure);
});

test('inherit refuses failed/cancelled sources even with a promptSeq', () => {
  const started = { id: 'a', status: 'launched', sessionId: 's', promptSeq: 5 };
  assert.equal(client.wfJobSessionUsableForInherit(started), true);
  assert.equal(client.wfJobSessionUsableForInherit({ ...started, status: 'done' }), true);
  assert.equal(client.wfJobSessionUsableForInherit({ ...started, status: 'failed' }), false);
  assert.equal(client.wfJobSessionUsableForInherit({ ...started, status: 'cancelled' }), false);
  assert.equal(client.wfJobSessionUsableForInherit({ status: 'launched', promptSeq: 5 }), false, 'no sessionId is not usable');
});

test('turn/end fallback matches persisted seq and declared turn after the window rolls', () => {
  const events = [
    { type: 'turn/start', seq: 20, data: { turn: 8 } },
    { type: 'user/message', seq: 21, data: { source: { kind: 'user', rpcId: 'req-x' } } },
    { type: 'turn/end', seq: 25, data: { turn: 8, reason: { kind: 'completed' } } },
    { type: 'turn/end', seq: 30, data: { turn: 9, reason: { kind: 'error', error: { message: 'other' } } } },
  ];
  // No user/message for req-x in the window anymore: persisted promptSeq/turnNumber recover it.
  const rolled = events.filter((e) => e.seq >= 20);
  assert.ok(client.wfJobPromptTurn(rolled, 'req-x'));
  const end = client.wfJobTurnEnd(rolled, 21, 8);
  assert.equal(end.seq, 25);
  const outcome = client.wfJobTurnOutcome(end.data.reason, 'zh');
  assert.equal(outcome.status, 'done');
});

test('a failed unpin still reveals the session and retries cleanup in the background', async () => {
  let attempts = 0;
  const ui = {
    pinSession: async () => {},
    unpinSession: async () => {
      attempts += 1;
      if (attempts <= 2) throw new Error('transient');
      // third attempt (background) succeeds
    },
  };
  const ok = await client.wfRevealTaskSession('s-x', ui);
  assert.equal(ok, true, 'reveal succeeded because pin moved the session to the top');
  assert.equal(attempts, 2, 'two foreground unpin attempts happened');
  await new Promise((resolve) => setTimeout(resolve, 700));
  assert.ok(attempts >= 3, 'background retry cleaned up the stale pin');
});
