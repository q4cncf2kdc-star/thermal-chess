import * as THREE from 'three';

/**
 * Procedural 3D Chess Piece Factory
 * Zero external .glb dependencies — every piece is crafted with LatheGeometry
 * and ExtrudeGeometry using high-contrast brushed titanium (White) and
 * polished volcanic obsidian + bronze trim (Black) PBR materials.
 */

function toVec2(points) {
  return points.map(([x, y]) => new THREE.Vector2(x, y));
}

function makeLathe(points, segments = 24) {
  const geom = new THREE.LatheGeometry(toVec2(points), segments);
  geom.computeVertexNormals();
  return geom;
}

export class PieceFactory {
  constructor() {
    this.materials = {
      wMain: new THREE.MeshStandardMaterial({
        color: 0xe6ecf4,
        metalness: 0.76,
        roughness: 0.22,
        envMapIntensity: 1.35,
      }),
      wAccent: new THREE.MeshStandardMaterial({
        color: 0xbae6fd,
        metalness: 0.9,
        roughness: 0.14,
        emissive: 0x0ea5e9,
        emissiveIntensity: 0.12,
        envMapIntensity: 1.4,
      }),
      bMain: new THREE.MeshStandardMaterial({
        color: 0x161a24,
        metalness: 0.68,
        roughness: 0.15,
        envMapIntensity: 1.45,
      }),
      bAccent: new THREE.MeshStandardMaterial({
        color: 0xd97736,
        metalness: 0.88,
        roughness: 0.2,
        emissive: 0xea580c,
        emissiveIntensity: 0.14,
        envMapIntensity: 1.35,
      }),
    };

    this.geometries = this._buildGeometries();
  }

  _buildGeometries() {
    // --- PAWN ---
    const pawnBody = makeLathe([
      [0.0, 0.0],
      [0.32, 0.0],
      [0.33, 0.05],
      [0.29, 0.1],
      [0.23, 0.16],
      [0.16, 0.28],
      [0.13, 0.44],
      [0.19, 0.49],
      [0.13, 0.54],
      [0.11, 0.6],
      [0.18, 0.72],
      [0.15, 0.82],
      [0.08, 0.88],
      [0.0, 0.9],
    ], 32);

    const pawnRing = new THREE.TorusGeometry(0.155, 0.022, 12, 32);
    pawnRing.rotateX(Math.PI / 2);

    // --- ROOK ---
    const rookBody = makeLathe([
      [0.0, 0.0],
      [0.36, 0.0],
      [0.37, 0.06],
      [0.32, 0.13],
      [0.25, 0.2],
      [0.21, 0.36],
      [0.19, 0.68],
      [0.25, 0.75],
      [0.28, 0.81],
      [0.28, 0.92],
      [0.18, 0.92],
      [0.18, 0.86],
      [0.0, 0.86],
    ], 32);

    // Extruded battlement merlon
    const merlonShape = new THREE.Shape();
    merlonShape.moveTo(-0.058, 0);
    merlonShape.lineTo(0.058, 0);
    merlonShape.lineTo(0.05, 0.15);
    merlonShape.lineTo(-0.05, 0.15);
    merlonShape.closePath();

    const rookMerlon = new THREE.ExtrudeGeometry(merlonShape, {
      depth: 0.085,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.01,
      bevelSegments: 2,
    });
    rookMerlon.center();

    const rookRing = new THREE.TorusGeometry(0.245, 0.024, 12, 32);
    rookRing.rotateX(Math.PI / 2);

    // --- KNIGHT ---
    const knightBase = makeLathe([
      [0.0, 0.0],
      [0.36, 0.0],
      [0.37, 0.06],
      [0.32, 0.13],
      [0.25, 0.2],
      [0.23, 0.27],
      [0.25, 0.32],
      [0.20, 0.36],
      [0.0, 0.36],
    ], 32);

    // Sculpted modern Staunton horse head profile via ExtrudeGeometry
    const horseShape = new THREE.Shape();
    horseShape.moveTo(-0.18, 0.0);
    horseShape.lineTo(0.16, 0.0);
    horseShape.bezierCurveTo(0.18, 0.14, 0.14, 0.28, 0.08, 0.36);
    // Chest up to chin
    horseShape.lineTo(0.26, 0.44);
    // Muzzle / nose
    horseShape.lineTo(0.28, 0.54);
    horseShape.lineTo(0.14, 0.64);
    // Forehead & ears
    horseShape.lineTo(0.08, 0.78);
    horseShape.lineTo(-0.01, 0.72);
    horseShape.lineTo(-0.06, 0.81);
    horseShape.lineTo(-0.14, 0.68);
    // Flowing arched mane back down to base
    horseShape.bezierCurveTo(-0.24, 0.54, -0.25, 0.24, -0.18, 0.0);

    const knightHead = new THREE.ExtrudeGeometry(horseShape, {
      depth: 0.17,
      bevelEnabled: true,
      bevelThickness: 0.045,
      bevelSize: 0.032,
      bevelSegments: 4,
    });
    knightHead.translate(0, 0, -0.085);
    // Rotate so horse muzzle faces -Z by default (toward opponent for White)
    knightHead.rotateY(Math.PI / 2);
    knightHead.computeVertexNormals();

    const knightRing = new THREE.TorusGeometry(0.24, 0.022, 12, 32);
    knightRing.rotateX(Math.PI / 2);

    // --- BISHOP ---
    const bishopBody = makeLathe([
      [0.0, 0.0],
      [0.36, 0.0],
      [0.37, 0.06],
      [0.32, 0.13],
      [0.24, 0.2],
      [0.18, 0.36],
      [0.15, 0.62],
      [0.23, 0.69],
      [0.16, 0.76],
      [0.22, 0.90],
      [0.21, 1.02],
      [0.14, 1.15],
      [0.05, 1.24],
      [0.08, 1.29],
      [0.05, 1.35],
      [0.0, 1.37],
    ], 32);

    // Diagonal miter accent band
    const miterBladeShape = new THREE.Shape();
    miterBladeShape.moveTo(-0.018, -0.13);
    miterBladeShape.lineTo(0.018, -0.13);
    miterBladeShape.lineTo(0.018, 0.13);
    miterBladeShape.lineTo(-0.018, 0.13);
    miterBladeShape.closePath();

    const bishopSlot = new THREE.ExtrudeGeometry(miterBladeShape, {
      depth: 0.42,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.008,
      bevelSegments: 2,
    });
    bishopSlot.center();
    bishopSlot.rotateZ(0.45);

    const bishopRing = new THREE.TorusGeometry(0.215, 0.024, 12, 32);
    bishopRing.rotateX(Math.PI / 2);

    // --- QUEEN ---
    const queenBody = makeLathe([
      [0.0, 0.0],
      [0.39, 0.0],
      [0.40, 0.07],
      [0.34, 0.15],
      [0.25, 0.24],
      [0.19, 0.44],
      [0.16, 0.78],
      [0.26, 0.86],
      [0.19, 0.93],
      [0.25, 1.08],
      [0.29, 1.24],
      [0.22, 1.27],
      [0.14, 1.32],
      [0.08, 1.36],
      [0.10, 1.43],
      [0.05, 1.49],
      [0.0, 1.51],
    ], 36);

    const spikeShape = new THREE.Shape();
    spikeShape.moveTo(-0.045, 0);
    spikeShape.lineTo(0.045, 0);
    spikeShape.lineTo(0.012, 0.17);
    spikeShape.lineTo(-0.012, 0.17);
    spikeShape.closePath();

    const queenSpike = new THREE.ExtrudeGeometry(spikeShape, {
      depth: 0.04,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.006,
      bevelSegments: 2,
    });
    queenSpike.center();

    const queenRing = new THREE.TorusGeometry(0.25, 0.026, 12, 32);
    queenRing.rotateX(Math.PI / 2);

    // --- KING ---
    const kingBody = makeLathe([
      [0.0, 0.0],
      [0.41, 0.0],
      [0.42, 0.07],
      [0.36, 0.16],
      [0.27, 0.26],
      [0.21, 0.48],
      [0.18, 0.88],
      [0.28, 0.96],
      [0.21, 1.04],
      [0.27, 1.20],
      [0.31, 1.36],
      [0.24, 1.41],
      [0.10, 1.45],
      [0.0, 1.46],
    ], 36);

    // Extruded imperial cross finial
    const crossShape = new THREE.Shape();
    const w = 0.045;
    const h = 0.28;
    const armY = 0.15;
    const armW = 0.125;
    const armH = 0.042;
    crossShape.moveTo(-w, 0);
    crossShape.lineTo(w, 0);
    crossShape.lineTo(w, armY - armH);
    crossShape.lineTo(armW, armY - armH);
    crossShape.lineTo(armW, armY + armH);
    crossShape.lineTo(w, armY + armH);
    crossShape.lineTo(w, h);
    crossShape.lineTo(-w, h);
    crossShape.lineTo(-w, armY + armH);
    crossShape.lineTo(-armW, armY + armH);
    crossShape.lineTo(-armW, armY - armH);
    crossShape.lineTo(-w, armY - armH);
    crossShape.closePath();

    const kingCross = new THREE.ExtrudeGeometry(crossShape, {
      depth: 0.065,
      bevelEnabled: true,
      bevelThickness: 0.014,
      bevelSize: 0.012,
      bevelSegments: 2,
    });
    kingCross.translate(0, 0, -0.0325);
    kingCross.computeVertexNormals();

    const kingRing = new THREE.TorusGeometry(0.27, 0.028, 12, 32);
    kingRing.rotateX(Math.PI / 2);

    return {
      pawnBody, pawnRing,
      rookBody, rookMerlon, rookRing,
      knightBase, knightHead, knightRing,
      bishopBody, bishopSlot, bishopRing,
      queenBody, queenSpike, queenRing,
      kingBody, kingCross, kingRing,
    };
  }

  /**
   * Creates a complete 3D piece Group for type ('p','n','b','r','q','k') and color ('w','b').
   */
  createPiece(type, color) {
    const group = new THREE.Group();
    const mainMat = color === 'w' ? this.materials.wMain : this.materials.bMain;
    const accentMat = color === 'w' ? this.materials.wAccent : this.materials.bAccent;
    const g = this.geometries;

    const addPart = (geom, mat, pos = [0, 0, 0], rot = [0, 0, 0]) => {
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.rotation.set(rot[0], rot[1], rot[2]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      return mesh;
    };

    if (type === 'p') {
      addPart(g.pawnBody, mainMat);
      addPart(g.pawnRing, accentMat, [0, 0.49, 0]);
    } else if (type === 'r') {
      addPart(g.rookBody, mainMat);
      addPart(g.rookRing, accentMat, [0, 0.76, 0]);
      const count = 6;
      const radius = 0.235;
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2;
        addPart(
          g.rookMerlon,
          mainMat,
          [Math.cos(angle) * radius, 0.99, Math.sin(angle) * radius],
          [0, -angle + Math.PI / 2, 0],
        );
      }
    } else if (type === 'n') {
      addPart(g.knightBase, mainMat);
      addPart(g.knightRing, accentMat, [0, 0.30, 0]);
      const head = addPart(g.knightHead, mainMat, [0, 0.33, 0]);
      // Black knights face +Z (toward White); White knights face -Z (toward Black)
      if (color === 'b') {
        head.rotation.y = Math.PI;
      }
    } else if (type === 'b') {
      addPart(g.bishopBody, mainMat);
      addPart(g.bishopRing, accentMat, [0, 0.69, 0]);
      addPart(g.bishopSlot, accentMat, [0, 1.03, 0]);
    } else if (type === 'q') {
      addPart(g.queenBody, mainMat);
      addPart(g.queenRing, accentMat, [0, 0.86, 0]);
      const count = 8;
      const radius = 0.255;
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2;
        addPart(
          g.queenSpike,
          accentMat,
          [Math.cos(angle) * radius, 1.29, Math.sin(angle) * radius],
          [0, -angle + Math.PI / 2, 0],
        );
      }
    } else if (type === 'k') {
      addPart(g.kingBody, mainMat);
      addPart(g.kingRing, accentMat, [0, 0.96, 0]);
      addPart(g.kingCross, accentMat, [0, 1.44, 0]);
    }

    group.userData.pieceType = type;
    group.userData.pieceColor = color;
    return group;
  }

  dispose() {
    Object.values(this.geometries).forEach((geom) => geom.dispose());
    Object.values(this.materials).forEach((mat) => mat.dispose());
  }
}
