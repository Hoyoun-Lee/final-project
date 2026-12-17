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

  cCtx.fillStyle = '#111826';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Architectural stone pavers + wet noise specks
  const tile = 64;
  for (let y = 0; y < size; y += tile) {
    for (let x = 0; x < size; x += tile) {
      const shade = 16 + ((x * 7 + y * 13) % 10);
      cCtx.fillStyle = `rgb(${shade}, ${shade + 7}, ${shade + 18})`;
      cCtx.fillRect(x + 2, y + 2, tile - 4, tile - 4);

      cCtx.strokeStyle = 'rgba(7, 10, 18, 0.85)';
      cCtx.lineWidth = 2;
      cCtx.strokeRect(x + 1, y + 1, tile - 2, tile - 2);

      bCtx.fillStyle = `rgb(${120 + ((x + y) % 24)}, ${120 + ((x + y) % 24)}, ${120 + ((x + y) % 24)})`;
      bCtx.fillRect(x + 3, y + 3, tile - 6, tile - 6);
      bCtx.strokeStyle = '#383838';
      bCtx.lineWidth = 2;
      bCtx.strokeRect(x + 1, y + 1, tile - 2, tile - 2);
    }
  }

  // Subtle surface micro-grain
  for (let i = 0; i < 1800; i++) {
    const rx = (i * 197) % size;
    const ry = (i * 313) % size;
    const alpha = (i % 5) * 0.015;
    cCtx.fillStyle = i % 2 === 0 ? `rgba(148,163,184,${alpha})` : `rgba(4,7,14,${alpha * 2})`;
    cCtx.fillRect(rx, ry, 2, 2);
    bCtx.fillStyle = i % 2 === 0 ? 'rgba(210,210,210,0.12)' : 'rgba(50,50,50,0.12)';
    bCtx.fillRect(rx, ry, 2, 2);
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(22, 16);
  map.anisotropy = maxAniso;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(22, 16);
  bumpMap.anisotropy = maxAniso;

  return { map, bumpMap };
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

  cCtx.fillStyle = '#111a2c';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#8a8a8a';
  bCtx.fillRect(0, 0, size, size);

  const tile = 128;
  for (let y = 0; y < size; y += tile) {
    for (let x = 0; x < size; x += tile) {
      const shade = 20 + (((x + y) / tile) % 2) * 5;
      cCtx.fillStyle = `rgb(${shade}, ${shade + 10}, ${shade + 26})`;
      cCtx.fillRect(x + 2, y + 2, tile - 4, tile - 4);

      cCtx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
      cCtx.lineWidth = 1.5;
      cCtx.strokeRect(x + 2, y + 2, tile - 4, tile - 4);

      cCtx.strokeStyle = 'rgba(5, 9, 18, 0.9)';
      cCtx.lineWidth = 2;
      cCtx.strokeRect(x, y, tile, tile);

      bCtx.fillStyle = '#929292';
      bCtx.fillRect(x + 3, y + 3, tile - 6, tile - 6);
      bCtx.strokeStyle = '#3c3c3c';
      bCtx.lineWidth = 3;
      bCtx.strokeRect(x, y, tile, tile);
    }
  }

  // Subtle floor corner rivets
  cCtx.fillStyle = 'rgba(148, 163, 184, 0.18)';
  for (let y = 0; y < size; y += tile) {
    for (let x = 0; x < size; x += tile) {
      cCtx.fillRect(x + 8, y + 8, 3, 3);
      cCtx.fillRect(x + tile - 11, y + 8, 3, 3);
      cCtx.fillRect(x + 8, y + tile - 11, 3, 3);
      cCtx.fillRect(x + tile - 11, y + tile - 11, 3, 3);
    }
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(16, 10);
  map.anisotropy = maxAniso;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(16, 10);
  bumpMap.anisotropy = maxAniso;

  return { map, bumpMap };
}

function createWallConcreteTexture(maxAniso: number) {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#243044';
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
  ctx.lineWidth = 3;
  for (let y = 0; y < size; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(148, 163, 184, 0.08)';
  for (let i = 0; i < 400; i++) {
    ctx.fillRect((i * 73) % size, (i * 131) % size, 3, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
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
  private groundTextures: { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture };
  private indoorTextures: { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture };
  private wallTex: THREE.CanvasTexture;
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
    this.scene.background = new THREE.Color(0x060a12);
    this.scene.fog = new THREE.FogExp2(0x060a12, 0.0072);

    // Mandatory Studio Environment Reflections (RoomEnvironment)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const aspect = (container.clientWidth || 1280) / Math.max(1, container.clientHeight || 720);
    this.camera = new THREE.PerspectiveCamera(34, aspect, 0.5, 220);

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.groundTextures = createProceduralAsphaltTextures(maxAniso);
    this.indoorTextures = createProceduralIndoorTileTextures(maxAniso);
    this.wallTex = createWallConcreteTexture(maxAniso);
    this.shadowTex = createContactShadowTexture();

    // Three-point warm/cool nocturnal lighting rig
    this.syncAmbientFill = new THREE.HemisphereLight(0x6c8ec0, 0x0f172a, 0.9);
    this.scene.add(this.syncAmbientFill);

    this.keyLight = new THREE.DirectionalLight(0xffe1b5, 2.25);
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

    const moonRim = new THREE.DirectionalLight(0x38bdf8, 0.72);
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
    // Extended ground slab
    const outerFloorGeo = new THREE.PlaneGeometry(180, 130);
    this.outerFloorMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.groundTextures.map,
      bumpMap: this.groundTextures.bumpMap,
      bumpScale: 0.05,
      roughness: 0.42,
      metalness: 0.12,
    });
    const outerFloor = new THREE.Mesh(outerFloorGeo, this.outerFloorMat);
    outerFloor.rotation.x = -Math.PI / 2;
    outerFloor.position.y = -0.02;
    outerFloor.receiveShadow = true;
    this.scene.add(outerFloor);

    // Inner playable tactical floor pad
    const innerPadGeo = new THREE.PlaneGeometry(WORLD_W / PX_PER_METER, WORLD_H / PX_PER_METER);
    this.innerPadMat = new THREE.MeshStandardMaterial({
      color: 0xdbeafe,
      map: this.groundTextures.map,
      bumpMap: this.groundTextures.bumpMap,
      bumpScale: 0.06,
      roughness: 0.34,
      metalness: 0.16,
    });
    const innerPad = new THREE.Mesh(innerPadGeo, this.innerPadMat);
    innerPad.rotation.x = -Math.PI / 2;
    innerPad.position.y = 0;
    innerPad.receiveShadow = true;
    this.scene.add(innerPad);

    // Subtle uniform tactical grid lines on floor (no bright center cross)
    const gridHelper = new THREE.GridHelper(64, 32, 0x1e293b, 0x1e293b);
    gridHelper.position.y = 0.012;
    (gridHelper.material as THREE.Material).transparent = true;
    (gridHelper.material as THREE.Material).opacity = 0.22;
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
    const borderMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.4 });
    this.scene.add(new THREE.LineLoop(borderGeo, borderMat));

    // --- OUTDOOR PROPS GROUP (OP-01 Exterior Courtyard) ---
    const bollardGeo = new THREE.CylinderGeometry(0.18, 0.22, 1.1, 10);
    const bollardMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.55 });
    const lampGlowMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.6,
      roughness: 0.2,
    });
    const halfW = pw + 0.8;
    const halfH = ph + 0.8;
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
      base.position.y = 0.55;
      base.castShadow = !this.isSoftwareGl;
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 10), lampGlowMat);
      cap.position.y = 1.15;
      grp.add(base, cap);
      this.outdoorGroup.add(grp);
    }

    const farBldgMat = new THREE.MeshStandardMaterial({ color: 0x0d1422, roughness: 0.85, metalness: 0.1 });
    const farBlocks = [
      [-48, -28, 18, 8, 12],
      [-20, -34, 24, 11, 10],
      [22, -33, 28, 9, 12],
      [48, -22, 14, 12, 22],
      [-50, 14, 14, 7, 24],
      [50, 18, 14, 10, 20],
    ];
    for (const [bx, bz, bw, bh, bd] of farBlocks) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), farBldgMat);
      m.position.set(bx, bh / 2 - 0.02, bz);
      this.outdoorGroup.add(m);
    }
    this.scene.add(this.outdoorGroup);

    // --- INDOOR PROPS GROUP (OP-02 & OP-03 Secure Facility Interior) ---
    const shellMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.55, metalness: 0.35 });
    const ledStripMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 1.15,
      roughness: 0.25,
    });
    const wallSpecs: Array<[number, number, number, number]> = [
      [0, -(ph + 0.55), pw * 2 + 1.6, 0.9], // North bulkhead wall
      [-(pw + 0.55), 0, 0.9, ph * 2 + 1.6], // West bulkhead wall
      [pw + 0.55, 0, 0.9, ph * 2 + 1.6], // East bulkhead wall
    ];
    for (const [wx, wz, ww, wd] of wallSpecs) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(ww, 1.85, wd), shellMat);
      b.position.set(wx, 0.925, wz);
      b.receiveShadow = true;
      const strip = new THREE.Mesh(new THREE.BoxGeometry(ww * 0.98, 0.1, wd * 0.98), ledStripMat);
      strip.position.set(wx, 1.52, wz);
      this.indoorGroup.add(b, strip);
    }
    // Cutaway ceiling structural cross-beams at back wall for interior depth
    const ventMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.5, metalness: 0.45 });
    for (let vx = -24; vx <= 24; vx += 12) {
      const pil = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.25, 1.1), ventMat);
      pil.position.set(vx, 1.125, -(ph + 0.45));
      this.indoorGroup.add(pil);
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
    this.innerPadMat.roughness = isIndoor ? 0.24 : 0.34;
    this.innerPadMat.metalness = isIndoor ? 0.24 : 0.16;
    this.innerPadMat.needsUpdate = true;

    this.outerFloorMat.map = texSet.map;
    this.outerFloorMat.bumpMap = texSet.bumpMap;
    this.outerFloorMat.color.setHex(isIndoor ? 0x475569 : 0xffffff);
    this.outerFloorMat.needsUpdate = true;

    const plinthMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.85, metalness: 0.15 });
    const wallMat = new THREE.MeshStandardMaterial({
      color: isIndoor ? 0xcbd5e1 : 0xdbeafe,
      map: this.wallTex,
      roughness: isIndoor ? 0.52 : 0.68,
      metalness: isIndoor ? 0.32 : 0.2,
    });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.32, metalness: 0.58 });
    const stripeMat = new THREE.MeshStandardMaterial({
      color: isIndoor ? 0x38bdf8 : 0xf59e0b,
      emissive: isIndoor ? 0x0284c7 : 0xb45309,
      emissiveIntensity: 0.42,
      roughness: 0.4,
    });
    const hvacMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5, metalness: 0.45 });
    this.disposableMats.push(plinthMat, wallMat, trimMat, stripeMat, hvacMat);

    // 1. Multi-part architectural concrete walls with industrial safety trim
    for (const w of state.walls) {
      const mw = w.w / PX_PER_METER;
      const md = w.h / PX_PER_METER;
      const cx = to3DX(w.x + w.w / 2);
      const cz = to3DZ(w.y + w.h / 2);
      const wallH = Math.min(3.3, Math.max(2.2, Math.min(mw, md) * 0.65 + 1.85));

      const wallGrp = new THREE.Group();
      wallGrp.position.set(cx, 0, cz);

      const plinthGeo = new THREE.BoxGeometry(mw + 0.22, 0.36, md + 0.22);
      const plinth = new THREE.Mesh(plinthGeo, plinthMat);
      plinth.position.y = 0.18;
      plinth.receiveShadow = true;

      const bodyGeo = new THREE.BoxGeometry(mw, wallH, md);
      const body = new THREE.Mesh(bodyGeo, wallMat);
      body.position.y = 0.36 + wallH / 2;
      body.castShadow = !this.isSoftwareGl;
      body.receiveShadow = true;

      const stripeGeo = new THREE.BoxGeometry(mw + 0.04, 0.12, md + 0.04);
      const stripe = new THREE.Mesh(stripeGeo, stripeMat);
      stripe.position.y = 0.36 + wallH * 0.72;

      const capGeo = new THREE.BoxGeometry(mw + 0.16, 0.16, md + 0.16);
      const cap = new THREE.Mesh(capGeo, trimMat);
      cap.position.y = 0.36 + wallH + 0.08;
      cap.castShadow = !this.isSoftwareGl;

      wallGrp.add(plinth, body, stripe, cap);
      this.disposableGeos.push(plinthGeo, bodyGeo, stripeGeo, capGeo);

      if (mw >= 3.0 || md >= 3.0) {
        const hvacGeo = new THREE.BoxGeometry(Math.min(1.5, mw * 0.45), 0.5, Math.min(1.5, md * 0.45));
        const hvac = new THREE.Mesh(hvacGeo, hvacMat);
        hvac.position.set(0, 0.36 + wallH + 0.4, 0);
        wallGrp.add(hvac);
        this.disposableGeos.push(hvacGeo);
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
      // Overhead steel gantry + suspended heavy cargo crate
      const postGeo = new THREE.CylinderGeometry(0.1, 0.12, 4.4, 8);
      const steelMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.4, metalness: 0.65 });
      const p1 = new THREE.Mesh(postGeo, steelMat);
      p1.position.set(tx - 1.6, 2.2, tz);
      const p2 = new THREE.Mesh(postGeo, steelMat);
      p2.position.set(tx + 1.6, 2.2, tz);
      const beamGeo = new THREE.BoxGeometry(3.6, 0.18, 0.22);
      const beam = new THREE.Mesh(beamGeo, steelMat);
      beam.position.set(tx, 4.35, tz);
      grp.add(p1, p2, beam);

      const crateGeo = new THREE.BoxGeometry(1.75, 1.25, 1.45);
      const crateMat = new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.55, metalness: 0.3 });
      const crate = new THREE.Mesh(crateGeo, crateMat);
      crate.position.set(0, 3.1, 0);
      crate.castShadow = !this.isSoftwareGl;
      payloadGroup.add(crate);
      this.disposableGeos.push(postGeo, beamGeo, crateGeo);
      this.disposableMats.push(steelMat, crateMat);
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
      const bushMat = new THREE.MeshStandardMaterial({ color: 0x0d3b2e, roughness: 0.9, metalness: 0.02 });
      const highlightBushMat = new THREE.MeshStandardMaterial({ color: 0x14533f, roughness: 0.85, metalness: 0.04 });
      const potGeo = new THREE.CylinderGeometry(r * 0.92, r * 0.96, 0.16, 18);
      const potMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.78 });
      const pot = new THREE.Mesh(potGeo, potMat);
      pot.position.y = 0.08;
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

      const bigCrateGeo = new THREE.BoxGeometry(1.18, 0.92, 0.98);
      const smCrateGeo = new THREE.BoxGeometry(0.86, 0.74, 0.82);
      const crateMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.55, metalness: 0.35 });
      const stripeGeo = new THREE.BoxGeometry(1.21, 0.1, 1.01);
      const stripeMat = new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        emissive: 0xd97706,
        emissiveIntensity: 0.45,
        roughness: 0.4,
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
    const shadowGeo = new THREE.PlaneGeometry(1.45, 1.45);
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

    // Selection ring on floor (bold crisp contrast so agents read clearly across full arena)
    const ringGeo = new THREE.RingGeometry(0.82, 1.08, 28);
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

    const suitMat = new THREE.MeshStandardMaterial({ color: 0x162033, roughness: 0.68, metalness: 0.18 });
    const vestMat = new THREE.MeshStandardMaterial({ color: 0x293548, roughness: 0.38, metalness: 0.4 });
    const accentMat = new THREE.MeshStandardMaterial({
      color: accentHex,
      emissive: accentHex,
      emissiveIntensity: 1.25,
      roughness: 0.2,
      metalness: 0.5,
    });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xd6b89c, roughness: 0.65, metalness: 0.05 });

    const legGeo = new THREE.BoxGeometry(0.22, 0.62, 0.24);
    const leftLeg = new THREE.Mesh(legGeo, suitMat);
    leftLeg.position.set(-0.17, 0.31, 0);
    const rightLeg = new THREE.Mesh(legGeo, suitMat);
    rightLeg.position.set(0.17, 0.31, 0);

    const torsoGeo = new THREE.BoxGeometry(0.62, 0.74, 0.38);
    const torso = new THREE.Mesh(torsoGeo, vestMat);
    torso.position.set(0, 0.98, 0);
    torso.castShadow = !this.isSoftwareGl;

    const coatTailGeo = new THREE.BoxGeometry(0.66, 0.42, 0.42);
    const coatTail = new THREE.Mesh(coatTailGeo, suitMat);
    coatTail.position.set(0, 0.62, -0.04);

    const armGeo = new THREE.BoxGeometry(0.18, 0.58, 0.2);
    const leftArm = new THREE.Mesh(armGeo, suitMat);
    leftArm.position.set(-0.42, 0.96, 0);
    const rightArm = new THREE.Mesh(armGeo, suitMat);
    rightArm.position.set(0.42, 0.96, 0);

    const headGeo = new THREE.SphereGeometry(0.23, 14, 12);
    const head = new THREE.Mesh(headGeo, skinMat);
    head.position.set(0, 1.54, 0);

    // Distinct signature gear per agent
    const visorGeo = new THREE.BoxGeometry(0.32, 0.1, 0.18);
    const visor = new THREE.Mesh(visorGeo, accentMat);
    visor.position.set(0, 1.56, 0.17);

    const hoodGeo = new THREE.SphereGeometry(0.26, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.65);
    const hood = new THREE.Mesh(hoodGeo, suitMat);
    hood.position.set(0, 1.56, -0.02);

    bodyPivot.add(leftLeg, rightLeg, torso, coatTail, leftArm, rightArm, head, visor, hood);

    if (id === 'viper') {
      const bladeGeo = new THREE.BoxGeometry(0.05, 0.08, 0.52);
      const bladeL = new THREE.Mesh(bladeGeo, accentMat);
      bladeL.position.set(-0.44, 0.72, 0.25);
      const bladeR = new THREE.Mesh(bladeGeo, accentMat);
      bladeR.position.set(0.44, 0.72, 0.25);
      bodyPivot.add(bladeL, bladeR);
      this.disposableGeos.push(bladeGeo);
    } else if (id === 'raven') {
      const rifleGeo = new THREE.CylinderGeometry(0.04, 0.045, 1.15, 8);
      const rifle = new THREE.Mesh(rifleGeo, vestMat);
      rifle.rotation.x = Math.PI / 2;
      rifle.position.set(0.42, 0.94, 0.42);
      bodyPivot.add(rifle);
      this.disposableGeos.push(rifleGeo);
    } else {
      const packGeo = new THREE.BoxGeometry(0.4, 0.45, 0.2);
      const pack = new THREE.Mesh(packGeo, accentMat);
      pack.position.set(0, 1.04, -0.26);
      bodyPivot.add(pack);
      this.disposableGeos.push(packGeo);
    }

    this.disposableGeos.push(shadowGeo, ringGeo, crouchRingGeo, legGeo, torsoGeo, coatTailGeo, armGeo, headGeo, visorGeo, hoodGeo);
    this.disposableMats.push(shadowMat, ringMat, crouchRingMat, suitMat, vestMat, accentMat, skinMat);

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

    const shadowGeo = new THREE.PlaneGeometry(enemy.archetype === 'heavy' ? 1.85 : 1.4, enemy.archetype === 'heavy' ? 1.85 : 1.4);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.76,
    });
    const shadow = new THREE.Mesh(shadowGeo, shadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.018;
    group.add(shadow);

    const statusLightMat = new THREE.MeshStandardMaterial({
      color: enemy.archetype === 'heavy' ? 0xe11d48 : 0xf59e0b,
      emissive: enemy.archetype === 'heavy' ? 0xe11d48 : 0xf59e0b,
      emissiveIntensity: 1.2,
      roughness: 0.2,
    });

    const legGeo = new THREE.BoxGeometry(0.2, 0.55, 0.22);
    const dummyMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.75 });
    const leftLeg = new THREE.Mesh(legGeo, dummyMat);
    const rightLeg = new THREE.Mesh(legGeo, dummyMat);
    const leftArm = new THREE.Mesh(legGeo, dummyMat);
    const rightArm = new THREE.Mesh(legGeo, dummyMat);

    if (enemy.archetype === 'camera') {
      const pylonGeo = new THREE.CylinderGeometry(0.14, 0.2, 2.5, 10);
      const pylonMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.55 });
      const pylon = new THREE.Mesh(pylonGeo, pylonMat);
      pylon.position.y = 1.25;
      pylon.castShadow = !this.isSoftwareGl;

      const headGeo = new THREE.BoxGeometry(0.45, 0.34, 0.65);
      const head = new THREE.Mesh(headGeo, pylonMat);
      head.position.set(0, 2.55, 0.16);

      const lensGeo = new THREE.CylinderGeometry(0.13, 0.13, 0.12, 12);
      const lens = new THREE.Mesh(lensGeo, statusLightMat);
      lens.rotation.x = Math.PI / 2;
      lens.position.set(0, 2.52, 0.5);

      bodyPivot.add(pylon, head, lens);
      this.disposableGeos.push(shadowGeo, legGeo, pylonGeo, headGeo, lensGeo);
      this.disposableMats.push(shadowMat, statusLightMat, dummyMat, pylonMat);

      return { group, bodyPivot, leftLeg, rightLeg, leftArm, rightArm, statusLightMat, walkPhase: 0, lastX: 0, lastZ: 0 };
    }

    const isHeavy = enemy.archetype === 'heavy';
    const scale = isHeavy ? 1.22 : 1.0;
    const armorMat = new THREE.MeshStandardMaterial({
      color: isHeavy ? 0x3f1d28 : 0x1e293b,
      roughness: isHeavy ? 0.35 : 0.68,
      metalness: isHeavy ? 0.55 : 0.2,
    });
    const clothMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.8, metalness: 0.1 });

    leftLeg.material = clothMat;
    rightLeg.material = clothMat;
    leftLeg.position.set(-0.18 * scale, 0.3 * scale, 0);
    rightLeg.position.set(0.18 * scale, 0.3 * scale, 0);
    leftLeg.scale.setScalar(scale);
    rightLeg.scale.setScalar(scale);

    const torsoGeo = new THREE.BoxGeometry(0.66 * scale, 0.78 * scale, 0.42 * scale);
    const torso = new THREE.Mesh(torsoGeo, armorMat);
    torso.position.set(0, 0.98 * scale, 0);
    torso.castShadow = !this.isSoftwareGl;

    leftArm.material = armorMat;
    rightArm.material = armorMat;
    leftArm.position.set(-0.44 * scale, 0.96 * scale, 0);
    rightArm.position.set(0.44 * scale, 0.96 * scale, 0);
    leftArm.scale.setScalar(scale);
    rightArm.scale.setScalar(scale);

    const helmetGeo = new THREE.SphereGeometry(0.25 * scale, 14, 12);
    const helmet = new THREE.Mesh(helmetGeo, armorMat);
    helmet.position.set(0, 1.56 * scale, 0);

    const visorGeo = new THREE.BoxGeometry(0.36 * scale, 0.11 * scale, 0.2 * scale);
    const visor = new THREE.Mesh(visorGeo, statusLightMat);
    visor.position.set(0, 1.56 * scale, 0.18 * scale);

    const gunGeo = new THREE.BoxGeometry(0.1 * scale, 0.14 * scale, 0.85 * scale);
    const gun = new THREE.Mesh(gunGeo, clothMat);
    gun.position.set(0.42 * scale, 0.94 * scale, 0.32 * scale);

    bodyPivot.add(leftLeg, rightLeg, torso, leftArm, rightArm, helmet, visor, gun);

    if (isHeavy) {
      // Heavy armored shoulder pauldrons
      const pauldronGeo = new THREE.BoxGeometry(0.32, 0.26, 0.48);
      const pL = new THREE.Mesh(pauldronGeo, armorMat);
      pL.position.set(-0.56, 1.42, 0);
      const pR = new THREE.Mesh(pauldronGeo, armorMat);
      pR.position.set(0.56, 1.42, 0);
      const chestStripe = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.14, 0.48), statusLightMat);
      chestStripe.position.set(0, 1.18, 0.04);
      bodyPivot.add(pL, pR, chestStripe);
      this.disposableGeos.push(pauldronGeo);
    }

    this.disposableGeos.push(shadowGeo, legGeo, torsoGeo, helmetGeo, visorGeo, gunGeo);
    this.disposableMats.push(shadowMat, statusLightMat, dummyMat, armorMat, clothMat);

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

    // Animate Objective Monolith & Extraction Beacon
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
    const objSc = this.projectToScreen(state.objectivePos.x, state.objectivePos.y, 2.9);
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
        const nearActive = activeAgent && dist(activeAgent.pos, tr.triggerPos) <= 48;
        const txt = nearActive ? '[F] 함정 기폭' : `${tr.label} 스위치`;
        ctx.font = '700 11px "IBM Plex Sans KR", sans-serif';
        ctx.textAlign = 'center';
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = 'rgba(6, 10, 18, 0.92)';
        ctx.strokeText(txt, sc.x, sc.y);
        ctx.fillStyle = nearActive ? '#FDE047' : '#7DD3FC';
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
    this.indoorTextures.map.dispose();
    this.indoorTextures.bumpMap.dispose();
    this.wallTex.dispose();
    this.shadowTex.dispose();
    this.particleInstanced.geometry.dispose();
    (this.particleInstanced.material as THREE.Material).dispose();
    this.rainLines.geometry.dispose();
    (this.rainLines.material as THREE.Material).dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
