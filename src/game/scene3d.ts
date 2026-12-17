import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { computePath, computeVisionPolygon, dist, hasLineOfSight } from './raycast';
import { getAbilityRange, getWatchersForPoint, WORLD_H, WORLD_W } from './simulation';
import { AGENTS_META, STAGES } from './stages';
import type { AgentId, CoverZone, Enemy, EnvTrap, FuseBox, GameWorldState, LaserGate, Particle, Vec2 } from './types';

export const PX_PER_METER = 20;
const GROUND_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

export function to3DX(px: number): number {
  return (px - WORLD_W / 2) / PX_PER_METER;
}

export function to3DZ(py: number): number {
  return (py - WORLD_H / 2) / PX_PER_METER;
}

export function to2DX(x3: number): number {
  return x3 * PX_PER_METER + WORLD_W / 2;
}

export function to2DY(z3: number): number {
  return z3 * PX_PER_METER + WORLD_H / 2;
}

export interface HoverState3D {
  worldPos: Vec2 | null;
  hoveredEnemyId: string | null;
}

export interface ProjectedLabel {
  x: number;
  y: number;
  text: string;
  color: string;
  sub?: string;
}

interface CharacterRig {
  group: THREE.Group;
  bodyPivot: THREE.Group;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  leftArm: THREE.Mesh;
  rightArm: THREE.Mesh;
  ringMesh?: THREE.Mesh;
  crouchRingMesh?: THREE.Mesh;
  statusLightMat?: THREE.MeshStandardMaterial;
  walkPhase: number;
  lastX: number;
  lastZ: number;
}

interface ConeRig {
  outerGeo: THREE.BufferGeometry;
  outerMat: THREE.MeshBasicMaterial;
  outerMesh: THREE.Mesh;
  innerGeo: THREE.BufferGeometry;
  innerMat: THREE.MeshBasicMaterial;
  innerMesh: THREE.Mesh;
}

interface FuseRig {
  beaconMat: THREE.MeshStandardMaterial;
  cableMat: THREE.LineBasicMaterial;
}

interface LaserRig {
  beamsGroup: THREE.Group;
  emitterMat: THREE.MeshStandardMaterial;
}

interface TrapRig {
  payloadGroup: THREE.Group;
  ringMat: THREE.MeshBasicMaterial;
  switchMat: THREE.MeshStandardMaterial;
}

function detectSoftwareWebGL(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createProceduralAsphaltTextures(maxAniso: number) {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  cCtx.fillStyle = '#0f1624';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#c8c8c8'; // ~0.78 roughness base asphalt
  rCtx.fillRect(0, 0, size, size);

  // Weathered architectural concrete slabs
  const tile = 64;
  for (let y = 0; y < size; y += tile) {
    for (let x = 0; x < size; x += tile) {
      const shade = 14 + ((x * 7 + y * 13) % 9);
      cCtx.fillStyle = `rgb(${shade}, ${shade + 7}, ${shade + 19})`;
      cCtx.fillRect(x + 2, y + 2, tile - 4, tile - 4);

      cCtx.strokeStyle = 'rgba(5, 8, 15, 0.9)';
      cCtx.lineWidth = 2;
      cCtx.strokeRect(x + 1, y + 1, tile - 2, tile - 2);

      // Subtle bevel highlight on top-left slab edge
      cCtx.strokeStyle = 'rgba(148, 163, 184, 0.05)';
      cCtx.lineWidth = 1;
      cCtx.beginPath();
      cCtx.moveTo(x + 3, y + tile - 4);
      cCtx.lineTo(x + 3, y + 3);
      cCtx.lineTo(x + tile - 4, y + 3);
      cCtx.stroke();

      bCtx.fillStyle = `rgb(${124 + ((x + y) % 20)}, ${124 + ((x + y) % 20)}, ${124 + ((x + y) % 20)})`;
      bCtx.fillRect(x + 3, y + 3, tile - 6, tile - 6);
      bCtx.strokeStyle = '#323232';
      bCtx.lineWidth = 2;
      bCtx.strokeRect(x + 1, y + 1, tile - 2, tile - 2);
    }
  }

  // Subtle weathered tonal patches in roughness (no circular polka-dot puddles)
  for (let y = 0; y < size; y += 32) {
    for (let x = 0; x < size; x += 32) {
      const n = ((x * 19 + y * 37) % 40) - 20;
      const rVal = 172 + n;
      rCtx.fillStyle = `rgb(${rVal}, ${rVal}, ${rVal})`;
      rCtx.fillRect(x, y, 32, 32);
    }
  }

  // Asphalt micro-grain & subtle oil sheen
  for (let i = 0; i < 2400; i++) {
    const rx = (i * 197) % size;
    const ry = (i * 313) % size;
    const alpha = (i % 5) * 0.014;
    cCtx.fillStyle = i % 2 === 0 ? `rgba(148,163,184,${alpha})` : `rgba(4,7,14,${alpha * 2})`;
    cCtx.fillRect(rx, ry, 2, 2);
    bCtx.fillStyle = i % 2 === 0 ? 'rgba(210,210,210,0.12)' : 'rgba(50,50,50,0.12)';
    bCtx.fillRect(rx, ry, 2, 2);
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(16, 11);
  map.anisotropy = maxAniso;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(16, 11);
  bumpMap.anisotropy = maxAniso;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(16, 11);
  roughnessMap.anisotropy = maxAniso;

  return { map, bumpMap, roughnessMap };
}

function createProceduralIndoorTileTextures(maxAniso: number) {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  cCtx.fillStyle = '#0f1728';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#8a8a8a';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#606060';
  rCtx.fillRect(0, 0, size, size);

  const tile = 128;
  for (let y = 0; y < size; y += tile) {
    for (let x = 0; x < size; x += tile) {
      const alt = ((x + y) / tile) % 2;
      const shade = 18 + alt * 5;
      cCtx.fillStyle = `rgb(${shade}, ${shade + 10}, ${shade + 25})`;
      cCtx.fillRect(x + 2, y + 2, tile - 4, tile - 4);

      cCtx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
      cCtx.lineWidth = 1.5;
      cCtx.strokeRect(x + 3, y + 3, tile - 6, tile - 6);

      cCtx.strokeStyle = 'rgba(4, 7, 15, 0.92)';
      cCtx.lineWidth = 2;
      cCtx.strokeRect(x, y, tile, tile);

      bCtx.fillStyle = '#929292';
      bCtx.fillRect(x + 3, y + 3, tile - 6, tile - 6);
      bCtx.strokeStyle = '#363636';
      bCtx.lineWidth = 3;
      bCtx.strokeRect(x, y, tile, tile);

      rCtx.fillStyle = alt === 0 ? '#4a4a4a' : '#646464';
      rCtx.fillRect(x + 3, y + 3, tile - 6, tile - 6);
    }
  }

  cCtx.fillStyle = 'rgba(148, 163, 184, 0.22)';
  for (let y = 0; y < size; y += tile) {
    for (let x = 0; x < size; x += tile) {
      cCtx.fillRect(x + 9, y + 9, 3, 3);
      cCtx.fillRect(x + tile - 12, y + 9, 3, 3);
      cCtx.fillRect(x + 9, y + tile - 12, 3, 3);
      cCtx.fillRect(x + tile - 12, y + tile - 12, 3, 3);
    }
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(14, 9);
  map.anisotropy = maxAniso;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(14, 9);
  bumpMap.anisotropy = maxAniso;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(14, 9);
  roughnessMap.anisotropy = maxAniso;

  return { map, bumpMap, roughnessMap };
}

function createWallConcreteTextures(maxAniso: number) {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  ctx.fillStyle = '#253247';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#848484';
  bCtx.fillRect(0, 0, size, size);

  // Brutalist cast-concrete panel seams & vertical pilasters
  const panelW = 64;
  const panelH = 64;
  for (let y = 0; y < size; y += panelH) {
    for (let x = 0; x < size; x += panelW) {
      const v = 34 + ((x * 3 + y * 5) % 8);
      ctx.fillStyle = `rgb(${v}, ${v + 12}, ${v + 28})`;
      ctx.fillRect(x + 2, y + 2, panelW - 4, panelH - 4);
      ctx.strokeStyle = 'rgba(10, 15, 28, 0.78)';
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, panelW, panelH);

      // Formwork tie-rod bolts
      ctx.fillStyle = 'rgba(10, 16, 28, 0.65)';
      ctx.fillRect(x + 8, y + 8, 3, 3);
      ctx.fillRect(x + panelW - 11, y + 8, 3, 3);
      ctx.fillRect(x + 8, y + panelH - 11, 3, 3);
      ctx.fillRect(x + panelW - 11, y + panelH - 11, 3, 3);

      bCtx.strokeStyle = '#383838';
      bCtx.lineWidth = 2;
      bCtx.strokeRect(x, y, panelW, panelH);
    }
  }

  // Vertical rain-streak grime from top edge
  for (let i = 0; i < 42; i++) {
    const sx = (i * 41) % size;
    const len = 40 + ((i * 29) % 140);
    const grad = ctx.createLinearGradient(sx, 0, sx, len);
    grad.addColorStop(0, 'rgba(6, 10, 18, 0.35)');
    grad.addColorStop(1, 'rgba(6, 10, 18, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(sx, 0, 3, len);
  }

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = maxAniso;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = maxAniso;

  return { map, bumpMap };
}

function createBuildingFacadeTextures(maxAniso: number) {
  const size = 256;
  const cCanvas = document.createElement('canvas');
  cCanvas.width = size;
  cCanvas.height = size;
  const cCtx = cCanvas.getContext('2d')!;

  const eCanvas = document.createElement('canvas');
  eCanvas.width = size;
  eCanvas.height = size;
  const eCtx = eCanvas.getContext('2d')!;

  cCtx.fillStyle = '#070b14';
  cCtx.fillRect(0, 0, size, size);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, size, size);

  // Structural ribs
  cCtx.fillStyle = '#0d1526';
  for (let x = 0; x < size; x += 24) {
    cCtx.fillRect(x, 0, 2, size);
  }
  // Fine-scale distant facility slit windows (amber + cyan noir palette)
  for (let row = 10; row < size - 10; row += 12) {
    for (let col = 6; col < size - 10; col += 12) {
      const seed = (row * 17 + col * 31) % 23;
      if (seed < 4) {
        const isAmber = seed % 3 !== 0;
        const winCol = isAmber ? '#f59e0b' : '#38bdf8';
        cCtx.fillStyle = winCol;
        cCtx.fillRect(col, row, 5, 2);
        eCtx.fillStyle = isAmber ? '#b45309' : '#0284c7';
        eCtx.fillRect(col, row, 5, 2);
      } else {
        cCtx.fillStyle = '#0f182a';
        cCtx.fillRect(col, row, 5, 2);
      }
    }
  }

  const map = new THREE.CanvasTexture(cCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 1.5);
  map.anisotropy = maxAniso;

  const emissiveMap = new THREE.CanvasTexture(eCanvas);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.RepeatWrapping;
  emissiveMap.repeat.set(2, 1.5);
  emissiveMap.anisotropy = maxAniso;

  return { map, emissiveMap };
}

function createSearchlightBeamTexture(): THREE.CanvasTexture {
  const w = 128;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, 'rgba(255, 224, 150, 0.55)');
  grad.addColorStop(0.35, 'rgba(245, 158, 11, 0.28)');
  grad.addColorStop(0.8, 'rgba(245, 158, 11, 0.06)');
  grad.addColorStop(1, 'rgba(245, 158, 11, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createLightPoolTexture(rgb: string): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, `rgba(${rgb}, 0.42)`);
  grad.addColorStop(0.45, `rgba(${rgb}, 0.16)`);
  grad.addColorStop(1, `rgba(${rgb}, 0)`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createIrregularPuddleTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const lobes: Array<[number, number, number, number, number]> = [
    [62, 64, 42, 26, 0.25],
    [42, 56, 26, 18, -0.4],
    [84, 70, 28, 17, 0.55],
    [66, 48, 22, 14, 0.1],
  ];
  for (const [cx, cy, rx, ry, rot] of lobes) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, 2, 0, 0, rx);
    g.addColorStop(0, 'rgba(3, 7, 15, 0.84)');
    g.addColorStop(0.72, 'rgba(8, 15, 28, 0.56)');
    g.addColorStop(1, 'rgba(8, 15, 28, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createHazardChevronTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#d97706';
  for (let i = -size; i < size * 2; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 16, 0);
    ctx.lineTo(i + 16 - size, size);
    ctx.lineTo(i - size, size);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 6, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.34)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class NoirScene3D {
  public readonly isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private labelCanvas: HTMLCanvasElement;
  private labelCtx: CanvasRenderingContext2D;

  private stageGroup = new THREE.Group();
  private outdoorGroup = new THREE.Group();
  private indoorGroup = new THREE.Group();
  private dynamicGroup = new THREE.Group();
  private fxGroup = new THREE.Group();
  private syncGroup = new THREE.Group();

  private agentRigs = new Map<AgentId, CharacterRig>();
  private enemyRigs = new Map<string, CharacterRig>();
  private coneRigs = new Map<string, ConeRig>();
  private fuseRigs = new Map<string, FuseRig>();
  private laserRigs = new Map<string, LaserRig>();
  private trapRigs = new Map<string, TrapRig>();
  private keycardIcons = new Map<string, THREE.Mesh>();
  private searchlightPivots: Array<{ pivot: THREE.Group; baseYaw: number; speed: number; phase: number; range: number }> = [];

  private particleInstanced: THREE.InstancedMesh;
  private rainLines: THREE.LineSegments;
  private rainPositions: Float32Array;

  private objCoreMesh!: THREE.Mesh;
  private objRingMesh!: THREE.Mesh;
  private extRingMesh!: THREE.Mesh;
  private extBeaconMesh!: THREE.Mesh;
  private syncAmbientFill: THREE.HemisphereLight;
  private keyLight: THREE.DirectionalLight;
  private outerFloorMat!: THREE.MeshStandardMaterial;
  private innerPadMat!: THREE.MeshStandardMaterial;

  private shadowTex: THREE.CanvasTexture;
  private groundTextures: { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture };
  private indoorTextures: { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture };
  private wallTextures: { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture };
  private facadeTextures: { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture };
  private beamTex: THREE.CanvasTexture;
  private amberPoolTex: THREE.CanvasTexture;
  private cyanPoolTex: THREE.CanvasTexture;
  private puddleTex: THREE.CanvasTexture;
  private hazardTex: THREE.CanvasTexture;
  private builtStageIdx = -1;

  // Camera orbit/pan/zoom targets (smoothly damped; slight isometric yaw reveals 3D wall faces)
  private camCenterTarget = new THREE.Vector3(0, 0, 0.5);
  private camCenterCurrent = new THREE.Vector3(0, 0, 0.5);
  private camDistanceTarget = 60;
  private camDistanceCurrent = 60;
  private camYawTarget = 0.22;
  private camYawCurrent = 0.22;
  private lastW = 0;
  private lastH = 0;
  private lastRenderArgs: { state: GameWorldState; particles: Particle[]; hover: HoverState3D } | null = null;

  private raycaster = new THREE.Raycaster();
  private ndcVec = new THREE.Vector2();
  private hitVec = new THREE.Vector3();
  private projVec = new THREE.Vector3();
  private dummyObj = new THREE.Object3D();
  private tmpColor = new THREE.Color();

  private disposableGeos: THREE.BufferGeometry[] = [];
  private disposableMats: THREE.Material[] = [];

  constructor(container: HTMLElement, labelCanvas: HTMLCanvasElement) {
    this.isSoftwareGl = detectSoftwareWebGL();
    this.labelCanvas = labelCanvas;
    this.labelCtx = labelCanvas.getContext('2d')!;

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.2;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const initW = container.clientWidth || 1280;
    const initH = container.clientHeight || 720;
    this.lastW = initW;
    this.lastH = initH;
    this.renderer.setSize(initW, initH);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.setAttribute('data-testid', 'stealth-canvas');
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x04070e);
    this.scene.fog = new THREE.FogExp2(0x04070e, 0.0068);

    // Mandatory Studio Environment Reflections (RoomEnvironment)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const aspect = (container.clientWidth || 1280) / Math.max(1, container.clientHeight || 720);
    this.camera = new THREE.PerspectiveCamera(34, aspect, 0.5, 220);

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.groundTextures = createProceduralAsphaltTextures(maxAniso);
    this.indoorTextures = createProceduralIndoorTileTextures(maxAniso);
    this.wallTextures = createWallConcreteTextures(maxAniso);
    this.facadeTextures = createBuildingFacadeTextures(maxAniso);
    this.beamTex = createSearchlightBeamTexture();
    this.amberPoolTex = createLightPoolTexture('245, 158, 11');
    this.cyanPoolTex = createLightPoolTexture('56, 189, 248');
    this.puddleTex = createIrregularPuddleTexture();
    this.hazardTex = createHazardChevronTexture();
    this.shadowTex = createContactShadowTexture();

    // Three-point warm sodium / cold rain nocturnal lighting rig
    this.syncAmbientFill = new THREE.HemisphereLight(0x5b7fb3, 0x090e1a, 0.85);
    this.scene.add(this.syncAmbientFill);

    this.keyLight = new THREE.DirectionalLight(0xffcf8b, 2.35);
    this.keyLight.position.set(22, 36, 16);
    this.keyLight.castShadow = !this.isSoftwareGl;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.left = -38;
    this.keyLight.shadow.camera.right = 38;
    this.keyLight.shadow.camera.top = 28;
    this.keyLight.shadow.camera.bottom = -28;
    this.keyLight.shadow.camera.near = 4;
    this.keyLight.shadow.camera.far = 95;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.02;
    this.scene.add(this.keyLight);

    const moonRim = new THREE.DirectionalLight(0x38bdf8, 0.88);
    moonRim.position.set(-28, 22, -24);
    this.scene.add(moonRim);

    this.buildExtendedSurroundings();

    this.scene.add(this.stageGroup);
    this.scene.add(this.dynamicGroup);
    this.scene.add(this.fxGroup);
    this.scene.add(this.syncGroup);

    // Instanced particle mesh (zero-GC)
    const pGeo = new THREE.SphereGeometry(0.14, 8, 8);
    const pMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.particleInstanced = new THREE.InstancedMesh(pGeo, pMat, 180);
    this.particleInstanced.frustumCulled = false;
    this.particleInstanced.count = 0;
    this.scene.add(this.particleInstanced);

    // 3D Rain streaks
    const rainCount = 240;
    this.rainPositions = new Float32Array(rainCount * 6);
    for (let i = 0; i < rainCount; i++) {
      const rx = ((i * 79) % 88) - 44;
      const ry = ((i * 37) % 24) + 0.5;
      const rz = ((i * 53) % 60) - 30;
      this.rainPositions[i * 6] = rx;
      this.rainPositions[i * 6 + 1] = ry;
      this.rainPositions[i * 6 + 2] = rz;
      this.rainPositions[i * 6 + 3] = rx - 0.35;
      this.rainPositions[i * 6 + 4] = ry - 1.3;
      this.rainPositions[i * 6 + 5] = rz + 0.2;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
    const rainMat = new THREE.LineBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.22 });
    this.rainLines = new THREE.LineSegments(rainGeo, rainMat);
    this.scene.add(this.rainLines);

    this.updateCameraTransform(1);
  }

  public getDomElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  private computeDefaultDistance(aspect: number): number {
    // Fit 64m arena width comfortably on desktop; keep readable character scale on narrow mobile portrait
    if (aspect < 1.0) {
      return THREE.MathUtils.clamp(52 / Math.max(0.55, aspect), 48, 72);
    }
    return THREE.MathUtils.clamp(68 / (0.611 * aspect), 52, 66);
  }

  public resize(width: number, height: number) {
    if (width <= 0 || height <= 0) return;
    if (width === this.lastW && height === this.lastH) return;
    const wasUninit = this.lastW === 0;
    this.lastW = width;
    this.lastH = height;

    const aspect = width / height;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.labelCanvas.width = width;
    this.labelCanvas.height = height;

    if (wasUninit || Math.abs(this.camDistanceTarget - 59) < 2) {
      const defDist = this.computeDefaultDistance(aspect);
      this.camDistanceTarget = defDist;
      this.camDistanceCurrent = defDist;
      if (aspect < 1.0) {
        this.camCenterTarget.set(-8, 0, 1);
        this.camCenterCurrent.set(-8, 0, 1);
      }
      this.updateCameraTransform(1);
    }

    if (this.lastRenderArgs) {
      this.renderer.render(this.scene, this.camera);
      this.renderOverlayLabels(this.lastRenderArgs.state, this.lastRenderArgs.hover);
    }
  }

  public panCamera(dxPx: number, dyPx: number) {
    const panScale = this.camDistanceCurrent * 0.0014;
    const cos = Math.cos(this.camYawCurrent);
    const sin = Math.sin(this.camYawCurrent);
    this.camCenterTarget.x = THREE.MathUtils.clamp(
      this.camCenterTarget.x - (dxPx * cos + dyPx * sin) * panScale,
      -26,
      26
    );
    this.camCenterTarget.z = THREE.MathUtils.clamp(
      this.camCenterTarget.z - (dyPx * cos - dxPx * sin) * panScale,
      -15,
      15
    );
  }

  public zoomCamera(deltaY: number) {
    this.camDistanceTarget = THREE.MathUtils.clamp(this.camDistanceTarget + deltaY * 0.03, 24, 78);
  }

  public resetCamera() {
    const aspect = this.camera.aspect || 1.6;
    const defDist = this.computeDefaultDistance(aspect);
    if (aspect < 1.0) {
      this.camCenterTarget.set(-8, 0, 1);
    } else {
      this.camCenterTarget.set(0, 0, 0.5);
    }
    this.camDistanceTarget = defDist;
    this.camYawTarget = 0.22;
  }

  public rotateCamera(deltaRad: number) {
    this.camYawTarget = THREE.MathUtils.clamp(this.camYawTarget + deltaRad, -0.75, 0.75);
  }

  public getCameraYaw(): number {
    return this.camYawCurrent;
  }

  public panCameraByArrows(rightInput: number, upInput: number, dt: number) {
    if (rightInput === 0 && upInput === 0) return;
    const mag = Math.hypot(rightInput, upInput);
    const rx = rightInput / mag;
    const uy = upInput / mag;
    const speedPx = 560 * Math.min(dt, 0.05);
    this.panCamera(-rx * speedPx, uy * speedPx);
  }

  public focusOnWorld2D(pos: Vec2) {
    this.camCenterTarget.set(
      THREE.MathUtils.clamp(to3DX(pos.x), -26, 26),
      0,
      THREE.MathUtils.clamp(to3DZ(pos.y), -15, 15)
    );
  }

  public screenToWorld2D(clientX: number, clientY: number): Vec2 {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { x: 640, y: 360 };
    this.ndcVec.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(this.ndcVec, this.camera);
    const hit = this.raycaster.ray.intersectPlane(GROUND_PLANE, this.hitVec);
    if (!hit) return { x: 640, y: 360 };
    return { x: to2DX(hit.x), y: to2DY(hit.z) };
  }

  private buildExtendedSurroundings() {
    // Extended ground slab with subtle wet asphalt sheen (low metalness avoids RoomEnvironment white glare)
    const outerFloorGeo = new THREE.PlaneGeometry(180, 130);
    this.outerFloorMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.groundTextures.map,
      bumpMap: this.groundTextures.bumpMap,
      bumpScale: 0.055,
      roughnessMap: this.groundTextures.roughnessMap,
      roughness: 0.88,
      metalness: 0.08,
    });
    const outerFloor = new THREE.Mesh(outerFloorGeo, this.outerFloorMat);
    outerFloor.rotation.x = -Math.PI / 2;
    outerFloor.position.y = -0.02;
    outerFloor.receiveShadow = true;
    this.scene.add(outerFloor);

    // Inner playable tactical floor pad
    const innerPadGeo = new THREE.PlaneGeometry(WORLD_W / PX_PER_METER, WORLD_H / PX_PER_METER);
    this.innerPadMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      map: this.groundTextures.map,
      bumpMap: this.groundTextures.bumpMap,
      bumpScale: 0.06,
      roughnessMap: this.groundTextures.roughnessMap,
      roughness: 0.86,
      metalness: 0.1,
    });
    const innerPad = new THREE.Mesh(innerPadGeo, this.innerPadMat);
    innerPad.rotation.x = -Math.PI / 2;
    innerPad.position.y = 0;
    innerPad.receiveShadow = true;
    this.scene.add(innerPad);

    // Subtle uniform tactical grid lines on floor
    const gridHelper = new THREE.GridHelper(64, 32, 0x1e293b, 0x1e293b);
    gridHelper.position.y = 0.012;
    (gridHelper.material as THREE.Material).transparent = true;
    (gridHelper.material as THREE.Material).opacity = 0.16;
    this.scene.add(gridHelper);

    // Crisp perimeter border framing the 64m x 36m tactical arena
    const pw = WORLD_W / (2 * PX_PER_METER);
    const ph = WORLD_H / (2 * PX_PER_METER);
    const borderGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-pw, 0.03, -ph),
      new THREE.Vector3(pw, 0.03, -ph),
      new THREE.Vector3(pw, 0.03, ph),
      new THREE.Vector3(-pw, 0.03, ph),
    ]);
    const borderMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.45 });
    this.scene.add(new THREE.LineLoop(borderGeo, borderMat));

    // --- OUTDOOR PROPS GROUP (OP-01 Noir Rain Facility Courtyard) ---
    const bollardGeo = new THREE.CylinderGeometry(0.16, 0.22, 1.25, 10);
    const bollardMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.6 });
    const lampGlowMat = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xf59e0b,
      emissiveIntensity: 2.0,
      roughness: 0.15,
    });
    const poolGeo = new THREE.PlaneGeometry(5.6, 5.6);
    const amberPoolMat = new THREE.MeshBasicMaterial({
      map: this.amberPoolTex,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const halfW = pw + 0.85;
    const halfH = ph + 0.85;
    const postPositions: Array<[number, number]> = [
      [-halfW, -halfH],
      [0, -halfH],
      [halfW, -halfH],
      [-halfW, halfH],
      [0, halfH],
      [halfW, halfH],
      [-halfW, 0],
      [halfW, 0],
    ];
    for (const [px, pz] of postPositions) {
      const grp = new THREE.Group();
      grp.position.set(px, 0, pz);
      const base = new THREE.Mesh(bollardGeo, bollardMat);
      base.position.y = 0.625;
      base.castShadow = !this.isSoftwareGl;
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 10), lampGlowMat);
      cap.position.y = 1.3;
      const pool = new THREE.Mesh(poolGeo, amberPoolMat);
      pool.rotation.x = -Math.PI / 2;
      pool.position.y = 0.022;
      grp.add(base, cap, pool);
      this.outdoorGroup.add(grp);
    }

    // Localized asymmetrical rain puddles (non-repeating organic decals)
    const puddleMat = new THREE.MeshStandardMaterial({
      map: this.puddleTex,
      roughness: 0.26,
      metalness: 0.14,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const puddlePlacements: Array<[number, number, number, number, number]> = [
      [-23, -10.5, 4.6, 2.8, 0.35],
      [-9.5, 11.2, 5.2, 3.1, -0.45],
      [7.2, -13.4, 4.0, 2.5, 0.8],
      [18.5, 10.4, 4.8, 2.9, -0.25],
      [-36.5, -2.5, 5.8, 3.5, 0.6],
    ];
    for (const [px, pz, sx, sz, rot] of puddlePlacements) {
      const pMesh = new THREE.Mesh(new THREE.PlaneGeometry(sx, sz), puddleMat);
      pMesh.rotation.x = -Math.PI / 2;
      pMesh.rotation.z = rot;
      pMesh.position.set(px, 0.015, pz);
      this.outdoorGroup.add(pMesh);
    }

    // Distant noir facility skyline with fine-scale lit amber/cyan slit windows, stepped towers & rooftop spires
    const farBldgMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.facadeTextures.map,
      emissive: 0xffffff,
      emissiveMap: this.facadeTextures.emissiveMap,
      emissiveIntensity: 0.72,
      roughness: 0.68,
      metalness: 0.28,
    });
    const darkTrimMat = new THREE.MeshStandardMaterial({ color: 0x0b1220, roughness: 0.55, metalness: 0.45 });
    const redBeaconMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    const farBlocks: Array<[number, number, number, number, number, boolean]> = [
      [-48, -28, 18, 9, 12, false],
      [-21, -34, 24, 13, 11, true],
      [22, -33, 28, 11, 12, true],
      [48, -22, 14, 15, 20, true],
      [-50, 14, 14, 8, 24, false],
      [50, 18, 14, 11, 20, false],
    ];
    for (const [bx, bz, bw, bh, bd, hasSpire] of farBlocks) {
      const bGrp = new THREE.Group();
      bGrp.position.set(bx, 0, bz);
      const m = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), farBldgMat);
      m.position.y = bh / 2 - 0.02;
      const roof = new THREE.Mesh(new THREE.BoxGeometry(bw * 0.72, 2.2, bd * 0.72), darkTrimMat);
      roof.position.y = bh + 1.05;
      bGrp.add(m, roof);
      if (hasSpire) {
        const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.14, 5.5, 6), darkTrimMat);
        ant.position.y = bh + 4.8;
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 8), redBeaconMat);
        beacon.position.y = bh + 7.6;
        bGrp.add(ant, beacon);
      }
      this.outdoorGroup.add(bGrp);
    }

    // Perimeter Guard Watchtowers with Skyward Sweeping Searchlight Beams (framing the stormy backdrop without touching floor cones)
    const beamGeo = new THREE.CylinderGeometry(0.22, 3.8, 32, 16, 1, true);
    beamGeo.translate(0, -16, 0);
    beamGeo.rotateX(Math.PI); // narrow bright tip at (0,0,0), wide faded flare extending UP (+Y)
    const beamMat = new THREE.MeshBasicMaterial({
      map: this.beamTex,
      color: 0xffcf70,
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const towerSpecs: Array<{ x: number; z: number; yaw: number; speed: number; range: number; phase: number }> = [
      { x: -28, z: -23.5, yaw: -0.45, speed: 0.34, range: 0.24, phase: 0.3 },
      { x: 26, z: -23.5, yaw: 0.45, speed: 0.3, range: 0.26, phase: 1.9 },
      { x: 38, z: -14, yaw: -0.72, speed: 0.38, range: 0.22, phase: 3.4 },
    ];
    for (const ts of towerSpecs) {
      const tower = new THREE.Group();
      tower.position.set(ts.x, 0, ts.z);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.85, 7.2, 8), darkTrimMat);
      leg.position.y = 3.6;
      const cab = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.8, 2.4), farBldgMat);
      cab.position.y = 7.9;
      const cap = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.28, 2.8), darkTrimMat);
      cap.position.y = 8.95;

      const pivot = new THREE.Group();
      pivot.position.set(0, 8.8, 0);
      pivot.rotation.y = ts.yaw;

      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.24, 0.65, 10), lampGlowMat);
      pod.rotation.x = -0.68;
      const beam = new THREE.Mesh(beamGeo, beamMat);
      beam.rotation.x = -0.68; // Tilt UP and toward -Z skyward backdrop
      beam.position.set(0, 0.1, -0.2);
      pivot.add(pod, beam);

      tower.add(leg, cab, cap, pivot);
      this.outdoorGroup.add(tower);
      this.searchlightPivots.push({ pivot, baseYaw: ts.yaw, speed: ts.speed, phase: ts.phase, range: ts.range });
    }
    this.scene.add(this.outdoorGroup);

    // --- INDOOR PROPS GROUP (OP-02 & OP-03 Secure Facility Interior) ---
    const shellMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      map: this.wallTextures.map,
      bumpMap: this.wallTextures.bumpMap,
      bumpScale: 0.05,
      roughness: 0.48,
      metalness: 0.42,
    });
    const ledStripMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 1.35,
      roughness: 0.22,
    });
    const cyanPoolMat = new THREE.MeshBasicMaterial({
      map: this.cyanPoolTex,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const wallSpecs: Array<[number, number, number, number]> = [
      [0, -(ph + 0.55), pw * 2 + 1.6, 0.9], // North bulkhead wall
      [-(pw + 0.55), 0, 0.9, ph * 2 + 1.6], // West bulkhead wall
      [pw + 0.55, 0, 0.9, ph * 2 + 1.6], // East bulkhead wall
    ];
    for (const [wx, wz, ww, wd] of wallSpecs) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(ww, 2.25, wd), shellMat);
      b.position.set(wx, 1.125, wz);
      b.receiveShadow = true;
      const strip = new THREE.Mesh(new THREE.BoxGeometry(ww * 0.98, 0.1, wd * 0.98), ledStripMat);
      strip.position.set(wx, 1.85, wz);
      this.indoorGroup.add(b, strip);
    }
    const ventMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.45, metalness: 0.55 });
    for (let vx = -24; vx <= 24; vx += 12) {
      const pil = new THREE.Mesh(new THREE.BoxGeometry(1.15, 2.65, 1.25), ventMat);
      pil.position.set(vx, 1.325, -(ph + 0.45));
      const pPool = new THREE.Mesh(new THREE.PlaneGeometry(5.5, 5.5), cyanPoolMat);
      pPool.rotation.x = -Math.PI / 2;
      pPool.position.set(vx, 0.02, -(ph - 1.4));
      this.indoorGroup.add(pil, pPool);
    }
    this.indoorGroup.visible = false;
    this.scene.add(this.indoorGroup);
  }

  private clearGroup(grp: THREE.Group) {
    while (grp.children.length > 0) {
      grp.remove(grp.children[0]);
    }
  }

  private buildStageGeometry(state: GameWorldState) {
    this.builtStageIdx = state.stageIndex;
    this.clearGroup(this.stageGroup);
    this.clearGroup(this.dynamicGroup);
    this.agentRigs.clear();
    this.enemyRigs.clear();
    this.coneRigs.clear();
    this.fuseRigs.clear();
    this.laserRigs.clear();
    this.trapRigs.clear();
    this.keycardIcons.clear();

    for (const g of this.disposableGeos) g.dispose();
    for (const m of this.disposableMats) m.dispose();
    this.disposableGeos = [];
    this.disposableMats = [];

    const isIndoor = state.environment === 'indoor';
    this.rainLines.visible = !isIndoor;
    this.outdoorGroup.visible = !isIndoor;
    this.indoorGroup.visible = isIndoor;

    const texSet = isIndoor ? this.indoorTextures : this.groundTextures;
    this.innerPadMat.map = texSet.map;
    this.innerPadMat.bumpMap = texSet.bumpMap;
    this.innerPadMat.roughnessMap = texSet.roughnessMap;
    this.innerPadMat.roughness = isIndoor ? 0.72 : 0.86;
    this.innerPadMat.metalness = isIndoor ? 0.22 : 0.1;
    this.innerPadMat.needsUpdate = true;

    this.outerFloorMat.map = texSet.map;
    this.outerFloorMat.bumpMap = texSet.bumpMap;
    this.outerFloorMat.roughnessMap = texSet.roughnessMap;
    this.outerFloorMat.metalness = isIndoor ? 0.18 : 0.08;
    this.outerFloorMat.color.setHex(isIndoor ? 0x475569 : 0xffffff);
    this.outerFloorMat.needsUpdate = true;

    const plinthMat = new THREE.MeshStandardMaterial({ color: 0x0b1220, roughness: 0.75, metalness: 0.25 });
    const wallMat = new THREE.MeshStandardMaterial({
      color: isIndoor ? 0xdbeafe : 0xcbd5e1,
      map: this.wallTextures.map,
      bumpMap: this.wallTextures.bumpMap,
      bumpScale: 0.055,
      roughness: isIndoor ? 0.45 : 0.62,
      metalness: isIndoor ? 0.35 : 0.22,
    });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.32, metalness: 0.64 });
    const pilasterMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.38, metalness: 0.58 });
    const stripeMat = new THREE.MeshStandardMaterial({
      color: isIndoor ? 0x38bdf8 : 0xf59e0b,
      emissive: isIndoor ? 0x0284c7 : 0xb45309,
      emissiveIntensity: 0.75,
      roughness: 0.3,
    });
    const hvacMat = new THREE.MeshStandardMaterial({ color: 0x162033, roughness: 0.45, metalness: 0.5 });
    const sconcePoolMat = new THREE.MeshBasicMaterial({
      map: isIndoor ? this.cyanPoolTex : this.amberPoolTex,
      transparent: true,
      opacity: isIndoor ? 0.45 : 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.disposableMats.push(plinthMat, wallMat, trimMat, pilasterMat, stripeMat, hvacMat, sconcePoolMat);

    // 1. Multi-part brutalist concrete bunker walls with corner pilasters, wall sconces & rooftop hardware
    for (const w of state.walls) {
      const mw = w.w / PX_PER_METER;
      const md = w.h / PX_PER_METER;
      const cx = to3DX(w.x + w.w / 2);
      const cz = to3DZ(w.y + w.h / 2);
      const wallH = Math.min(3.5, Math.max(2.3, Math.min(mw, md) * 0.65 + 1.95));

      const wallGrp = new THREE.Group();
      wallGrp.position.set(cx, 0, cz);

      const plinthGeo = new THREE.BoxGeometry(mw + 0.26, 0.38, md + 0.26);
      const plinth = new THREE.Mesh(plinthGeo, plinthMat);
      plinth.position.y = 0.19;
      plinth.receiveShadow = true;

      const bodyGeo = new THREE.BoxGeometry(mw, wallH, md);
      const body = new THREE.Mesh(bodyGeo, wallMat);
      body.position.y = 0.38 + wallH / 2;
      body.castShadow = !this.isSoftwareGl;
      body.receiveShadow = true;

      const stripeGeo = new THREE.BoxGeometry(mw + 0.05, 0.11, md + 0.05);
      const stripe = new THREE.Mesh(stripeGeo, stripeMat);
      stripe.position.y = 0.38 + wallH * 0.74;

      const capGeo = new THREE.BoxGeometry(mw + 0.2, 0.18, md + 0.2);
      const cap = new THREE.Mesh(capGeo, trimMat);
      cap.position.y = 0.38 + wallH + 0.09;
      cap.castShadow = !this.isSoftwareGl;

      wallGrp.add(plinth, body, stripe, cap);
      this.disposableGeos.push(plinthGeo, bodyGeo, stripeGeo, capGeo);

      // Corner structural steel pilasters
      const pilGeo = new THREE.BoxGeometry(0.28, wallH + 0.14, 0.28);
      this.disposableGeos.push(pilGeo);
      const pxOff = Math.max(0.2, mw / 2 - 0.04);
      const pzOff = Math.max(0.2, md / 2 - 0.04);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const pil = new THREE.Mesh(pilGeo, pilasterMat);
          pil.position.set(sx * pxOff, 0.38 + wallH / 2, sz * pzOff);
          pil.castShadow = !this.isSoftwareGl;
          wallGrp.add(pil);
        }
      }

      // Wall bulkhead sconce light + floor pool glow on long walls
      if (mw >= 2.8 || md >= 2.8) {
        const alongX = mw >= md;
        const sconceGeo = new THREE.BoxGeometry(alongX ? 0.6 : 0.12, 0.14, alongX ? 0.12 : 0.6);
        const sconce = new THREE.Mesh(sconceGeo, stripeMat);
        sconce.position.set(alongX ? 0 : mw / 2 + 0.06, 0.38 + wallH * 0.52, alongX ? md / 2 + 0.06 : 0);
        const poolGeo = new THREE.PlaneGeometry(3.4, 3.4);
        const pool = new THREE.Mesh(poolGeo, sconcePoolMat);
        pool.rotation.x = -Math.PI / 2;
        pool.position.set(alongX ? 0 : mw / 2 + 1.0, 0.024, alongX ? md / 2 + 1.0 : 0);
        wallGrp.add(sconce, pool);
        this.disposableGeos.push(sconceGeo, poolGeo);
      }

      if (mw >= 3.0 || md >= 3.0) {
        const hvacGeo = new THREE.BoxGeometry(Math.min(1.6, mw * 0.44), 0.52, Math.min(1.6, md * 0.44));
        const hvac = new THREE.Mesh(hvacGeo, hvacMat);
        hvac.position.set(0, 0.38 + wallH + 0.42, 0);
        const antGeo = new THREE.CylinderGeometry(0.03, 0.05, 1.35, 6);
        const ant = new THREE.Mesh(antGeo, trimMat);
        ant.position.set(mw * 0.22, 0.38 + wallH + 0.85, -md * 0.22);
        wallGrp.add(hvac, ant);
        this.disposableGeos.push(hvacGeo, antGeo);
      }

      this.stageGroup.add(wallGrp);
    }

    // 2. Stealth Cover Zones (3D Bushes & Shadow Pergolas)
    for (const cz of state.coverZones) {
      this.buildCoverZoneMesh(cz);
    }

    // 3. Puzzle Infrastructure: FuseBoxes + Floor Power Conduits + LaserGates + EnvTraps
    for (const lg of state.laserGates) {
      this.buildLaserGateMesh(lg);
    }
    for (const fb of state.fuseBoxes) {
      this.buildFuseBoxMesh(fb, state);
    }
    for (const tr of state.envTraps) {
      this.buildEnvTrapMesh(tr);
    }

    // 4. Objective Data Monolith
    this.buildObjectiveMonolith(state.objectivePos);

    // 5. Extraction Beacon Pad
    this.buildExtractionPad(state.extractionPos);

    // 6. Agent Rigs
    for (const agent of state.agents) {
      const rig = this.createAgentRig(agent.id);
      this.agentRigs.set(agent.id, rig);
      this.dynamicGroup.add(rig.group);
    }

    // 7. Enemy Rigs + Keycard Hologram + 2-Tier Raycasted Vision Cones
    for (const enemy of state.enemies) {
      const rig = this.createEnemyRig(enemy);
      this.enemyRigs.set(enemy.id, rig);
      this.dynamicGroup.add(rig.group);

      if (enemy.hasKeycard) {
        const cardGeo = new THREE.OctahedronGeometry(0.28, 0);
        const cardMat = new THREE.MeshStandardMaterial({
          color: 0xfcd34d,
          emissive: 0xf59e0b,
          emissiveIntensity: 1.4,
          roughness: 0.2,
          metalness: 0.6,
        });
        const card = new THREE.Mesh(cardGeo, cardMat);
        card.position.set(0, 2.55, 0);
        rig.group.add(card);
        this.keycardIcons.set(enemy.id, card);
        this.disposableGeos.push(cardGeo);
        this.disposableMats.push(cardMat);
      }

      const cone = this.createConeRig(enemy);
      this.coneRigs.set(enemy.id, cone);
      this.dynamicGroup.add(cone.outerMesh);
      this.dynamicGroup.add(cone.innerMesh);
    }
  }

  private buildLaserGateMesh(lg: LaserGate) {
    const ax = to3DX(lg.a.x);
    const az = to3DZ(lg.a.y);
    const bx = to3DX(lg.b.x);
    const bz = to3DZ(lg.b.y);
    const midX = (ax + bx) / 2;
    const midZ = (az + bz) / 2;
    const len = Math.hypot(bx - ax, bz - az);
    const ang = Math.atan2(bz - az, bx - ax);

    const grp = new THREE.Group();
    const pylonGeo = new THREE.CylinderGeometry(0.18, 0.24, 2.1, 10);
    const pylonMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.65 });
    const emitterMat = new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xef4444,
      emissiveIntensity: 1.8,
    });

    const pA = new THREE.Mesh(pylonGeo, pylonMat);
    pA.position.set(ax, 1.05, az);
    const pB = new THREE.Mesh(pylonGeo, pylonMat);
    pB.position.set(bx, 1.05, bz);
    const capGeo = new THREE.SphereGeometry(0.2, 10, 10);
    const capA = new THREE.Mesh(capGeo, emitterMat);
    capA.position.set(ax, 2.15, az);
    const capB = new THREE.Mesh(capGeo, emitterMat);
    capB.position.set(bx, 2.15, bz);
    grp.add(pA, pB, capA, capB);

    const beamsGroup = new THREE.Group();
    beamsGroup.position.set(midX, 0, midZ);
    beamsGroup.rotation.y = -ang;
    const beamGeo = new THREE.CylinderGeometry(0.045, 0.045, len, 8);
    beamGeo.rotateZ(Math.PI / 2);
    const beamMat = new THREE.MeshBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: 0.85 });
    for (const h of [0.55, 1.15, 1.75]) {
      const beam = new THREE.Mesh(beamGeo, beamMat);
      beam.position.y = h;
      beamsGroup.add(beam);
    }
    grp.add(beamsGroup);
    this.stageGroup.add(grp);

    this.laserRigs.set(lg.id, { beamsGroup, emitterMat });
    this.disposableGeos.push(pylonGeo, capGeo, beamGeo);
    this.disposableMats.push(pylonMat, emitterMat, beamMat);
  }

  private buildFuseBoxMesh(fb: FuseBox, state: GameWorldState) {
    const fx = to3DX(fb.pos.x);
    const fz = to3DZ(fb.pos.y);
    const grp = new THREE.Group();
    grp.position.set(fx, 0, fz);

    const cabGeo = new THREE.BoxGeometry(0.95, 1.45, 0.68);
    const cabMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.42, metalness: 0.6 });
    const cab = new THREE.Mesh(cabGeo, cabMat);
    cab.position.y = 0.725;
    cab.castShadow = !this.isSoftwareGl;

    const beaconGeo = new THREE.SphereGeometry(0.2, 10, 10);
    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.6,
    });
    const beacon = new THREE.Mesh(beaconGeo, beaconMat);
    beacon.position.set(0, 1.62, 0);

    const ringGeo = new THREE.RingGeometry(0.95, 1.12, 24);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.45, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.03;
    grp.add(cab, beacon, ring);
    this.stageGroup.add(grp);

    // Floor cable conduit visibly linking FuseBox -> LaserGates & Cameras
    const cableMat = new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.55 });
    for (const lid of fb.linkedIds) {
      const gate = state.laserGates.find((g) => g.id === lid);
      const target2D = gate
        ? { x: (gate.a.x + gate.b.x) / 2, y: (gate.a.y + gate.b.y) / 2 }
        : state.enemies.find((e) => e.id === lid)?.pos;
      if (target2D) {
        const lineGeo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(fx, 0.04, fz),
          new THREE.Vector3(to3DX(target2D.x), 0.04, to3DZ(target2D.y)),
        ]);
        this.stageGroup.add(new THREE.Line(lineGeo, cableMat));
        this.disposableGeos.push(lineGeo);
      }
    }

    this.fuseRigs.set(fb.id, { beaconMat, cableMat });
    this.disposableGeos.push(cabGeo, beaconGeo, ringGeo);
    this.disposableMats.push(cabMat, beaconMat, ringMat, cableMat);
  }

  private buildEnvTrapMesh(tr: EnvTrap) {
    const tx = to3DX(tr.pos.x);
    const tz = to3DZ(tr.pos.y);
    const sx = to3DX(tr.triggerPos.x);
    const sz = to3DZ(tr.triggerPos.y);
    const r = tr.radius / PX_PER_METER;
    const isVolt = tr.kind === 'voltage';
    const colHex = isVolt ? 0x38bdf8 : 0xf59e0b;

    const grp = new THREE.Group();
    const ringGeo = new THREE.RingGeometry(r - 0.1, r, 32);
    const ringMat = new THREE.MeshBasicMaterial({
      color: colHex,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(tx, 0.03, tz);
    grp.add(ring);

    const payloadGroup = new THREE.Group();
    payloadGroup.position.set(tx, 0, tz);

    if (isVolt) {
      const puddleGeo = new THREE.CircleGeometry(r * 0.72, 20);
      const puddleMat = new THREE.MeshStandardMaterial({
        color: 0x0ea5e9,
        emissive: 0x0284c7,
        emissiveIntensity: 0.55,
        roughness: 0.12,
        metalness: 0.8,
        transparent: true,
        opacity: 0.5,
      });
      const puddle = new THREE.Mesh(puddleGeo, puddleMat);
      puddle.rotation.x = -Math.PI / 2;
      puddle.position.y = 0.025;

      const coilGeo = new THREE.CylinderGeometry(0.32, 0.42, 1.5, 10);
      const coilMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0284c7, emissiveIntensity: 0.8, metalness: 0.7 });
      const coil = new THREE.Mesh(coilGeo, coilMat);
      coil.position.set(0, 0.75, 0);
      payloadGroup.add(puddle, coil);
      this.disposableGeos.push(puddleGeo, coilGeo);
      this.disposableMats.push(puddleMat, coilMat);
    } else {
      // Industrial overhead steel gantry + winch drum + suspension cables + hazard-chevron cargo crate
      const postGeo = new THREE.CylinderGeometry(0.11, 0.14, 4.5, 8);
      const steelMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.36, metalness: 0.72 });
      const p1 = new THREE.Mesh(postGeo, steelMat);
      p1.position.set(tx - 1.65, 2.25, tz);
      const p2 = new THREE.Mesh(postGeo, steelMat);
      p2.position.set(tx + 1.65, 2.25, tz);
      const beamGeo = new THREE.BoxGeometry(3.75, 0.24, 0.32);
      const beam = new THREE.Mesh(beamGeo, steelMat);
      beam.position.set(tx, 4.45, tz);
      const winchGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.65, 10);
      const winch = new THREE.Mesh(winchGeo, steelMat);
      winch.rotation.z = Math.PI / 2;
      winch.position.set(tx, 4.3, tz);
      grp.add(p1, p2, beam, winch);

      const cableGeo = new THREE.CylinderGeometry(0.025, 0.025, 1.35, 6);
      const cableMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.8, roughness: 0.3 });
      const cL = new THREE.Mesh(cableGeo, cableMat);
      cL.position.set(-0.55, 3.85, 0);
      const cR = new THREE.Mesh(cableGeo, cableMat);
      cR.position.set(0.55, 3.85, 0);

      const crateGeo = new THREE.BoxGeometry(1.82, 1.28, 1.48);
      const crateMat = new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.52, metalness: 0.35 });
      const crate = new THREE.Mesh(crateGeo, crateMat);
      crate.position.set(0, 3.05, 0);
      crate.castShadow = !this.isSoftwareGl;

      const bandGeo = new THREE.BoxGeometry(1.86, 0.24, 1.52);
      const bandMat = new THREE.MeshStandardMaterial({ map: this.hazardTex, roughness: 0.5, metalness: 0.25 });
      const band = new THREE.Mesh(bandGeo, bandMat);
      band.position.set(0, 2.6, 0);

      payloadGroup.add(cL, cR, crate, band);
      this.disposableGeos.push(postGeo, beamGeo, winchGeo, cableGeo, crateGeo, bandGeo);
      this.disposableMats.push(steelMat, cableMat, crateMat, bandMat);
    }
    grp.add(payloadGroup);

    // Switch post at triggerPos + wire connecting to trap
    const swGeo = new THREE.BoxGeometry(0.48, 1.05, 0.48);
    const switchMat = new THREE.MeshStandardMaterial({ color: colHex, emissive: colHex, emissiveIntensity: 1.2 });
    const sw = new THREE.Mesh(swGeo, switchMat);
    sw.position.set(sx, 0.525, sz);
    const wireGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(sx, 0.04, sz),
      new THREE.Vector3(tx, 0.04, tz),
    ]);
    const wireMat = new THREE.LineBasicMaterial({ color: colHex, transparent: true, opacity: 0.55 });
    grp.add(sw, new THREE.Line(wireGeo, wireMat));

    this.stageGroup.add(grp);
    this.trapRigs.set(tr.id, { payloadGroup, ringMat, switchMat });
    this.disposableGeos.push(ringGeo, swGeo, wireGeo);
    this.disposableMats.push(ringMat, switchMat, wireMat);
  }

  private buildCoverZoneMesh(cz: CoverZone) {
    const cx = to3DX(cz.pos.x);
    const czPos = to3DZ(cz.pos.y);
    const r = cz.radius / PX_PER_METER;
    const grp = new THREE.Group();
    grp.position.set(cx, 0, czPos);

    // Ground stealth ring indicator
    const ringGeo = new THREE.RingGeometry(r - 0.08, r, 32);
    const ringHex =
      cz.kind === 'bush'
        ? 0x10b981
        : cz.kind === 'crate'
          ? 0xf59e0b
          : 0x38bdf8;
    const ringMat = new THREE.MeshBasicMaterial({
      color: ringHex,
      transparent: true,
      opacity: 0.44,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.025;
    grp.add(ring);
    this.disposableGeos.push(ringGeo);
    this.disposableMats.push(ringMat);

    if (cz.kind === 'bush') {
      const bushMat = new THREE.MeshStandardMaterial({ color: 0x07241c, roughness: 0.92, metalness: 0.02 });
      const highlightBushMat = new THREE.MeshStandardMaterial({ color: 0x0b3327, roughness: 0.88, metalness: 0.03 });
      const potGeo = new THREE.CylinderGeometry(r * 0.92, r * 0.96, 0.18, 18);
      const potMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.75, metalness: 0.25 });
      const pot = new THREE.Mesh(potGeo, potMat);
      pot.position.y = 0.09;
      grp.add(pot);

      const puffGeo = new THREE.DodecahedronGeometry(0.48, 0);
      const offsets: Array<[number, number, number, number, number]> = [
        [0, 0.56, 0, 1.15, 0.2],
        [-0.78, 0.42, 0.42, 0.88, 1.1],
        [0.74, 0.44, -0.35, 0.94, 2.3],
        [-0.45, 0.38, -0.7, 0.85, 0.7],
        [0.55, 0.36, 0.65, 0.82, 1.7],
        [0.12, 0.88, 0.12, 0.74, 2.9],
        [-0.25, 0.68, -0.22, 0.68, 0.4],
      ];
      offsets.forEach(([ox, oy, oz, sc, rot], idx) => {
        const puff = new THREE.Mesh(puffGeo, idx % 2 === 0 ? bushMat : highlightBushMat);
        puff.position.set(ox * (r * 0.52), oy, oz * (r * 0.52));
        puff.rotation.set(rot * 0.4, rot, rot * 0.25);
        puff.scale.set(sc * (r * 0.48), sc * (r * 0.4), sc * (r * 0.48));
        puff.castShadow = !this.isSoftwareGl;
        grp.add(puff);
      });
      this.disposableGeos.push(potGeo, puffGeo);
      this.disposableMats.push(bushMat, highlightBushMat, potMat);
    } else if (cz.kind === 'server') {
      // Indoor dark metallic dual server rack bay with cyan LED strips
      const padGeo = new THREE.CylinderGeometry(r * 0.88, r * 0.94, 0.08, 24);
      const padMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.5, metalness: 0.45 });
      const pad = new THREE.Mesh(padGeo, padMat);
      pad.position.y = 0.04;
      grp.add(pad);

      const rackGeo = new THREE.BoxGeometry(0.95, 2.05, 0.72);
      const rackMat = new THREE.MeshStandardMaterial({ color: 0x162033, roughness: 0.35, metalness: 0.72 });
      const ledGeo = new THREE.BoxGeometry(0.76, 0.06, 0.04);
      const ledMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0ea5e9,
        emissiveIntensity: 1.5,
        roughness: 0.2,
      });

      const rackPositions: Array<[number, number, number]> = [
        [-0.68, 0, 0.14],
        [0.68, 0, -0.14],
      ];
      for (const [rx, ry, rot] of rackPositions) {
        const bay = new THREE.Group();
        bay.position.set(rx, ry, 0);
        bay.rotation.y = rot;
        const rack = new THREE.Mesh(rackGeo, rackMat);
        rack.position.y = 1.06;
        rack.castShadow = !this.isSoftwareGl;
        bay.add(rack);
        for (let lv = 0; lv < 4; lv++) {
          const ledFront = new THREE.Mesh(ledGeo, ledMat);
          ledFront.position.set(0, 0.55 + lv * 0.42, 0.37);
          const ledBack = new THREE.Mesh(ledGeo, ledMat);
          ledBack.position.set(0, 0.55 + lv * 0.42, -0.37);
          bay.add(ledFront, ledBack);
        }
        grp.add(bay);
      }
      this.disposableGeos.push(padGeo, rackGeo, ledGeo);
      this.disposableMats.push(padMat, rackMat, ledMat);
    } else if (cz.kind === 'crate') {
      // Indoor stacked tactical equipment crates with amber hazard bands
      const padGeo = new THREE.CylinderGeometry(r * 0.88, r * 0.94, 0.08, 20);
      const padMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7, metalness: 0.25 });
      const pad = new THREE.Mesh(padGeo, padMat);
      pad.position.y = 0.04;
      grp.add(pad);

      const bigCrateGeo = new THREE.BoxGeometry(1.2, 0.94, 1.0);
      const smCrateGeo = new THREE.BoxGeometry(0.88, 0.76, 0.84);
      const crateMat = new THREE.MeshStandardMaterial({ color: 0x293548, roughness: 0.52, metalness: 0.38 });
      const stripeGeo = new THREE.BoxGeometry(1.23, 0.14, 1.03);
      const stripeMat = new THREE.MeshStandardMaterial({
        map: this.hazardTex,
        roughness: 0.45,
        metalness: 0.25,
      });

      const c1 = new THREE.Mesh(bigCrateGeo, crateMat);
      c1.position.set(-0.54, 0.5, 0.28);
      c1.rotation.y = 0.22;
      c1.castShadow = !this.isSoftwareGl;
      const s1 = new THREE.Mesh(stripeGeo, stripeMat);
      s1.position.copy(c1.position);
      s1.position.y = 0.78;
      s1.rotation.y = c1.rotation.y;

      const c2 = new THREE.Mesh(bigCrateGeo, crateMat);
      c2.position.set(0.6, 0.5, -0.26);
      c2.rotation.y = -0.35;
      c2.castShadow = !this.isSoftwareGl;

      const c3 = new THREE.Mesh(smCrateGeo, crateMat);
      c3.position.set(-0.32, 1.32, 0.18);
      c3.rotation.y = -0.18;
      c3.castShadow = !this.isSoftwareGl;

      grp.add(c1, s1, c2, c3);
      this.disposableGeos.push(padGeo, bigCrateGeo, smCrateGeo, stripeGeo);
      this.disposableMats.push(padMat, crateMat, stripeMat);
    } else {
      // Shadow pergola / stealth alcove structure
      const postGeo = new THREE.CylinderGeometry(0.08, 0.09, 2.3, 8);
      const postMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.5 });
      const shadowDiskGeo = new THREE.CircleGeometry(r * 0.95, 24);
      const shadowDiskMat = new THREE.MeshBasicMaterial({
        color: 0x020617,
        transparent: true,
        opacity: 0.68,
        depthWrite: false,
      });
      const shadowDisk = new THREE.Mesh(shadowDiskGeo, shadowDiskMat);
      shadowDisk.rotation.x = -Math.PI / 2;
      shadowDisk.position.y = 0.02;
      grp.add(shadowDisk);

      const beamGeo = new THREE.BoxGeometry(r * 1.65, 0.1, 0.14);
      for (let i = -1; i <= 1; i++) {
        const beam = new THREE.Mesh(beamGeo, postMat);
        beam.position.set(0, 2.28, i * r * 0.55);
        grp.add(beam);
      }
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const post = new THREE.Mesh(postGeo, postMat);
          post.position.set(sx * r * 0.72, 1.15, sz * r * 0.62);
          grp.add(post);
        }
      }
      this.disposableGeos.push(postGeo, shadowDiskGeo, beamGeo);
      this.disposableMats.push(postMat, shadowDiskMat);
    }

    this.stageGroup.add(grp);
  }

  private buildObjectiveMonolith(pos: Vec2) {
    const cx = to3DX(pos.x);
    const cz = to3DZ(pos.y);
    const grp = new THREE.Group();
    grp.position.set(cx, 0, cz);

    const baseGeo = new THREE.CylinderGeometry(1.15, 1.28, 0.2, 24);
    const rackGeo = new THREE.BoxGeometry(0.85, 1.65, 0.85);
    const coreGeo = new THREE.OctahedronGeometry(0.42, 0);
    const ringGeo = new THREE.RingGeometry(1.55, 1.75, 36);

    const baseMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.5 });
    const rackMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.38, metalness: 0.65 });
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.5,
      roughness: 0.18,
      metalness: 0.3,
    });
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.72, side: THREE.DoubleSide });

    const base = new THREE.Mesh(baseGeo, baseMat);
    base.position.y = 0.1;
    const rack = new THREE.Mesh(rackGeo, rackMat);
    rack.position.y = 0.92;
    rack.castShadow = !this.isSoftwareGl;

    this.objCoreMesh = new THREE.Mesh(coreGeo, coreMat);
    this.objCoreMesh.position.y = 2.35;

    this.objRingMesh = new THREE.Mesh(ringGeo, ringMat);
    this.objRingMesh.rotation.x = -Math.PI / 2;
    this.objRingMesh.position.y = 0.03;

    const pLight = new THREE.PointLight(0xf59e0b, 3.2, 8);
    pLight.position.set(0, 2.5, 0);

    grp.add(base, rack, this.objCoreMesh, this.objRingMesh, pLight);
    this.stageGroup.add(grp);
    this.disposableGeos.push(baseGeo, rackGeo, coreGeo, ringGeo);
    this.disposableMats.push(baseMat, rackMat, coreMat, ringMat);
  }

  private buildExtractionPad(pos: Vec2) {
    const cx = to3DX(pos.x);
    const cz = to3DZ(pos.y);
    const grp = new THREE.Group();
    grp.position.set(cx, 0, cz);

    const padGeo = new THREE.CylinderGeometry(1.85, 1.95, 0.08, 32);
    const padMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.65, metalness: 0.3 });
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.position.y = 0.04;

    const ringGeo = new THREE.RingGeometry(1.75, 1.98, 36);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x475569, transparent: true, opacity: 0.65, side: THREE.DoubleSide });
    this.extRingMesh = new THREE.Mesh(ringGeo, ringMat);
    this.extRingMesh.rotation.x = -Math.PI / 2;
    this.extRingMesh.position.y = 0.095;

    const beaconGeo = new THREE.CylinderGeometry(0.18, 0.45, 3.6, 16, 1, true);
    const beaconMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.extBeaconMesh = new THREE.Mesh(beaconGeo, beaconMat);
    this.extBeaconMesh.position.y = 1.8;

    grp.add(pad, this.extRingMesh, this.extBeaconMesh);
    this.stageGroup.add(grp);
    this.disposableGeos.push(padGeo, ringGeo, beaconGeo);
    this.disposableMats.push(padMat, ringMat, beaconMat);
  }

  private createAgentRig(id: AgentId): CharacterRig {
    const meta = AGENTS_META[id];
    const accentHex = new THREE.Color(meta.accentColor).getHex();
    const group = new THREE.Group();
    const bodyPivot = new THREE.Group();
    group.add(bodyPivot);

    // Soft radial contact shadow
    const shadowGeo = new THREE.PlaneGeometry(1.5, 1.5);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.8,
    });
    const shadow = new THREE.Mesh(shadowGeo, shadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.018;
    group.add(shadow);

    // Selection ring on floor
    const ringGeo = new THREE.RingGeometry(0.84, 1.08, 32);
    const ringMat = new THREE.MeshBasicMaterial({ color: accentHex, transparent: true, opacity: 0.92, side: THREE.DoubleSide });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.rotation.x = -Math.PI / 2;
    ringMesh.position.y = 0.036;
    group.add(ringMesh);

    const crouchRingGeo = new THREE.RingGeometry(0.54, 0.7, 24);
    const crouchRingMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.78, side: THREE.DoubleSide });
    const crouchRingMesh = new THREE.Mesh(crouchRingGeo, crouchRingMat);
    crouchRingMesh.rotation.x = -Math.PI / 2;
    crouchRingMesh.position.y = 0.04;
    group.add(crouchRingMesh);

    const coatMat = new THREE.MeshStandardMaterial({ color: 0x111927, roughness: 0.56, metalness: 0.22 });
    const vestMat = new THREE.MeshStandardMaterial({ color: 0x263347, roughness: 0.36, metalness: 0.45 });
    const bootMat = new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.45, metalness: 0.3 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x0b0f17, roughness: 0.78, metalness: 0.08 });
    const accentMat = new THREE.MeshStandardMaterial({
      color: accentHex,
      emissive: accentHex,
      emissiveIntensity: 1.35,
      roughness: 0.2,
      metalness: 0.5,
    });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xd1b397, roughness: 0.65, metalness: 0.05 });

    // Tapered legs with combat boots
    const legGeo = new THREE.CylinderGeometry(0.11, 0.09, 0.62, 10);
    const leftLeg = new THREE.Mesh(legGeo, coatMat);
    leftLeg.position.set(-0.16, 0.32, 0);
    const rightLeg = new THREE.Mesh(legGeo, coatMat);
    rightLeg.position.set(0.16, 0.32, 0);

    // Flared trench-coat skirt + tapered tactical torso + high upturned coat collar
    const coatHemGeo = new THREE.CylinderGeometry(0.32, 0.42, 0.5, 12, 1, false);
    const coatHem = new THREE.Mesh(coatHemGeo, coatMat);
    coatHem.position.set(0, 0.66, -0.03);
    coatHem.castShadow = !this.isSoftwareGl;

    const torsoGeo = new THREE.CylinderGeometry(0.31, 0.26, 0.68, 12);
    const torso = new THREE.Mesh(torsoGeo, vestMat);
    torso.position.set(0, 1.04, 0);
    torso.scale.set(1.08, 1, 0.72);
    torso.castShadow = !this.isSoftwareGl;

    const collarGeo = new THREE.CylinderGeometry(0.27, 0.3, 0.18, 12, 1, true, Math.PI * 0.22, Math.PI * 1.56);
    const collarMat = new THREE.MeshStandardMaterial({ color: 0x1a2436, roughness: 0.5, side: THREE.DoubleSide });
    const collar = new THREE.Mesh(collarGeo, collarMat);
    collar.position.set(0, 1.4, -0.01);

    // Tapered arms with shoulder pads
    const armGeo = new THREE.CapsuleGeometry(0.09, 0.42, 4, 8);
    const leftArm = new THREE.Mesh(armGeo, coatMat);
    leftArm.position.set(-0.4, 1.02, 0.04);
    leftArm.rotation.z = 0.08;
    const rightArm = new THREE.Mesh(armGeo, coatMat);
    rightArm.position.set(0.4, 1.02, 0.04);
    rightArm.rotation.z = -0.08;

    const headGeo = new THREE.SphereGeometry(0.21, 14, 12);
    const head = new THREE.Mesh(headGeo, skinMat);
    head.position.set(0, 1.58, 0.02);

    bodyPivot.add(leftLeg, rightLeg, coatHem, torso, collar, leftArm, rightArm, head);

    // Signature noir gear matching each agent's portrait!
    if (id === 'viper') {
      // Hooded assassin with cyan face mask & dual wrist blades
      const hoodGeo = new THREE.SphereGeometry(0.255, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.72);
      const hood = new THREE.Mesh(hoodGeo, coatMat);
      hood.position.set(0, 1.6, -0.01);
      const maskGeo = new THREE.CylinderGeometry(0.195, 0.17, 0.16, 12);
      const mask = new THREE.Mesh(maskGeo, bootMat);
      mask.position.set(0, 1.51, 0.06);
      const trimGeo = new THREE.BoxGeometry(0.28, 0.05, 0.12);
      const trim = new THREE.Mesh(trimGeo, accentMat);
      trim.position.set(0, 1.62, 0.18);
      const bladeGeo = new THREE.BoxGeometry(0.04, 0.07, 0.56);
      const bladeL = new THREE.Mesh(bladeGeo, accentMat);
      bladeL.position.set(-0.44, 0.76, 0.28);
      const bladeR = new THREE.Mesh(bladeGeo, accentMat);
      bladeR.position.set(0.44, 0.76, 0.28);
      bodyPivot.add(hood, mask, trim, bladeL, bladeR);
      this.disposableGeos.push(hoodGeo, maskGeo, trimGeo, bladeGeo);
    } else if (id === 'raven') {
      // Dark swept hair + tactical sunglasses + long suppressed sniper rifle
      const hairGeo = new THREE.SphereGeometry(0.23, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.58);
      const hair = new THREE.Mesh(hairGeo, hairMat);
      hair.position.set(0, 1.61, 0.0);
      const shadesGeo = new THREE.BoxGeometry(0.32, 0.08, 0.14);
      const shades = new THREE.Mesh(shadesGeo, bootMat);
      shades.position.set(0, 1.6, 0.16);
      const shadesRimGeo = new THREE.BoxGeometry(0.33, 0.025, 0.04);
      const shadesRim = new THREE.Mesh(shadesRimGeo, accentMat);
      shadesRim.position.set(0, 1.63, 0.22);
      const rifleGeo = new THREE.CylinderGeometry(0.036, 0.046, 1.25, 8);
      const rifle = new THREE.Mesh(rifleGeo, bootMat);
      rifle.rotation.x = Math.PI / 2;
      rifle.position.set(0.41, 0.98, 0.45);
      const suppGeo = new THREE.CylinderGeometry(0.052, 0.052, 0.3, 8);
      const supp = new THREE.Mesh(suppGeo, accentMat);
      supp.rotation.x = Math.PI / 2;
      supp.position.set(0.41, 0.98, 1.05);
      bodyPivot.add(hair, shades, shadesRim, rifle, supp);
      this.disposableGeos.push(hairGeo, shadesGeo, shadesRimGeo, rifleGeo, suppGeo);
    } else {
      // Fox: short dark hair + glowing amber earpiece mic + tactical tech-pack with antenna
      const hairGeo = new THREE.SphereGeometry(0.235, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.62);
      const hair = new THREE.Mesh(hairGeo, hairMat);
      hair.position.set(0, 1.61, -0.01);
      const micGeo = new THREE.BoxGeometry(0.06, 0.06, 0.2);
      const mic = new THREE.Mesh(micGeo, accentMat);
      mic.position.set(0.21, 1.56, 0.1);
      const packGeo = new THREE.BoxGeometry(0.38, 0.44, 0.2);
      const pack = new THREE.Mesh(packGeo, vestMat);
      pack.position.set(0, 1.08, -0.25);
      const coreGeo = new THREE.BoxGeometry(0.24, 0.24, 0.05);
      const core = new THREE.Mesh(coreGeo, accentMat);
      core.position.set(0, 1.08, -0.35);
      const antGeo = new THREE.CylinderGeometry(0.018, 0.024, 0.48, 6);
      const ant = new THREE.Mesh(antGeo, accentMat);
      ant.position.set(-0.12, 1.48, -0.28);
      bodyPivot.add(hair, mic, pack, core, ant);
      this.disposableGeos.push(hairGeo, micGeo, packGeo, coreGeo, antGeo);
    }

    this.disposableGeos.push(shadowGeo, ringGeo, crouchRingGeo, legGeo, coatHemGeo, torsoGeo, collarGeo, armGeo, headGeo);
    this.disposableMats.push(shadowMat, ringMat, crouchRingMat, coatMat, vestMat, bootMat, hairMat, collarMat, accentMat, skinMat);

    return {
      group,
      bodyPivot,
      leftLeg,
      rightLeg,
      leftArm,
      rightArm,
      ringMesh,
      crouchRingMesh,
      walkPhase: 0,
      lastX: 0,
      lastZ: 0,
    };
  }

  private createEnemyRig(enemy: Enemy): CharacterRig {
    const group = new THREE.Group();
    const bodyPivot = new THREE.Group();
    group.add(bodyPivot);

    const shadowGeo = new THREE.PlaneGeometry(enemy.archetype === 'heavy' ? 1.9 : 1.45, enemy.archetype === 'heavy' ? 1.9 : 1.45);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.78,
    });
    const shadow = new THREE.Mesh(shadowGeo, shadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.018;
    group.add(shadow);

    const statusLightMat = new THREE.MeshStandardMaterial({
      color: enemy.archetype === 'heavy' ? 0xe11d48 : 0xf59e0b,
      emissive: enemy.archetype === 'heavy' ? 0xe11d48 : 0xf59e0b,
      emissiveIntensity: 1.35,
      roughness: 0.2,
    });

    const legGeo = new THREE.CylinderGeometry(0.11, 0.09, 0.56, 8);
    const dummyMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.75 });
    const leftLeg = new THREE.Mesh(legGeo, dummyMat);
    const rightLeg = new THREE.Mesh(legGeo, dummyMat);
    const armGeo = new THREE.CapsuleGeometry(0.09, 0.4, 4, 8);
    const leftArm = new THREE.Mesh(armGeo, dummyMat);
    const rightArm = new THREE.Mesh(armGeo, dummyMat);

    if (enemy.archetype === 'camera') {
      const pylonGeo = new THREE.CylinderGeometry(0.14, 0.22, 2.55, 10);
      const pylonMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.42, metalness: 0.6 });
      const pylon = new THREE.Mesh(pylonGeo, pylonMat);
      pylon.position.y = 1.275;
      pylon.castShadow = !this.isSoftwareGl;

      const armBracketGeo = new THREE.BoxGeometry(0.22, 0.16, 0.48);
      const armBracket = new THREE.Mesh(armBracketGeo, pylonMat);
      armBracket.position.set(0, 2.54, 0.12);

      const headGeo = new THREE.BoxGeometry(0.42, 0.3, 0.66);
      const head = new THREE.Mesh(headGeo, pylonMat);
      head.position.set(0, 2.54, 0.24);

      const lensGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.14, 12);
      const lens = new THREE.Mesh(lensGeo, statusLightMat);
      lens.rotation.x = Math.PI / 2;
      lens.position.set(0, 2.52, 0.56);

      bodyPivot.add(pylon, armBracket, head, lens);
      this.disposableGeos.push(shadowGeo, legGeo, armGeo, pylonGeo, armBracketGeo, headGeo, lensGeo);
      this.disposableMats.push(shadowMat, statusLightMat, dummyMat, pylonMat);

      return { group, bodyPivot, leftLeg, rightLeg, leftArm, rightArm, statusLightMat, walkPhase: 0, lastX: 0, lastZ: 0 };
    }

    const isHeavy = enemy.archetype === 'heavy';
    const scale = isHeavy ? 1.22 : 1.0;
    const coatMat = new THREE.MeshStandardMaterial({
      color: isHeavy ? 0x3b1824 : 0x1a2333,
      roughness: isHeavy ? 0.36 : 0.62,
      metalness: isHeavy ? 0.52 : 0.24,
    });
    const clothMat = new THREE.MeshStandardMaterial({ color: 0x0b111e, roughness: 0.78, metalness: 0.12 });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xc2a288, roughness: 0.7, metalness: 0.04 });

    leftLeg.material = clothMat;
    rightLeg.material = clothMat;
    leftLeg.position.set(-0.17 * scale, 0.3 * scale, 0);
    rightLeg.position.set(0.17 * scale, 0.3 * scale, 0);
    leftLeg.scale.setScalar(scale);
    rightLeg.scale.setScalar(scale);

    // Flared security trench coat + tapered armored chest
    const coatHemGeo = new THREE.CylinderGeometry(0.32 * scale, 0.43 * scale, 0.52 * scale, 12);
    const coatHem = new THREE.Mesh(coatHemGeo, coatMat);
    coatHem.position.set(0, 0.66 * scale, -0.02 * scale);

    const torsoGeo = new THREE.CylinderGeometry(0.33 * scale, 0.28 * scale, 0.72 * scale, 12);
    const torso = new THREE.Mesh(torsoGeo, coatMat);
    torso.position.set(0, 1.04 * scale, 0);
    torso.scale.set(1.1, 1, 0.75);
    torso.castShadow = !this.isSoftwareGl;

    leftArm.material = coatMat;
    rightArm.material = coatMat;
    leftArm.position.set(-0.42 * scale, 1.0 * scale, 0.05 * scale);
    rightArm.position.set(0.42 * scale, 1.0 * scale, 0.05 * scale);
    leftArm.scale.setScalar(scale);
    rightArm.scale.setScalar(scale);

    const headGeo = new THREE.SphereGeometry(0.22 * scale, 14, 12);
    const head = new THREE.Mesh(headGeo, skinMat);
    head.position.set(0, 1.56 * scale, 0.02 * scale);

    // Security Officer Peaked Cap with visor brim (matching guard officer portrait!)
    const capCrownGeo = new THREE.CylinderGeometry(0.25 * scale, 0.22 * scale, 0.14 * scale, 12);
    const capCrown = new THREE.Mesh(capCrownGeo, clothMat);
    capCrown.position.set(0, 1.72 * scale, 0.01 * scale);
    const capBrimGeo = new THREE.BoxGeometry(0.36 * scale, 0.04 * scale, 0.22 * scale);
    const capBrim = new THREE.Mesh(capBrimGeo, clothMat);
    capBrim.position.set(0, 1.65 * scale, 0.16 * scale);
    const capBadgeGeo = new THREE.BoxGeometry(0.1, 0.08, 0.04);
    const capBadge = new THREE.Mesh(capBadgeGeo, statusLightMat);
    capBadge.position.set(0, 1.72 * scale, 0.23 * scale);

    // Flashlight held in left hand + carbine rifle in right hand
    const torchGeo = new THREE.CylinderGeometry(0.055 * scale, 0.04 * scale, 0.28 * scale, 8);
    const torch = new THREE.Mesh(torchGeo, clothMat);
    torch.rotation.x = Math.PI / 2;
    torch.position.set(-0.42 * scale, 0.94 * scale, 0.26 * scale);
    const torchLensGeo = new THREE.CylinderGeometry(0.05 * scale, 0.05 * scale, 0.04, 8);
    const torchLens = new THREE.Mesh(torchLensGeo, statusLightMat);
    torchLens.rotation.x = Math.PI / 2;
    torchLens.position.set(-0.42 * scale, 0.94 * scale, 0.4 * scale);

    const gunGeo = new THREE.BoxGeometry(0.09 * scale, 0.13 * scale, 0.86 * scale);
    const gun = new THREE.Mesh(gunGeo, clothMat);
    gun.position.set(0.42 * scale, 0.96 * scale, 0.34 * scale);

    bodyPivot.add(
      leftLeg,
      rightLeg,
      coatHem,
      torso,
      leftArm,
      rightArm,
      head,
      capCrown,
      capBrim,
      capBadge,
      torch,
      torchLens,
      gun
    );

    if (isHeavy) {
      const pauldronGeo = new THREE.BoxGeometry(0.34, 0.26, 0.48);
      const pL = new THREE.Mesh(pauldronGeo, coatMat);
      pL.position.set(-0.56, 1.42, 0);
      const pR = new THREE.Mesh(pauldronGeo, coatMat);
      pR.position.set(0.56, 1.42, 0);
      const chestStripeGeo = new THREE.BoxGeometry(0.62, 0.14, 0.48);
      const chestStripe = new THREE.Mesh(chestStripeGeo, statusLightMat);
      chestStripe.position.set(0, 1.18, 0.04);
      bodyPivot.add(pL, pR, chestStripe);
      this.disposableGeos.push(pauldronGeo, chestStripeGeo);
    }

    this.disposableGeos.push(
      shadowGeo,
      legGeo,
      armGeo,
      coatHemGeo,
      torsoGeo,
      headGeo,
      capCrownGeo,
      capBrimGeo,
      capBadgeGeo,
      torchGeo,
      torchLensGeo,
      gunGeo
    );
    this.disposableMats.push(shadowMat, statusLightMat, dummyMat, coatMat, clothMat, skinMat);

    return {
      group,
      bodyPivot,
      leftLeg,
      rightLeg,
      leftArm,
      rightArm,
      statusLightMat,
      walkPhase: 0,
      lastX: 0,
      lastZ: 0,
    };
  }

  private createConeRig(enemy: Enemy): ConeRig {
    const maxVerts = 128;
    const outerGeo = new THREE.BufferGeometry();
    outerGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(maxVerts * 3), 3));
    const outerMat = new THREE.MeshBasicMaterial({
      color: enemy.archetype === 'heavy' ? 0xfb7185 : 0xfbbf24,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const outerMesh = new THREE.Mesh(outerGeo, outerMat);
    outerMesh.frustumCulled = false;

    const innerGeo = new THREE.BufferGeometry();
    innerGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(maxVerts * 3), 3));
    const innerMat = new THREE.MeshBasicMaterial({
      color: enemy.archetype === 'heavy' ? 0xe11d48 : 0xf59e0b,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const innerMesh = new THREE.Mesh(innerGeo, innerMat);
    innerMesh.frustumCulled = false;

    this.disposableGeos.push(outerGeo, innerGeo);
    this.disposableMats.push(outerMat, innerMat);

    return { outerGeo, outerMat, outerMesh, innerGeo, innerMat, innerMesh };
  }

  private updateFanGeometry(geo: THREE.BufferGeometry, pts: Vec2[], yHeight: number) {
    if (pts.length < 3) {
      geo.setDrawRange(0, 0);
      return;
    }
    const attr = geo.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const ox = to3DX(pts[0].x);
    const oz = to3DZ(pts[0].y);

    let vi = 0;
    const maxTris = Math.floor(arr.length / 9);
    const triCount = Math.min(maxTris, pts.length - 2);
    for (let i = 1; i <= triCount; i++) {
      const p1 = pts[i];
      const p2 = pts[i + 1];
      arr[vi++] = ox;
      arr[vi++] = yHeight;
      arr[vi++] = oz;

      arr[vi++] = to3DX(p1.x);
      arr[vi++] = yHeight;
      arr[vi++] = to3DZ(p1.y);

      arr[vi++] = to3DX(p2.x);
      arr[vi++] = yHeight;
      arr[vi++] = to3DZ(p2.y);
    }
    attr.needsUpdate = true;
    geo.setDrawRange(0, triCount * 3);
  }

  private updateCameraTransform(dt: number) {
    const k = 1 - Math.exp(-10 * Math.min(dt, 0.1));
    this.camCenterCurrent.lerp(this.camCenterTarget, k);
    this.camDistanceCurrent += (this.camDistanceTarget - this.camDistanceCurrent) * k;
    this.camYawCurrent += (this.camYawTarget - this.camYawCurrent) * k;

    const pitch = THREE.MathUtils.degToRad(49);
    const horiz = Math.cos(pitch) * this.camDistanceCurrent;
    const vert = Math.sin(pitch) * this.camDistanceCurrent;

    this.camera.position.set(
      this.camCenterCurrent.x + Math.sin(this.camYawCurrent) * horiz,
      vert,
      this.camCenterCurrent.z + Math.cos(this.camYawCurrent) * horiz
    );
    this.camera.lookAt(this.camCenterCurrent);
  }

  public render(state: GameWorldState, particles: Particle[], hover: HoverState3D, rawDt: number) {
    this.lastRenderArgs = { state, particles, hover };
    if (this.builtStageIdx !== state.stageIndex || this.agentRigs.size === 0) {
      this.buildStageGeometry(state);
    }

    const dt = Math.min(rawDt, 0.05);
    this.updateCameraTransform(dt);

    // Camera trauma shake
    if (state.shakeTrauma > 0.005) {
      const mag = state.shakeTrauma * state.shakeTrauma * 0.48;
      this.camera.position.x += (Math.random() * 2 - 1) * mag;
      this.camera.position.y += (Math.random() * 2 - 1) * mag * 0.6;
    }

    // Sync Mode cool tint on ambient light
    if (state.syncMode) {
      this.syncAmbientFill.color.setHex(0x38bdf8);
      this.syncAmbientFill.intensity = 1.25;
      this.keyLight.intensity = 1.45;
    } else {
      this.syncAmbientFill.color.setHex(0x6c8ec0);
      this.syncAmbientFill.intensity = 0.9;
      this.keyLight.intensity = 2.25;
    }

    // Animate Objective Monolith, Extraction Beacon & Perimeter Searchlights
    for (const sp of this.searchlightPivots) {
      sp.pivot.rotation.y = sp.baseYaw + Math.sin(state.elapsedSec * sp.speed + sp.phase) * sp.range;
    }
    this.objCoreMesh.rotation.y += dt * 1.4;
    this.objCoreMesh.position.y = 2.32 + Math.sin(state.elapsedSec * 2.4) * 0.1;
    const objMat = this.objCoreMesh.material as THREE.MeshStandardMaterial;
    const objRingMat = this.objRingMesh.material as THREE.MeshBasicMaterial;
    if (state.objectiveDone) {
      objMat.color.setHex(0x10b981);
      objMat.emissive.setHex(0x10b981);
      objRingMat.color.setHex(0x10b981);
    } else {
      objMat.color.setHex(0xf59e0b);
      objMat.emissive.setHex(0xf59e0b);
      objRingMat.color.setHex(0xf59e0b);
    }
    const extRingMat = this.extRingMesh.material as THREE.MeshBasicMaterial;
    const extBeaconMat = this.extBeaconMesh.material as THREE.MeshBasicMaterial;
    extRingMat.color.setHex(state.objectiveDone ? 0x38bdf8 : 0x475569);
    extBeaconMat.opacity = state.objectiveDone ? 0.18 + Math.sin(state.elapsedSec * 4) * 0.06 : 0;

    // Update Agents
    for (const agent of state.agents) {
      const rig = this.agentRigs.get(agent.id);
      if (!rig) continue;

      const x3 = to3DX(agent.pos.x);
      const z3 = to3DZ(agent.pos.y);
      const moveDist = Math.hypot(x3 - rig.lastX, z3 - rig.lastZ);
      rig.lastX = x3;
      rig.lastZ = z3;

      rig.group.position.set(x3, 0, z3);
      // In Three.js: +Z is down (2D +Y), +X is right (2D +X). facing=0 -> +X -> rotation.y = Math.PI/2
      rig.bodyPivot.rotation.y = Math.PI / 2 - agent.facing;

      // Crouch posture drop & lean
      const targetY = agent.crouched ? -0.32 : 0;
      const targetLean = agent.crouched ? 0.34 : 0;
      rig.bodyPivot.position.y += (targetY - rig.bodyPivot.position.y) * 0.25;
      rig.bodyPivot.rotation.x += (targetLean - rig.bodyPivot.rotation.x) * 0.25;

      // Stride animation
      if (moveDist > 0.005) {
        rig.walkPhase += moveDist * 6.5;
        const swing = Math.sin(rig.walkPhase) * 0.48;
        rig.leftLeg.rotation.x = swing;
        rig.rightLeg.rotation.x = -swing;
        rig.leftArm.rotation.x = -swing * 0.6;
        rig.rightArm.rotation.x = swing * 0.6;
      } else {
        rig.leftLeg.rotation.x *= 0.8;
        rig.rightLeg.rotation.x *= 0.8;
        rig.leftArm.rotation.x *= 0.8;
        rig.rightArm.rotation.x *= 0.8;
      }

      if (rig.ringMesh) {
        const isSel = agent.id === state.selectedAgentId;
        rig.ringMesh.visible = true;
        const rMat = rig.ringMesh.material as THREE.MeshBasicMaterial;
        rMat.color.setHex(isSel ? (state.syncMode ? 0x38bdf8 : 0xf8fafc) : new THREE.Color(AGENTS_META[agent.id].accentColor).getHex());
        rMat.opacity = isSel ? 0.95 : 0.45;
        rig.ringMesh.scale.setScalar(isSel ? 1.05 : 0.78);
      }
      if (rig.crouchRingMesh) {
        rig.crouchRingMesh.visible = agent.crouched;
        (rig.crouchRingMesh.material as THREE.MeshBasicMaterial).color.setHex(
          agent.inCover ? 0x10b981 : 0x38bdf8
        );
      }
    }

    // Update Enemies & Dual-Tier Raycasted Cones
    for (const enemy of state.enemies) {
      const rig = this.enemyRigs.get(enemy.id);
      const cone = this.coneRigs.get(enemy.id);
      if (!rig || !cone) continue;

      const x3 = to3DX(enemy.pos.x);
      const z3 = to3DZ(enemy.pos.y);
      const moveDist = Math.hypot(x3 - rig.lastX, z3 - rig.lastZ);
      rig.lastX = x3;
      rig.lastZ = z3;

      rig.group.position.set(x3, 0, z3);
      rig.bodyPivot.rotation.y = Math.PI / 2 - enemy.facing;

      if (enemy.state === 'DOWNED') {
        rig.bodyPivot.rotation.x = THREE.MathUtils.lerp(rig.bodyPivot.rotation.x, Math.PI / 2, 0.35);
        rig.bodyPivot.position.y = THREE.MathUtils.lerp(rig.bodyPivot.position.y, 0.25, 0.35);
        rig.group.visible = true;
        if (rig.statusLightMat) {
          rig.statusLightMat.emissiveIntensity = 0.08;
        }
        cone.outerMesh.visible = false;
        cone.innerMesh.visible = false;
        continue;
      }

      rig.bodyPivot.rotation.x = 0;
      rig.bodyPivot.position.y = 0;

      if (moveDist > 0.005 && enemy.archetype !== 'camera') {
        rig.walkPhase += moveDist * 6.0;
        const swing = Math.sin(rig.walkPhase) * 0.42;
        rig.leftLeg.rotation.x = swing;
        rig.rightLeg.rotation.x = -swing;
      } else {
        rig.leftLeg.rotation.x *= 0.8;
        rig.rightLeg.rotation.x *= 0.8;
      }

      if (enemy.state === 'DISABLED') {
        if (rig.statusLightMat) {
          rig.statusLightMat.color.setHex(0x38bdf8);
          rig.statusLightMat.emissive.setHex(0x38bdf8);
          rig.statusLightMat.emissiveIntensity = 0.7;
        }
        cone.outerMesh.visible = false;
        cone.innerMesh.visible = false;
        continue;
      }

      if (rig.statusLightMat) {
        const lightHex =
          enemy.state === 'ALERT'
            ? 0xef4444
            : enemy.state === 'SUSPICIOUS'
              ? 0xf97316
              : enemy.archetype === 'heavy'
                ? 0xe11d48
                : 0xf59e0b;
        rig.statusLightMat.color.setHex(lightHex);
        rig.statusLightMat.emissive.setHex(lightHex);
        rig.statusLightMat.emissiveIntensity = enemy.state === 'ALERT' ? 2.2 : 1.2;
      }

      // Compute outer & inner cones
      const outerPts = computeVisionPolygon(
        enemy.pos,
        enemy.facing,
        enemy.fovRad,
        enemy.visionRange,
        state.walls,
        state.smokes,
        28
      );
      const innerPts = computeVisionPolygon(
        enemy.pos,
        enemy.facing,
        enemy.fovRad,
        enemy.visionRange * enemy.nearRatio,
        state.walls,
        state.smokes,
        24
      );

      cone.outerMesh.visible = true;
      cone.innerMesh.visible = true;
      this.updateFanGeometry(cone.outerGeo, outerPts, 0.035);
      this.updateFanGeometry(cone.innerGeo, innerPts, 0.05);

      if (enemy.state === 'ALERT') {
        cone.outerMat.color.setHex(0xef4444);
        cone.outerMat.opacity = 0.24 + enemy.alertTimer * 0.16;
        cone.innerMat.color.setHex(0xdc2626);
        cone.innerMat.opacity = 0.45 + enemy.alertTimer * 0.15;
      } else if (enemy.state === 'SUSPICIOUS') {
        cone.outerMat.color.setHex(0xf97316);
        cone.outerMat.opacity = 0.2;
        cone.innerMat.color.setHex(0xea580c);
        cone.innerMat.opacity = 0.38;
      } else {
        cone.outerMat.color.setHex(enemy.archetype === 'heavy' ? 0xfb7185 : 0xfbbf24);
        cone.outerMat.opacity = 0.14;
        cone.innerMat.color.setHex(enemy.archetype === 'heavy' ? 0xe11d48 : 0xf59e0b);
        cone.innerMat.opacity = 0.32;
      }
    }

    // Update FuseBoxes, LaserGates, EnvTraps, and Keycards
    for (const fb of state.fuseBoxes) {
      const rig = this.fuseRigs.get(fb.id);
      if (!rig) continue;
      const hex = fb.hacked ? 0x10b981 : 0xf59e0b;
      rig.beaconMat.color.setHex(hex);
      rig.beaconMat.emissive.setHex(hex);
      rig.cableMat.color.setHex(hex);
      rig.cableMat.opacity = fb.hacked ? 0.3 : 0.7;
    }
    for (const lg of state.laserGates) {
      const rig = this.laserRigs.get(lg.id);
      if (!rig) continue;
      rig.beamsGroup.visible = lg.active;
      const hex = lg.active ? 0xef4444 : 0x10b981;
      rig.emitterMat.color.setHex(hex);
      rig.emitterMat.emissive.setHex(hex);
      rig.emitterMat.emissiveIntensity = lg.active ? 1.8 : 0.45;
    }
    for (const tr of state.envTraps) {
      const rig = this.trapRigs.get(tr.id);
      if (!rig) continue;
      if (tr.triggered) {
        if (tr.kind === 'cargo') {
          rig.payloadGroup.position.y = THREE.MathUtils.lerp(rig.payloadGroup.position.y, -2.4, 0.25);
        }
        rig.ringMat.opacity = 0.08;
        rig.switchMat.emissiveIntensity = 0.1;
      } else {
        rig.payloadGroup.position.y = 0;
        rig.ringMat.opacity = 0.42 + Math.sin(state.elapsedSec * 3.5) * 0.1;
        rig.switchMat.emissiveIntensity = 1.25;
      }
    }
    for (const [eid, card] of this.keycardIcons) {
      const en = state.enemies.find((e) => e.id === eid);
      card.visible = Boolean(en && !en.keycardCollected && en.state !== 'DOWNED');
      card.rotation.y += dt * 2.4;
      card.position.y = 2.55 + Math.sin(state.elapsedSec * 3) * 0.1;
    }

    // Update FX: Smokes, Decoys, Noise Ripples
    this.syncDynamicFx(state);

    // Update Sync Mode & Hover Tactical Guides (Mutual-Watch Sightlines + Patrol Routes)
    this.syncTacticalGuides(state, hover);

    // Update Instanced Particles
    let pCount = 0;
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      if (!p.active) continue;
      const sc = Math.max(0.05, (p.life / p.maxLife) * (p.size / 3));
      this.dummyObj.position.set(to3DX(p.x), 0.75 + (1 - p.life / p.maxLife) * 0.65, to3DZ(p.y));
      this.dummyObj.scale.setScalar(sc);
      this.dummyObj.updateMatrix();
      this.particleInstanced.setMatrixAt(pCount, this.dummyObj.matrix);
      this.tmpColor.set(p.color);
      this.particleInstanced.setColorAt(pCount, this.tmpColor);
      pCount++;
    }
    this.particleInstanced.count = pCount;
    this.particleInstanced.instanceMatrix.needsUpdate = true;
    if (this.particleInstanced.instanceColor) this.particleInstanced.instanceColor.needsUpdate = true;

    // Update 3D Rain streaks (only outdoors)
    if (this.rainLines.visible) {
      const rainArr = this.rainPositions;
      for (let i = 0; i < rainArr.length; i += 6) {
        rainArr[i + 1] -= dt * 28;
        rainArr[i + 4] = rainArr[i + 1] - 1.3;
        if (rainArr[i + 1] < 0) {
          rainArr[i + 1] += 24;
          rainArr[i + 4] = rainArr[i + 1] - 1.3;
        }
      }
      (this.rainLines.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    }

    this.renderer.render(this.scene, this.camera);
    this.renderOverlayLabels(state, hover);
  }

  private syncDynamicFx(state: GameWorldState) {
    this.clearGroup(this.fxGroup);

    // Smoke clouds (layered translucent spheres)
    for (const s of state.smokes) {
      const grp = new THREE.Group();
      grp.position.set(to3DX(s.pos.x), 0, to3DZ(s.pos.y));
      const r = s.radius / PX_PER_METER;
      const fade = Math.min(1, s.remaining / 1.2);
      const puffGeo = new THREE.SphereGeometry(r * 0.52, 12, 10);
      const puffMat = new THREE.MeshStandardMaterial({
        color: 0x94a3b8,
        transparent: true,
        opacity: 0.44 * fade,
        roughness: 0.95,
        depthWrite: false,
      });
      for (let i = 0; i < 5; i++) {
        const ang = (i / 5) * Math.PI * 2 + state.elapsedSec * 0.25;
        const m = new THREE.Mesh(puffGeo, puffMat);
        m.position.set(Math.cos(ang) * r * 0.36, 0.75 + (i % 2) * 0.32, Math.sin(ang) * r * 0.36);
        grp.add(m);
      }
      this.fxGroup.add(grp);
    }

    // Decoy sound rings
    for (const d of state.decoys) {
      const progress = 1 - (d.remaining % 1.2) / 1.2;
      const ringR = 0.6 + progress * (d.radius / PX_PER_METER);
      const ringGeo = new THREE.RingGeometry(Math.max(0.1, ringR - 0.14), ringR, 32);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0.65 * (1 - progress),
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(to3DX(d.pos.x), 0.06, to3DZ(d.pos.y));
      this.fxGroup.add(ring);
    }

    // Footstep & combat noise ripples
    for (const nr of state.noiseRipples) {
      const ringR = Math.max(0.2, nr.radius / PX_PER_METER);
      const ringGeo = new THREE.RingGeometry(Math.max(0.08, ringR - 0.12), ringR, 28);
      const ringMat = new THREE.MeshBasicMaterial({
        color: nr.color,
        transparent: true,
        opacity: 0.6 * (nr.life / nr.maxLife),
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(to3DX(nr.pos.x), 0.055, to3DZ(nr.pos.y));
      this.fxGroup.add(ring);
    }
  }

  private syncTacticalGuides(state: GameWorldState, hover: HoverState3D) {
    this.clearGroup(this.syncGroup);

    // Move targets & Sync queued paths
    for (const agent of state.agents) {
      const meta = AGENTS_META[agent.id];
      const col = new THREE.Color(meta.accentColor).getHex();

      if (!state.syncMode && (agent.movePath.length > 0 || agent.moveTarget)) {
        const pts = agent.movePath.length > 0 ? agent.movePath : [agent.moveTarget!];
        let prev = agent.pos;
        for (const wp of pts) {
          this.addFloorLine(prev, wp, col, 0.58);
          prev = wp;
        }
        this.addFloorRing(prev, 0.28, 0.4, col, 0.72);
      }

      if (agent.queued) {
        let anchor = agent.pos;
        if (agent.queued.moveTo) {
          const previewPath = computePath(agent.pos, agent.queued.moveTo, state.walls, agent.radius + 2, WORLD_W, WORLD_H);
          for (const wp of previewPath) {
            this.addFloorLine(anchor, wp, col, 0.9);
            anchor = wp;
          }
          this.addFloorRing(anchor, 0.35, 0.48, col, 0.85);
        }
        if (agent.queued.ability) {
          const targetEnemy = agent.queued.targetEnemyId
            ? state.enemies.find((e) => e.id === agent.queued?.targetEnemyId) ?? null
            : null;
          const targetPos = targetEnemy ? targetEnemy.pos : agent.queued.targetPos ?? anchor;
          this.addFloorLine(anchor, targetPos, 0xf59e0b, 0.95);
          this.addFloorRing(targetPos, 0.72, 0.9, 0xf59e0b, 0.95);
        }
        if (agent.queued.targetTrapId) {
          const trap = state.envTraps.find((t) => t.id === agent.queued?.targetTrapId);
          if (trap && !trap.triggered) {
            this.addFloorLine(anchor, trap.triggerPos, 0xf59e0b, 0.95);
            this.addFloorLine(trap.triggerPos, trap.pos, 0xf59e0b, 0.95);
            this.addFloorRing(trap.pos, trap.radius / PX_PER_METER - 0.14, trap.radius / PX_PER_METER, 0xf59e0b, 0.9);
          }
        }
      }
    }

    // Mutual-Watch Sightline Locks & Patrol Route Breadcrumbs on Hovered / Pinned Enemy
    const inspectId = hover.hoveredEnemyId ?? state.pinnedEnemyId;
    if (inspectId) {
      const targetEnemy = state.enemies.find((e) => e.id === inspectId);
      if (targetEnemy && targetEnemy.state !== 'DOWNED') {
        if (targetEnemy.waypoints.length > 1) {
          for (let i = 0; i < targetEnemy.waypoints.length; i++) {
            const a = targetEnemy.waypoints[i];
            const b = targetEnemy.waypoints[(i + 1) % targetEnemy.waypoints.length];
            this.addFloorLine(a, b, 0x94a3b8, 0.65);
            this.addFloorRing(a, 0.15, 0.28, 0x94a3b8, 0.7);
          }
        }
        const watchers = getWatchersForPoint(state, targetEnemy.pos, targetEnemy.id);
        for (const w of watchers) {
          this.addFloorLine(w.pos, targetEnemy.pos, 0xef4444, 0.92);
          this.addFloorRing(w.pos, 0.7, 0.9, 0xef4444, 0.85);
        }
        this.addFloorRing(
          targetEnemy.pos,
          0.95,
          1.15,
          watchers.length > 0 ? 0xef4444 : 0x10b981,
          0.92
        );
      }
    }

    // Primed ability range ring & LOS preview
    const selected = state.agents.find((a) => a.id === state.selectedAgentId);
    if (!selected || !state.primedAbility) return;
    const origin = selected.queued?.moveTo ?? selected.pos;
    const range = getAbilityRange(selected.id, state.primedAbility);
    this.addFloorRing(origin, range / PX_PER_METER - 0.1, range / PX_PER_METER, 0x38bdf8, 0.45);

    if (hover.worldPos) {
      const inRange = dist(origin, hover.worldPos) <= range;
      const clearLos =
        state.primedAbility === 'smoke' ||
        state.primedAbility === 'emp' ||
        state.primedAbility === 'dash_takedown'
          ? true
          : hasLineOfSight(origin, hover.worldPos, state.walls, []);
      const valid = inRange && clearLos;
      const previewCol = valid ? 0x10b981 : 0xef4444;
      this.addFloorLine(origin, hover.worldPos, previewCol, 0.9);

      if (state.primedAbility === 'smoke' || state.primedAbility === 'emp' || state.primedAbility === 'decoy') {
        const aoe = state.primedAbility === 'smoke' ? 95 : state.primedAbility === 'emp' ? 155 : 245;
        this.addFloorRing(hover.worldPos, aoe / PX_PER_METER - 0.12, aoe / PX_PER_METER, previewCol, 0.6);
      }
    }
  }

  private addFloorLine(a: Vec2, b: Vec2, color: number, opacity: number) {
    const pts = [new THREE.Vector3(to3DX(a.x), 0.08, to3DZ(a.y)), new THREE.Vector3(to3DX(b.x), 0.08, to3DZ(b.y))];
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
    this.syncGroup.add(new THREE.Line(geo, mat));
  }

  private addFloorRing(pos: Vec2, rIn: number, rOut: number, color: number, opacity: number) {
    const geo = new THREE.RingGeometry(Math.max(0.05, rIn), rOut, 32);
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false });
    const m = new THREE.Mesh(geo, mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(to3DX(pos.x), 0.075, to3DZ(pos.y));
    this.syncGroup.add(m);
  }

  private projectToScreen(x2d: number, y2d: number, height3d: number): { x: number; y: number } | null {
    this.projVec.set(to3DX(x2d), height3d, to3DZ(y2d));
    this.projVec.project(this.camera);
    if (this.projVec.z > 1) return null;
    const w = this.labelCanvas.width;
    const h = this.labelCanvas.height;
    return {
      x: (this.projVec.x * 0.5 + 0.5) * w,
      y: (-this.projVec.y * 0.5 + 0.5) * h,
    };
  }

  private renderOverlayLabels(state: GameWorldState, hover: HoverState3D) {
    const ctx = this.labelCtx;
    const w = this.labelCanvas.width;
    const h = this.labelCanvas.height;
    ctx.clearRect(0, 0, w, h);

    // Objective & Extraction labels
    const objSc = this.projectToScreen(state.objectivePos.x, state.objectivePos.y, 3.7);
    if (objSc) {
      ctx.font = '700 12px "IBM Plex Sans KR", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(6, 10, 18, 0.92)';
      const txt = state.objectiveDone
        ? '해킹 완료'
        : state.objectiveProgress > 0
          ? `해킹 중 ${Math.round(state.objectiveProgress * 100)}%`
          : state.objectiveDelay > 0
            ? `접속 대기 ${(1.6 - state.objectiveDelay).toFixed(1)}s`
            : STAGES[state.stageIndex].objectiveLabel;
      ctx.strokeText(txt, objSc.x, objSc.y);
      ctx.fillStyle = state.objectiveDone ? '#6EE7B7' : '#FDE68A';
      ctx.fillText(txt, objSc.x, objSc.y);
    }

    const extSc = this.projectToScreen(state.extractionPos.x, state.extractionPos.y, 1.3);
    if (extSc) {
      ctx.font = '700 12px "IBM Plex Sans KR", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(6, 10, 18, 0.92)';
      const txt = state.objectiveDone ? '탈출 지점 (집결)' : '탈출 지점 (잠김)';
      ctx.strokeText(txt, extSc.x, extSc.y);
      ctx.fillStyle = state.objectiveDone ? '#7DD3FC' : '#64748B';
      ctx.fillText(txt, extSc.x, extSc.y);
    }

    // Agent tags (Selected / Crouched / In Cover / Dragging)
    const activeAgent = state.agents.find((a) => a.id === state.selectedAgentId);
    for (const agent of state.agents) {
      const sc = this.projectToScreen(agent.pos.x, agent.pos.y, agent.crouched ? 1.65 : 2.1);
      if (!sc) continue;
      const meta = AGENTS_META[agent.id];
      const tag = agent.draggingEnemyId
        ? `${meta.nameKr} · 끌기`
        : agent.crouched && agent.inCover
          ? `${meta.nameKr} · 은신`
          : agent.crouched
            ? `${meta.nameKr} · 웅크림`
            : meta.nameKr;
      ctx.font = '700 11px "IBM Plex Sans KR", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(6, 10, 18, 0.9)';
      ctx.strokeText(tag, sc.x, sc.y);
      ctx.fillStyle = agent.id === state.selectedAgentId ? '#F8FAFC' : meta.accentColor;
      ctx.fillText(tag, sc.x, sc.y);
    }

    // FuseBox, LaserGate & EnvTrap tactical badges
    for (const fb of state.fuseBoxes) {
      const sc = this.projectToScreen(fb.pos.x, fb.pos.y, 2.05);
      if (!sc) continue;
      const txt = fb.hacked
        ? fb.duration > 0
          ? `${fb.label} (${Math.ceil(fb.remaining)}s)`
          : `${fb.label} 차단됨`
        : fb.hackProgress > 0
          ? `해킹 ${Math.round(fb.hackProgress * 100)}%`
          : fb.hackDelay > 0
            ? `접속 대기 ${(1.6 - fb.hackDelay).toFixed(1)}s`
            : `[폭스] ${fb.label}`;
      ctx.font = '700 11px "IBM Plex Sans KR", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(6, 10, 18, 0.92)';
      ctx.strokeText(txt, sc.x, sc.y);
      ctx.fillStyle = fb.hacked ? '#6EE7B7' : '#FCD34D';
      ctx.fillText(txt, sc.x, sc.y);
    }

    for (const tr of state.envTraps) {
      if (tr.triggered) continue;
      const sc = this.projectToScreen(tr.triggerPos.x, tr.triggerPos.y, 1.5);
      if (sc) {
        const queuedByAny = state.agents.some((a) => a.queued?.targetTrapId === tr.id);
        const checkPos = state.syncMode && activeAgent?.queued?.moveTo ? activeAgent.queued.moveTo : activeAgent?.pos;
        const nearActive = Boolean(activeAgent && checkPos && dist(checkPos, tr.triggerPos) <= 48);
        const txt = queuedByAny
          ? state.syncMode && nearActive
            ? '[F] 기폭 취소 (예약됨)'
            : `${tr.label} · 기폭 예약됨`
          : nearActive
            ? state.syncMode
              ? '[F] 함정 기폭 예약'
              : '[F] 함정 기폭'
            : `${tr.label} 스위치`;
        ctx.font = '700 11px "IBM Plex Sans KR", sans-serif';
        ctx.textAlign = 'center';
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = 'rgba(6, 10, 18, 0.92)';
        ctx.strokeText(txt, sc.x, sc.y);
        ctx.fillStyle = queuedByAny || nearActive ? '#FDE047' : '#7DD3FC';
        ctx.fillText(txt, sc.x, sc.y);
      }
    }

    // Enemy badges (?, !, EMP, HEAVY, Keycard, Mutual-Watch count, Detection Gauge bar)
    const inspectId = hover.hoveredEnemyId ?? state.pinnedEnemyId;
    for (const enemy of state.enemies) {
      const sc = this.projectToScreen(enemy.pos.x, enemy.pos.y, enemy.state === 'DOWNED' ? 0.65 : 2.35);
      if (!sc) continue;

      if (enemy.state === 'DOWNED') {
        const nearActive = activeAgent && dist(activeAgent.pos, enemy.pos) <= 56;
        const txt = enemy.accidentDowned
          ? '사고사 위장'
          : enemy.hiddenInCover
            ? '은폐됨'
            : nearActive
              ? '[F] 시체 끌기'
              : '기절';
        ctx.font = '700 11px "IBM Plex Sans KR", sans-serif';
        ctx.textAlign = 'center';
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = 'rgba(6, 10, 18, 0.9)';
        ctx.strokeText(txt, sc.x, sc.y);
        ctx.fillStyle = enemy.hiddenInCover ? '#10B981' : nearActive ? '#FCD34D' : '#94A3B8';
        ctx.fillText(txt, sc.x, sc.y);
        continue;
      }

      if (enemy.state === 'ALERT' || enemy.state === 'SUSPICIOUS' || enemy.state === 'DISABLED') {
        const label = enemy.state === 'ALERT' ? '!' : enemy.state === 'DISABLED' ? 'EMP' : '?';
        ctx.font = '800 16px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.lineWidth = 4;
        ctx.strokeStyle = 'rgba(6, 10, 18, 0.95)';
        ctx.strokeText(label, sc.x, sc.y);
        ctx.fillStyle =
          enemy.state === 'ALERT' ? '#EF4444' : enemy.state === 'DISABLED' ? '#38BDF8' : '#F59E0B';
        ctx.fillText(label, sc.x, sc.y);
      } else if (enemy.hasKeycard || enemy.archetype === 'heavy' || inspectId === enemy.id) {
        const watchers = inspectId === enemy.id ? getWatchersForPoint(state, enemy.pos, enemy.id).length : -1;
        const traitTag =
          enemy.aiTrait === 'vigilant'
            ? '자리 사수'
            : enemy.aiTrait === 'nervous'
              ? '후방 주시'
              : enemy.aiTrait === 'commander'
                ? '지휘관'
                : '정규';
        const baseTxt = enemy.hasKeycard
          ? '키카드 · 지휘관'
          : enemy.archetype === 'heavy'
            ? '중장갑 · 지휘관'
            : enemy.name;
        const txt =
          watchers >= 0
            ? `${baseTxt} [${traitTag}] (${watchers > 0 ? `감시 ${watchers}명` : '고립'})`
            : baseTxt;
        ctx.font = '700 11px "IBM Plex Sans KR", sans-serif';
        ctx.textAlign = 'center';
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = 'rgba(6, 10, 18, 0.9)';
        ctx.strokeText(txt, sc.x, sc.y);
        ctx.fillStyle = watchers > 0 ? '#FCA5A5' : enemy.hasKeycard ? '#FCD34D' : enemy.archetype === 'heavy' ? '#FDA4AF' : '#A7F3D0';
        ctx.fillText(txt, sc.x, sc.y);
      }

      // Detection Gauge bar
      if (enemy.alertTimer > 0.02) {
        const bw = 38;
        const bh = 5;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
        ctx.fillRect(sc.x - bw / 2, sc.y + 6, bw, bh);
        ctx.fillStyle = enemy.alertTimer > 0.65 ? '#EF4444' : '#F59E0B';
        ctx.fillRect(sc.x - bw / 2, sc.y + 6, bw * Math.min(1, enemy.alertTimer), bh);
      }
    }

    // Floating combat feedback texts
    for (const ft of state.floatingTexts) {
      const sc = this.projectToScreen(ft.x, ft.y, 2.5);
      if (!sc) continue;
      ctx.globalAlpha = Math.min(1, ft.life / 0.35);
      ctx.font = '700 13px "IBM Plex Sans KR", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(6, 10, 18, 0.95)';
      ctx.strokeText(ft.text, sc.x, sc.y);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, sc.x, sc.y);
    }
    ctx.globalAlpha = 1;
  }

  public getWebGLContext(): WebGL2RenderingContext | WebGLRenderingContext {
    return this.renderer.getContext();
  }

  public dispose() {
    for (const g of this.disposableGeos) g.dispose();
    for (const m of this.disposableMats) m.dispose();
    this.groundTextures.map.dispose();
    this.groundTextures.bumpMap.dispose();
    this.groundTextures.roughnessMap.dispose();
    this.indoorTextures.map.dispose();
    this.indoorTextures.bumpMap.dispose();
    this.indoorTextures.roughnessMap.dispose();
    this.wallTextures.map.dispose();
    this.wallTextures.bumpMap.dispose();
    this.facadeTextures.map.dispose();
    this.facadeTextures.emissiveMap.dispose();
    this.beamTex.dispose();
    this.amberPoolTex.dispose();
    this.cyanPoolTex.dispose();
    this.puddleTex.dispose();
    this.hazardTex.dispose();
    this.shadowTex.dispose();
    this.particleInstanced.geometry.dispose();
    (this.particleInstanced.material as THREE.Material).dispose();
    this.rainLines.geometry.dispose();
    (this.rainLines.material as THREE.Material).dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
