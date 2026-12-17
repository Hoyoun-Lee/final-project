import {
  classifyPointInVisionCone,
  computePath,
  dist,
  distPointToSegment,
  hasLineOfSight,
  isPointInCoverZone,
  moveTowardsAngle,
  normalizeAngle,
  resolveCircleWallCollision,
} from './raycast';
import { AGENTS_META, STAGES } from './stages';
import type {
  AbilityKind,
  Agent,
  AgentId,
  Enemy,
  EnvTrap,
  GameStatus,
  GameWorldState,
  Particle,
  Vec2,
  WorldSnapshot,
} from './types';

export const WORLD_W = 1280;
export const WORLD_H = 720;

export interface SimAudioEvents {
  onTakedown?: (isSync: boolean) => void;
  onSleepDart?: () => void;
  onDecoy?: () => void;
  onSmoke?: () => void;
  onEmp?: () => void;
  onAlert?: () => void;
  onVictory?: () => void;
  onObjectiveHack?: () => void;
}

export function createParticlePool(count = 180): Particle[] {
  return Array.from({ length: count }, () => ({
    active: false,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    life: 0,
    maxLife: 1,
    size: 2,
    color: '#F59E0B',
  }));
}

export function spawnParticles(
  pool: Particle[] | null,
  x: number,
  y: number,
  count: number,
  color: string,
  minSpeed = 40,
  maxSpeed = 160,
  size = 3
) {
  if (!pool) return;
  let spawned = 0;
  for (let i = 0; i < pool.length && spawned < count; i++) {
    const p = pool[i];
    if (!p.active) {
      const ang = Math.random() * Math.PI * 2;
      const spd = minSpeed + Math.random() * (maxSpeed - minSpeed);
      p.active = true;
      p.x = x;
      p.y = y;
      p.vx = Math.cos(ang) * spd;
      p.vy = Math.sin(ang) * spd;
      p.maxLife = 0.25 + Math.random() * 0.35;
      p.life = p.maxLife;
      p.size = size * (0.7 + Math.random() * 0.7);
      p.color = color;
      spawned++;
    }
  }
}

export function getWatchersForPoint(
  state: GameWorldState,
  point: Vec2,
  excludeEnemyId?: string
): Enemy[] {
  const watchers: Enemy[] = [];
  for (const enemy of state.enemies) {
    if (enemy.id === excludeEnemyId) continue;
    if (enemy.state === 'DOWNED' || enemy.state === 'DISABLED') continue;
    const tier = classifyPointInVisionCone(
      point,
      enemy.pos,
      enemy.facing,
      enemy.fovRad,
      enemy.visionRange,
      enemy.nearRatio,
      state.walls,
      state.smokes
    );
    if (tier !== 'none') {
      watchers.push(enemy);
    }
  }
  return watchers;
}

export function emitNoise(
  state: GameWorldState,
  pos: Vec2,
  radius: number,
  color = '#F59E0B',
  alertGuards = true
) {
  state.noiseRipples.push({
    id: state.nextFloatingId++,
    pos: { ...pos },
    radius: 12,
    maxRadius: radius,
    life: 0.65,
    maxLife: 0.65,
    color,
  });

  if (!alertGuards) return;
  let commanderCaller: Enemy | null = null;
  for (const enemy of state.enemies) {
    if (enemy.archetype === 'camera' || enemy.state === 'DOWNED' || enemy.state === 'DISABLED') continue;
    const hearRadius = enemy.aiTrait === 'nervous' ? radius * 1.22 : radius;
    const d = dist(enemy.pos, pos);
    if (d <= hearRadius) {
      if (enemy.state === 'PATROL' || enemy.state === 'SUSPICIOUS') {
        enemy.state = 'SUSPICIOUS';
        enemy.suspicion = Math.max(enemy.suspicion, 0.55);
        enemy.investigateTarget = { ...pos };
        enemy.investigateArrived = false;
        enemy.returnPath = [];
        if (enemy.aiTrait === 'vigilant' && d > 95) {
          enemy.holdPost = true;
          enemy.investigatePath = [];
          enemy.investigateAnchorFacing = Math.atan2(pos.y - enemy.pos.y, pos.x - enemy.pos.x);
          enemy.investigateScanDuration = 2.6;
          enemy.investigateTimer = 2.6;
          addFloatingText(state, enemy.pos.x, enemy.pos.y - 24, '자리 사수 · 주시 ?', '#FBBF24');
        } else {
          enemy.holdPost = false;
          enemy.investigatePath = computePath(enemy.pos, pos, state.walls, enemy.radius + 2, WORLD_W, WORLD_H);
          enemy.investigateAnchorFacing = enemy.facing;
          enemy.investigateScanDuration = enemy.aiTrait === 'nervous' ? 3.2 : 2.8;
          enemy.investigateTimer = 11.0;
        }
        if (enemy.aiTrait === 'commander' && !commanderCaller) {
          commanderCaller = enemy;
        }
      }
    }
  }

  // Commander trait: calmly alerts nearest patrol/routine ally within 270px to verify the spot
  if (commanderCaller) {
    let closestAlly: Enemy | null = null;
    let bestDist = 270;
    for (const ally of state.enemies) {
      if (
        ally.id === commanderCaller.id ||
        ally.archetype === 'camera' ||
        ally.state !== 'PATROL'
      ) {
        continue;
      }
      const ad = dist(ally.pos, commanderCaller.pos);
      if (ad < bestDist) {
        bestDist = ad;
        closestAlly = ally;
      }
    }
    if (closestAlly) {
      closestAlly.state = 'SUSPICIOUS';
      closestAlly.suspicion = 0.45;
      closestAlly.investigateTarget = { ...pos };
      closestAlly.investigateArrived = false;
      closestAlly.returnPath = [];
      closestAlly.holdPost = closestAlly.aiTrait === 'vigilant';
      closestAlly.investigatePath = closestAlly.holdPost
        ? []
        : computePath(closestAlly.pos, pos, state.walls, closestAlly.radius + 2, WORLD_W, WORLD_H);
      closestAlly.investigateAnchorFacing = Math.atan2(pos.y - closestAlly.pos.y, pos.x - closestAlly.pos.x);
      closestAlly.investigateScanDuration = 2.8;
      closestAlly.investigateTimer = closestAlly.holdPost ? 2.6 : 11.0;
      addFloatingText(state, closestAlly.pos.x, closestAlly.pos.y - 24, '무전 지원 ?', '#F59E0B');
    }
  }
}

export function assignAgentMovePath(state: GameWorldState, agent: Agent, destination: Vec2) {
  const path = computePath(agent.pos, destination, state.walls, agent.radius + 2, WORLD_W, WORLD_H);
  agent.movePath = path;
  agent.moveTarget = path[0] ? { ...path[0] } : null;
}

export function createInitialWorldState(stageIndex: number, status: GameStatus = 'title'): GameWorldState {
  const safeIdx = Math.max(0, Math.min(STAGES.length - 1, stageIndex));
  const def = STAGES[safeIdx];

  const coverZones = def.coverZones.map((c) => ({ ...c, pos: { ...c.pos } }));

  const agents: Agent[] = def.agents.map((a) => ({
    id: a.id,
    pos: { ...a.pos },
    facing: a.facing,
    radius: 14,
    speed: 168,
    crouched: false,
    inCover: isPointInCoverZone(a.pos, coverZones),
    draggingEnemyId: null,
    moveTarget: null,
    movePath: [],
    primaryCooldown: 0,
    primaryAmmo: a.primaryAmmo,
    secondaryAmmo: a.secondaryAmmo,
    dashFrom: null,
    dashTo: null,
    dashProgress: 0,
    dashTargetEnemyId: null,
    queued: null,
  }));

  const enemies: Enemy[] = def.enemies.map((e) => ({
    id: e.id,
    name: e.name,
    archetype: e.archetype,
    aiTrait: e.aiTrait ?? (e.archetype === 'heavy' ? 'commander' : 'routine'),
    pos: { ...e.pos },
    homePos: { ...e.pos },
    facing: e.facing,
    baseFacing: e.facing,
    fovRad: (e.fovDeg * Math.PI) / 180,
    visionRange: e.visionRange,
    nearRatio: e.nearRatio ?? 0.54,
    speed: e.speed,
    radius: e.archetype === 'heavy' ? 17 : e.archetype === 'camera' ? 12 : 14,
    waypoints: e.waypoints.map((w) => ({ ...w })),
    waypointIndex: e.waypoints.length > 1 ? 1 : 0,
    waitTimer: 0,
    holdPost: false,
    shoulderCheckDir: 1,
    reassignedPost: false,
    missingPostClaimed: false,
    seenAllies: {},
    returnPath: [],
    state: 'PATROL',
    suspicion: 0,
    alertTimer: 0,
    investigateTarget: null,
    investigatePath: [],
    investigateTimer: 0,
    investigateArrived: false,
    investigateAnchorFacing: e.facing,
    investigateScanDuration: 3.0,
    disabledTimer: 0,
    sweepAngle: ((e.sweepDeg ?? 0) * Math.PI) / 180,
    sweepSpeed: e.sweepSpeed ?? 0,
    sweepPhase: 0,
    koAnim: 0,
    hiddenInCover: false,
    accidentDowned: false,
    hasKeycard: Boolean(e.hasKeycard),
    keycardCollected: false,
    partnerId: e.partnerId,
    partnerCheckTimer: 0,
  }));

  const wallsCopy = def.walls.map((w) => ({ ...w }));

  // Seed initial colleague visibility memory for guards whose vision cone already sees an ally
  for (const enemy of enemies) {
    if (enemy.archetype === 'camera') continue;
    for (const other of enemies) {
      if (other.id === enemy.id || other.archetype === 'camera') continue;
      const visibleAtStart =
        classifyPointInVisionCone(
          other.pos,
          enemy.pos,
          enemy.facing,
          enemy.fovRad,
          enemy.visionRange,
          enemy.nearRatio,
          wallsCopy,
          []
        ) !== 'none';
      if (visibleAtStart) {
        enemy.seenAllies[other.id] = { ...other.pos };
      }
    }
  }

  return {
    stageIndex: safeIdx,
    environment: def.environment,
    status,
    outcome: null,
    caughtBy: null,
    elapsedSec: 0,
    syncMode: false,
    syncExecuting: false,
    syncExecuteTimer: 0,
    selectedAgentId: 'viper',
    primedAbility: null,
    pinnedEnemyId: null,
    agents,
    enemies,
    walls: wallsCopy,
    coverZones,
    fuseBoxes: def.fuseBoxes.map((fb) => ({
      ...fb,
      pos: { ...fb.pos },
      linkedIds: [...fb.linkedIds],
      hacked: false,
      hackDelay: 0,
      hackProgress: 0,
      remaining: 0,
    })),
    laserGates: def.laserGates.map((lg) => ({
      ...lg,
      a: { ...lg.a },
      b: { ...lg.b },
      active: true,
    })),
    envTraps: def.envTraps.map((tr) => ({
      ...tr,
      pos: { ...tr.pos },
      triggerPos: { ...tr.triggerPos },
      triggered: false,
    })),
    requiresKeycard: def.requiresKeycard,
    keycardObtained: !def.requiresKeycard,
    smokes: [],
    decoys: [],
    noiseRipples: [],
    objectivePos: { ...def.objectivePos },
    objectiveDelay: 0,
    objectiveProgress: 0,
    objectiveDone: false,
    extractionPos: { ...def.extractionPos },
    hitstopTimer: 0,
    slowMoTimer: 0,
    shakeTrauma: 0,
    takedowns: 0,
    syncCombos: 0,
    recentTakedownWindow: 0,
    recentTakedownCount: 0,
    score: 0,
    floatingTexts: [],
    nextFloatingId: 1,
    footstepTimer: 0,
    rainOffset: 0,
  };
}

export function createSnapshot(state: GameWorldState): WorldSnapshot {
  return {
    elapsedSec: state.elapsedSec,
    agents: state.agents.map((a) => ({
      ...a,
      pos: { ...a.pos },
      moveTarget: a.moveTarget ? { ...a.moveTarget } : null,
      movePath: a.movePath.map((p) => ({ ...p })),
      dashFrom: a.dashFrom ? { ...a.dashFrom } : null,
      dashTo: a.dashTo ? { ...a.dashTo } : null,
      queued: a.queued
        ? {
            ...a.queued,
            moveTo: a.queued.moveTo ? { ...a.queued.moveTo } : null,
            targetPos: a.queued.targetPos ? { ...a.queued.targetPos } : null,
          }
        : null,
    })),
    enemies: state.enemies.map((e) => ({
      ...e,
      pos: { ...e.pos },
      homePos: { ...e.homePos },
      waypoints: e.waypoints.map((w) => ({ ...w })),
      seenAllies: Object.fromEntries(
        Object.entries(e.seenAllies).map(([k, v]) => [k, { ...v }])
      ),
      returnPath: e.returnPath.map((p) => ({ ...p })),
      investigateTarget: e.investigateTarget ? { ...e.investigateTarget } : null,
      investigatePath: e.investigatePath.map((p) => ({ ...p })),
    })),
    fuseBoxes: state.fuseBoxes.map((fb) => ({ ...fb, pos: { ...fb.pos }, linkedIds: [...fb.linkedIds] })),
    laserGates: state.laserGates.map((lg) => ({ ...lg, a: { ...lg.a }, b: { ...lg.b } })),
    envTraps: state.envTraps.map((tr) => ({ ...tr, pos: { ...tr.pos }, triggerPos: { ...tr.triggerPos } })),
    keycardObtained: state.keycardObtained,
    smokes: state.smokes.map((s) => ({ ...s, pos: { ...s.pos } })),
    decoys: state.decoys.map((d) => ({ ...d, pos: { ...d.pos } })),
    objectiveDelay: state.objectiveDelay,
    objectiveProgress: state.objectiveProgress,
    objectiveDone: state.objectiveDone,
    takedowns: state.takedowns,
    syncCombos: state.syncCombos,
    score: state.score,
    selectedAgentId: state.selectedAgentId,
  };
}

export function restoreSnapshot(state: GameWorldState, snap: WorldSnapshot) {
  state.status = 'playing';
  state.outcome = null;
  state.caughtBy = null;
  state.syncMode = false;
  state.syncExecuting = false;
  state.syncExecuteTimer = 0;
  state.primedAbility = null;
  state.elapsedSec = snap.elapsedSec;
  state.agents = snap.agents.map((a) => ({
    ...a,
    pos: { ...a.pos },
    moveTarget: a.moveTarget ? { ...a.moveTarget } : null,
    movePath: a.movePath.map((p) => ({ ...p })),
    dashFrom: a.dashFrom ? { ...a.dashFrom } : null,
    dashTo: a.dashTo ? { ...a.dashTo } : null,
    queued: null,
  }));
  state.enemies = snap.enemies.map((e) => ({
    ...e,
    pos: { ...e.pos },
    homePos: { ...e.homePos },
    waypoints: e.waypoints.map((w) => ({ ...w })),
    seenAllies: Object.fromEntries(
      Object.entries(e.seenAllies).map(([k, v]) => [k, { ...v }])
    ),
    returnPath: e.returnPath.map((p) => ({ ...p })),
    investigateTarget: e.investigateTarget ? { ...e.investigateTarget } : null,
    investigatePath: e.investigatePath.map((p) => ({ ...p })),
  }));
  state.fuseBoxes = snap.fuseBoxes.map((fb) => ({ ...fb, pos: { ...fb.pos }, linkedIds: [...fb.linkedIds] }));
  state.laserGates = snap.laserGates.map((lg) => ({ ...lg, a: { ...lg.a }, b: { ...lg.b } }));
  state.envTraps = snap.envTraps.map((tr) => ({ ...tr, pos: { ...tr.pos }, triggerPos: { ...tr.triggerPos } }));
  state.keycardObtained = snap.keycardObtained;
  state.smokes = snap.smokes.map((s) => ({ ...s, pos: { ...s.pos } }));
  state.decoys = snap.decoys.map((d) => ({ ...d, pos: { ...d.pos } }));
  state.noiseRipples = [];
  state.objectiveDelay = snap.objectiveDelay;
  state.objectiveProgress = snap.objectiveProgress;
  state.objectiveDone = snap.objectiveDone;
  state.takedowns = snap.takedowns;
  state.syncCombos = snap.syncCombos;
  state.score = snap.score;
  state.selectedAgentId = snap.selectedAgentId;
  state.hitstopTimer = 0;
  state.slowMoTimer = 0;
  state.shakeTrauma = 0;
  state.floatingTexts = [];
}

function addFloatingText(state: GameWorldState, x: number, y: number, text: string, color: string) {
  state.floatingTexts.push({
    id: state.nextFloatingId++,
    x,
    y,
    text,
    color,
    life: 1.4,
    maxLife: 1.4,
  });
}

export function toggleAgentCrouch(state: GameWorldState, agentId: AgentId): boolean {
  const agent = state.agents.find((a) => a.id === agentId);
  if (!agent) return false;
  agent.crouched = !agent.crouched;
  agent.inCover = isPointInCoverZone(agent.pos, state.coverZones);
  addFloatingText(
    state,
    agent.pos.x,
    agent.pos.y - 22,
    agent.crouched ? '은신 자세' : '기립 이동',
    agent.crouched ? '#38BDF8' : '#94A3B8'
  );
  return true;
}

export function triggerEnvTrap(
  state: GameWorldState,
  trap: EnvTrap,
  pool: Particle[] | null,
  audio?: SimAudioEvents
): boolean {
  if (trap.triggered) return false;
  trap.triggered = true;

  const isVolt = trap.kind === 'voltage';
  const fxColor = isVolt ? '#38BDF8' : '#F59E0B';
  spawnParticles(pool, trap.pos.x, trap.pos.y, 34, fxColor, 65, 220, 4);
  state.shakeTrauma = Math.min(1, state.shakeTrauma + 0.52);
  addFloatingText(
    state,
    trap.pos.x,
    trap.pos.y - 26,
    isVolt ? '고압 감전 사고!' : '화물 낙하 사고!',
    fxColor
  );

  let hits = 0;
  for (const enemy of state.enemies) {
    if (enemy.state === 'DOWNED' || enemy.archetype === 'camera') continue;
    if (dist(enemy.pos, trap.pos) <= trap.radius) {
      enemy.accidentDowned = true;
      neutralizeEnemy(state, enemy, '사고사 위장!', '#10B981', pool, audio);
      enemy.hiddenInCover = true; // Accident victims do NOT trigger Game Over if seen!
      hits++;
    }
  }

  // Nearby guards investigate the accident site (great for pulling watchers out of position!)
  for (const enemy of state.enemies) {
    if (enemy.state === 'DOWNED' || enemy.state === 'DISABLED' || enemy.archetype === 'camera') continue;
    if (dist(enemy.pos, trap.pos) <= 275) {
      enemy.state = 'SUSPICIOUS';
      enemy.suspicion = 0.65;
      enemy.holdPost = false;
      enemy.investigateArrived = false;
      enemy.returnPath = [];
      enemy.investigateTarget = { ...trap.pos };
      enemy.investigatePath = computePath(enemy.pos, trap.pos, state.walls, enemy.radius + 2, WORLD_W, WORLD_H);
      enemy.investigateAnchorFacing = enemy.facing;
      enemy.investigateScanDuration = enemy.aiTrait === 'nervous' ? 3.4 : 3.0;
      enemy.investigateTimer = 11.0;
    }
  }

  if (hits > 0) {
    state.score += 150;
  }
  audio?.onEmp?.();
  return true;
}

export function toggleAgentDragBody(
  state: GameWorldState,
  agentId: AgentId,
  pool: Particle[] | null = null,
  audio?: SimAudioEvents
): boolean {
  const agent = state.agents.find((a) => a.id === agentId);
  if (!agent) return false;

  // During Sync Mode (Time Freeze), trap switch [F] queues detonation instead of firing immediately
  if (state.syncMode) {
    const actionOrigin = agent.queued?.moveTo ?? agent.pos;
    const nearTrap = !agent.draggingEnemyId
      ? state.envTraps.find((t) => !t.triggered && dist(actionOrigin, t.triggerPos) <= 48)
      : undefined;
    if (!nearTrap) {
      addFloatingText(state, agent.pos.x, agent.pos.y - 24, '시간 정지 중: 함정 스위치 인근에서 예약 [F]', '#38BDF8');
      return false;
    }

    if (agent.queued?.targetTrapId === nearTrap.id) {
      if (agent.queued.moveTo) {
        agent.queued = {
          moveTo: agent.queued.moveTo,
          ability: agent.queued.ability,
          targetPos: agent.queued.targetPos,
          targetEnemyId: agent.queued.targetEnemyId,
          targetTrapId: null,
        };
      } else {
        agent.queued = null;
      }
      addFloatingText(state, nearTrap.triggerPos.x, nearTrap.triggerPos.y - 24, '함정 기폭 예약 취소', '#94A3B8');
    } else {
      agent.queued = {
        moveTo: agent.queued?.moveTo ?? null,
        ability: null,
        targetPos: null,
        targetEnemyId: null,
        targetTrapId: nearTrap.id,
      };
      addFloatingText(state, nearTrap.triggerPos.x, nearTrap.triggerPos.y - 24, '함정 기폭 예약 [Enter]', '#FCD34D');
    }
    return true;
  }

  // Context-priority 1: Trigger nearby EnvTrap switch if standing at triggerPos!
  if (!agent.draggingEnemyId) {
    const nearTrap = state.envTraps.find((t) => !t.triggered && dist(agent.pos, t.triggerPos) <= 48);
    if (nearTrap) {
      return triggerEnvTrap(state, nearTrap, pool, audio);
    }
  }

  // Context-priority 2: Drop or Pick Up downed guard
  if (agent.draggingEnemyId) {
    const enemy = state.enemies.find((e) => e.id === agent.draggingEnemyId);
    agent.draggingEnemyId = null;
    if (enemy) {
      const hidden = enemy.accidentDowned || isPointInCoverZone(enemy.pos, state.coverZones);
      enemy.hiddenInCover = hidden;
      addFloatingText(
        state,
        enemy.pos.x,
        enemy.pos.y - 22,
        hidden ? '수풀 은폐 완료' : '시체 내려놓음',
        hidden ? '#10B981' : '#94A3B8'
      );
    }
    return true;
  }

  let closest: Enemy | null = null;
  let bestDist = 54;
  for (const enemy of state.enemies) {
    if (enemy.state !== 'DOWNED' || enemy.archetype === 'camera' || enemy.accidentDowned) continue;
    const d = dist(agent.pos, enemy.pos);
    if (d <= bestDist) {
      bestDist = d;
      closest = enemy;
    }
  }

  if (!closest) return false;
  agent.draggingEnemyId = closest.id;
  agent.crouched = true;
  closest.hiddenInCover = false;
  addFloatingText(state, agent.pos.x, agent.pos.y - 22, '시체 이동 중 [F]', '#FCD34D');
  return true;
}

export function canUseAbility(agent: Agent, ability: AbilityKind): boolean {
  const meta = AGENTS_META[agent.id];
  if (meta.primaryAbility.kind === ability) {
    if (agent.primaryCooldown > 0) return false;
    if (agent.primaryAmmo === 0) return false;
    return true;
  }
  if (meta.secondaryAbility.kind === ability) {
    return agent.secondaryAmmo > 0;
  }
  return false;
}

export function getAbilityRange(agentId: AgentId, ability: AbilityKind): number {
  const meta = AGENTS_META[agentId];
  if (meta.primaryAbility.kind === ability) return meta.primaryAbility.range;
  return meta.secondaryAbility.range;
}

export function triggerAbility(
  state: GameWorldState,
  agent: Agent,
  ability: AbilityKind,
  targetPos: Vec2,
  targetEnemy: Enemy | null,
  pool: Particle[] | null,
  audio?: SimAudioEvents
): boolean {
  if (!canUseAbility(agent, ability)) return false;

  if (ability === 'dash_takedown') {
    if (!targetEnemy || targetEnemy.archetype === 'camera' || targetEnemy.state === 'DOWNED') {
      return false;
    }
    const d = dist(agent.pos, targetEnemy.pos);
    if (d > AGENTS_META.viper.primaryAbility.range + 22) {
      addFloatingText(state, targetEnemy.pos.x, targetEnemy.pos.y - 24, '사거리 밖', '#94A3B8');
      return false;
    }

    // Systematic Rule 1: Heavy Officers cannot be solo-killed while awake unless Sync-flanked (2+ active sync attackers) or EMP disabled!
    const syncCoopActive =
      state.syncExecuting &&
      state.agents.filter((a) => a.id !== agent.id && (a.queued !== null || a.dashTo !== null || a.moveTarget !== null))
        .length >= 1;
    if (targetEnemy.archetype === 'heavy' && targetEnemy.state !== 'DISABLED' && !syncCoopActive) {
      addFloatingText(state, targetEnemy.pos.x, targetEnemy.pos.y - 28, '중장갑! EMP·합동[Space]·함정 필요', '#F59E0B');
      return false;
    }

    // Systematic Rule 2: Cannot dash directly through enemy's frontal near-vision cone unless smoked/disabled/distracted
    if (targetEnemy.state === 'PATROL') {
      const frontalTier = classifyPointInVisionCone(
        agent.pos,
        targetEnemy.pos,
        targetEnemy.facing,
        targetEnemy.fovRad * 0.85,
        targetEnemy.visionRange * targetEnemy.nearRatio,
        1,
        state.walls,
        state.smokes
      );
      if (frontalTier !== 'none') {
        addFloatingText(state, agent.pos.x, agent.pos.y - 26, '정면 시야 발각 위험! 우회·연막 필요', '#EF4444');
        return false;
      }
    }

    if (agent.draggingEnemyId) {
      toggleAgentDragBody(state, agent.id, pool, audio);
    }

    agent.dashFrom = { ...agent.pos };
    agent.dashTo = { ...targetEnemy.pos };
    agent.dashProgress = 0;
    agent.dashTargetEnemyId = targetEnemy.id;
    agent.moveTarget = null;
    agent.primaryCooldown = 1.4;
    agent.facing = Math.atan2(targetEnemy.pos.y - agent.pos.y, targetEnemy.pos.x - agent.pos.x);
    return true;
  }

  if (ability === 'sleep_dart') {
    // Raven can also shoot an Environmental Trap switch!
    const targetTrap = state.envTraps.find((t) => !t.triggered && dist(targetPos, t.triggerPos) <= 44) ?? null;
    if (targetTrap) {
      const dTrap = dist(agent.pos, targetTrap.triggerPos);
      if (dTrap > AGENTS_META.raven.primaryAbility.range) return false;
      if (!hasLineOfSight(agent.pos, targetTrap.triggerPos, state.walls, [])) return false;
      agent.primaryAmmo = Math.max(0, agent.primaryAmmo - 1);
      agent.primaryCooldown = 0.85;
      agent.facing = Math.atan2(targetTrap.triggerPos.y - agent.pos.y, targetTrap.triggerPos.x - agent.pos.x);
      audio?.onSleepDart?.();
      return triggerEnvTrap(state, targetTrap, pool, audio);
    }

    if (!targetEnemy || targetEnemy.archetype === 'camera' || targetEnemy.state === 'DOWNED') {
      return false;
    }
    const d = dist(agent.pos, targetEnemy.pos);
    if (d > AGENTS_META.raven.primaryAbility.range) return false;
    if (!hasLineOfSight(agent.pos, targetEnemy.pos, state.walls, [])) return false;

    agent.primaryAmmo = Math.max(0, agent.primaryAmmo - 1);
    agent.primaryCooldown = 0.85;
    agent.facing = Math.atan2(targetEnemy.pos.y - agent.pos.y, targetEnemy.pos.x - agent.pos.x);

    // Armored Heavy Officers deflect solo sleep darts unless EMP disabled or Viper is mid-sync-attack!
    if (targetEnemy.archetype === 'heavy' && targetEnemy.state !== 'DISABLED') {
      spawnParticles(pool, targetEnemy.pos.x, targetEnemy.pos.y, 14, '#F59E0B', 60, 170, 3);
      addFloatingText(state, targetEnemy.pos.x, targetEnemy.pos.y - 26, '중장갑 방어! 다트 튕김', '#F59E0B');
      targetEnemy.state = 'SUSPICIOUS';
      targetEnemy.suspicion = 0.7;
      targetEnemy.holdPost = false;
      targetEnemy.investigateArrived = false;
      targetEnemy.returnPath = [];
      targetEnemy.investigateTarget = { ...agent.pos };
      targetEnemy.investigatePath = computePath(
        targetEnemy.pos,
        agent.pos,
        state.walls,
        targetEnemy.radius + 2,
        WORLD_W,
        WORLD_H
      );
      targetEnemy.investigateAnchorFacing = targetEnemy.facing;
      targetEnemy.investigateScanDuration = 3.0;
      targetEnemy.investigateTimer = 11.0;
      audio?.onSleepDart?.();
      return true;
    }

    neutralizeEnemy(state, targetEnemy, '수면 다트 명중', '#60A5FA', pool, audio);
    emitNoise(state, targetEnemy.pos, 42, '#60A5FA', false);
    audio?.onSleepDart?.();
    return true;
  }

  if (ability === 'decoy') {
    const d = dist(agent.pos, targetPos);
    if (d > AGENTS_META.fox.primaryAbility.range) return false;
    if (!hasLineOfSight(agent.pos, targetPos, state.walls)) return false;

    agent.primaryCooldown = 2.4;
    agent.facing = Math.atan2(targetPos.y - agent.pos.y, targetPos.x - agent.pos.x);
    const pingPos = resolveCircleWallCollision(targetPos, 8, state.walls, WORLD_W, WORLD_H);
    state.decoys.push({
      id: `decoy_${Date.now()}_${Math.random()}`,
      pos: pingPos,
      radius: 245,
      remaining: 5.0,
      maxDuration: 5.0,
    });
    spawnParticles(pool, pingPos.x, pingPos.y, 16, '#F59E0B', 45, 130, 3);
    addFloatingText(state, pingPos.x, pingPos.y - 18, '음향 미끼 전개', '#FCD34D');
    emitNoise(state, pingPos, 245, '#F59E0B', true);
    audio?.onDecoy?.();
    return true;
  }

  if (ability === 'smoke') {
    const maxR = getAbilityRange(agent.id, 'smoke');
    if (dist(agent.pos, targetPos) > maxR) return false;

    agent.secondaryAmmo = Math.max(0, agent.secondaryAmmo - 1);
    agent.facing = Math.atan2(targetPos.y - agent.pos.y, targetPos.x - agent.pos.x);
    const cloudPos = resolveCircleWallCollision(targetPos, 14, state.walls, WORLD_W, WORLD_H);
    state.smokes.push({
      id: `smoke_${Date.now()}_${Math.random()}`,
      pos: cloudPos,
      radius: 95,
      remaining: 6.5,
      maxDuration: 6.5,
    });
    spawnParticles(pool, cloudPos.x, cloudPos.y, 26, '#94A3B8', 25, 110, 5.5);
    addFloatingText(state, cloudPos.x, cloudPos.y - 20, '시야 차단 연막', '#CBD5E1');
    audio?.onSmoke?.();
    return true;
  }

  if (ability === 'emp') {
    if (dist(agent.pos, targetPos) > AGENTS_META.fox.secondaryAbility.range) return false;
    agent.secondaryAmmo = Math.max(0, agent.secondaryAmmo - 1);
    agent.facing = Math.atan2(targetPos.y - agent.pos.y, targetPos.x - agent.pos.x);
    const blastPos = resolveCircleWallCollision(targetPos, 10, state.walls, WORLD_W, WORLD_H);
    spawnParticles(pool, blastPos.x, blastPos.y, 28, '#38BDF8', 70, 210, 3.5);
    addFloatingText(state, blastPos.x, blastPos.y - 18, 'EMP 방출', '#38BDF8');
    emitNoise(state, blastPos, 145, '#38BDF8', false);
    audio?.onEmp?.();

    for (const enemy of state.enemies) {
      if (enemy.state === 'DOWNED') continue;
      if (dist(enemy.pos, blastPos) <= 155) {
        enemy.state = 'DISABLED';
        enemy.disabledTimer = 7.5;
        enemy.alertTimer = 0;
        enemy.suspicion = 0;
        addFloatingText(state, enemy.pos.x, enemy.pos.y - 24, '장비 무력화', '#7DD3FC');
      }
    }

    // EMP also triggers nearby High-Voltage traps!
    for (const trap of state.envTraps) {
      if (!trap.triggered && trap.kind === 'voltage' && (dist(trap.pos, blastPos) <= 135 || dist(trap.triggerPos, blastPos) <= 115)) {
        triggerEnvTrap(state, trap, pool, audio);
      }
    }
    return true;
  }

  return false;
}

function neutralizeEnemy(
  state: GameWorldState,
  enemy: Enemy,
  label: string,
  color: string,
  pool: Particle[] | null,
  audio?: SimAudioEvents
) {
  if (enemy.state === 'DOWNED') return;
  enemy.state = 'DOWNED';
  enemy.alertTimer = 0;
  enemy.suspicion = 0;
  enemy.koAnim = 0.01;
  enemy.hiddenInCover = enemy.accidentDowned || isPointInCoverZone(enemy.pos, state.coverZones);
  state.takedowns += 1;

  if (enemy.hasKeycard && !enemy.keycardCollected) {
    enemy.keycardCollected = true;
    state.keycardObtained = true;
    state.score += 200;
    addFloatingText(state, enemy.pos.x, enemy.pos.y - 62, '보안 키카드 확보!', '#FCD34D');
  }

  if (state.recentTakedownWindow > 0) {
    state.recentTakedownCount += 1;
  } else {
    state.recentTakedownCount = 1;
  }
  state.recentTakedownWindow = 1.9;

  const isSyncBonus = state.recentTakedownCount >= 2;
  if (isSyncBonus && state.recentTakedownCount === 2) {
    state.syncCombos += 1;
    state.score += 180;
    addFloatingText(state, enemy.pos.x, enemy.pos.y - 44, '동기화 동시 제압!', '#F59E0B');
  } else if (isSyncBonus) {
    state.score += 140;
    addFloatingText(state, enemy.pos.x, enemy.pos.y - 44, `연쇄 동기화 x${state.recentTakedownCount}`, '#F59E0B');
  }

  state.score += enemy.archetype === 'heavy' ? 180 : 110;
  state.hitstopTimer = 0.055;
  state.slowMoTimer = isSyncBonus ? 0.35 : 0.16;
  state.shakeTrauma = Math.min(1, state.shakeTrauma + (isSyncBonus ? 0.48 : 0.25));
  spawnParticles(pool, enemy.pos.x, enemy.pos.y, 20, color, 50, 175, 3.2);
  addFloatingText(state, enemy.pos.x, enemy.pos.y - 22, label, color);
  audio?.onTakedown?.(isSyncBonus);
}

export function executeSyncOrders(
  state: GameWorldState,
  pool: Particle[] | null,
  audio?: SimAudioEvents
): boolean {
  const hasAnyOrder = state.agents.some((a) => a.queued !== null);
  if (!hasAnyOrder) return false;

  state.syncMode = false;
  state.syncExecuting = true;
  state.syncExecuteTimer = 3.4;
  state.primedAbility = null;

  // Execute EMP first, then support/trap orders, then sleep dart, then Viper's dash so multi-agent Sync combos work seamlessly!
  const getSyncPriority = (agent: Agent): number => {
    const ab = agent.queued?.ability;
    if (ab === 'emp') return 0;
    if (ab === 'smoke' || ab === 'decoy' || agent.queued?.targetTrapId) return 1;
    if (ab === 'sleep_dart') return 2;
    if (ab === 'dash_takedown') return 3;
    return 4;
  };
  const sorted = [...state.agents].sort((a, b) => getSyncPriority(a) - getSyncPriority(b));

  for (const agent of sorted) {
    if (!agent.queued) continue;
    if (agent.queued.moveTo) {
      assignAgentMovePath(state, agent, agent.queued.moveTo);
    }
    if (!agent.queued.moveTo) {
      if (agent.queued.targetTrapId) {
        const trap = state.envTraps.find((t) => t.id === agent.queued?.targetTrapId);
        if (trap && !trap.triggered && dist(agent.pos, trap.triggerPos) <= 52) {
          triggerEnvTrap(state, trap, pool, audio);
        }
        agent.queued = null;
      } else if (agent.queued.ability) {
        const targetEnemy = agent.queued.targetEnemyId
          ? state.enemies.find((e) => e.id === agent.queued?.targetEnemyId) ?? null
          : null;
        const targetPos = targetEnemy ? targetEnemy.pos : agent.queued.targetPos ?? agent.pos;
        triggerAbility(state, agent, agent.queued.ability, targetPos, targetEnemy, pool, audio);
        agent.queued = null;
      }
    }
  }
  return true;
}

export function stepSimulation(
  state: GameWorldState,
  rawDt: number,
  pool: Particle[] | null,
  wasdDir: Vec2 = { x: 0, y: 0 },
  audio?: SimAudioEvents
) {
  const dt = Math.min(rawDt, 0.05);
  state.rainOffset = (state.rainOffset + dt * 420) % 720;

  for (let i = state.floatingTexts.length - 1; i >= 0; i--) {
    const ft = state.floatingTexts[i];
    ft.life -= dt;
    ft.y -= dt * 26;
    if (ft.life <= 0) state.floatingTexts.splice(i, 1);
  }

  for (let i = state.noiseRipples.length - 1; i >= 0; i--) {
    const nr = state.noiseRipples[i];
    nr.life -= dt;
    nr.radius = nr.maxRadius * (1 - nr.life / nr.maxLife);
    if (nr.life <= 0) state.noiseRipples.splice(i, 1);
  }

  if (pool) {
    for (const p of pool) {
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
      } else {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.92;
        p.vy *= 0.92;
      }
    }
  }

  if (state.shakeTrauma > 0) {
    state.shakeTrauma = Math.max(0, state.shakeTrauma - dt * 1.9);
  }

  if (state.status !== 'playing') return;
  if (state.syncMode) return;

  if (state.hitstopTimer > 0) {
    state.hitstopTimer = Math.max(0, state.hitstopTimer - dt);
    return;
  }

  let timeScale = 1;
  if (state.slowMoTimer > 0) {
    state.slowMoTimer = Math.max(0, state.slowMoTimer - dt);
    timeScale = 0.45;
  }

  const simDt = dt * timeScale;
  state.elapsedSec += simDt;

  if (state.recentTakedownWindow > 0) {
    state.recentTakedownWindow = Math.max(0, state.recentTakedownWindow - simDt);
    if (state.recentTakedownWindow === 0) state.recentTakedownCount = 0;
  }

  for (let i = state.smokes.length - 1; i >= 0; i--) {
    state.smokes[i].remaining -= simDt;
    if (state.smokes[i].remaining <= 0) state.smokes.splice(i, 1);
  }
  for (let i = state.decoys.length - 1; i >= 0; i--) {
    state.decoys[i].remaining -= simDt;
    if (state.decoys[i].remaining <= 0) state.decoys.splice(i, 1);
  }

  if (state.syncExecuting) {
    state.syncExecuteTimer -= simDt;
    const stillQueued = state.agents.some((a) => a.queued !== null || a.dashTo !== null || a.moveTarget !== null);
    if (!stillQueued || state.syncExecuteTimer <= 0) {
      state.syncExecuting = false;
      for (const a of state.agents) a.queued = null;
    }
  }

  let anyStandingSprint = false;
  let sprintPos: Vec2 | null = null;

  // 1. Update Agents
  for (const agent of state.agents) {
    if (agent.primaryCooldown > 0) {
      agent.primaryCooldown = Math.max(0, agent.primaryCooldown - simDt);
    }

    const effSpeed = agent.draggingEnemyId
      ? agent.speed * 0.45
      : agent.crouched
        ? agent.speed * 0.5
        : agent.speed;

    if (agent.dashTo && agent.dashFrom) {
      agent.dashProgress = Math.min(1, agent.dashProgress + simDt * 7.2);
      const t = 1 - Math.pow(1 - agent.dashProgress, 3);
      agent.pos.x = agent.dashFrom.x + (agent.dashTo.x - agent.dashFrom.x) * t;
      agent.pos.y = agent.dashFrom.y + (agent.dashTo.y - agent.dashFrom.y) * t;

      if (agent.dashProgress >= 1) {
        const targetEnemy = agent.dashTargetEnemyId
          ? state.enemies.find((e) => e.id === agent.dashTargetEnemyId)
          : null;
        if (targetEnemy && targetEnemy.state !== 'DOWNED') {
          neutralizeEnemy(state, targetEnemy, '무음 제압', '#38BDF8', pool, audio);
          emitNoise(state, targetEnemy.pos, 118, '#38BDF8', true);
        }
        agent.dashFrom = null;
        agent.dashTo = null;
        agent.dashTargetEnemyId = null;
      }
      agent.inCover = isPointInCoverZone(agent.pos, state.coverZones);
      continue;
    }

    let movedThisTick = false;
    if (agent.id === state.selectedAgentId && (wasdDir.x !== 0 || wasdDir.y !== 0)) {
      const mag = Math.hypot(wasdDir.x, wasdDir.y);
      const nx = wasdDir.x / mag;
      const ny = wasdDir.y / mag;
      agent.moveTarget = null;
      agent.movePath = [];
      agent.facing = moveTowardsAngle(agent.facing, Math.atan2(ny, nx), simDt * 14);
      const nextPos = {
        x: agent.pos.x + nx * effSpeed * simDt,
        y: agent.pos.y + ny * effSpeed * simDt,
      };
      agent.pos = resolveCircleWallCollision(nextPos, agent.radius, state.walls, WORLD_W, WORLD_H);
      movedThisTick = true;
    } else if (agent.moveTarget) {
      const dx = agent.moveTarget.x - agent.pos.x;
      const dy = agent.moveTarget.y - agent.pos.y;
      const d = Math.hypot(dx, dy);
      if (d <= effSpeed * simDt + 2) {
        agent.pos = resolveCircleWallCollision(agent.moveTarget, agent.radius, state.walls, WORLD_W, WORLD_H);
        if (agent.movePath.length > 0) {
          agent.movePath.shift();
        }
        agent.moveTarget = agent.movePath[0] ? { ...agent.movePath[0] } : null;
      } else {
        const targetAngle = Math.atan2(dy, dx);
        agent.facing = moveTowardsAngle(agent.facing, targetAngle, simDt * 14);
        const stepPos = {
          x: agent.pos.x + (dx / d) * effSpeed * simDt,
          y: agent.pos.y + (dy / d) * effSpeed * simDt,
        };
        const resolved = resolveCircleWallCollision(stepPos, agent.radius, state.walls, WORLD_W, WORLD_H);
        if (dist(resolved, agent.pos) < 0.25 && d > 12) {
          if (agent.movePath.length > 1) {
            const finalDest = agent.movePath[agent.movePath.length - 1];
            assignAgentMovePath(state, agent, finalDest);
          } else {
            agent.moveTarget = null;
            agent.movePath = [];
          }
        } else {
          agent.pos = resolved;
          movedThisTick = true;
        }
      }
    }

    if (movedThisTick && !agent.crouched && !agent.draggingEnemyId) {
      anyStandingSprint = true;
      sprintPos = agent.pos;
    }

    if (agent.draggingEnemyId) {
      const dragged = state.enemies.find((e) => e.id === agent.draggingEnemyId);
      if (dragged && dragged.state === 'DOWNED') {
        const offsetPos = {
          x: agent.pos.x - Math.cos(agent.facing) * 24,
          y: agent.pos.y - Math.sin(agent.facing) * 24,
        };
        dragged.pos = resolveCircleWallCollision(offsetPos, dragged.radius, state.walls, WORLD_W, WORLD_H);
        dragged.hiddenInCover = isPointInCoverZone(dragged.pos, state.coverZones);
      } else {
        agent.draggingEnemyId = null;
      }
    }

    agent.inCover = isPointInCoverZone(agent.pos, state.coverZones);

    if (agent.queued && !agent.queued.ability && !agent.queued.targetTrapId && !agent.moveTarget) {
      agent.queued = null;
    }

    if (agent.queued && agent.queued.targetTrapId) {
      const trap = state.envTraps.find((t) => t.id === agent.queued?.targetTrapId);
      if (!trap || trap.triggered) {
        agent.queued = null;
      } else if (dist(agent.pos, trap.triggerPos) <= 52) {
        triggerEnvTrap(state, trap, pool, audio);
        agent.queued = null;
      } else if (!agent.moveTarget) {
        agent.queued = null;
      }
    }

    if (agent.queued && agent.queued.ability) {
      const q = agent.queued;
      const ability = q.ability!;
      const targetEnemy = q.targetEnemyId
        ? state.enemies.find((e) => e.id === q.targetEnemyId) ?? null
        : null;
      const targetPos = targetEnemy ? targetEnemy.pos : q.targetPos ?? agent.pos;
      const range = getAbilityRange(agent.id, ability);
      const readyByMove = !agent.moveTarget || dist(agent.pos, targetPos) <= range * 0.92;

      if (readyByMove && dist(agent.pos, targetPos) <= range + 20) {
        const fired = triggerAbility(state, agent, ability, targetPos, targetEnemy, pool, audio);
        if (fired) {
          agent.queued = null;
        }
      }
    }
  }

  // Footstep sound ripples when running upright!
  if (anyStandingSprint && sprintPos) {
    state.footstepTimer -= simDt;
    if (state.footstepTimer <= 0) {
      state.footstepTimer = 0.55;
      emitNoise(state, sprintPos, 78, '#64748B', true);
    }
  } else {
    state.footstepTimer = Math.min(state.footstepTimer, 0.15);
  }

  // 2. FuseBox Hacking (Fox Specialist) with 1.6s connection delay & Linked Laser/Camera State
  const HACK_PREP_DELAY = 1.6;
  const fox = state.agents.find((a) => a.id === 'fox');
  for (const fb of state.fuseBoxes) {
    if (!fb.hacked) {
      if (fox && dist(fox.pos, fb.pos) <= 44) {
        if (fb.hackDelay < HACK_PREP_DELAY) {
          fb.hackDelay = Math.min(HACK_PREP_DELAY, fb.hackDelay + simDt);
        } else {
          fb.hackProgress = Math.min(1, fb.hackProgress + simDt * 1.15);
          if (fb.hackProgress >= 1) {
            fb.hacked = true;
            fb.remaining = fb.duration;
            state.score += 140;
            addFloatingText(
              state,
              fb.pos.x,
              fb.pos.y - 24,
              fb.duration > 0 ? `전원 차단 (${fb.duration}s)` : '전원 영구 차단!',
              '#10B981'
            );
            spawnParticles(pool, fb.pos.x, fb.pos.y, 18, '#10B981', 45, 140, 3);
            audio?.onEmp?.();

            for (const id of fb.linkedIds) {
              const gate = state.laserGates.find((g) => g.id === id);
              if (gate) gate.active = false;
              const cam = state.enemies.find((e) => e.id === id);
              if (cam && cam.state !== 'DOWNED') {
                cam.state = 'DISABLED';
                cam.disabledTimer = fb.duration > 0 ? fb.duration : 9999;
                cam.alertTimer = 0;
              }
            }
          }
        }
      } else {
        fb.hackDelay = 0;
        fb.hackProgress = 0;
      }
    } else if (fb.duration > 0) {
      fb.remaining = Math.max(0, fb.remaining - simDt);
      if (fb.remaining <= 0) {
        fb.hacked = false;
        fb.hackDelay = 0;
        fb.hackProgress = 0;
        addFloatingText(state, fb.pos.x, fb.pos.y - 24, '보안 전원 재가동!', '#F59E0B');
        for (const id of fb.linkedIds) {
          const gate = state.laserGates.find((g) => g.id === id);
          if (gate) gate.active = true;
        }
      }
    }
  }

  // 3. Active LaserGate Tripwire Check
  for (const gate of state.laserGates) {
    if (!gate.active) continue;
    for (const agent of state.agents) {
      if (distPointToSegment(agent.pos, gate.a, gate.b) <= 13) {
        state.status = 'gameover';
        state.outcome = 'caught';
        state.caughtBy = `${gate.label} 접촉`;
        state.shakeTrauma = 0.72;
        audio?.onAlert?.();
        return;
      }
    }
  }

  // 4. Objective Hack (requires 1.6s prep + Keycard if locked) & Extraction
  if (!state.objectiveDone) {
    const hackerOnTerm = state.agents.find((a) => dist(a.pos, state.objectivePos) <= 44);
    if (hackerOnTerm) {
      if (state.requiresKeycard && !state.keycardObtained) {
        if (Math.floor(state.elapsedSec * 2) !== Math.floor((state.elapsedSec - simDt) * 2)) {
          addFloatingText(state, state.objectivePos.x, state.objectivePos.y - 28, '키카드 필요: 장교 제압', '#F59E0B');
        }
      } else if (state.objectiveDelay < HACK_PREP_DELAY) {
        state.objectiveDelay = Math.min(HACK_PREP_DELAY, state.objectiveDelay + simDt);
      } else {
        const rate = hackerOnTerm.id === 'fox' ? 0.95 : 0.62;
        state.objectiveProgress = Math.min(1, state.objectiveProgress + simDt * rate);
        if (state.objectiveProgress >= 1) {
          state.objectiveDone = true;
          state.score += 320;
          addFloatingText(state, state.objectivePos.x, state.objectivePos.y - 28, '보안 단말기 해킹 완료', '#10B981');
          spawnParticles(pool, state.objectivePos.x, state.objectivePos.y, 24, '#10B981', 50, 160, 3.5);
          audio?.onObjectiveHack?.();
        }
      }
    } else {
      state.objectiveDelay = 0;
    }
  } else {
    const escaped = state.agents.some((a) => dist(a.pos, state.extractionPos) <= 46);
    if (escaped) {
      state.status = 'gameover';
      state.outcome = 'victory';
      state.score += Math.max(0, Math.round(500 - state.elapsedSec * 4));
      audio?.onVictory?.();
      return;
    }
  }

  // 5. Update Enemies (Patrol, Suspicion, Missing Partner, Body Discovery, 2-Tier Detection)
  for (const enemy of state.enemies) {
    if (enemy.state === 'DOWNED') {
      enemy.koAnim = Math.min(1, enemy.koAnim + simDt * 3.5);
      continue;
    }

    if (enemy.state === 'DISABLED') {
      enemy.disabledTimer -= simDt;
      if (enemy.disabledTimer <= 0) {
        enemy.state = 'PATROL';
      }
      continue;
    }

    if (enemy.archetype === 'camera') {
      enemy.sweepPhase += simDt * enemy.sweepSpeed;
      enemy.facing = normalizeAngle(enemy.baseFacing + Math.sin(enemy.sweepPhase) * (enemy.sweepAngle / 2));
    } else if (enemy.state === 'SUSPICIOUS' && enemy.investigateTarget) {
      const waypointGoal = enemy.investigatePath[0] ?? enemy.investigateTarget;
      const dx = waypointGoal.x - enemy.pos.x;
      const dy = waypointGoal.y - enemy.pos.y;
      const d = Math.hypot(dx, dy);
      const dFinal = dist(enemy.pos, enemy.investigateTarget);
      const pathExhausted =
        enemy.investigatePath.length === 0 ||
        (enemy.investigatePath.length === 1 && d <= 10);

      if (!enemy.holdPost && !enemy.investigateArrived && dFinal > 34 && !pathExhausted) {
        const targetAngle = Math.atan2(dy, dx);
        enemy.facing = moveTowardsAngle(enemy.facing, targetAngle, simDt * 5.2);
        if (d <= 12 && enemy.investigatePath.length > 1) {
          enemy.investigatePath.shift();
        } else if (d > 4) {
          const invMult = enemy.aiTrait === 'nervous' ? 0.94 : 0.85;
          const nextPos = {
            x: enemy.pos.x + (dx / d) * enemy.speed * invMult * simDt,
            y: enemy.pos.y + (dy / d) * enemy.speed * invMult * simDt,
          };
          enemy.pos = resolveCircleWallCollision(nextPos, enemy.radius, state.walls, WORLD_W, WORLD_H);
        }
      } else {
        // Arrived near suspicious/missing-partner spot (or holding post): look around left & right
        if (!enemy.investigateArrived) {
          enemy.investigateArrived = true;
          enemy.investigateAnchorFacing =
            dFinal > 10
              ? Math.atan2(enemy.investigateTarget.y - enemy.pos.y, enemy.investigateTarget.x - enemy.pos.x)
              : enemy.facing;
          const scanBudget = enemy.holdPost ? 2.6 : enemy.aiTrait === 'nervous' ? 3.4 : 3.0;
          enemy.investigateScanDuration = scanBudget;
          enemy.investigateTimer = scanBudget;
          if (!enemy.holdPost) {
            addFloatingText(state, enemy.pos.x, enemy.pos.y - 24, '주변 두리번 ?', '#FBBF24');
          }
        }
        const scanDur = Math.max(0.1, enemy.investigateScanDuration);
        const progress = Math.max(0, Math.min(1, 1 - enemy.investigateTimer / scanDur));
        let offset = 0;
        if (enemy.holdPost) {
          offset = Math.sin(progress * Math.PI * 2) * 1.05;
        } else if (progress < 0.3) {
          offset = (progress / 0.3) * 1.65;
        } else if (progress < 0.72) {
          offset = 1.65 - ((progress - 0.3) / 0.42) * 3.3;
        } else {
          offset = -1.65 + ((progress - 0.72) / 0.28) * 1.65;
        }
        const sweepTarget = normalizeAngle(enemy.investigateAnchorFacing + offset);
        enemy.facing = moveTowardsAngle(enemy.facing, sweepTarget, simDt * 5.8);
      }

      enemy.investigateTimer -= simDt;
      if (enemy.investigateTimer <= 0) {
        // Inspection done: return cleanly via A* to original post/waypoint and resume guarding
        const returnGoal = enemy.waypoints[enemy.waypointIndex] ?? enemy.homePos;
        if (dist(enemy.pos, returnGoal) > 14) {
          enemy.returnPath = computePath(
            enemy.pos,
            returnGoal,
            state.walls,
            enemy.radius + 2,
            WORLD_W,
            WORLD_H
          );
          addFloatingText(state, enemy.pos.x, enemy.pos.y - 24, '이상 무, 원위치 복귀', '#94A3B8');
        } else {
          enemy.returnPath = [];
        }
        enemy.state = 'PATROL';
        enemy.investigateTarget = null;
        enemy.investigatePath = [];
        enemy.investigateArrived = false;
        enemy.holdPost = false;
        enemy.suspicion = 0;
      }
    } else {
      if (enemy.returnPath.length > 0) {
        const retGoal = enemy.returnPath[0];
        const dx = retGoal.x - enemy.pos.x;
        const dy = retGoal.y - enemy.pos.y;
        const d = Math.hypot(dx, dy);
        if (d < 10) {
          enemy.returnPath.shift();
        } else {
          enemy.facing = moveTowardsAngle(enemy.facing, Math.atan2(dy, dx), simDt * 4.8);
          const nextPos = {
            x: enemy.pos.x + (dx / d) * enemy.speed * 0.88 * simDt,
            y: enemy.pos.y + (dy / d) * enemy.speed * 0.88 * simDt,
          };
          enemy.pos = resolveCircleWallCollision(nextPos, enemy.radius, state.walls, WORLD_W, WORLD_H);
        }
      } else if (enemy.waypoints.length > 1) {
        const wp = enemy.waypoints[enemy.waypointIndex];
        const dx = wp.x - enemy.pos.x;
        const dy = wp.y - enemy.pos.y;
        const d = Math.hypot(dx, dy);
        if (d < 6) {
          if (enemy.waitTimer > 0) {
            enemy.waitTimer -= simDt;
            if (enemy.aiTrait === 'nervous') {
              const nextWp = enemy.waypoints[(enemy.waypointIndex + 1) % enemy.waypoints.length];
              const baseAng = Math.atan2(nextWp.y - enemy.pos.y, nextWp.x - enemy.pos.x);
              const glanceAng = normalizeAngle(baseAng + enemy.shoulderCheckDir * 1.45);
              enemy.facing = moveTowardsAngle(enemy.facing, glanceAng, simDt * 4.2);
            }
          } else {
            enemy.waypointIndex = (enemy.waypointIndex + 1) % enemy.waypoints.length;
            enemy.waitTimer = enemy.aiTrait === 'nervous' ? 1.35 : 0.7;
            enemy.shoulderCheckDir *= -1;
          }
        } else {
          const desired = Math.atan2(dy, dx);
          enemy.facing = moveTowardsAngle(enemy.facing, desired, simDt * 4.5);
          const nextPos = {
            x: enemy.pos.x + (dx / d) * enemy.speed * simDt,
            y: enemy.pos.y + (dy / d) * enemy.speed * simDt,
          };
          enemy.pos = resolveCircleWallCollision(nextPos, enemy.radius, state.walls, WORLD_W, WORLD_H);
        }
      } else if (enemy.sweepAngle > 0 && enemy.sweepSpeed > 0) {
        const wp = enemy.waypoints[0];
        if (wp && dist(enemy.pos, wp) > 8) {
          const dx = wp.x - enemy.pos.x;
          const dy = wp.y - enemy.pos.y;
          const d = Math.hypot(dx, dy);
          enemy.facing = moveTowardsAngle(enemy.facing, Math.atan2(dy, dx), simDt * 4.5);
          const nextPos = {
            x: enemy.pos.x + (dx / d) * enemy.speed * simDt,
            y: enemy.pos.y + (dy / d) * enemy.speed * simDt,
          };
          enemy.pos = resolveCircleWallCollision(nextPos, enemy.radius, state.walls, WORLD_W, WORLD_H);
        } else {
          enemy.sweepPhase += simDt * enemy.sweepSpeed;
          enemy.facing = normalizeAngle(enemy.baseFacing + Math.sin(enemy.sweepPhase) * (enemy.sweepAngle / 2));
        }
      } else {
        const wp = enemy.waypoints[0] ?? enemy.homePos;
        if (dist(enemy.pos, wp) > 8) {
          const dx = wp.x - enemy.pos.x;
          const dy = wp.y - enemy.pos.y;
          const d = Math.hypot(dx, dy);
          enemy.facing = moveTowardsAngle(enemy.facing, Math.atan2(dy, dx), simDt * 4.5);
          const nextPos = {
            x: enemy.pos.x + (dx / d) * enemy.speed * simDt,
            y: enemy.pos.y + (dy / d) * enemy.speed * simDt,
          };
          enemy.pos = resolveCircleWallCollision(nextPos, enemy.radius, state.walls, WORLD_W, WORLD_H);
        } else {
          enemy.facing = moveTowardsAngle(enemy.facing, enemy.baseFacing, simDt * 3.2);
        }
      }
    }

    // Update live colleague sight memory & detect missing colleague when cone sweeps back over their last-seen spot
    if (enemy.archetype !== 'camera') {
      for (const other of state.enemies) {
        if (other.id === enemy.id || other.archetype === 'camera') continue;
        if (other.state === 'PATROL' || other.state === 'SUSPICIOUS' || other.state === 'ALERT') {
          const seesAliveAlly =
            classifyPointInVisionCone(
              other.pos,
              enemy.pos,
              enemy.facing,
              enemy.fovRad,
              enemy.visionRange,
              enemy.nearRatio,
              state.walls,
              state.smokes
            ) !== 'none';
          if (seesAliveAlly) {
            enemy.seenAllies[other.id] = { ...other.pos };
          }
        }
      }

      if (enemy.state === 'PATROL') {
        for (const [allyId, lastSeenPos] of Object.entries(enemy.seenAllies)) {
          const other = state.enemies.find((e) => e.id === allyId);
          if (!other || other.accidentDowned) {
            delete enemy.seenAllies[allyId];
            continue;
          }
          // Ignore exposed unhidden body at lastSeenPos (handled by instant ALERT below)
          if (other.state === 'DOWNED' && !other.hiddenInCover && dist(other.pos, lastSeenPos) <= 28) {
            continue;
          }
          const isDownedMissing =
            other.state === 'DOWNED' && (dist(other.pos, lastSeenPos) > 18 || other.hiddenInCover);
          const currentlySeesOther =
            other.state !== 'DOWNED' &&
            classifyPointInVisionCone(
              other.pos,
              enemy.pos,
              enemy.facing,
              enemy.fovRad,
              enemy.visionRange,
              enemy.nearRatio,
              state.walls,
              state.smokes
            ) !== 'none';
          const isStationaryLured =
            other.state !== 'DOWNED' &&
            other.waypoints.length <= 1 &&
            dist(other.pos, lastSeenPos) > 48 &&
            !currentlySeesOther;
          if (!isDownedMissing && !isStationaryLured) continue;

          const seesLastSpot =
            classifyPointInVisionCone(
              lastSeenPos,
              enemy.pos,
              enemy.facing,
              enemy.fovRad,
              enemy.visionRange,
              enemy.nearRatio,
              state.walls,
              state.smokes
            ) !== 'none';

          if (seesLastSpot) {
            delete enemy.seenAllies[allyId];
            enemy.state = 'SUSPICIOUS';
            enemy.suspicion = 0.72;
            enemy.holdPost = false;
            enemy.investigateArrived = false;
            enemy.returnPath = [];
            enemy.investigateTarget = { ...lastSeenPos };
            enemy.investigatePath = computePath(
              enemy.pos,
              lastSeenPos,
              state.walls,
              enemy.radius + 2,
              WORLD_W,
              WORLD_H
            );
            enemy.investigateAnchorFacing = enemy.facing;
            enemy.investigateScanDuration = enemy.aiTrait === 'nervous' ? 3.4 : 3.0;
            enemy.investigateTimer = 14.0;
            addFloatingText(state, enemy.pos.x, enemy.pos.y - 24, '어? 동료가 어디 갔지?', '#F59E0B');
            break;
          }
        }
      }
    }

    // 2-Tier Vision Cone Detection
    let detectionSpeed = 0;
    let spottedPos: Vec2 | null = null;
    let seesDownedBody = false;

    for (const agent of state.agents) {
      if (agent.dashTargetEnemyId === enemy.id && agent.dashProgress > 0.2) continue;
      const dAgent = dist(enemy.pos, agent.pos);
      if (agent.crouched && agent.inCover && dAgent > 28) continue;

      const tier = classifyPointInVisionCone(
        agent.pos,
        enemy.pos,
        enemy.facing,
        enemy.fovRad,
        enemy.visionRange,
        enemy.nearRatio,
        state.walls,
        state.smokes
      );

      if (tier === 'near') {
        detectionSpeed = Math.max(detectionSpeed, 2.75);
        spottedPos = agent.pos;
      } else if (tier === 'outer') {
        if (!agent.crouched) {
          detectionSpeed = Math.max(detectionSpeed, 1.3);
          spottedPos = agent.pos;
        }
      }
    }

    if (detectionSpeed === 0) {
      for (const other of state.enemies) {
        if (other.id === enemy.id || other.state !== 'DOWNED' || other.hiddenInCover || other.accidentDowned) continue;
        const tier = classifyPointInVisionCone(
          other.pos,
          enemy.pos,
          enemy.facing,
          enemy.fovRad,
          enemy.visionRange * 0.92,
          enemy.nearRatio,
          state.walls,
          state.smokes
        );
        if (tier !== 'none') {
          detectionSpeed = 2.4;
          seesDownedBody = true;
          spottedPos = other.pos;
          break;
        }
      }
    }

    if (detectionSpeed > 0) {
      if (enemy.aiTrait === 'vigilant') {
        detectionSpeed *= 1.22;
      }
      enemy.state = 'ALERT';
      enemy.suspicion = 1;
      if (spottedPos) {
        enemy.facing = moveTowardsAngle(
          enemy.facing,
          Math.atan2(spottedPos.y - enemy.pos.y, spottedPos.x - enemy.pos.x),
          simDt * 10
        );
      }
      enemy.alertTimer = Math.min(1, enemy.alertTimer + simDt * detectionSpeed);
      if (enemy.alertTimer >= 1) {
        state.status = 'gameover';
        state.outcome = 'caught';
        state.caughtBy = seesDownedBody ? `${enemy.name} (동료 기절 목격)` : enemy.name;
        state.shakeTrauma = 0.72;
        audio?.onAlert?.();
        return;
      }
    } else {
      enemy.alertTimer = Math.max(0, enemy.alertTimer - simDt * 1.15);
      if (enemy.state === 'ALERT') {
        enemy.state = 'SUSPICIOUS';
        enemy.holdPost = false;
        enemy.investigateArrived = false;
        enemy.returnPath = [];
        enemy.investigateTarget = spottedPos ? { ...spottedPos } : { ...enemy.pos };
        enemy.investigatePath = [];
        enemy.investigateAnchorFacing = enemy.facing;
        enemy.investigateScanDuration = 2.8;
        enemy.investigateTimer = 11.0;
      }
    }
  }
}
