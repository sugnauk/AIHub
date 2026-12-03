import * as THREE from 'three';
import type { AgentState, Task } from '@aihub/shared';
import { state, agentName } from '../state';
import { Avatar } from './Avatar';
import { Reaper, REAPER_APPEARS_AT, type ReaperTarget } from './Reaper';
import { BOARD, DESKS, DESK_SEATS, DOOR, IDLE_SPOTS, MEETING_SEATS, MEETING_TABLE, W, D, type Spot } from './layout';
import * as F from './furniture';
import { helperLook } from './sprites';

const PPU = 24; // low-res pixels per world unit (keeps sprite pixels 1:1 with screen pixels)
const WORK_STATES: AgentState[] = ['thinking', 'reading', 'typing', 'running', 'reviewing'];
const STATE_ICON: Record<AgentState, string> = {
  offline: '💤', idle: '', thinking: '💭', reading: '📖', typing: '⌨️', running: '▶️', reviewing: '🔍', meeting: '💬', blocked: '⚠️',
};

interface Bubble { el: HTMLElement; born: number; }
interface AgentView {
  avatar: Avatar;
  desk: number;
  tag: HTMLElement;
  bubbles: Bubble[];
  nextWanderAt: number;
  screen: THREE.Mesh;
  screenCtx: CanvasRenderingContext2D;
  screenTex: THREE.CanvasTexture;
}

interface HelperView {
  avatar: Avatar;
  tag: HTMLElement;
  parentId: string;
  leaving: boolean;
}

export type OfficeAction = { kind: 'agent'; id: string } | { kind: 'board'; projectId?: string } | { kind: 'meeting' };

export class Office {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
  readonly renderer: THREE.WebGLRenderer;
  private views = new Map<string, AgentView>();
  private helperViews = new Map<string, HelperView>();
  private pickables: THREE.Object3D[] = [];
  private target = new THREE.Vector3(W / 2 - 1, 0, D / 2 - 1);
  private pixelScale = 2;
  private clock = new THREE.Clock();
  private board!: ReturnType<typeof F.wallCanvas>;
  private arcadeCtx!: CanvasRenderingContext2D;
  private arcadeTex!: THREE.CanvasTexture;
  private raycaster = new THREE.Raycaster();
  private tmp = new THREE.Vector3();
  private reaper!: Reaper;
  private reaperTag!: HTMLElement;
  onAction: (a: OfficeAction) => void = () => {};

  constructor(private canvas: HTMLCanvasElement, private overlay: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false });
    this.renderer.setClearColor('#1b1d2b');
    this.scene.add(new THREE.AmbientLight('#ffffff', 1.45));
    const sun = new THREE.DirectionalLight('#fff4e0', 1.6);
    sun.position.set(3, 6, 4.5);
    this.scene.add(sun);
    this.buildOffice();
    this.buildReaper();
    this.fitScale();
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.bindInput();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  // ------------------------------------------------------------------ build
  private add(obj: THREE.Object3D, x: number, z: number, action?: string) {
    obj.position.x += x;
    obj.position.z += z;
    if (action) {
      obj.traverse((o) => (o.userData.action = action));
      this.pickables.push(obj);
    }
    this.scene.add(obj);
    return obj;
  }

  private buildOffice() {
    this.scene.add(F.buildRoom());

    // whiteboard / kanban
    this.board = F.wallCanvas(2.8, 1.3, 84, 39);
    this.board.mesh.position.set((BOARD.x0 + BOARD.x1) / 2, 1.55, -0.48);
    this.board.mesh.userData.action = 'board';
    this.pickables.push(this.board.mesh);
    this.scene.add(this.board.mesh);
    this.drawBoard();

    // project posters on the left wall (click = open board filtered to the project)
    const projects = state.config?.projects ?? [];
    projects.forEach((p, i) => {
      const poster = F.wallCanvas(0.95, 1.25, 24, 32);
      const z = i < 2 ? 3 + i * 1.25 : 7.6 + (i - 2) * 1.25;
      poster.mesh.rotation.y = Math.PI / 2;
      poster.mesh.position.set(-0.48, 1.5, z);
      this.drawPoster(poster.ctx, p.name, p.color, i);
      poster.tex.needsUpdate = true;
      poster.mesh.userData.action = `project:${p.id}`;
      this.pickables.push(poster.mesh);
      this.scene.add(poster.mesh);
    });

    // desks
    DESKS.forEach((d, i) => {
      const { group, screen } = F.desk();
      this.add(group, d.x, d.z);
      (screen.userData as { desk: number }).desk = i;
      this.add(F.chair('#3b4a6b', 'S'), d.x, d.z + 1);
    });

    // meeting table + chairs
    const mt = F.meetingTable(MEETING_TABLE.w, MEETING_TABLE.d);
    this.add(mt, MEETING_TABLE.x + MEETING_TABLE.w / 2 - 0.5, MEETING_TABLE.z + MEETING_TABLE.d / 2 - 0.5, 'meeting');
    const backFor = { SE: 'W', NW: 'E', SW: 'N', NE: 'S' } as const;
    for (const s of MEETING_SEATS) this.add(F.chair('#6b3b5a', backFor[s.facing]), s.x, s.z, 'meeting');

    this.add(F.coffeeCounter(), 15, 0);
    const arcadeCanvas = F.wallCanvas(1, 1, 22, 18);
    this.arcadeCtx = arcadeCanvas.ctx;
    this.arcadeTex = arcadeCanvas.tex;
    this.add(F.arcade(arcadeCanvas.tex), 0, 7);
    this.add(F.waterCooler(), 15, 9);
    this.add(F.sofa(3), 0, 10);
    this.add(F.coffeeTable(), 1, 10);
    this.add(F.bookshelf(), 0, 2);
    this.add(F.pingPong(), 12.5, 11);
    for (const [x, z] of [[0, 0], [15, 12], [7, 12], [15, 5]]) this.add(F.plant(), x, z);
  }

  private buildReaper() {
    this.reaper = new Reaper(PPU);
    this.scene.add(this.reaper.sprite, this.reaper.shadow);
    this.pickables.push(this.reaper.sprite);
    this.reaperTag = document.createElement('div');
    this.reaperTag.className = 'tag reaper-tag';
    this.reaperTag.addEventListener('click', () => this.reaper.target && this.onAction({ kind: 'agent', id: this.reaper.target }));
    this.overlay.appendChild(this.reaperTag);
  }

  /** The visible agent closest to its usage limit (sticky, so the reaper doesn't flip-flop). */
  private reaperTarget(): ReaperTarget | null {
    let best: ReaperTarget | null = null;
    for (const [id, v] of this.views) {
      const used = state.agents.get(id)?.usage?.used ?? 0;
      if (!v.avatar.sprite.visible || used < REAPER_APPEARS_AT) continue;
      const score = used + (id === this.reaper.target ? 0.05 : 0);
      if (!best || score > best.used + (best.id === this.reaper.target ? 0.05 : 0)) best = { id, pos: v.avatar.position, used };
    }
    return best;
  }

  private drawPoster(ctx: CanvasRenderingContext2D, name: string, color: string, i: number) {
    ctx.fillStyle = '#2b2233'; ctx.fillRect(0, 0, 24, 32);
    ctx.fillStyle = color; ctx.fillRect(1, 1, 22, 30);
    ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(1, 22, 22, 9);
    ctx.fillStyle = '#fff';
    if (i % 2 === 0) {
      // card fan
      for (let k = 0; k < 3; k++) { ctx.fillStyle = ['#fff', '#ffe28a', '#ffd0d0'][k]; ctx.fillRect(5 + k * 4, 5 + (k % 2), 7, 11); ctx.fillStyle = '#333'; ctx.fillRect(7 + k * 4, 8 + (k % 2), 3, 1); }
    } else {
      // wheel
      for (let a = 0; a < 12; a++) {
        ctx.fillStyle = a % 2 ? '#1d1d1d' : '#d33';
        if (a === 0) ctx.fillStyle = '#2a2';
        const ang = (a / 12) * Math.PI * 2;
        ctx.fillRect(Math.round(12 + Math.cos(ang) * 6) - 1, Math.round(11 + Math.sin(ang) * 6) - 1, 3, 3);
      }
      ctx.fillStyle = '#e6c34a'; ctx.fillRect(11, 10, 2, 2);
    }
    ctx.fillStyle = '#fff';
    ctx.font = '5px "Press Start 2P", monospace';
    ctx.textBaseline = 'top';
    const short = name.replace(/[^A-Za-z0-9 ]/g, '').split(' ').map((w) => w[0]).join('').slice(0, 4) || name.slice(0, 4);
    ctx.fillText(short.toUpperCase(), 3, 24);
  }

  drawBoard() {
    const { ctx, tex } = this.board;
    const w = 84, h = 39;
    ctx.fillStyle = '#9aa0ab'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#f7f7f2'; ctx.fillRect(1, 1, w - 2, h - 2);
    const cols: { label: string; statuses: Task['status'][]; color: string }[] = [
      { label: 'TODO', statuses: ['backlog', 'todo'], color: '#ffe066' },
      { label: 'DOING', statuses: ['in_progress', 'changes_requested'], color: '#8ecbff' },
      { label: 'REVIEW', statuses: ['in_review', 'ready_to_merge'], color: '#ffb0c8' },
      { label: 'DONE', statuses: ['done'], color: '#a8e6a1' },
    ];
    const tasks = [...state.tasks.values()].filter((t) => !state.projectFilter || t.projectId === state.projectFilter);
    const colW = Math.floor((w - 2) / cols.length);
    cols.forEach((c, i) => {
      const x = 1 + i * colW;
      if (i) { ctx.fillStyle = '#c9ccd3'; ctx.fillRect(x, 3, 1, h - 6); }
      ctx.fillStyle = '#4a4f5c'; ctx.fillRect(x + 3, 3, colW - 6, 1);
      const list = tasks.filter((t) => c.statuses.includes(t.status)).slice(0, 15);
      list.forEach((t, k) => {
        const px = x + 3 + (k % 3) * 6, py = 6 + Math.floor(k / 3) * 6;
        const color = state.config?.projects.find((p) => p.id === t.projectId)?.color;
        ctx.fillStyle = c.color; ctx.fillRect(px, py, 5, 5);
        ctx.fillStyle = color ?? '#999'; ctx.fillRect(px, py, 5, 1);
      });
    });
    tex.needsUpdate = true;
  }

  // ------------------------------------------------------------------ agents
  syncAgents() {
    const agents = state.config?.agents ?? [];
    agents.forEach((cfg, i) => {
      if (this.views.has(cfg.id)) return;
      const avatar = new Avatar(cfg.id, cfg.look, PPU, DOOR);
      this.scene.add(avatar.sprite, avatar.shadow);
      this.pickables.push(avatar.sprite);
      const tag = document.createElement('div');
      tag.className = 'tag';
      this.overlay.appendChild(tag);
      tag.addEventListener('click', () => this.onAction({ kind: 'agent', id: cfg.id }));
      const desk = i % DESKS.length;
      const screen = this.findScreen(desk);
      const sc = document.createElement('canvas');
      sc.width = 36; sc.height = 21;
      const screenCtx = sc.getContext('2d')!;
      const screenTex = new THREE.CanvasTexture(sc);
      screenTex.magFilter = screenTex.minFilter = THREE.NearestFilter;
      screenTex.colorSpace = THREE.SRGBColorSpace;
      (screen.material as THREE.MeshBasicMaterial).map = screenTex;
      (screen.material as THREE.MeshBasicMaterial).color.set('#ffffff');
      (screen.material as THREE.MeshBasicMaterial).needsUpdate = true;
      screen.userData.action = `agent:${cfg.id}`;
      this.pickables.push(screen);
      avatar.setVisible(false);
      this.views.set(cfg.id, { avatar, desk, tag, bubbles: [], nextWanderAt: 0, screen, screenCtx, screenTex });
    });
    for (const v of this.views.values()) this.applyState(v);
  }

  private findScreen(desk: number): THREE.Mesh {
    let found: THREE.Mesh | undefined;
    this.scene.traverse((o) => {
      if ((o.userData as { desk?: number }).desk === desk) found = o as THREE.Mesh;
    });
    return found!;
  }

  private meetingSeatFor(id: string): Spot {
    const m = [...state.meetings.values()].find((x) => x.status === 'running' && x.participants.includes(id));
    const idx = m ? m.participants.indexOf(id) : 0;
    return MEETING_SEATS[idx % MEETING_SEATS.length];
  }

  private occupied(except: string): Set<string> {
    const s = new Set<string>();
    for (const [id, v] of this.views) if (id !== except && v.avatar.goal) s.add(`${v.avatar.goal.x},${v.avatar.goal.z}`);
    return s;
  }

  /** Decide where an agent should be, based on its status. */
  private applyState(v: AgentView) {
    const st = state.agents.get(v.avatar.id);
    const s: AgentState = st?.state ?? 'offline';
    const prev = v.avatar.state;
    v.avatar.state = s;
    if (s === 'offline') {
      v.avatar.setVisible(false);
      v.avatar.teleport(DOOR);
      return;
    }
    if (prev === 'offline' || !v.avatar.sprite.visible) {
      v.avatar.teleport(DOOR);
      v.avatar.setVisible(true);
    }
    if (WORK_STATES.includes(s)) v.avatar.walkTo(DESK_SEATS[v.desk]);
    else if (s === 'blocked') v.avatar.walkTo({ ...DESK_SEATS[v.desk], sit: false });
    else if (s === 'meeting') v.avatar.walkTo(this.meetingSeatFor(v.avatar.id));
    else if (s === 'idle' && (WORK_STATES.includes(prev) || prev === 'meeting' || prev === 'blocked' || !v.avatar.goal)) this.wander(v);
  }

  private wander(v: AgentView) {
    const taken = this.occupied(v.avatar.id);
    const options = IDLE_SPOTS.filter((s) => !taken.has(`${s.x},${s.z}`) && !(v.avatar.goal && v.avatar.goal.x === s.x && v.avatar.goal.z === s.z));
    const spot = options[Math.floor(Math.random() * options.length)] ?? IDLE_SPOTS[0];
    v.avatar.walkTo(spot);
    v.nextWanderAt = performance.now() + 9000 + Math.random() * 12000;
  }

  // ------------------------------------------------------------------ helpers (temporary sub-agents)
  /** Spare desk for a helper (desks no agent uses), else a spot beside the parent's desk. */
  private helperSpot(parentId: string, except: string): Spot {
    const agentDesks = new Set([...this.views.values()].map((v) => v.desk));
    const taken = new Set([...this.helperViews.entries()].filter(([id, h]) => id !== except && !h.leaving && h.avatar.goal).map(([, h]) => `${h.avatar.goal!.x},${h.avatar.goal!.z}`));
    for (let i = 0; i < DESK_SEATS.length; i++) {
      const s = DESK_SEATS[i];
      if (!agentDesks.has(i) && !taken.has(`${s.x},${s.z}`)) return s;
    }
    const pd = this.views.get(parentId)?.desk ?? 0;
    const seat = DESK_SEATS[pd];
    return { x: Math.min(W - 1, seat.x + 1), z: seat.z, facing: 'NW' };
  }

  syncHelpers() {
    const live = new Map(state.helpers.map((h) => [h.id, h]));
    for (const h of state.helpers) {
      let v = this.helperViews.get(h.id);
      const parent = state.config?.agents.find((a) => a.id === h.parentId);
      if (!parent) continue;
      if (!v) {
        const avatar = new Avatar(`helper:${h.id}`, helperLook(h.name, parent.look), PPU, DOOR);
        avatar.sprite.scale.multiplyScalar(0.86); // juniors: a touch smaller
        avatar.sprite.userData.action = `agent:${h.parentId}`;
        this.scene.add(avatar.sprite, avatar.shadow);
        this.pickables.push(avatar.sprite);
        const tag = document.createElement('div');
        tag.className = 'tag helper-tag';
        tag.textContent = `🧑‍🔧 ${h.name} · ${parent.name}'s helper`;
        tag.title = `${h.role} helping ${parent.name}`;
        tag.style.setProperty('--accent', parent.look.shirt);
        tag.addEventListener('click', () => this.onAction({ kind: 'agent', id: h.parentId }));
        this.overlay.appendChild(tag);
        v = { avatar, tag, parentId: h.parentId, leaving: false };
        this.helperViews.set(h.id, v);
        this.say(h.parentId, `Welcome ${h.name}! You're on: ${state.tasks.get(h.taskId)?.title ?? 'your task'}.`);
      }
      v.leaving = false;
      const spot = this.helperSpot(h.parentId, h.id);
      if (h.state === 'working') {
        v.avatar.state = 'typing';
        if (!v.avatar.goal || v.avatar.goal.x !== spot.x || v.avatar.goal.z !== spot.z) v.avatar.walkTo(spot);
      } else {
        v.avatar.state = 'idle'; // waiting for a slot: stand by the parent's desk
        const seat = DESK_SEATS[this.views.get(h.parentId)?.desk ?? 0];
        v.avatar.walkTo({ x: Math.min(W - 1, seat.x + 1), z: seat.z + 1, facing: 'NW' });
      }
    }
    for (const [id, v] of this.helperViews) {
      if (live.has(id) || v.leaving) continue;
      v.leaving = true;
      v.avatar.state = 'idle';
      v.avatar.walkTo(DOOR);
    }
  }

  private removeHelper(id: string, v: HelperView) {
    this.scene.remove(v.avatar.sprite, v.avatar.shadow);
    this.pickables = this.pickables.filter((o) => o !== v.avatar.sprite);
    v.avatar.tex.dispose();
    v.tag.remove();
    this.helperViews.delete(id);
  }

  onAgentStatus(id: string) {
    const v = this.views.get(id);
    if (v) this.applyState(v);
  }

  onMeetingChange() {
    for (const v of this.views.values()) if (v.avatar.state === 'meeting') this.applyState(v);
  }

  /** Habbo-style speech bubble above an agent. */
  say(id: string, text: string) {
    const v = this.views.get(id);
    if (!v || !v.avatar.sprite.visible) return;
    const el = document.createElement('div');
    el.className = 'bubble';
    const name = document.createElement('b');
    name.textContent = agentName(id) + ': ';
    const body = document.createElement('span');
    body.textContent = text.length > 140 ? text.slice(0, 139) + '…' : text;
    el.append(name, body);
    const color = state.config?.agents.find((a) => a.id === id)?.look.shirt;
    if (color) el.style.setProperty('--accent', color);
    this.overlay.appendChild(el);
    v.bubbles.unshift({ el, born: performance.now() });
    if (v.bubbles.length > 2) v.bubbles.pop()!.el.remove();
    v.avatar.talk(Math.min(6000, 1200 + text.length * 30));
  }

  // ------------------------------------------------------------------ loop
  private frame() {
    const dt = Math.min(this.clock.getDelta(), 0.1);
    const now = performance.now();
    for (const v of this.views.values()) {
      v.avatar.update(dt);
      if (v.avatar.state === 'idle' && !v.avatar.moving && now > v.nextWanderAt) this.wander(v);
      this.drawScreen(v, now);
    }
    for (const [id, h] of this.helperViews) {
      h.avatar.update(dt);
      if (h.leaving && h.avatar.atGoal) this.removeHelper(id, h);
    }
    this.reaper.update(dt, this.reaperTarget());
    this.drawArcade(now);
    this.renderer.render(this.scene, this.camera);
    this.updateOverlay(now);
  }

  private drawScreen(v: AgentView, now: number) {
    const ctx = v.screenCtx;
    const s = v.avatar.state;
    const seated = v.avatar.atGoal && v.avatar.sitting;
    const active = seated && WORK_STATES.includes(s);
    const frame = Math.floor(now / 160);
    if ((v.screen.userData.lastFrame === frame && active) || (!active && v.screen.userData.lastFrame === -1)) return;
    v.screen.userData.lastFrame = active ? frame : -1;
    if (!active) {
      ctx.fillStyle = '#10141f'; ctx.fillRect(0, 0, 36, 21);
      ctx.fillStyle = '#1e2638'; ctx.fillRect(15, 8, 6, 5);
      v.screenTex.needsUpdate = true;
      return;
    }
    const bg = s === 'running' ? '#0a1a0f' : s === 'reviewing' ? '#1a1030' : '#141a2e';
    ctx.fillStyle = bg; ctx.fillRect(0, 0, 36, 21);
    const palette = s === 'running' ? ['#4ade80', '#86efac', '#22c55e'] : ['#7dd3fc', '#f9a8d4', '#fde68a', '#c4b5fd', '#a7f3d0'];
    const scroll = s === 'reading' || s === 'reviewing' ? Math.floor(frame / 3) : frame;
    for (let row = 0; row < 7; row++) {
      const seed = (row + scroll) * 9301 + v.desk * 49297;
      const indent = (seed >> 3) % 4;
      const len = 4 + ((seed >> 5) % 22);
      ctx.fillStyle = palette[(seed >> 2) % palette.length];
      ctx.fillRect(2 + indent * 2, 1 + row * 3, Math.min(len, 32 - indent * 2), 1);
    }
    if (s === 'typing' && frame % 2) { ctx.fillStyle = '#fff'; ctx.fillRect(30, 19, 2, 1); }
    v.screenTex.needsUpdate = true;
  }

  private drawArcade(now: number) {
    const f = Math.floor(now / 200);
    if (this.arcadeTex.userData.f === f) return;
    this.arcadeTex.userData.f = f;
    const ctx = this.arcadeCtx;
    ctx.fillStyle = '#05030f'; ctx.fillRect(0, 0, 22, 18);
    for (let i = 0; i < 6; i++) { ctx.fillStyle = ['#f43f5e', '#facc15', '#22d3ee'][i % 3]; ctx.fillRect(2 + i * 3, 2 + ((f + i) % 2), 2, 2); }
    ctx.fillStyle = '#a3e635'; ctx.fillRect(2 + (f % 16), 14, 4, 2);
    ctx.fillStyle = '#fff'; ctx.fillRect(4 + ((f * 3) % 14), 12 - (f % 8), 1, 1);
    this.arcadeTex.needsUpdate = true;
  }

  private toScreen(world: THREE.Vector3): { x: number; y: number } {
    const p = this.tmp.copy(world).project(this.camera);
    const r = this.canvas.getBoundingClientRect();
    return { x: ((p.x + 1) / 2) * r.width, y: ((1 - p.y) / 2) * r.height };
  }

  private updateOverlay(now: number) {
    const head = new THREE.Vector3();
    for (const h of this.helperViews.values()) {
      const { x, y } = this.toScreen(h.avatar.headPosition(head));
      h.tag.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -100%)`;
    }
    const victim = this.reaper.target;
    const usage = victim ? state.agents.get(victim)?.usage : undefined;
    this.reaperTag.style.display = victim && usage ? '' : 'none';
    if (victim && usage) {
      const left = usage.resetsAt ? Math.max(0, usage.resetsAt - Date.now()) : 0;
      const hh = Math.floor(left / 3600e3), mm = Math.floor((left % 3600e3) / 60e3);
      const label = `💀 ${agentName(victim)} ${usage.limitHit ? 'out of credits' : `${Math.round(usage.used * 100)}%`}${usage.resetsAt ? ` · ⌛${hh}h${String(mm).padStart(2, '0')}` : ''}`;
      if (this.reaperTag.textContent !== label) this.reaperTag.textContent = label;
      this.reaperTag.title = `Estimated use of ${agentName(victim)}'s 5-hour window: ${usage.activeMinutes} of ~${usage.budgetMinutes} active minutes.`;
      const { x, y } = this.toScreen(this.reaper.headPosition(head));
      this.reaperTag.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -100%)`;
    }
    for (const [id, v] of this.views) {
      const visible = v.avatar.sprite.visible;
      v.tag.style.display = visible ? '' : 'none';
      if (!visible) {
        for (const b of v.bubbles) b.el.remove();
        v.bubbles = [];
        continue;
      }
      const { x, y } = this.toScreen(v.avatar.headPosition(head));
      const st = state.agents.get(id);
      const icon = STATE_ICON[v.avatar.state];
      const asking = state.proposals.some((p) => p.parentId === id);
      const label = `${icon ? icon + ' ' : ''}${agentName(id)}${st?.paused ? ' ⏸' : ''}${asking ? ' 🙋' : ''}`;
      if (v.tag.textContent !== label) v.tag.textContent = label;
      v.tag.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -100%)`;
      let offset = 22;
      v.bubbles = v.bubbles.filter((b) => {
        const age = now - b.born;
        if (age > 8000) {
          b.el.remove();
          return false;
        }
        const rise = Math.min(age / 400, 1) * 8;
        b.el.style.opacity = age > 6800 ? String(1 - (age - 6800) / 1200) : '1';
        const half = b.el.offsetWidth / 2;
        const bx = Math.min(Math.max(x, half + 4), this.overlay.clientWidth - half - 4);
        b.el.style.transform = `translate(${Math.round(bx)}px, ${Math.round(y - offset - rise)}px) translate(-50%, -100%)`;
        b.el.classList.toggle('no-tail', Math.abs(bx - x) > half - 10);
        offset += b.el.offsetHeight + 4;
        return true;
      });
    }
  }

  // ------------------------------------------------------------------ camera / input
  private fitScale() {
    const w = window.innerWidth - 340, h = window.innerHeight - 50;
    this.pixelScale = Math.max(2, Math.min(4, Math.floor(Math.min(w / 520, h / 360))));
  }

  zoom(delta: number) {
    this.pixelScale = Math.max(1, Math.min(6, this.pixelScale + delta));
    this.resize();
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setPixelRatio(1 / this.pixelScale);
    this.renderer.setSize(w, h, false);
    const bw = Math.floor(w / this.pixelScale), bh = Math.floor(h / this.pixelScale);
    const hw = bw / PPU / 2, hh = bh / PPU / 2;
    this.camera.left = -hw; this.camera.right = hw; this.camera.top = hh; this.camera.bottom = -hh;
    this.camera.updateProjectionMatrix();
    this.placeCamera();
  }

  private placeCamera() {
    // 2:1 dimetric (classic pixel-art isometric): 30° pitch, 45° yaw.
    const pitch = Math.PI / 6, yaw = Math.PI / 4, dist = 60;
    // snap the target to the pixel grid to avoid shimmering while panning
    const unit = 1 / PPU;
    const t = this.target;
    this.camera.position.set(t.x + Math.cos(pitch) * Math.sin(yaw) * dist, t.y + Math.sin(pitch) * dist, t.z + Math.cos(pitch) * Math.cos(yaw) * dist);
    this.camera.lookAt(t);
    this.camera.updateMatrixWorld();
    void unit;
  }

  private bindInput() {
    let drag: { x: number; y: number; moved: boolean } | null = null;
    this.canvas.addEventListener('pointerdown', (e) => {
      drag = { x: e.clientX, y: e.clientY, moved: false };
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (drag) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
        if (drag.moved) {
          drag.x = e.clientX; drag.y = e.clientY;
          const k = 1 / (PPU * this.pixelScale);
          // screen right = (+x, -z)/√2 ; screen down ≈ (+x, +z)/√2 scaled by 1/sin(30°)
          const right = new THREE.Vector3(1, 0, -1).normalize();
          const down = new THREE.Vector3(1, 0, 1).normalize();
          this.target.addScaledVector(right, -dx * k).addScaledVector(down, -dy * k * 2);
          this.placeCamera();
        }
      } else {
        this.canvas.style.cursor = this.pick(e) ? 'pointer' : 'grab';
      }
    });
    this.canvas.addEventListener('pointerup', (e) => {
      const wasDrag = drag?.moved;
      drag = null;
      if (wasDrag) return;
      const action = this.pick(e);
      if (!action) return;
      if (action === 'reaper') { if (this.reaper.target) this.onAction({ kind: 'agent', id: this.reaper.target }); }
      else if (action.startsWith('agent:')) this.onAction({ kind: 'agent', id: action.slice(6) });
      else if (action === 'board') this.onAction({ kind: 'board' });
      else if (action.startsWith('project:')) this.onAction({ kind: 'board', projectId: action.slice(8) });
      else if (action === 'meeting') this.onAction({ kind: 'meeting' });
    });
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom(e.deltaY < 0 ? 1 : -1);
    }, { passive: false });
  }

  private pick(e: PointerEvent | MouseEvent): string | null {
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickables, true);
    for (const h of hits) {
      if (h.object instanceof THREE.LineSegments) continue;
      const a = h.object.userData.action as string | undefined;
      if (a) return a;
    }
    return null;
  }
}
