import * as THREE from 'three';
import type { AgentLook, AgentState } from '@aihub/shared';
import { COLS, FRAMES, FRAME_H, FRAME_W, ROWS, makeSpriteSheet, pixelTexture } from './sprites';
import { findPath, type Tile } from './pathfind';
import { D, W, isBlocked, type Facing, type Spot } from './layout';

const SPEED = 2.4; // tiles / second

export class Avatar {
  readonly sprite: THREE.Sprite;
  readonly shadow: THREE.Mesh;
  readonly tex: THREE.CanvasTexture;
  tile: Tile;
  facing: Facing = 'SE';
  sitting = false;
  seatY = 0;
  path: Tile[] = [];
  goal: Spot | null = null;
  state: AgentState = 'offline';
  talkingUntil = 0;
  arrivedAt = 0;
  private t = Math.random() * 10;
  private pos = new THREE.Vector3();
  private blinkAt = 2 + Math.random() * 4;

  constructor(readonly id: string, look: AgentLook, ppu: number, start: Spot) {
    this.tex = pixelTexture(makeSpriteSheet(look));
    this.tex.repeat.set(1 / COLS, 1 / ROWS);
    const mat = new THREE.SpriteMaterial({ map: this.tex, alphaTest: 0.5, transparent: false });
    this.sprite = new THREE.Sprite(mat);
    this.sprite.center.set(0.5, 0.02);
    this.sprite.scale.set(FRAME_W / ppu, FRAME_H / ppu, 1);
    this.sprite.userData.action = `agent:${id}`;
    this.shadow = new THREE.Mesh(new THREE.CircleGeometry(0.28, 12), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.22, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2;
    this.tile = [start.x, start.z];
    this.pos.set(start.x, 0, start.z);
    this.facing = start.facing;
    this.sync();
  }

  get position() {
    return this.pos;
  }
  get moving() {
    return this.path.length > 0;
  }
  get atGoal() {
    return !!this.goal && !this.moving && this.tile[0] === this.goal.x && this.tile[1] === this.goal.z;
  }

  setVisible(v: boolean) {
    this.sprite.visible = v;
    this.shadow.visible = v;
  }

  teleport(spot: Spot) {
    this.tile = [spot.x, spot.z];
    this.pos.set(spot.x, 0, spot.z);
    this.path = [];
    this.goal = null;
    this.sitting = false;
    this.facing = spot.facing;
  }

  walkTo(spot: Spot): boolean {
    if (this.goal && this.goal.x === spot.x && this.goal.z === spot.z) return true;
    // the goal tile itself may be furniture we sit on (sofa); allow it explicitly
    const blocked = (x: number, z: number) => isBlocked(x, z) && !(x === spot.x && z === spot.z);
    const from: Tile = [Math.round(this.pos.x), Math.round(this.pos.z)];
    const p = findPath(W, D, blocked, from, [spot.x, spot.z]);
    if (!p) return false;
    this.goal = spot;
    this.path = p;
    this.sitting = false;
    return true;
  }

  talk(ms = 2500) {
    this.talkingUntil = performance.now() + ms;
  }

  update(dt: number) {
    this.t += dt;
    if (this.path.length) {
      const [nx, nz] = this.path[0];
      const dx = nx - this.pos.x;
      const dz = nz - this.pos.z;
      const dist = Math.hypot(dx, dz);
      if (Math.abs(dx) > 0.01) this.facing = dx > 0 ? 'SE' : 'NW';
      else if (Math.abs(dz) > 0.01) this.facing = dz > 0 ? 'SW' : 'NE';
      const stepLen = SPEED * dt;
      if (dist <= stepLen) {
        this.pos.x = nx;
        this.pos.z = nz;
        this.tile = [nx, nz];
        this.path.shift();
        if (!this.path.length && this.goal) {
          this.facing = this.goal.facing;
          this.sitting = !!this.goal.sit;
          this.seatY = this.goal.seatY ?? 0;
          this.arrivedAt = performance.now();
        }
      } else {
        this.pos.x += (dx / dist) * stepLen;
        this.pos.z += (dz / dist) * stepLen;
      }
    }
    this.sync();
  }

  private frame(): number {
    const talking = performance.now() < this.talkingUntil;
    if (this.path.length) return FRAMES.walk[Math.floor(this.t * 8) % 4];
    if (this.sitting) {
      if (talking) return Math.floor(this.t * 6) % 2 ? FRAMES.sitTalk : FRAMES.sit;
      if (this.state === 'typing' || this.state === 'running') return FRAMES.type[Math.floor(this.t * 7) % 2];
      return FRAMES.sit;
    }
    if (talking) return Math.floor(this.t * 6) % 2 ? FRAMES.talk : FRAMES.idle;
    if (this.t % this.blinkAt < 0.15) return FRAMES.blink;
    return FRAMES.idle;
  }

  private sync() {
    const back = this.facing === 'NE' || this.facing === 'NW';
    const mirror = this.facing === 'SW' || this.facing === 'NW';
    const col = this.frame();
    const row = back ? 1 : 0;
    this.tex.repeat.x = (mirror ? -1 : 1) / COLS;
    this.tex.offset.x = (mirror ? col + 1 : col) / COLS;
    this.tex.offset.y = 1 - (row + 1) / ROWS;
    const y = this.sitting ? this.seatY : 0;
    this.sprite.position.set(this.pos.x, y, this.pos.z);
    this.shadow.position.set(this.pos.x, 0.012, this.pos.z);
  }

  /** world position of the top of the head, for UI anchoring */
  headPosition(out = new THREE.Vector3()) {
    return out.set(this.pos.x, (this.sitting ? this.seatY : 0) + this.sprite.scale.y + 0.05, this.pos.z);
  }
}
