import * as THREE from 'three';

/**
 * GPU-friendly Capture Particle Burst System
 * Uses a single InstancedMesh draw call to emit sparkling metallic/obsidian shards
 * and thermal embers with gravity and board-surface bounce on captures.
 */
const MAX_PARTICLES = 160;

export class ParticleSystem {
  constructor(scene) {
    this.scene = scene;
    const geom = new THREE.OctahedronGeometry(0.065, 0);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      metalness: 0.65,
      roughness: 0.2,
      emissive: 0x222222,
      emissiveIntensity: 0.5,
    });

    this.mesh = new THREE.InstancedMesh(geom, mat, MAX_PARTICLES);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;

    this.particles = [];
    this.dummy = new THREE.Object3D();
    this.tempColor = new THREE.Color();

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        rotVel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        scale: 1,
      });
      this.dummy.scale.set(0, 0, 0);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, this.tempColor.setHex(0xffffff));
    }

    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    scene.add(this.mesh);
  }

  /**
   * Emit a shatter burst at a world position when a piece is captured.
   * @param {THREE.Vector3} origin
   * @param {'w'|'b'} capturedColor
   * @param {number} count
   */
  emitCapture(origin, capturedColor, count = 44) {
    let spawned = 0;
    const primaryPalette = capturedColor === 'w'
      ? [0xe2e8f0, 0x7dd3fc, 0x38bdf8, 0xffffff]
      : [0x252b3b, 0xf97316, 0xfb923c, 0xef4444];

    for (let i = 0; i < MAX_PARTICLES && spawned < count; i++) {
      const p = this.particles[i];
      if (p.active) continue;

      p.active = true;
      p.life = 0;
      p.maxLife = 0.55 + Math.random() * 0.55;
      p.scale = 0.55 + Math.random() * 0.95;

      const angle = Math.random() * Math.PI * 2;
      const speed = 1.6 + Math.random() * 3.8;
      p.pos.set(
        origin.x + (Math.random() - 0.5) * 0.35,
        origin.y + 0.25 + Math.random() * 0.55,
        origin.z + (Math.random() - 0.5) * 0.35,
      );
      p.vel.set(
        Math.cos(angle) * speed,
        2.4 + Math.random() * 3.6,
        Math.sin(angle) * speed,
      );
      p.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      p.rotVel.set(
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
      );

      const hex = primaryPalette[spawned % primaryPalette.length];
      this.mesh.setColorAt(i, this.tempColor.setHex(hex));
      spawned++;
    }

    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  update(dt) {
    let dirty = false;
    const gravity = -13.5;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;

      dirty = true;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      p.vel.y += gravity * dt;
      p.pos.addScaledVector(p.vel, dt);

      // Bounce off board surface (y = 0.04)
      if (p.pos.y < 0.04) {
        p.pos.y = 0.04;
        p.vel.y *= -0.45;
        p.vel.x *= 0.78;
        p.vel.z *= 0.78;
      }

      p.rot.x += p.rotVel.x * dt;
      p.rot.y += p.rotVel.y * dt;
      p.rot.z += p.rotVel.z * dt;

      const t = p.life / p.maxLife;
      const s = p.scale * (1.0 - t * t);

      this.dummy.position.copy(p.pos);
      this.dummy.rotation.copy(p.rot);
      this.dummy.scale.setScalar(Math.max(0.001, s));
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }

    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
