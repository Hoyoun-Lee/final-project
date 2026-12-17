import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyPointInVisionCone, hasLineOfSight, isPointInVisionCone, shortestAngleDiff } from './raycast';
import {
  assignAgentMovePath,
  createInitialWorldState,
  createSnapshot,
  executeSyncOrders,
  getWatchersForPoint,
  restoreSnapshot,
  stepSimulation,
  toggleAgentCrouch,
  toggleAgentDragBody,
  triggerAbility,
} from './simulation';
import type { Rect, SmokeCloud } from './types';

test('vision cone raycast and 2-tier distance classification work accurately', () => {
  const walls: Rect[] = [{ x: 300, y: 200, w: 30, h: 120 }];
  const origin = { x: 200, y: 260 };

  assert.equal(isPointInVisionCone({ x: 360, y: 260 }, origin, 0, Math.PI / 2, 260, walls, []), false);
  assert.equal(isPointInVisionCone({ x: 360, y: 145 }, origin, 0, Math.PI / 2, 260, walls, []), true);

  const smokes: SmokeCloud[] = [{ id: 'smk', pos: { x: 295, y: 190 }, radius: 75, remaining: 5, maxDuration: 5 }];
  assert.equal(hasLineOfSight(origin, { x: 360, y: 145 }, walls, smokes), false);

  assert.equal(classifyPointInVisionCone({ x: 280, y: 260 }, origin, 0, Math.PI / 2, 260, 0.55, walls, []), 'near');
  assert.equal(classifyPointInVisionCone({ x: 240, y: 130 }, origin, 0, Math.PI / 2, 260, 0.55, walls, []), 'none');
});

test('missing downed/hidden partner triggers walk to post, wide left-right look-around, and return to patrol', () => {
  const state = createInitialWorldState(0, 'playing');
  const pairL = state.enemies.find((e) => e.id === 's1_pair_l');
  const pairR = state.enemies.find((e) => e.id === 's1_pair_r');
  assert.ok(pairL && pairR);

  // Move agents safely away so they do not interfere
  for (const ag of state.agents) {
    ag.pos = { x: 80, y: 650 };
  }

  // Step briefly so pairR registers pairL in seenAllies
  stepSimulation(state, 0.1, null);
  assert.ok(pairR.seenAllies[pairL.id], 'pairR should remember seeing pairL');
  const originalLPos = { ...pairL.pos };
  const originalRHome = { ...pairR.homePos };

  // Down pairL and drag/hide their body away from the post
  pairL.state = 'DOWNED';
  pairL.hiddenInCover = true;
  pairL.pos = { x: 760, y: 500 };

  let sawQuestionBubble = false;
  let sawLookAroundBubble = false;
  let arrivedNearPartner = false;
  let minDistToMissingSpot = Infinity;
  let minOffset = Infinity;
  let maxOffset = -Infinity;

  for (let i = 0; i < 420; i++) {
    stepSimulation(state, 0.05, null);
    const dToSpot = Math.hypot(pairR.pos.x - originalLPos.x, pairR.pos.y - originalLPos.y);
    minDistToMissingSpot = Math.min(minDistToMissingSpot, dToSpot);

    if (pairR.investigateArrived) {
      arrivedNearPartner = true;
      const offset = shortestAngleDiff(pairR.investigateAnchorFacing, pairR.facing);
      minOffset = Math.min(minOffset, offset);
      maxOffset = Math.max(maxOffset, offset);
    }

    for (const ft of state.floatingTexts) {
      if (ft.text.includes('동료가 어디 갔지')) sawQuestionBubble = true;
      if (ft.text.includes('주변 두리번')) sawLookAroundBubble = true;
    }
  }

  assert.equal(state.status, 'playing');
  assert.equal(sawQuestionBubble, true, 'guard should notice missing colleague');
  assert.equal(sawLookAroundBubble, true, 'guard should show look-around feedback on arrival');
  assert.equal(arrivedNearPartner, true, 'guard should finish walking to partner spot before scanning');
  assert.ok(minDistToMissingSpot <= 40, `expected guard within 40px of partner spot, got ${minDistToMissingSpot}`);
  assert.ok(maxOffset >= 1.15, `expected guard to look right >= +1.15 rad, got ${maxOffset}`);
  assert.ok(minOffset <= -1.15, `expected guard to look left <= -1.15 rad, got ${minOffset}`);

  // Guard should have returned cleanly to PATROL at or near original homePos
  assert.equal(pairR.state, 'PATROL');
  const distHome = Math.hypot(pairR.pos.x - originalRHome.x, pairR.pos.y - originalRHome.y);
  assert.ok(distHome < 25, `expected guard to return near homePos, got dist ${distHome}`);
});

test('stationary colleague lured away out of sight also triggers walk and look-around', () => {
  const state = createInitialWorldState(0, 'playing');
  const pairL = state.enemies.find((e) => e.id === 's1_pair_l');
  const pairR = state.enemies.find((e) => e.id === 's1_pair_r');
  assert.ok(pairL && pairR);

  for (const ag of state.agents) {
    ag.pos = { x: 80, y: 650 };
  }

  stepSimulation(state, 0.1, null);
  assert.ok(pairR.seenAllies[pairL.id]);

  // Simulate pairL having walked ~75px away behind cover/wall out of pairR's vision
  pairL.pos = { x: 830, y: 390 };
  pairL.state = 'SUSPICIOUS';

  let noticedMissing = false;
  let arrived = false;
  for (let i = 0; i < 200; i++) {
    stepSimulation(state, 0.05, null);
    if (pairR.state === 'SUSPICIOUS') noticedMissing = true;
    if (pairR.investigateArrived) arrived = true;
  }

  assert.equal(noticedMissing, true, 'should notice stationary colleague lured >48px out of sight');
  assert.equal(arrived, true, 'should walk to lured colleague last-seen spot and look around');
});

test('crouch stealth, body dragging, and frontal takedown rules enforce tactical counterplay', () => {
  const state = createInitialWorldState(0, 'playing');
  const viper = state.agents.find((a) => a.id === 'viper')!;
  const pairL = state.enemies.find((e) => e.id === 's1_pair_l')!;

  // Frontal takedown blocked when facing directly into near vision cone
  viper.pos = { x: pairL.pos.x + 80, y: pairL.pos.y };
  const frontalAllowed = triggerAbility(state, viper, 'dash_takedown', pairL.pos, pairL, null);
  assert.equal(frontalAllowed, false);

  // Flank takedown from behind succeeds
  viper.pos = { x: pairL.pos.x - 75, y: pairL.pos.y };
  const flankAllowed = triggerAbility(state, viper, 'dash_takedown', pairL.pos, pairL, null);
  assert.equal(flankAllowed, true);

  for (let i = 0; i < 20; i++) stepSimulation(state, 0.05, null);
  assert.equal(pairL.state, 'DOWNED');

  // Toggle crouch cleanly before dragging, then drag body (drag keeps agent crouched)
  const crouched = toggleAgentCrouch(state, 'viper');
  assert.equal(crouched, true);
  assert.equal(viper.crouched, true);

  const dragging = toggleAgentDragBody(state, 'viper', null);
  assert.equal(dragging, true);
  assert.equal(viper.draggingEnemyId, pairL.id);
  assert.equal(viper.crouched, true);
});

test('heavy armor deflects solo sleep dart unless EMP disabled or flanked in sync mode', () => {
  const state = createInitialWorldState(1, 'playing');
  const heavy = state.enemies.find((e) => e.archetype === 'heavy')!;
  const raven = state.agents.find((a) => a.id === 'raven')!;
  const fox = state.agents.find((a) => a.id === 'fox')!;
  assert.ok(heavy && raven && fox);

  // Move Raven and Fox behind heavy within range with clear LOS
  raven.pos = { x: heavy.pos.x + 145, y: heavy.pos.y };
  fox.pos = { x: heavy.pos.x + 125, y: heavy.pos.y - 30 };
  raven.crouched = true;
  fox.crouched = true;

  // Solo dart deflects and makes heavy suspicious
  const hitSolo = triggerAbility(state, raven, 'sleep_dart', heavy.pos, heavy, null);
  assert.equal(hitSolo, true);
  assert.equal(heavy.state, 'SUSPICIOUS');

  // Step cooldown before firing again, and disable heavy with Fox EMP
  for (let i = 0; i < 20; i++) stepSimulation(state, 0.05, null);
  triggerAbility(state, fox, 'emp', heavy.pos, null, null);
  assert.equal(heavy.state, 'DISABLED');
  const hitDisabled = triggerAbility(state, raven, 'sleep_dart', heavy.pos, heavy, null);
  assert.equal(hitDisabled, true);
  assert.equal(heavy.state, 'DOWNED');
});

test('sync mode cooperative execution & snapshot rewind restore world cleanly', () => {
  const state = createInitialWorldState(0, 'playing');
  const snap = createSnapshot(state);

  const viper = state.agents.find((a) => a.id === 'viper')!;
  const fox = state.agents.find((a) => a.id === 'fox')!;
  const target = state.enemies.find((e) => e.id === 's1_sentinel_mid')!;

  viper.queued = { moveTo: { x: 250, y: 310 }, ability: null, targetPos: null, targetEnemyId: null };
  fox.queued = { moveTo: null, ability: 'decoy', targetPos: { x: 185, y: 350 }, targetEnemyId: null };

  const ran = executeSyncOrders(state, null);
  assert.equal(ran, true);
  assert.equal(state.syncExecuting, true);
  assert.equal(state.decoys.length, 1);

  const watchers = getWatchersForPoint(state, target.pos);
  assert.ok(Array.isArray(watchers));

  assignAgentMovePath(state, viper, { x: 200, y: 300 });
  stepSimulation(state, 0.2, null);

  restoreSnapshot(state, snap);
  assert.equal(state.elapsedSec, snap.elapsedSec);
  assert.equal(state.decoys.length, 0);

  // Sync mode trap switch [F] must queue detonation rather than firing while time is frozen
  const restoredViper = state.agents.find((a) => a.id === 'viper')!;
  const trap = state.envTraps[0];
  state.syncMode = true;
  restoredViper.pos = { ...trap.triggerPos };
  const queuedTrap = toggleAgentDragBody(state, 'viper', null);
  assert.equal(queuedTrap, true);
  assert.equal(trap.triggered, false, 'trap should not trigger immediately while syncMode is active');
  assert.equal(restoredViper.queued?.targetTrapId, trap.id);

  const ranTrap = executeSyncOrders(state, null);
  assert.equal(ranTrap, true);
  assert.equal(trap.triggered, true, 'queued trap should trigger when sync orders execute');
  assert.equal(restoredViper.queued, null);
});

test('objective hack and extraction complete mission with victory', () => {
  const state = createInitialWorldState(0, 'playing');
  const fox = state.agents.find((a) => a.id === 'fox')!;
  for (const e of state.enemies) {
    e.state = 'DOWNED';
    e.hiddenInCover = true;
  }

  // Stand at objective terminal and wait for hack prep + completion
  fox.pos = { ...state.objectivePos };
  for (let i = 0; i < 80; i++) {
    stepSimulation(state, 0.05, null);
  }
  assert.equal(state.objectiveDone, true);

  // Move to extraction point
  fox.pos = { ...state.extractionPos };
  stepSimulation(state, 0.05, null);
  assert.equal(state.status, 'gameover');
  assert.equal(state.outcome, 'victory');
});

test('OP-03 mutual-watch heavy officers block solo takedowns and fall cleanly to 3-agent Sync combo', () => {
  const state = createInitialWorldState(2, 'playing');
  const viper = state.agents.find((a) => a.id === 'viper')!;
  const raven = state.agents.find((a) => a.id === 'raven')!;
  const fox = state.agents.find((a) => a.id === 'fox')!;
  const hLeft = state.enemies.find((e) => e.id === 's3_heavy_left')!;
  const hRight = state.enemies.find((e) => e.id === 's3_heavy_right')!;
  assert.ok(hLeft && hRight);

  // Solo attacks against heavy officers fail or deflect without disabling
  viper.pos = { x: hLeft.pos.x - 50, y: hLeft.pos.y };
  assert.equal(triggerAbility(state, viper, 'dash_takedown', hLeft.pos, hLeft, null), false);

  // Position team safely in OP-03 cover zones with clear LOS and execute 3-agent Sync combo
  raven.pos = { x: 785, y: 245 };
  raven.crouched = true;
  fox.pos = { x: 470, y: 245 };
  fox.crouched = true;
  state.syncMode = true;

  fox.queued = { moveTo: null, ability: 'emp', targetPos: { x: 630, y: 155 }, targetEnemyId: null };
  raven.queued = { moveTo: null, ability: 'sleep_dart', targetPos: hRight.pos, targetEnemyId: hRight.id };
  viper.queued = { moveTo: null, ability: 'dash_takedown', targetPos: hLeft.pos, targetEnemyId: hLeft.id };

  assert.equal(executeSyncOrders(state, null), true);
  for (let i = 0; i < 20; i++) {
    stepSimulation(state, 0.05, null);
  }
  assert.equal(hLeft.state, 'DOWNED');
  assert.equal(hRight.state, 'DOWNED');
  assert.equal(state.keycardObtained, true);
  assert.equal(state.status, 'playing');
});
