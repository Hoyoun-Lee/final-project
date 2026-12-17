export type GameStatus = 'title' | 'playing' | 'paused' | 'gameover';

export type AgentId = 'viper' | 'raven' | 'fox';

export type AbilityKind = 'dash_takedown' | 'smoke' | 'sleep_dart' | 'decoy' | 'emp';

export type EnemyArchetype = 'patrol' | 'sentinel' | 'heavy' | 'camera';

export type EnemyAiTrait = 'routine' | 'vigilant' | 'nervous' | 'commander';

export type EnemyState = 'PATROL' | 'SUSPICIOUS' | 'ALERT' | 'DOWNED' | 'DISABLED';

export interface Vec2 {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type StageEnvironment = 'outdoor' | 'indoor';

export interface CoverZone {
  id: string;
  pos: Vec2;
  radius: number;
  kind: 'bush' | 'shadow' | 'server' | 'crate';
}

export interface FuseBox {
  id: string;
  label: string;
  pos: Vec2;
  linkedIds: string[]; // LaserGate ids or Camera enemy ids
  hacked: boolean;
  hackDelay: number; // seconds waited before hacking starts
  hackProgress: number; // 0..1
  duration: number; // 0 = permanent, >0 = temporary seconds
  remaining: number;
}

export interface LaserGate {
  id: string;
  label: string;
  a: Vec2;
  b: Vec2;
  active: boolean;
}

export interface EnvTrap {
  id: string;
  label: string;
  kind: 'voltage' | 'cargo';
  pos: Vec2;
  triggerPos: Vec2;
  radius: number;
  triggered: boolean;
}

export interface QueuedOrder {
  moveTo: Vec2 | null;
  ability: AbilityKind | null;
  targetPos: Vec2 | null;
  targetEnemyId: string | null;
  targetTrapId?: string | null;
}

export interface AgentMeta {
  id: AgentId;
  codename: string;
  nameKr: string;
  roleKr: string;
  accentColor: string;
  primaryAbility: {
    kind: AbilityKind;
    key: 'Q';
    label: string;
    desc: string;
    range: number;
  };
  secondaryAbility: {
    kind: AbilityKind;
    key: 'E';
    label: string;
    desc: string;
    range: number;
  };
}

export interface Agent {
  id: AgentId;
  pos: Vec2;
  facing: number;
  radius: number;
  speed: number;
  crouched: boolean;
  inCover: boolean;
  draggingEnemyId: string | null;
  moveTarget: Vec2 | null;
  movePath: Vec2[];
  primaryCooldown: number;
  secondaryAmmo: number;
  primaryAmmo: number; // -1 means unlimited
  dashFrom: Vec2 | null;
  dashTo: Vec2 | null;
  dashProgress: number;
  dashTargetEnemyId: string | null;
  queued: QueuedOrder | null;
}

export interface Enemy {
  id: string;
  name: string;
  archetype: EnemyArchetype;
  aiTrait: EnemyAiTrait;
  pos: Vec2;
  homePos: Vec2;
  facing: number;
  baseFacing: number;
  fovRad: number;
  visionRange: number;
  nearRatio: number; // 0..1 inner instant detection ratio; outer zone is crouch-safe
  speed: number;
  radius: number;
  waypoints: Vec2[];
  waypointIndex: number;
  waitTimer: number;
  holdPost: boolean;
  shoulderCheckDir: number;
  reassignedPost: boolean;
  missingPostClaimed: boolean;
  seenAllies: Record<string, Vec2>;
  returnPath: Vec2[];
  state: EnemyState;
  suspicion: number; // 0..1
  alertTimer: number; // 0..1 reaction fill before full alarm
  investigateTarget: Vec2 | null;
  investigatePath: Vec2[];
  investigateTimer: number;
  investigateArrived: boolean;
  investigateAnchorFacing: number;
  investigateScanDuration: number;
  disabledTimer: number;
  sweepAngle: number;
  sweepSpeed: number;
  sweepPhase: number;
  koAnim: number; // 0..1 collapse visual timer
  hiddenInCover: boolean;
  accidentDowned: boolean;
  hasKeycard: boolean;
  keycardCollected: boolean;
  partnerId?: string;
  partnerCheckTimer: number;
}

export interface SmokeCloud {
  id: string;
  pos: Vec2;
  radius: number;
  remaining: number;
  maxDuration: number;
}

export interface DecoyPing {
  id: string;
  pos: Vec2;
  radius: number;
  remaining: number;
  maxDuration: number;
}

export interface NoiseRipple {
  id: number;
  pos: Vec2;
  radius: number;
  maxRadius: number;
  life: number;
  maxLife: number;
  color: string;
}

export interface Particle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

export interface FloatingText {
  id: number;
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface StageDef {
  id: number;
  code: string;
  environment: StageEnvironment;
  titleKr: string;
  subtitleKr: string;
  briefingKr: string;
  worldWidth: number;
  worldHeight: number;
  walls: Rect[];
  coverZones: CoverZone[];
  fuseBoxes: Array<{
    id: string;
    label: string;
    pos: Vec2;
    linkedIds: string[];
    duration: number;
  }>;
  laserGates: Array<{
    id: string;
    label: string;
    a: Vec2;
    b: Vec2;
  }>;
  envTraps: Array<{
    id: string;
    label: string;
    kind: 'voltage' | 'cargo';
    pos: Vec2;
    triggerPos: Vec2;
    radius: number;
  }>;
  requiresKeycard: boolean;
  objectivePos: Vec2;
  objectiveLabel: string;
  extractionPos: Vec2;
  agents: Array<{
    id: AgentId;
    pos: Vec2;
    facing: number;
    primaryAmmo: number;
    secondaryAmmo: number;
  }>;
  enemies: Array<{
    id: string;
    name: string;
    archetype: EnemyArchetype;
    aiTrait?: EnemyAiTrait;
    pos: Vec2;
    facing: number;
    fovDeg: number;
    visionRange: number;
    nearRatio?: number;
    speed: number;
    waypoints: Vec2[];
    sweepDeg?: number;
    sweepSpeed?: number;
    hasKeycard?: boolean;
    partnerId?: string;
  }>;
}

export interface RunStatsSnapshot {
  stageIndex: number;
  stageTitle: string;
  outcome: 'victory' | 'caught';
  clearTimeSec: number;
  takedowns: number;
  totalEnemies: number;
  syncCombos: number;
  score: number;
  caughtBy: string | null;
}

export interface GameWorldState {
  stageIndex: number;
  environment: StageEnvironment;
  status: GameStatus;
  outcome: 'victory' | 'caught' | null;
  caughtBy: string | null;
  elapsedSec: number;
  syncMode: boolean;
  syncExecuting: boolean;
  syncExecuteTimer: number;
  selectedAgentId: AgentId;
  primedAbility: AbilityKind | null;
  pinnedEnemyId: string | null;
  agents: Agent[];
  enemies: Enemy[];
  walls: Rect[];
  coverZones: CoverZone[];
  fuseBoxes: FuseBox[];
  laserGates: LaserGate[];
  envTraps: EnvTrap[];
  requiresKeycard: boolean;
  keycardObtained: boolean;
  smokes: SmokeCloud[];
  decoys: DecoyPing[];
  noiseRipples: NoiseRipple[];
  objectivePos: Vec2;
  objectiveDelay: number;
  objectiveProgress: number; // 0..1
  objectiveDone: boolean;
  extractionPos: Vec2;
  hitstopTimer: number;
  slowMoTimer: number;
  shakeTrauma: number;
  takedowns: number;
  syncCombos: number;
  recentTakedownWindow: number;
  recentTakedownCount: number;
  score: number;
  floatingTexts: FloatingText[];
  nextFloatingId: number;
  footstepTimer: number;
  rainOffset: number;
}

export interface WorldSnapshot {
  elapsedSec: number;
  agents: Agent[];
  enemies: Enemy[];
  fuseBoxes: FuseBox[];
  laserGates: LaserGate[];
  envTraps: EnvTrap[];
  keycardObtained: boolean;
  smokes: SmokeCloud[];
  decoys: DecoyPing[];
  objectiveDelay: number;
  objectiveProgress: number;
  objectiveDone: boolean;
  takedowns: number;
  syncCombos: number;
  score: number;
  selectedAgentId: AgentId;
}
