import * as THREE from 'three';
import { REAPER_FRAMES, REAPER_H, REAPER_W, makeReaperSheet, pixelTexture } from './sprites';
import { D, W } from './layout';

/** Below this share of the 5-hour window the reaper stays away. */
export const REAPER_APPEARS_AT = 0.15;
const SPEED = 0.55; // tiles per second: slow and inevitable
const CLOSEST = 0.85; // tiles from the agent when the limit is reached
const FARTHEST = 7;
const CORNERS = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(W - 1, 0, 0), new THREE.Vector3(0, 0, D - 1), new THREE.Vector3(W - 1, 0, D - 1)];

export interface ReaperTarget {
  id: string;
  pos: THREE.Vector3;
  used: number;
}

/**
 * A grim reaper that drifts towards whichever agent has used most of its 5-hour window.
 * It starts in the far corner of the room and closes in as usage rises; at the limit it
 * floats right beside the agent, beckoning. When the window resets it drifts away and fades.
 */
export class Reaper {
  readonly sprite: THREE.Sprite;
  readonly shadow: THREE.Mesh;
  private tex: THREE.CanvasTexture;
  private mat: THREE.SpriteMaterial;
  private pos = new THREE.Vector3(0, 0, D - 1);
  private corner = CORNERS[2];
  private targetId: string | null = null;
  private t = 0;
  private opacity = 0;
  private mirror = false;
  closeness = 0; // 0 = far corner, 1 = at the agent's shoulder

  constructor(ppu: number) {
    this.tex = pixelTexture(makeReaperSheet());
    this.tex.repeat.set(1 / REAPER_FRAMES, 1);
    this.mat = new THREE.SpriteMaterial({ map: this.tex, transparent: true, alphaTest: 0.02, opacity: 0, depthWrite: false });
    this.sprite = new THREE.Sprite(this.mat);
    this.sprite.center.set(0.5, 0.02);
    this.sprite.scale.set(REAPER_W / ppu, REAPER_H / ppu, 1);
    this.sprite.renderOrder = 2;
    this.sprite.userData.action = 'reaper';
    this.shadow = new THREE.Mesh(new THREE.CircleGeometry(0.3, 12), new THREE.MeshBasicMaterial({ color: '#12001f', transparent: true, opacity: 0, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2;
    this.sprite.visible = this.shadow.visible = false;
  }

  get target() {
    return this.opacity > 0.05 ? this.targetId : null;
  }

  update(dt: number, target: ReaperTarget | null) {
    this.t += dt;
    const active = !!target && target.used >= REAPER_APPEARS_AT;
    if (target && target.id !== this.targetId) {
      this.targetId = target.id;
      // lurk in the room corner farthest from the victim
      this.corner = CORNERS.reduce((best, c) => (c.distanceTo(target.pos) > best.distanceTo(target.pos) ? c : best));
      if (this.opacity < 0.05) this.pos.copy(this.corner);
    }

    let desired = this.corner;
    if (active) {
      const k = Math.min(1, (target!.used - REAPER_APPEARS_AT) / (1 - REAPER_APPEARS_AT));
      const toCorner = this.corner.clone().sub(target!.pos).setY(0);
      const span = Math.min(FARTHEST, toCorner.length());
      const dist = CLOSEST + (1 - k) * Math.max(0, span - CLOSEST);
      desired = target!.pos.clone().setY(0).add(toCorner.normalize().multiplyScalar(dist));
      desired.x = Math.max(0, Math.min(W - 1, desired.x));
      desired.z = Math.max(0, Math.min(D - 1, desired.z));
      this.closeness = k;
    } else {
      this.closeness = 0;
    }

    // glide (ghosts ignore furniture)
    const d = desired.clone().sub(this.pos).setY(0);
    const len = d.length();
    // slow and steady, but it catches up if the victim wanders off
    const step = SPEED * dt * (active ? 1 + Math.min(2, Math.max(0, len - 1.5) / 2) : 2);
    if (len > step) this.pos.addScaledVector(d, step / len);
    else this.pos.copy(desired);

    // fade in when hunting; fade out once back in the corner with nobody to haunt
    const want = active ? 1 : len < 0.3 ? 0 : this.opacity;
    this.opacity += Math.sign(want - this.opacity) * Math.min(Math.abs(want - this.opacity), dt * 0.6);
    this.mat.opacity = this.opacity;
    (this.shadow.material as THREE.MeshBasicMaterial).opacity = 0.3 * this.opacity;
    this.sprite.visible = this.shadow.visible = this.opacity > 0.01;

    // face the victim (screen-right is +x / −z)
    if (target) {
      const sx = target.pos.x - this.pos.x - (target.pos.z - this.pos.z);
      if (Math.abs(sx) > 0.2) this.mirror = sx < 0;
    }
    const beckon = active && this.closeness > 0.8;
    const frame = (beckon ? 2 : 0) + (Math.floor(this.t * 3) % 2);
    this.tex.repeat.x = (this.mirror ? -1 : 1) / REAPER_FRAMES;
    this.tex.offset.x = (this.mirror ? frame + 1 : frame) / REAPER_FRAMES;

    const bob = 0.18 + Math.sin(this.t * 2.2) * 0.06;
    this.sprite.position.set(this.pos.x, bob, this.pos.z);
    this.shadow.position.set(this.pos.x, 0.011, this.pos.z);
    this.shadow.scale.setScalar(1 - Math.sin(this.t * 2.2) * 0.08);
  }

  headPosition(out = new THREE.Vector3()) {
    return out.set(this.pos.x, this.sprite.position.y + this.sprite.scale.y + 0.05, this.pos.z);
  }
}
