import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Crosshair,
  EyeOff,
  Grab,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  Timer,
  Undo2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { noirAudio } from '../game/audio';
import { dist } from '../game/raycast';
import { type HoverState3D, NoirScene3D } from '../game/scene3d';
import {
  assignAgentMovePath,
  canUseAbility,
  createInitialWorldState,
  createParticlePool,
  createSnapshot,
  executeSyncOrders,
  restoreSnapshot,
  stepSimulation,
  toggleAgentCrouch,
  toggleAgentDragBody,
  triggerAbility,
} from '../game/simulation';
import { AGENT_ORDER, AGENTS_META, STAGES } from '../game/stages';
const assetBase = import.meta.env.BASE_URL;
const titleBackdropImg = `${assetBase}assets/aistudio/title_noir_facility_1797428807994_8eeccc88.jpg`;
const viperPortraitImg = `${assetBase}assets/aistudio/agent_viper_portrait_1797428808285_f7491925.jpg`;
const ravenPortraitImg = `${assetBase}assets/aistudio/agent_raven_portrait_1797428807985_3791011e.jpg`;
const foxPortraitImg = `${assetBase}assets/aistudio/agent_fox_portrait_1797428809551_bc34510e.jpg`;
const guardPortraitImg = `${assetBase}assets/aistudio/guard_officer_portrait_1797428807553_d8e375a0.jpg`;
import type {
  AbilityKind,
  AgentId,
  GameStatus,
  GameWorldState,
  Particle,
  RunStatsSnapshot,
  Vec2,
  WorldSnapshot,
} from '../game/types';

const AGENT_PORTRAITS: Record<AgentId, string> = {
  viper: viperPortraitImg,
  raven: ravenPortraitImg,
  fox: foxPortraitImg,
};

interface HudMirror {
  status: GameStatus;
  stageIndex: number;
  highestUnlockedStage: number;
  syncMode: boolean;
  syncExecuting: boolean;
  selectedAgentId: AgentId;
  primedAbility: AbilityKind | null;
  elapsedSec: number;
  objectiveProgress: number;
  objectiveDone: boolean;
  takedowns: number;
  totalEnemies: number;
  syncCombos: number;
  score: number;
  queuedCount: number;
  hasSnapshot: boolean;
  crouched: boolean;
  inCover: boolean;
  isDragging: boolean;
  canDragNearby: boolean;
  canTriggerTrapNearby: boolean;
  hasQueuedTrap: boolean;
  requiresKeycard: boolean;
  keycardObtained: boolean;
  agentsInfo: Array<{
    id: AgentId;
    primaryCooldown: number;
    primaryAmmo: number;
    secondaryAmmo: number;
    hasQueued: boolean;
    crouched: boolean;
  }>;
  runStats: RunStatsSnapshot | null;
}

export function GameView() {
  const stageAreaRef = useRef<HTMLDivElement | null>(null);
  const webglMountRef = useRef<HTMLDivElement | null>(null);
  const labelCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scene3dRef = useRef<NoirScene3D | null>(null);

  const worldRef = useRef<GameWorldState>(createInitialWorldState(0, 'title'));
  const particlesRef = useRef<Particle[]>(createParticlePool());
  const snapshotsRef = useRef<WorldSnapshot[]>([]);
  const keysHeldRef = useRef<Set<string>>(new Set());
  const hoverRef = useRef<HoverState3D>({ worldPos: null, hoveredEnemyId: null });
  const highestStageRef = useRef<number>(STAGES.length - 1);
  const panDragRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });

  const [muted, setMuted] = useState(false);

  const extractHud = useCallback((w: GameWorldState): HudMirror => {
    const active = w.agents.find((a) => a.id === w.selectedAgentId);
    const canDragNearby = Boolean(
      active &&
        !w.syncMode &&
        !active.draggingEnemyId &&
        w.enemies.some((e) => e.state === 'DOWNED' && e.archetype !== 'camera' && !e.accidentDowned && dist(active.pos, e.pos) <= 54)
    );
    const trapCheckPos = w.syncMode && active?.queued?.moveTo ? active.queued.moveTo : active?.pos;
    const canTriggerTrapNearby = Boolean(
      active &&
        !active.draggingEnemyId &&
        trapCheckPos &&
        w.envTraps.some((t) => !t.triggered && dist(trapCheckPos, t.triggerPos) <= 48)
    );
    const hasQueuedTrap = Boolean(w.syncMode && active?.queued?.targetTrapId);

    let runStats: RunStatsSnapshot | null = null;
    if (w.status === 'gameover' && w.outcome) {
      runStats = {
        stageIndex: w.stageIndex,
        stageTitle: STAGES[w.stageIndex].titleKr,
        outcome: w.outcome,
        clearTimeSec: w.elapsedSec,
        takedowns: w.takedowns,
        totalEnemies: w.enemies.filter((e) => e.archetype !== 'camera').length,
        syncCombos: w.syncCombos,
        score: w.score,
        caughtBy: w.caughtBy,
      };
    }

    return {
      status: w.status,
      stageIndex: w.stageIndex,
      highestUnlockedStage: highestStageRef.current,
      syncMode: w.syncMode,
      syncExecuting: w.syncExecuting,
      selectedAgentId: w.selectedAgentId,
      primedAbility: w.primedAbility,
      elapsedSec: w.elapsedSec,
      objectiveProgress: w.objectiveProgress,
      objectiveDone: w.objectiveDone,
      takedowns: w.takedowns,
      totalEnemies: w.enemies.filter((e) => e.archetype !== 'camera').length,
      syncCombos: w.syncCombos,
      score: w.score,
      queuedCount: w.agents.filter((a) => a.queued !== null).length,
      hasSnapshot: snapshotsRef.current.length > 0,
      crouched: active?.crouched ?? false,
      inCover: active?.inCover ?? false,
      isDragging: Boolean(active?.draggingEnemyId),
      canDragNearby,
      canTriggerTrapNearby,
      hasQueuedTrap,
      requiresKeycard: w.requiresKeycard,
      keycardObtained: w.keycardObtained,
      agentsInfo: w.agents.map((a) => ({
        id: a.id,
        primaryCooldown: a.primaryCooldown,
        primaryAmmo: a.primaryAmmo,
        secondaryAmmo: a.secondaryAmmo,
        hasQueued: a.queued !== null,
        crouched: a.crouched,
      })),
      runStats,
    };
  }, []);

  const [hud, setHud] = useState<HudMirror>(() => extractHud(worldRef.current));

  const syncDomBodyState = useCallback((status: GameStatus) => {
    document.body.dataset.state = status;
  }, []);

  const startStage = useCallback(
    (stageIdx: number, fromUserGesture = true) => {
      if (fromUserGesture) {
        noirAudio.startAmbientRain();
      }
      const next = createInitialWorldState(stageIdx, 'playing');
      noirAudio.setEnvironment(next.environment);
      worldRef.current = next;
      particlesRef.current = createParticlePool();
      snapshotsRef.current = [createSnapshot(next)];
      keysHeldRef.current.clear();
      scene3dRef.current?.resetCamera();
      syncDomBodyState('playing');
      setHud(extractHud(next));
      (document.activeElement as HTMLElement | null)?.blur?.();
    },
    [extractHud, syncDomBodyState]
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      const stageParam = Number(params.get('stage') ?? '0');
      const initStage = Number.isFinite(stageParam) ? Math.max(0, Math.min(STAGES.length - 1, stageParam)) : 0;
      startStage(initStage, false);
    } else {
      syncDomBodyState('title');
    }
    return () => {
      noirAudio.stopAmbientRain();
    };
  }, [startStage, syncDomBodyState]);

  const toggleSync = useCallback(() => {
    const w = worldRef.current;
    if (w.status !== 'playing') return;

    if (!w.syncMode) {
      snapshotsRef.current.push(createSnapshot(w));
      if (snapshotsRef.current.length > 10) snapshotsRef.current.shift();
      w.syncMode = true;
      w.primedAbility = null;
      noirAudio.playSyncFreeze();
    } else {
      w.syncMode = false;
      w.primedAbility = null;
      for (const a of w.agents) a.queued = null;
    }
    setHud(extractHud(w));
  }, [extractHud]);

  const runSyncExecution = useCallback(() => {
    const w = worldRef.current;
    if (w.status !== 'playing') return;
    const fired = executeSyncOrders(w, particlesRef.current, {
      onTakedown: (sync) => noirAudio.playTakedown(sync),
      onSleepDart: () => noirAudio.playSleepDart(),
      onDecoy: () => noirAudio.playDecoyChime(),
      onSmoke: () => noirAudio.playSmokePoof(),
      onEmp: () => noirAudio.playEmpZap(),
    });
    if (fired) {
      noirAudio.playSyncExecute();
      setHud(extractHud(w));
    }
  }, [extractHud]);

  const handleRewind = useCallback(() => {
    const w = worldRef.current;
    const snap = snapshotsRef.current.length > 0 ? snapshotsRef.current[snapshotsRef.current.length - 1] : null;
    if (!snap) return;
    restoreSnapshot(w, snap);
    noirAudio.setEnvironment(w.environment);
    syncDomBodyState('playing');
    setHud(extractHud(w));
  }, [extractHud, syncDomBodyState]);

  const handleTogglePause = useCallback(() => {
    const w = worldRef.current;
    if (w.status === 'playing') {
      w.status = 'paused';
      keysHeldRef.current.clear();
      syncDomBodyState('paused');
      setHud(extractHud(w));
    } else if (w.status === 'paused') {
      w.status = 'playing';
      keysHeldRef.current.clear();
      syncDomBodyState('playing');
      setHud(extractHud(w));
    }
  }, [extractHud, syncDomBodyState]);

  const handleReturnTitle = useCallback(() => {
    const next = createInitialWorldState(worldRef.current.stageIndex, 'title');
    worldRef.current = next;
    syncDomBodyState('title');
    setHud(extractHud(next));
  }, [extractHud, syncDomBodyState]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      noirAudio.setMuted(next);
      return next;
    });
  }, []);

  const selectAgent = useCallback(
    (id: AgentId, focusCamera = false) => {
      const w = worldRef.current;
      if (w.status !== 'playing') return;
      const alreadySelected = w.selectedAgentId === id;
      w.selectedAgentId = id;
      w.primedAbility = null;
      noirAudio.playSelectAgent();
      if (focusCamera && alreadySelected) {
        const agent = w.agents.find((a) => a.id === id);
        if (agent) scene3dRef.current?.focusOnWorld2D(agent.pos);
      }
      setHud(extractHud(w));
    },
    [extractHud]
  );

  const handleToggleCrouch = useCallback(() => {
    const w = worldRef.current;
    if (w.status !== 'playing') return;
    toggleAgentCrouch(w, w.selectedAgentId);
    setHud(extractHud(w));
  }, [extractHud]);

  const handleToggleDrag = useCallback(() => {
    const w = worldRef.current;
    if (w.status !== 'playing') return;
    const ok = toggleAgentDragBody(w, w.selectedAgentId, particlesRef.current, {
      onTakedown: (sync) => noirAudio.playTakedown(sync),
      onEmp: () => noirAudio.playEmpZap(),
    });
    if (ok && w.syncMode) {
      noirAudio.playSelectAgent();
    }
    setHud(extractHud(w));
  }, [extractHud]);

  const primeAbility = useCallback(
    (kind: AbilityKind) => {
      const w = worldRef.current;
      if (w.status !== 'playing') return;
      const agent = w.agents.find((a) => a.id === w.selectedAgentId);
      if (!agent || !canUseAbility(agent, kind)) return;
      w.primedAbility = w.primedAbility === kind ? null : kind;
      setHud(extractHud(w));
    },
    [extractHud]
  );

  // Pointer handlers on the 3D stage area
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button === 2 || e.button === 1) {
      e.preventDefault();
      panDragRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (panDragRef.current.active) {
      const dx = e.clientX - panDragRef.current.lastX;
      const dy = e.clientY - panDragRef.current.lastY;
      panDragRef.current.lastX = e.clientX;
      panDragRef.current.lastY = e.clientY;
      scene3dRef.current?.panCamera(dx, dy);
      return;
    }

    const w = worldRef.current;
    if (w.status !== 'playing' || !scene3dRef.current) return;
    const pt = scene3dRef.current.screenToWorld2D(e.clientX, e.clientY);
    let hoveredEnemyId: string | null = null;
    for (const enemy of w.enemies) {
      if (enemy.state === 'DOWNED') continue;
      if (dist(pt, enemy.pos) <= 30) {
        hoveredEnemyId = enemy.id;
        break;
      }
    }
    hoverRef.current = { worldPos: pt, hoveredEnemyId };
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (panDragRef.current.active && (e.button === 2 || e.button === 1)) {
      panDragRef.current.active = false;
      return;
    }
    if (e.button !== 0) return;

    const w = worldRef.current;
    if (w.status !== 'playing' || !scene3dRef.current) return;
    noirAudio.startAmbientRain();
    noirAudio.unlock();

    const pt = scene3dRef.current.screenToWorld2D(e.clientX, e.clientY);

    if (!w.primedAbility) {
      const clickedAgent = w.agents.find((a) => dist(pt, a.pos) <= 24);
      if (clickedAgent && clickedAgent.id !== w.selectedAgentId) {
        selectAgent(clickedAgent.id);
        return;
      }
    }

    const active = w.agents.find((a) => a.id === w.selectedAgentId);
    if (!active) return;

    const clickedEnemy =
      w.enemies.find((en) => en.state !== 'DOWNED' && dist(pt, en.pos) <= 32) ?? null;

    if (w.primedAbility) {
      if (w.syncMode) {
        active.queued = {
          moveTo: active.queued?.moveTo ?? null,
          ability: w.primedAbility,
          targetPos: { ...pt },
          targetEnemyId: clickedEnemy?.id ?? null,
          targetTrapId: null,
        };
        w.primedAbility = null;
        noirAudio.playSelectAgent();
        setHud(extractHud(w));
        return;
      } else {
        const targetPos = clickedEnemy ? clickedEnemy.pos : pt;
        const ok = triggerAbility(w, active, w.primedAbility, targetPos, clickedEnemy, particlesRef.current, {
          onTakedown: (sync) => noirAudio.playTakedown(sync),
          onSleepDart: () => noirAudio.playSleepDart(),
          onDecoy: () => noirAudio.playDecoyChime(),
          onSmoke: () => noirAudio.playSmokePoof(),
          onEmp: () => noirAudio.playEmpZap(),
        });
        if (ok) {
          w.primedAbility = null;
          setHud(extractHud(w));
        }
        return;
      }
    }

    if (clickedEnemy && !w.syncMode) {
      if (active.id === 'viper') {
        const ok = triggerAbility(w, active, 'dash_takedown', clickedEnemy.pos, clickedEnemy, particlesRef.current, {
          onTakedown: (sync) => noirAudio.playTakedown(sync),
        });
        if (ok) {
          setHud(extractHud(w));
        }
      } else {
        // Clicking an enemy with Raven/Fox pins/unpins their sightline & mutual-watch lock!
        w.pinnedEnemyId = w.pinnedEnemyId === clickedEnemy.id ? null : clickedEnemy.id;
      }
      return;
    }

    if (w.syncMode) {
      active.queued = {
        moveTo: { ...pt },
        ability: active.queued?.ability ?? null,
        targetPos: active.queued?.targetPos ?? null,
        targetEnemyId: active.queued?.targetEnemyId ?? null,
        targetTrapId: active.queued?.targetTrapId ?? null,
      };
      noirAudio.playMovePing();
      setHud(extractHud(w));
    } else {
      if (
        snapshotsRef.current.length === 0 ||
        w.elapsedSec - snapshotsRef.current[snapshotsRef.current.length - 1].elapsedSec > 6
      ) {
        snapshotsRef.current.push(createSnapshot(w));
        if (snapshotsRef.current.length > 10) snapshotsRef.current.shift();
      }
      assignAgentMovePath(w, active, pt);
      noirAudio.playMovePing();
    }
  };

  const handleStageWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    scene3dRef.current?.zoomCamera(e.deltaY);
  };

  // Global Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const w = worldRef.current;

      if (w.status === 'title') {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          startStage(w.stageIndex, true);
        }
        return;
      }

      if (e.key === 'Escape' || e.key.toLowerCase() === 'p') {
        if (w.status === 'playing' || w.status === 'paused') {
          e.preventDefault();
          handleTogglePause();
          return;
        }
      }

      if (e.key.toLowerCase() === 'm') {
        toggleMute();
        return;
      }

      if (e.key.toLowerCase() === 'z' && (w.status === 'playing' || (w.status === 'gameover' && w.outcome === 'caught'))) {
        e.preventDefault();
        handleRewind();
        return;
      }

      if (e.key.toLowerCase() === 'r' && (w.status === 'playing' || w.status === 'gameover')) {
        e.preventDefault();
        startStage(w.stageIndex, true);
        return;
      }

      if (w.status !== 'playing') return;

      const low = e.key.toLowerCase();
      if (e.key === '1') selectAgent('viper');
      else if (e.key === '2') selectAgent('raven');
      else if (e.key === '3') selectAgent('fox');
      else if (low === 'c') {
        e.preventDefault();
        handleToggleCrouch();
      } else if (low === 'f') {
        e.preventDefault();
        handleToggleDrag();
      } else if (low === 'v') {
        scene3dRef.current?.resetCamera();
      } else if (e.key === '[') {
        scene3dRef.current?.rotateCamera(-0.18);
      } else if (e.key === ']') {
        scene3dRef.current?.rotateCamera(0.18);
      } else if (low === 'q') {
        primeAbility(AGENTS_META[w.selectedAgentId].primaryAbility.kind);
      } else if (low === 'e') {
        primeAbility(AGENTS_META[w.selectedAgentId].secondaryAbility.kind);
      } else if (e.key === ' ') {
        e.preventDefault();
        toggleSync();
      } else if (e.key === 'Enter') {
        if (w.syncMode) {
          e.preventDefault();
          runSyncExecution();
        }
      } else {
        if (e.key.startsWith('Arrow')) {
          e.preventDefault();
        }
        keysHeldRef.current.add(low);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysHeldRef.current.delete(e.key.toLowerCase());
    };

    const onBlur = () => {
      keysHeldRef.current.clear();
      panDragRef.current.active = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onBlur);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onBlur);
    };
  }, [
    handleRewind,
    handleToggleCrouch,
    handleToggleDrag,
    handleTogglePause,
    primeAbility,
    runSyncExecution,
    selectAgent,
    startStage,
    toggleMute,
    toggleSync,
  ]);

  // Mount Three.js 3D Isometric World once & run paced game loop
  useEffect(() => {
    const mount = webglMountRef.current;
    const labelCanvas = labelCanvasRef.current;
    const area = stageAreaRef.current;
    if (!mount || !labelCanvas || !area) return;

    const scene3d = new NoirScene3D(mount, labelCanvas);
    scene3dRef.current = scene3d;
    scene3d.resize(area.clientWidth, area.clientHeight);
    if (worldRef.current.status !== 'title') {
      scene3d.render(worldRef.current, particlesRef.current, hoverRef.current, 0.016);
    }

    const resizeObs = new ResizeObserver(() => {
      scene3d.resize(area.clientWidth, area.clientHeight);
    });
    resizeObs.observe(area);

    const domCanvas = scene3d.getDomElement();
    const onContextLost = (ev: Event) => {
      ev.preventDefault();
    };
    domCanvas.addEventListener('webglcontextlost', onContextLost);

    let frameId = 0;
    let disposed = false;
    let lastTime = performance.now();
    let hudSyncAccum = 0;
    let prevStatus: GameStatus = worldRef.current.status;
    let prevObjDone = worldRef.current.objectiveDone;
    let prevWholeSec = -1;

    function afterDraw(cb: () => void) {
      const gl = scene3d.getWebGLContext() as WebGL2RenderingContext;
      if (typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) return;
          const st = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (st === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    }

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const rawDt = (now - lastTime) / 1000;
      lastTime = now;

      const w = worldRef.current;
      const held = keysHeldRef.current;

      // Arrow keys control camera panning exclusively (works even in Sync pause!)
      const arrowX = (held.has('arrowright') ? 1 : 0) - (held.has('arrowleft') ? 1 : 0);
      const arrowY = (held.has('arrowup') ? 1 : 0) - (held.has('arrowdown') ? 1 : 0);
      if (w.status === 'playing' && (arrowX !== 0 || arrowY !== 0)) {
        scene3d.panCameraByArrows(arrowX, arrowY, rawDt);
      }

      // WASD controls selected agent exclusively, aligned to camera view
      const rawX = (held.has('d') ? 1 : 0) - (held.has('a') ? 1 : 0);
      const rawY = (held.has('s') ? 1 : 0) - (held.has('w') ? 1 : 0);
      const yaw = scene3d.getCameraYaw();
      const cos = Math.cos(yaw);
      const sin = Math.sin(yaw);
      const wasdDir: Vec2 =
        rawX === 0 && rawY === 0
          ? { x: 0, y: 0 }
          : {
              x: rawX * cos + rawY * sin,
              y: -rawX * sin + rawY * cos,
            };

      stepSimulation(w, rawDt, particlesRef.current, wasdDir, {
        onTakedown: (sync) => noirAudio.playTakedown(sync),
        onSleepDart: () => noirAudio.playSleepDart(),
        onDecoy: () => noirAudio.playDecoyChime(),
        onSmoke: () => noirAudio.playSmokePoof(),
        onEmp: () => noirAudio.playEmpZap(),
        onAlert: () => noirAudio.playAlertSting(),
        onVictory: () => {
          noirAudio.playVictoryChord();
          if (w.stageIndex + 1 > highestStageRef.current) {
            highestStageRef.current = Math.min(STAGES.length - 1, w.stageIndex + 1);
          }
        },
        onObjectiveHack: () => noirAudio.playVictoryChord(),
      });

      if (w.status !== 'title') {
        scene3d.render(w, particlesRef.current, hoverRef.current, rawDt);
      }

      hudSyncAccum += rawDt;
      const statusChanged = w.status !== prevStatus;
      const objChanged = w.objectiveDone !== prevObjDone;
      const secChanged = Math.floor(w.elapsedSec) !== prevWholeSec;
      const cooldownActive = w.agents.some((a) => a.primaryCooldown > 0);
      if (statusChanged || objChanged || secChanged || (cooldownActive && hudSyncAccum >= 0.25)) {
        if (statusChanged) {
          syncDomBodyState(w.status);
          prevStatus = w.status;
        }
        prevObjDone = w.objectiveDone;
        prevWholeSec = Math.floor(w.elapsedSec);
        hudSyncAccum = 0;
        setHud(extractHud(w));
      }

      if (scene3d.isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = window.requestAnimationFrame(tick);
      }
    };

    frameId = window.requestAnimationFrame(tick);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      resizeObs.disconnect();
      domCanvas.removeEventListener('webglcontextlost', onContextLost);
      scene3d.dispose();
      scene3dRef.current = null;
    };
  }, [extractHud, syncDomBodyState]);

  const currentStage = STAGES[hud.stageIndex];
  const activeAgentMeta = AGENTS_META[hud.selectedAgentId];
  const activeAgentInfo = hud.agentsInfo.find((a) => a.id === hud.selectedAgentId);

  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-[#060910] text-slate-100 select-none">
      {/* ACTIVE HUD TOP PERIMETER BAR */}
      {hud.status !== 'title' && (
        <div className="z-10 flex items-center justify-between gap-4 border-b border-slate-800/80 bg-[#090D16] px-4 py-2 shrink-0">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-xs">
              <span className="font-bold text-amber-400 whitespace-nowrap shrink-0">{currentStage.code}</span>
              <span className="font-semibold text-slate-200 whitespace-nowrap">{currentStage.titleKr}</span>
              <span className={`whitespace-nowrap shrink-0 ${currentStage.environment === 'indoor' ? 'text-sky-400' : 'text-slate-400'}`}>
                {currentStage.environment === 'indoor' ? '실내 시설' : '야외 우천'}
              </span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="tabular-nums text-slate-300 whitespace-nowrap">{hud.elapsedSec.toFixed(0)}s</span>
            </div>

            <div className="flex items-center gap-3 text-xs font-semibold">
              <span className={hud.objectiveDone ? 'text-emerald-400' : 'text-amber-200'}>
                {hud.objectiveDone
                  ? '목표 확보 완료 → 탈출 지점으로 이동'
                  : `목표: ${currentStage.objectiveLabel}`}
              </span>
              {hud.requiresKeycard && (
                <span className={`font-mono text-[11px] ${hud.keycardObtained ? 'text-emerald-400' : 'text-amber-400'}`}>
                  {hud.keycardObtained ? '키카드 확보' : '키카드 필요'}
                </span>
              )}
              <span className="font-mono text-[11px] tabular-nums text-slate-400">
                제압 {hud.takedowns}/{hud.totalEnemies} · 동기화 {hud.syncCombos}
              </span>
            </div>

            <p className="hidden xl:block text-xs text-slate-400 truncate max-w-2xl">
              {currentStage.briefingKr}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              tabIndex={-1}
              aria-label="카메라 시점 초기화 (V)"
              title="카메라 시점 초기화 [V] (방향키 화면 이동 · [ / ] 회전 · 휠 줌)"
              onClick={(e) => {
                e.currentTarget.blur();
                scene3dRef.current?.resetCamera();
              }}
              className="flex h-8 w-8 items-center justify-center rounded border border-slate-700/80 bg-slate-900 text-slate-200 hover:border-slate-500"
            >
              <Camera className="h-4 w-4" />
            </button>
            <button
              type="button"
              tabIndex={-1}
              aria-label="음소거 전환 (M)"
              title="음소거 [M]"
              onClick={(e) => {
                e.currentTarget.blur();
                toggleMute();
              }}
              className="flex h-8 w-8 items-center justify-center rounded border border-slate-700/80 bg-slate-900 text-slate-200 hover:border-slate-500"
            >
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
            <button
              type="button"
              tabIndex={-1}
              disabled={!hud.hasSnapshot}
              aria-label="직전 시점으로 되감기 (Z)"
              title="직전 시점으로 되감기 [Z]"
              onClick={(e) => {
                e.currentTarget.blur();
                handleRewind();
              }}
              className="flex h-8 w-8 items-center justify-center rounded border border-slate-700/80 bg-slate-900 text-slate-200 hover:border-amber-500 disabled:opacity-40"
            >
              <Undo2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              tabIndex={-1}
              aria-label="스테이지 재시작 (R)"
              title="스테이지 재시작 [R]"
              onClick={(e) => {
                e.currentTarget.blur();
                startStage(hud.stageIndex, true);
              }}
              className="flex h-8 w-8 items-center justify-center rounded border border-slate-700/80 bg-slate-900 text-slate-200 hover:border-slate-500"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
            <button
              type="button"
              tabIndex={-1}
              aria-label="일시정지 (P)"
              title="일시정지 [P]"
              onClick={(e) => {
                e.currentTarget.blur();
                handleTogglePause();
              }}
              className="flex h-8 w-8 items-center justify-center rounded border border-slate-700/80 bg-slate-900 text-slate-200 hover:border-slate-500"
            >
              <Pause className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* CENTRAL 3D ISOMETRIC GAMEPLAY STAGE (100% Unobstructed) */}
      <div
        ref={stageAreaRef}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
        onWheel={handleStageWheel}
        onContextMenu={(e) => e.preventDefault()}
        className="relative flex-1 min-h-0 bg-[#060A12] cursor-crosshair overflow-hidden"
      >
        <div ref={webglMountRef} className="absolute inset-0" />
        <canvas ref={labelCanvasRef} className="pointer-events-none absolute inset-0" />
      </div>

      {/* TITLE SCREEN OVERLAY */}
      {hud.status === 'title' && (
        <div className="fixed inset-0 z-30 flex flex-col justify-between bg-[#060910]">
          <img
            src={titleBackdropImg}
            alt="비 내리는 밤의 기밀 시설 전경"
            className="absolute inset-0 h-full w-full object-cover opacity-85"
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                'linear-gradient(90deg, rgba(6,9,16,0.94) 0%, rgba(6,9,16,0.78) 44%, rgba(6,9,16,0.22) 100%)',
            }}
          />

          <div className="relative z-10 flex flex-1 items-center px-5 sm:px-8 md:px-16">
            <div className="max-w-xl">
              <svg
                viewBox="0 0 540 120"
                className="w-full max-w-[460px]"
                role="img"
                aria-label="SILENT PROTOCOL"
              >
                <line x1="0" y1="16" x2="72" y2="16" stroke="#F59E0B" strokeWidth="3" />
                <text
                  x="0"
                  y="72"
                  fill="#F8FAFC"
                  fontFamily="Oswald, Plus Jakarta Sans, sans-serif"
                  fontSize="62"
                  fontWeight="700"
                  letterSpacing="4"
                >
                  SILENT PROTOCOL
                </text>
                <text
                  x="2"
                  y="104"
                  fill="#94A3B8"
                  fontFamily="JetBrains Mono, monospace"
                  fontSize="14"
                  letterSpacing="5"
                >
                  3D TACTICAL STEALTH INFILTRATION
                </text>
              </svg>

              <p className="mt-4 text-base leading-relaxed text-slate-300 max-w-md break-keep">
                폭우가 쏟아지는 자정, 지도에서 지워진 블랙 볼트 구역의 통신이 끊겼다. 세 명의 그림자 요원에게 허락된 시간은 단 하룻밤. 빗소리와 어둠을 틈타 경비망 너머 잠든 진실을 회수하라.
              </p>

              <div className="mt-7 flex flex-wrap items-center gap-2">
                {STAGES.map((st, idx) => {
                  const locked = idx > hud.highestUnlockedStage;
                  const active = idx === hud.stageIndex;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      disabled={locked}
                      onClick={() => {
                        worldRef.current.stageIndex = idx;
                        setHud(extractHud(worldRef.current));
                      }}
                      className={`rounded-md border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        locked
                          ? 'border-slate-800 bg-slate-900/50 text-slate-600 cursor-not-allowed'
                          : active
                            ? 'border-amber-500 bg-amber-500/15 text-amber-200'
                            : 'border-slate-700 bg-slate-900/80 text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      <span className="font-mono mr-1.5">{st.code}</span>
                      <span>{st.titleKr}</span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-7 flex items-center gap-4">
                <button
                  type="button"
                  data-start="true"
                  onClick={() => startStage(hud.stageIndex, true)}
                  className="inline-flex items-center gap-2.5 rounded-md bg-amber-500 px-7 py-3.5 text-sm font-bold text-slate-950 transition-colors hover:bg-amber-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 whitespace-nowrap shrink-0"
                >
                  <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                  <span>작전 개시</span>
                </button>
              </div>
            </div>
          </div>

          <div className="relative z-10 px-5 pb-6 sm:px-8 md:px-16">
            <p className="font-mono text-xs text-slate-400">
              WASD 이동 · 방향키 화면 이동 · [ / ] 회전 · 1-3 요원 · C 웅크리기 · F 시체/함정 · Q/E 스킬 · Space 시간 정지
            </p>
          </div>
        </div>
      )}

      {/* BOTTOM UNIFIED TACTICAL COMMAND DOCK */}
      {hud.status !== 'title' && (
        <div className="z-10 border-t border-slate-800/90 bg-[#090D16] px-2 py-1.5 sm:px-3 sm:py-2 shrink-0">
          <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-1.5 lg:flex-row lg:items-center lg:justify-between lg:gap-2">
            {/* 3 Squad Agent Cards */}
            <div className="grid grid-cols-3 gap-1 sm:flex sm:items-center sm:gap-1.5 shrink-0">
              {AGENT_ORDER.map((id, idx) => {
                const meta = AGENTS_META[id];
                const info = hud.agentsInfo.find((a) => a.id === id);
                const selected = hud.selectedAgentId === id;
                return (
                  <button
                    key={id}
                    type="button"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      selectAgent(id, true);
                    }}
                    className={`flex items-center gap-1.5 rounded-md border px-1.5 py-1 sm:gap-2 sm:px-2 sm:py-1.5 text-left transition-colors ${
                      selected
                        ? 'border-sky-400 bg-sky-950/50'
                        : 'border-slate-800 bg-slate-900/70 hover:border-slate-600'
                    }`}
                  >
                    <img
                      src={AGENT_PORTRAITS[id]}
                      alt={meta.nameKr}
                      className="h-7 w-7 sm:h-9 sm:w-9 rounded object-cover border border-slate-700 bg-slate-900 shrink-0"
                    />
                    <div className="min-w-0 sm:min-w-[70px]">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono text-[10px] text-slate-400">[{idx + 1}]</span>
                        {info?.hasQueued ? (
                          <span className="font-mono text-[10px] text-amber-400">예약</span>
                        ) : info?.crouched ? (
                          <span className="font-mono text-[10px] text-sky-400">은신</span>
                        ) : null}
                      </div>
                      <p className="text-xs font-bold text-slate-100 whitespace-nowrap truncate">{meta.nameKr}</p>
                      <p className="hidden xl:block text-[10px] text-slate-400 whitespace-nowrap">{meta.roleKr}</p>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Active Agent Abilities [Q]/[E] + Crouch [C] + Drag [F] */}
            <div className="grid grid-cols-4 gap-1 sm:flex sm:items-center sm:gap-1.5 shrink-0">
              {[activeAgentMeta.primaryAbility, activeAgentMeta.secondaryAbility].map((ab) => {
                const isPrimary = ab.key === 'Q';
                const cooldown = isPrimary ? activeAgentInfo?.primaryCooldown ?? 0 : 0;
                const ammo = isPrimary
                  ? activeAgentInfo?.primaryAmmo ?? -1
                  : activeAgentInfo?.secondaryAmmo ?? 0;
                const primed = hud.primedAbility === ab.kind;
                const disabled = cooldown > 0 || ammo === 0;

                return (
                  <button
                    key={ab.kind}
                    type="button"
                    tabIndex={-1}
                    disabled={disabled}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      primeAbility(ab.kind);
                    }}
                    className={`flex items-center gap-1 rounded-md border px-1.5 py-1 sm:px-2.5 sm:py-1.5 text-left transition-colors whitespace-nowrap ${
                      disabled
                        ? 'border-slate-800 bg-slate-900/40 text-slate-600 cursor-not-allowed'
                        : primed
                          ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                          : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-sky-400'
                    }`}
                  >
                    <Crosshair className="hidden sm:block h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1 text-[11px] sm:text-xs font-semibold">
                        <span className="font-mono text-sky-400">[{ab.key}]</span>
                        <span className="truncate">{ab.label}</span>
                      </div>
                      <p className="font-mono text-[9px] sm:text-[10px] text-slate-400 tabular-nums">
                        {cooldown > 0
                          ? `대기 ${cooldown.toFixed(1)}s`
                          : ammo === -1
                            ? '무제한'
                            : `잔여 ${ammo}발`}
                      </p>
                    </div>
                  </button>
                );
              })}

              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  handleToggleCrouch();
                }}
                className={`flex items-center gap-1 rounded-md border px-1.5 py-1 sm:px-2.5 sm:py-1.5 text-left transition-colors whitespace-nowrap ${
                  hud.crouched
                    ? hud.inCover
                      ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                      : 'border-sky-400 bg-sky-500/20 text-sky-200'
                    : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-sky-400'
                }`}
              >
                <EyeOff className="hidden sm:block h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="flex items-center gap-1 text-[11px] sm:text-xs font-semibold">
                    <span className="font-mono text-sky-400">[C]</span>
                    <span className="truncate">
                      {hud.crouched
                        ? hud.inCover
                          ? currentStage.environment === 'indoor'
                            ? '엄폐 은신'
                            : '수풀 은신'
                          : '웅크림'
                        : '웅크리기'}
                    </span>
                  </div>
                  <p className="font-mono text-[9px] sm:text-[10px] text-slate-400 truncate">
                    {hud.crouched ? '외곽 은폐' : '소음 발생'}
                  </p>
                </div>
              </button>

              <button
                type="button"
                tabIndex={-1}
                disabled={!hud.isDragging && !hud.canDragNearby && !hud.canTriggerTrapNearby}
                onClick={(e) => {
                  e.currentTarget.blur();
                  handleToggleDrag();
                }}
                className={`flex items-center gap-1 rounded-md border px-1.5 py-1 sm:px-2.5 sm:py-1.5 text-left transition-colors whitespace-nowrap ${
                  hud.canTriggerTrapNearby
                    ? 'border-amber-400 bg-amber-500/25 text-amber-100'
                    : hud.isDragging
                      ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                      : hud.canDragNearby
                        ? 'border-slate-600 bg-slate-900 text-slate-100 hover:border-amber-400'
                        : 'border-slate-800 bg-slate-900/40 text-slate-600 cursor-not-allowed'
                }`}
              >
                <Grab className="hidden sm:block h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="flex items-center gap-1 text-[11px] sm:text-xs font-semibold">
                    <span className="font-mono text-amber-400">[F]</span>
                    <span className="truncate">
                      {hud.hasQueuedTrap
                        ? '기폭 예약됨'
                        : hud.canTriggerTrapNearby
                          ? hud.syncMode
                            ? '함정 예약'
                            : '함정 기폭'
                          : hud.isDragging
                            ? '내려놓기'
                            : '시체/함정'}
                    </span>
                  </div>
                  <p className="font-mono text-[9px] sm:text-[10px] text-slate-400 truncate">
                    {hud.hasQueuedTrap
                      ? '[Enter] 실행'
                      : hud.canTriggerTrapNearby
                        ? hud.syncMode
                          ? '동시 실행 예약'
                          : '스위치 작동'
                        : hud.isDragging
                          ? '엄폐 이동'
                          : '근접 필요'}
                  </p>
                </div>
              </button>
            </div>

            {/* Shadow Tactics Sync Freeze & Execute */}
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  toggleSync();
                }}
                className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-md border px-3 py-1.5 sm:py-2 text-xs font-bold transition-colors whitespace-nowrap ${
                  hud.syncMode
                    ? 'border-sky-400 bg-sky-500 text-slate-950'
                    : 'border-sky-500/60 bg-sky-950/60 text-sky-200 hover:border-sky-400'
                }`}
              >
                <Timer className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{hud.syncMode ? '정지 해제 [Space]' : '시간 정지 [Space]'}</span>
              </button>

              {hud.syncMode && (
                <button
                  type="button"
                  tabIndex={-1}
                  disabled={hud.queuedCount === 0}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    runSyncExecution();
                  }}
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-md bg-amber-500 px-3 py-1.5 sm:py-2 text-xs font-bold text-slate-950 transition-colors hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-600 whitespace-nowrap"
                >
                  <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  <span>동시 실행 ({hud.queuedCount}) [Enter]</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* PAUSED MODAL */}
      {hud.status === 'paused' && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-md rounded-md border border-slate-700 bg-[#0B101B] p-6 shadow-2xl">
            <p className="font-mono text-xs text-amber-400">MISSION PAUSED</p>
            <h2 className="mt-1 text-2xl font-bold text-slate-100">작전 일시정지</h2>
            <p className="mt-2 text-sm text-slate-400">
              {currentStage.code} · {currentStage.titleKr}
            </p>
            <div className="mt-6 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={handleTogglePause}
                className="w-full rounded-md bg-amber-500 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-400"
              >
                작전 계속하기
              </button>
              <button
                type="button"
                onClick={() => startStage(hud.stageIndex, true)}
                className="w-full rounded-md border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm font-medium text-slate-200 hover:border-slate-500"
              >
                스테이지 처음부터 다시 시작
              </button>
              <button
                type="button"
                onClick={handleReturnTitle}
                className="w-full rounded-md border border-slate-800 px-4 py-2.5 text-sm text-slate-400 hover:text-slate-200"
              >
                타이틀 화면으로
              </button>
            </div>
          </div>
        </div>
      )}

      {/* GAMEOVER MODAL: VICTORY OR CAUGHT */}
      {hud.status === 'gameover' && hud.runStats && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/80 p-4">
          <div className="w-full max-w-lg rounded-md border border-slate-700 bg-[#0B101B] p-7 shadow-2xl">
            {hud.runStats.outcome === 'victory' ? (
              <>
                <p className="font-mono text-xs text-emerald-400">INFILTRATION COMPLETE</p>
                <h2 className="mt-1 text-2xl font-bold text-slate-100">
                  {hud.stageIndex === STAGES.length - 1
                    ? '전 구역 잠입 작전 완수'
                    : `${hud.runStats.stageTitle} 돌파 성공`}
                </h2>
                <p className="mt-2 text-sm text-slate-400">
                  경보 없이 목표 단말기를 해킹하고 무사히 탈출했습니다.
                </p>

                <div className="mt-6 grid grid-cols-3 gap-3 border-y border-slate-800 py-4">
                  <div>
                    <p className="text-xs text-slate-500">소요 시간</p>
                    <p className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-100">
                      {Math.round(hud.runStats.clearTimeSec)}초
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">무음 제압 / 동기화</p>
                    <p className="mt-1 font-mono text-xl font-bold tabular-nums text-amber-400">
                      {hud.runStats.takedowns}명 · x{hud.runStats.syncCombos}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">작전 점수</p>
                    <p className="mt-1 font-mono text-xl font-bold tabular-nums text-emerald-400">
                      {hud.runStats.score}
                    </p>
                  </div>
                </div>

                <div className="mt-6 flex flex-wrap gap-3">
                  {hud.stageIndex < STAGES.length - 1 ? (
                    <button
                      type="button"
                      data-start="true"
                      onClick={() => startStage(hud.stageIndex + 1, true)}
                      className="flex-1 rounded-md bg-amber-500 px-5 py-3 text-sm font-bold text-slate-950 hover:bg-amber-400 whitespace-nowrap"
                    >
                      다음 구역 침투 ({STAGES[hud.stageIndex + 1].code})
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-start="true"
                      onClick={() => startStage(0, true)}
                      className="flex-1 rounded-md bg-amber-500 px-5 py-3 text-sm font-bold text-slate-950 hover:bg-amber-400 whitespace-nowrap"
                    >
                      1단계부터 다시 플레이
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleReturnTitle}
                    className="rounded-md border border-slate-700 px-4 py-3 text-sm text-slate-300 hover:border-slate-500 whitespace-nowrap"
                  >
                    타이틀로
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="flex items-start gap-4">
                  <img
                    src={guardPortraitImg}
                    alt="경계 경비원 초상"
                    className="h-16 w-16 rounded border border-rose-500/40 bg-slate-900 object-cover shrink-0"
                  />
                  <div>
                    <div className="flex items-center gap-2 text-rose-400">
                      <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                      <p className="font-mono text-xs">ALARM TRIGGERED</p>
                    </div>
                    <h2 className="mt-1 text-2xl font-bold text-slate-100">시야 발각 · 작전 실패</h2>
                    <p className="mt-1 text-sm text-slate-300">
                      발각 원인: <span className="font-semibold text-rose-300">{hud.runStats.caughtBy}</span>
                    </p>
                  </div>
                </div>

                <div className="mt-6 grid grid-cols-3 gap-3 border-y border-slate-800 py-4">
                  <div>
                    <p className="text-xs text-slate-500">생존 시간</p>
                    <p className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-100">
                      {Math.round(hud.runStats.clearTimeSec)}초
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">단말기 해킹</p>
                    <p className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-100">
                      {hud.objectiveDone ? '완료' : '미완료'}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">누적 점수</p>
                    <p className="mt-1 font-mono text-xl font-bold tabular-nums text-amber-400">
                      {hud.runStats.score}
                    </p>
                  </div>
                </div>

                <div className="mt-6 flex flex-wrap gap-3">
                  {hud.hasSnapshot && (
                    <button
                      type="button"
                      onClick={handleRewind}
                      className="flex-1 rounded-md bg-amber-500 px-5 py-3 text-sm font-bold text-slate-950 hover:bg-amber-400 whitespace-nowrap"
                    >
                      직전 시점으로 되감기 [Z]
                    </button>
                  )}
                  <button
                    type="button"
                    data-start="true"
                    onClick={() => startStage(hud.stageIndex, true)}
                    className="rounded-md border border-slate-700 bg-slate-900 px-5 py-3 text-sm font-semibold text-slate-200 hover:border-slate-500 whitespace-nowrap"
                  >
                    스테이지 재시작 [R]
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
