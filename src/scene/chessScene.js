import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { PieceFactory } from './pieceFactory.js';
import { createThermalBoardMaterial } from './thermalShader.js';
import { ParticleSystem } from './particleSystem.js';

/**
 * Helper conversions between algebraic squares ("e4") and 3D world coordinates.
 * Board spans X in [-4, 4] (files a..h) and Z in [-4, 4] (ranks 8..1).
 * Square index 0..63 matches rankIdx * 8 + fileIdx (0 = a8, 63 = h1).
 */
export function squareToIndices(sq) {
  const file = sq.charCodeAt(0) - 97;
  const rankIdx = 8 - parseInt(sq[1], 10);
  return { file, rankIdx, idx: rankIdx * 8 + file };
}

export function indicesToSquare(file, rankIdx) {
  return String.fromCharCode(97 + file) + (8 - rankIdx);
}

export function squareToWorld(sq) {
  const { file, rankIdx } = squareToIndices(sq);
  return new THREE.Vector3(file - 3.5, 0.0, rankIdx - 3.5);
}

export function worldToSquare(point) {
  const file = Math.floor(point.x + 4.0);
  const rankIdx = Math.floor(point.z + 4.0);
  if (file < 0 || file > 7 || rankIdx < 0 || rankIdx > 7) return null;
  return indicesToSquare(file, rankIdx);
}

export class ChessScene {
  constructor(container, { onSquareClick }) {
    this.container = container;
    this.onSquareClick = onSquareClick;

    // Renderer
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    // Scene & Studio Environment
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x07090d);
    this.scene.fog = new THREE.FogExp2(0x07090d, 0.022);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envTexture;
    pmrem.dispose();

    // Camera
    const aspect = container.clientWidth / Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(42, aspect, 0.1, 120);
    this.orientation = 'w';
    this.cameraTransition = null;

    // OrbitControls
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.enablePan = false;
    this.controls.minDistance = 6.2;
    this.controls.maxDistance = 32.0;
    this.controls.minPolarAngle = 0.18;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.12;
    this.controls.target.set(0, 0.1, 0);

    // Apply initial desktop or mobile-framed camera position
    this._applyResponsiveCamera(true);

    // Lighting
    this._setupLighting();

    // Board & Frame
    this.thermalMaterial = createThermalBoardMaterial();
    this._buildBoardAssembly();

    // Piece Management
    this.pieceFactory = new PieceFactory();
    this.pieceMeshes = new Map(); // algebraic sq -> THREE.Group
    this.animations = []; // active move interpolations

    // Legal Target 3D Reticles (subtle dots for quiet moves, red rings for captures)
    this.markerGroup = new THREE.Group();
    this.scene.add(this.markerGroup);
    this._markerGeomQuiet = new THREE.CircleGeometry(0.135, 24);
    this._markerGeomQuiet.rotateX(-Math.PI / 2);
    this._markerGeomCap = new THREE.RingGeometry(0.36, 0.44, 32);
    this._markerGeomCap.rotateX(-Math.PI / 2);
    this._markerMatQuiet = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
    });
    this._markerMatCap = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
    });

    // Hint 3D Reticles (emerald glow from/to highlights)
    this.hintGroup = new THREE.Group();
    this.scene.add(this.hintGroup);
    this._hintGeomRing = new THREE.RingGeometry(0.37, 0.45, 32);
    this._hintGeomRing.rotateX(-Math.PI / 2);
    this._hintMatFrom = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
    });
    this._hintMatTo = new THREE.MeshBasicMaterial({
      color: 0x6ee7b7,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
    });

    // Capture Particles
    this.particles = new ParticleSystem(this.scene);

    // Thermal smoothing buffers
    this.currentThermal = new Float32Array(64);
    this.currentContention = new Float32Array(64);
    this.targetThermal = new Float32Array(64);
    this.targetContention = new Float32Array(64);
    this.squareStates = new Uint8Array(64);
    this._thermalDirty = true;
    this.evalSwing = 0;
    this.targetEvalBalance = 0;

    // Raycasting & Pointer Drag Detection
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.pointerDownPos = null;
    this._bindEvents();

    // Animation loop
    this.clock = new THREE.Clock();
    this._rafId = null;
    this._animate();
  }

  _setupLighting() {
    const hemi = new THREE.HemisphereLight(0xcbe8ff, 0x1a1410, 0.55);
    this.scene.add(hemi);

    // Crisp cool key light casting soft piece shadows
    const keyLight = new THREE.DirectionalLight(0xf0f6ff, 2.1);
    keyLight.position.set(5.5, 13.0, 6.5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 26;
    const d = 5.4;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0006;
    keyLight.shadow.normalBias = 0.02;
    this.scene.add(keyLight);

    // Warm molten ember rim light from Black's flank
    const warmRim = new THREE.DirectionalLight(0xff8c42, 0.95);
    warmRim.position.set(-7.5, 6.0, -7.0);
    this.scene.add(warmRim);

    // Cool cryo fill light from White's flank
    const coolFill = new THREE.DirectionalLight(0x38bdf8, 0.75);
    coolFill.position.set(-6.0, 5.5, 7.5);
    this.scene.add(coolFill);
  }

  _buildBoardAssembly() {
    // 1. Custom GLSL Thermal Board Surface (8x8 units)
    const surfaceGeom = new THREE.PlaneGeometry(8, 8);
    surfaceGeom.rotateX(-Math.PI / 2);
    this.boardMesh = new THREE.Mesh(surfaceGeom, this.thermalMaterial);
    this.boardMesh.position.y = 0.002;
    this.scene.add(this.boardMesh);

    // Transparent shadow-receiving plane right on top of the shader board
    // so ShaderMaterial gets crisp real-time piece shadows!
    const shadowMat = new THREE.ShadowMaterial({ opacity: 0.42 });
    const shadowPlane = new THREE.Mesh(surfaceGeom.clone(), shadowMat);
    shadowPlane.position.y = 0.004;
    shadowPlane.receiveShadow = true;
    this.scene.add(shadowPlane);

    // 2. Architectural Obsidian Plinth / Frame
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x0c0f15,
      metalness: 0.55,
      roughness: 0.34,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x262f3f,
      metalness: 0.8,
      roughness: 0.25,
    });

    const plinth = new THREE.Mesh(new THREE.BoxGeometry(9.05, 0.42, 9.05), frameMat);
    plinth.position.y = -0.215;
    plinth.receiveShadow = true;
    this.scene.add(plinth);

    const lowerBase = new THREE.Mesh(new THREE.BoxGeometry(9.55, 0.16, 9.55), frameMat);
    lowerBase.position.y = -0.5;
    lowerBase.receiveShadow = true;
    this.scene.add(lowerBase);

    // Thin metallic inner bezel surrounding the 8x8 surface
    const bezelThickness = 0.06;
    const bezelHeight = 0.03;
    const bezelH = new THREE.BoxGeometry(8.12, bezelHeight, bezelThickness);
    const bezelV = new THREE.BoxGeometry(bezelThickness, bezelHeight, 8.12);
    const bNorth = new THREE.Mesh(bezelH, trimMat);
    bNorth.position.set(0, 0.005, -4.03);
    const bSouth = new THREE.Mesh(bezelH, trimMat);
    bSouth.position.set(0, 0.005, 4.03);
    const bWest = new THREE.Mesh(bezelV, trimMat);
    bWest.position.set(-4.03, 0.005, 0);
    const bEast = new THREE.Mesh(bezelV, trimMat);
    bEast.position.set(4.03, 0.005, 0);
    this.scene.add(bNorth, bSouth, bWest, bEast);

    // Engraved Coordinate Labels on the 4 rim strips
    this._addCoordinateStrips();

    // Subtle dark reflective studio floor beneath the board
    const floorGeom = new THREE.CircleGeometry(28, 64);
    floorGeom.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x05070b,
      metalness: 0.25,
      roughness: 0.85,
    });
    const floor = new THREE.Mesh(floorGeom, floorMat);
    floor.position.y = -0.59;
    floor.receiveShadow = true;
    this.scene.add(floor);
  }

  _makeCoordTexture(labels) {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(186, 204, 226, 0.58)';
    ctx.font = '600 28px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const step = canvas.width / labels.length;
    labels.forEach((lbl, i) => {
      ctx.fillText(lbl, step * (i + 0.5), canvas.height / 2);
    });
    const tex = new THREE.CanvasTexture(canvas);
    tex.anisotropy = 4;
    return tex;
  }

  _addCoordinateStrips() {
    const files = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
    const ranks = ['8', '7', '6', '5', '4', '3', '2', '1'];

    const stripGeom = new THREE.PlaneGeometry(8, 0.44);
    stripGeom.rotateX(-Math.PI / 2);

    const makeStrip = (labels, x, z, rotY) => {
      const mat = new THREE.MeshBasicMaterial({
        map: this._makeCoordTexture(labels),
        transparent: true,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(stripGeom, mat);
      mesh.position.set(x, 0.004, z);
      mesh.rotation.y = rotY;
      this.scene.add(mesh);
    };

    makeStrip(files, 0, 4.28, 0);
    makeStrip([...files].reverse(), 0, -4.28, Math.PI);
    makeStrip(ranks, -4.28, 0, -Math.PI / 2);
    makeStrip([...ranks].reverse(), 4.28, 0, Math.PI / 2);
  }

  _bindEvents() {
    const dom = this.renderer.domElement;

    this._onPointerDown = (e) => {
      this.pointerDownPos = { x: e.clientX, y: e.clientY, time: performance.now() };
      // Interrupt smooth camera transition if user manually grabs OrbitControls
      this.cameraTransition = null;
    };

    this._onPointerMove = (e) => {
      if (e.pointerType === 'touch') return;
      const sq = this._raycastSquare(e.clientX, e.clientY);
      if (sq) {
        const { idx } = squareToIndices(sq);
        this.thermalMaterial.uniforms.uHoverSquare.value = idx;
      } else {
        this.thermalMaterial.uniforms.uHoverSquare.value = -1.0;
      }
    };

    this._onPointerUp = (e) => {
      if (!this.pointerDownPos) return;
      const dx = e.clientX - this.pointerDownPos.x;
      const dy = e.clientY - this.pointerDownPos.y;
      const dist = Math.hypot(dx, dy);
      const elapsed = performance.now() - this.pointerDownPos.time;
      this.pointerDownPos = null;

      // Distinguish intentional click/tap from OrbitControls camera drag
      if (dist < 8 && elapsed < 450) {
        const sq = this._raycastSquare(e.clientX, e.clientY);
        if (sq && this.onSquareClick) {
          this.onSquareClick(sq);
        }
      }
    };

    this._onResize = () => {
      const w = this.container.clientWidth;
      const h = Math.max(1, this.container.clientHeight);
      const prevNarrow = this._isNarrowViewport;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
      const nowNarrow = w < 768 || (w / h) < 0.95;
      if (nowNarrow !== prevNarrow || nowNarrow) {
        this._applyResponsiveCamera(true);
      }
    };

    dom.addEventListener('pointerdown', this._onPointerDown);
    dom.addEventListener('pointermove', this._onPointerMove);
    dom.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('resize', this._onResize);
  }

  _raycastSquare(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    // Check piece meshes first so clicking tall pieces (like King/Queen) picks their square cleanly
    const pieceList = Array.from(this.pieceMeshes.values());
    const pieceHits = this.raycaster.intersectObjects(pieceList, true);
    if (pieceHits.length > 0) {
      let obj = pieceHits[0].object;
      while (obj && !obj.userData.square) {
        obj = obj.parent;
      }
      if (obj && obj.userData.square) {
        return obj.userData.square;
      }
    }

    // Fallback to flat board surface intersection
    const boardHits = this.raycaster.intersectObject(this.boardMesh);
    if (boardHits.length > 0) {
      return worldToSquare(boardHits[0].point);
    }
    return null;
  }

  /**
   * Synchronize 3D pieces to the exact chess.js board state immediately (used on reset / initial load).
   */
  syncBoard(chess) {
    this.animations = [];
    for (const mesh of this.pieceMeshes.values()) {
      this.scene.remove(mesh);
    }
    this.pieceMeshes.clear();

    const board = chess.board();
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const cell = board[r][f];
        if (!cell) continue;
        const sq = indicesToSquare(f, r);
        const piece = this.pieceFactory.createPiece(cell.type, cell.color);
        piece.position.copy(squareToWorld(sq));
        piece.userData.square = sq;
        this.scene.add(piece);
        this.pieceMeshes.set(sq, piece);
      }
    }
  }

  /**
   * Animate a validated chess.js move smoothly with parabolic arc, castling rook slide,
   * promotion swap, and capture shatter particles.
   */
  animateMove(moveObj, chessAfterMove) {
    const { from, to, color, piece, captured, flags, promotion } = moveObj;
    const movingMesh = this.pieceMeshes.get(from);

    if (!movingMesh) {
      this.syncBoard(chessAfterMove);
      return;
    }

    // Handle captured piece (including en passant square)
    let capturedSq = to;
    if (flags && flags.includes('e')) {
      const toRank = parseInt(to[1], 10);
      capturedSq = to[0] + (color === 'w' ? toRank - 1 : toRank + 1);
    }

    const capturedMesh = captured ? this.pieceMeshes.get(capturedSq) : null;
    if (capturedMesh) {
      this.pieceMeshes.delete(capturedSq);
    }

    this.pieceMeshes.delete(from);
    movingMesh.userData.square = to;
    this.pieceMeshes.set(to, movingMesh);

    const startPos = movingMesh.position.clone();
    const endPos = squareToWorld(to);
    const isKnight = piece === 'n';
    const arcHeight = isKnight ? 1.35 : 0.34;
    const duration = isKnight ? 0.34 : 0.27;

    this.animations.push({
      mesh: movingMesh,
      startPos,
      endPos,
      arcHeight,
      elapsed: 0,
      duration,
      onMidpoint: () => {
        if (capturedMesh) {
          const capOrigin = capturedMesh.position.clone();
          this.scene.remove(capturedMesh);
          this.particles.emitCapture(capOrigin, color === 'w' ? 'b' : 'w', 46);
        }
      },
      midpointFired: false,
      onComplete: () => {
        if (promotion) {
          this.scene.remove(movingMesh);
          const promotedMesh = this.pieceFactory.createPiece(promotion, color);
          promotedMesh.position.copy(endPos);
          promotedMesh.userData.square = to;
          this.scene.add(promotedMesh);
          this.pieceMeshes.set(to, promotedMesh);
          this.particles.emitCapture(endPos, color, 24);
        }
      },
    });

    // Handle Castling Rook simultaneous glide
    if (flags && (flags.includes('k') || flags.includes('q'))) {
      let rookFrom, rookTo;
      if (to === 'g1') { rookFrom = 'h1'; rookTo = 'f1'; }
      else if (to === 'c1') { rookFrom = 'a1'; rookTo = 'd1'; }
      else if (to === 'g8') { rookFrom = 'h8'; rookTo = 'f8'; }
      else if (to === 'c8') { rookFrom = 'a8'; rookTo = 'd8'; }

      const rookMesh = rookFrom ? this.pieceMeshes.get(rookFrom) : null;
      if (rookMesh) {
        this.pieceMeshes.delete(rookFrom);
        rookMesh.userData.square = rookTo;
        this.pieceMeshes.set(rookTo, rookMesh);
        this.animations.push({
          mesh: rookMesh,
          startPos: rookMesh.position.clone(),
          endPos: squareToWorld(rookTo),
          arcHeight: 0.45,
          elapsed: 0,
          duration: 0.32,
          midpointFired: true,
        });
      }
    }
  }

  /**
   * Update the GLSL Thermal Control Field targets (smoothly lerped in render loop).
   */
  setThermalField(pressure, contention) {
    this.targetThermal.set(pressure);
    this.targetContention.set(contention);
    this._thermalDirty = true;
  }

  setThermalIntensity(val) {
    this.thermalMaterial.uniforms.uThermalIntensity.value = val;
  }

  /**
   * Trigger dynamic caustic surge on major evaluation swings.
   */
  triggerEvalSwing(magnitude01, evalBalance) {
    this.evalSwing = Math.min(1.0, Math.max(this.evalSwing, magnitude01));
    this.targetEvalBalance = Math.max(-1, Math.min(1, evalBalance));
  }

  setEvalBalance(evalBalance) {
    this.targetEvalBalance = Math.max(-1, Math.min(1, evalBalance));
  }

  /**
   * Update highlighted squares (selected, optional legal targets, last move, king in check, hint).
   */
  setSquareHighlights({
    selected = null,
    legalMoves = [],
    lastMove = null,
    checkSquare = null,
    showLegalHighlights = false,
    hintMove = null,
  }) {
    const states = this.squareStates;
    states.fill(0);

    // Clear 3D target & hint markers
    while (this.markerGroup.children.length > 0) {
      this.markerGroup.remove(this.markerGroup.children[0]);
    }
    while (this.hintGroup.children.length > 0) {
      this.hintGroup.remove(this.hintGroup.children[0]);
    }

    if (lastMove) {
      if (lastMove.from) states[squareToIndices(lastMove.from).idx] = 4;
      if (lastMove.to) states[squareToIndices(lastMove.to).idx] = 4;
    }

    if (hintMove && hintMove.from && hintMove.to) {
      states[squareToIndices(hintMove.from).idx] = 6;
      states[squareToIndices(hintMove.to).idx] = 7;

      const fromRing = new THREE.Mesh(this._hintGeomRing, this._hintMatFrom);
      const fromPos = squareToWorld(hintMove.from);
      fromRing.position.set(fromPos.x, 0.036, fromPos.z);
      this.hintGroup.add(fromRing);

      const toRing = new THREE.Mesh(this._hintGeomRing, this._hintMatTo);
      const toPos = squareToWorld(hintMove.to);
      toRing.position.set(toPos.x, 0.038, toPos.z);
      this.hintGroup.add(toRing);
    }

    if (checkSquare) {
      states[squareToIndices(checkSquare).idx] = 5;
    }

    if (selected) {
      states[squareToIndices(selected).idx] = 1;
    }

    if (showLegalHighlights) {
      for (const mv of legalMoves) {
        const { idx } = squareToIndices(mv.to);
        const isCap = Boolean(mv.captured || (mv.flags && mv.flags.includes('e')));
        states[idx] = isCap ? 3 : 2;

        const marker = new THREE.Mesh(
          isCap ? this._markerGeomCap : this._markerGeomQuiet,
          isCap ? this._markerMatCap : this._markerMatQuiet,
        );
        const pos = squareToWorld(mv.to);
        marker.position.set(pos.x, 0.032, pos.z);
        this.markerGroup.add(marker);
      }
    }

    // Immediately upload updated square states into GPU DataTexture
    const { stateData, stateTex } = this.thermalMaterial.userData;
    for (let i = 0; i < 64; i++) {
      stateData[i * 4 + 2] = Math.round((states[i] / 10) * 255);
    }
    stateTex.needsUpdate = true;
  }

  _getCameraPreset(color = this.orientation) {
    const w = this.container.clientWidth;
    const h = Math.max(1, this.container.clientHeight);
    const aspect = w / h;
    const isNarrow = w < 768 || aspect < 0.95;
    this._isNarrowViewport = isNarrow;
    const sign = color === 'w' ? 1 : -1;

    if (!isNarrow) {
      return {
        pos: new THREE.Vector3(0, 9.2, sign * 8.6),
        fogDensity: 0.022,
      };
    }

    // Pull mobile camera back smoothly based on viewport aspect so outer plinth edges never clip
    const tanHalfFov = Math.tan((this.camera.fov * Math.PI) / 360);
    const elevRad = (54 * Math.PI) / 180;
    const neededDist = 5.15 / (tanHalfFov * Math.max(0.42, aspect)) + 2.85;
    const dist = Math.max(13.5, Math.min(31.0, neededDist));
    const targetY = dist * Math.sin(elevRad);
    const targetZ = sign * dist * Math.cos(elevRad);

    return {
      pos: new THREE.Vector3(0, targetY, targetZ),
      fogDensity: Math.min(0.022, 0.022 * (12.6 / dist)),
    };
  }

  _applyResponsiveCamera(instant = true) {
    const { pos, fogDensity } = this._getCameraPreset(this.orientation);
    this.controls.maxDistance = Math.max(32.0, pos.length() + 6.0);
    if (this.scene.fog) {
      this.scene.fog.density = fogDensity;
    }
    if (instant) {
      this.cameraTransition = null;
      this.camera.position.copy(pos);
      this.controls.update();
    } else {
      this.cameraTransition = {
        startPos: this.camera.position.clone(),
        endPos: pos,
        elapsed: 0,
        duration: 0.65,
      };
    }
  }

  /**
   * Smoothly orbit camera to White or Black perspective.
   */
  setOrientation(color, instant = false) {
    this.orientation = color;
    this._applyResponsiveCamera(instant);
  }

  flipBoard() {
    this.setOrientation(this.orientation === 'w' ? 'b' : 'w');
    return this.orientation;
  }

  _animate() {
    this._rafId = requestAnimationFrame(() => this._animate());
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.elapsedTime;

    // 1. Update GLSL shader uniforms & smoothly lerp DataTextures
    const u = this.thermalMaterial.uniforms;
    u.uTime.value = elapsed;

    if (this._thermalDirty) {
      const lerpSpeed = Math.min(1, dt * 7.0);
      const { thermalData, stateData, thermalTex, stateTex } = this.thermalMaterial.userData;
      let maxDelta = 0;

      for (let i = 0; i < 64; i++) {
        const dtVal = this.targetThermal[i] - this.currentThermal[i];
        const dcVal = this.targetContention[i] - this.currentContention[i];
        this.currentThermal[i] += dtVal * lerpSpeed;
        this.currentContention[i] += dcVal * lerpSpeed;
        const absMax = Math.max(Math.abs(dtVal), Math.abs(dcVal));
        if (absMax > maxDelta) maxDelta = absMax;

        const rByte = Math.max(0, Math.min(255, Math.round((this.currentThermal[i] * 0.5 + 0.5) * 255)));
        const gByte = Math.max(0, Math.min(255, Math.round(this.currentContention[i] * 255)));
        const off = i * 4;
        thermalData[off] = rByte;
        thermalData[off + 1] = gByte;
        stateData[off] = rByte;
        stateData[off + 1] = gByte;
      }

      thermalTex.needsUpdate = true;
      stateTex.needsUpdate = true;
      if (maxDelta < 0.002) {
        this._thermalDirty = false;
      }
    }

    // Smoothly decay eval swing shockwave
    this.evalSwing = Math.max(0, this.evalSwing - dt * 0.48);
    u.uEvalSwing.value = this.evalSwing;
    u.uEvalBalance.value += (this.targetEvalBalance - u.uEvalBalance.value) * Math.min(1, dt * 4.0);

    // 2. Subtle hover pulse on 3D legal & hint markers
    if (this.markerGroup.children.length > 0) {
      const s = 1.0 + Math.sin(elapsed * 5.0) * 0.06;
      for (const m of this.markerGroup.children) {
        m.scale.setScalar(s);
      }
    }
    if (this.hintGroup.children.length > 0) {
      const s = 1.0 + Math.sin(elapsed * 5.6) * 0.08;
      for (const m of this.hintGroup.children) {
        m.scale.setScalar(s);
      }
    }

    // 3. Piece move interpolation
    for (let i = this.animations.length - 1; i >= 0; i--) {
      const anim = this.animations[i];
      anim.elapsed += dt;
      const t = Math.min(1, anim.elapsed / anim.duration);
      // Smoothstep cubic easing
      const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

      anim.mesh.position.lerpVectors(anim.startPos, anim.endPos, ease);
      anim.mesh.position.y += Math.sin(t * Math.PI) * anim.arcHeight;

      if (!anim.midpointFired && t >= 0.72) {
        anim.midpointFired = true;
        if (anim.onMidpoint) anim.onMidpoint();
      }

      if (t >= 1) {
        anim.mesh.position.copy(anim.endPos);
        if (anim.onComplete) anim.onComplete();
        this.animations.splice(i, 1);
      }
    }

    // 4. Camera orientation flip animation
    if (this.cameraTransition) {
      const ct = this.cameraTransition;
      ct.elapsed += dt;
      const t = Math.min(1, ct.elapsed / ct.duration);
      const ease = 1 - Math.pow(1 - t, 3);
      // Spherical arc around center so camera doesn't clip through board center
      const startAngle = Math.atan2(ct.startPos.x, ct.startPos.z);
      const endAngle = Math.atan2(ct.endPos.x, ct.endPos.z);
      let deltaAngle = endAngle - startAngle;
      while (deltaAngle > Math.PI) deltaAngle -= Math.PI * 2;
      while (deltaAngle < -Math.PI) deltaAngle += Math.PI * 2;
      const angle = startAngle + deltaAngle * ease;

      const startRad = Math.hypot(ct.startPos.x, ct.startPos.z);
      const endRad = Math.hypot(ct.endPos.x, ct.endPos.z);
      const radius = startRad + (endRad - startRad) * ease;
      const y = ct.startPos.y + (ct.endPos.y - ct.startPos.y) * ease;

      this.camera.position.set(Math.sin(angle) * radius, y, Math.cos(angle) * radius);
      if (t >= 1) this.cameraTransition = null;
    }

    // 5. Capture Particles & Controls
    this.particles.update(dt);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    cancelAnimationFrame(this._rafId);
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this._onPointerDown);
    dom.removeEventListener('pointermove', this._onPointerMove);
    dom.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('resize', this._onResize);
    this.controls.dispose();
    this.particles.dispose();
    this.pieceFactory.dispose();
    this.thermalMaterial.dispose();
    this.envTexture.dispose();
    this.renderer.dispose();
    if (dom.parentNode) dom.parentNode.removeChild(dom);
  }
}
