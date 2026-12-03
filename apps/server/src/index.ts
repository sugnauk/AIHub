import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { WebSocketServer, type WebSocket } from 'ws';
import { TASK_STATUSES, type ServerEvent, type TaskStatus } from '@aihub/shared';
import { DATA_DIR, MOCK, PORT, ROOT, loadConfig, publicConfig } from './config.ts';
import { bus } from './bus.ts';
import { Store } from './store.ts';
import { Hub } from './orchestrator/Hub.ts';

const cfg = loadConfig();
const store = new Store(path.join(DATA_DIR, MOCK ? 'state.mock.json' : 'state.json'));
const hub = new Hub(cfg, store);

if (MOCK && store.tasks.length === 0) {
  const [a, b] = cfg.projects;
  store.createTask({ projectId: a.id, title: 'Add booster pack opening animation', spec: 'Cards should flip one at a time with a rarity glow.', createdBy: 'human' });
  store.createTask({ projectId: b.id, title: 'Show bet history panel', spec: 'List the last 20 spins with their payouts.', createdBy: 'human' });
  store.createTask({ projectId: a.id, title: 'Balance army upkeep costs', spec: 'Upkeep should scale with army size, see docs/balance.md.', createdBy: 'human' });
}

const app = express();
app.use(express.json({ limit: '1mb' }));

const wrap = (fn: (req: express.Request, res: express.Response) => unknown) => async (req: express.Request, res: express.Response) => {
  try {
    const out = await fn(req, res);
    if (!res.headersSent) res.json(out ?? { ok: true });
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
};

app.get('/api/state', wrap(() => snapshot()));

app.post('/api/tasks', wrap((req) => {
  const { projectId, title, spec, status } = req.body ?? {};
  if (!title || !cfg.projects.some((p) => p.id === projectId)) throw new Error('projectId and title are required');
  return store.createTask({ projectId, title: String(title), spec: String(spec ?? ''), createdBy: 'human', status: status === 'backlog' ? 'backlog' : 'todo' });
}));

app.patch('/api/tasks/:id', wrap((req) => {
  const patch: Record<string, unknown> = {};
  const { title, spec, status, assignee } = req.body ?? {};
  if (title !== undefined) patch.title = String(title);
  if (spec !== undefined) patch.spec = String(spec);
  if (assignee !== undefined) patch.assignee = assignee || undefined;
  if (status !== undefined) {
    if (!TASK_STATUSES.includes(status)) throw new Error('bad status');
    patch.status = status as TaskStatus;
  }
  return store.updateTask(req.params.id, patch);
}));

app.delete('/api/tasks/:id', wrap((req) => store.deleteTask(req.params.id)));
app.post('/api/tasks/:id/merge', wrap((req) => hub.merge(req.params.id)));

app.post('/api/agents/:id/message', wrap((req) => hub.sendToAgent(req.params.id, String(req.body?.text ?? ''))));
app.post('/api/agents/:id/pause', wrap((req) => hub.pauseAgent(req.params.id, !!req.body?.paused)));
app.post('/api/agents/:id/stop', wrap((req) => hub.stopAgent(req.params.id)));

app.post('/api/office/message', wrap((req) => store.addMessage('human', 'office', String(req.body?.text ?? ''))));
app.post('/api/pause', wrap((req) => hub.setPaused(!!req.body?.paused)));

app.post('/api/meetings', wrap((req) => hub.startMeeting(String(req.body?.topic ?? ''), req.body?.projectId || undefined, Number(req.body?.rounds ?? 2))));
app.post('/api/meetings/stop', wrap(() => hub.endMeeting()));

// Serve the built web app if present (npm run build).
const dist = path.join(ROOT, 'apps/web/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

function snapshot(): ServerEvent {
  return {
    type: 'snapshot',
    config: publicConfig(cfg),
    tasks: [...store.tasks],
    agents: hub.statuses(),
    messages: [...store.messages].slice(-200),
    meetings: [...store.meetings].slice(-20),
    paused: hub.paused,
  };
}

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
const clients = new Set<WebSocket>();
wss.on('connection', (ws) => {
  clients.add(ws);
  ws.send(JSON.stringify(snapshot()));
  ws.on('close', () => clients.delete(ws));
});
bus.on('event', (ev: ServerEvent) => {
  const data = JSON.stringify(ev);
  for (const c of clients) if (c.readyState === c.OPEN) c.send(data);
});

// Localhost only: this server can drive agents that edit code and push to GitHub.
server.listen(PORT, '127.0.0.1', async () => {
  console.log(`AIHub server on http://127.0.0.1:${PORT}${MOCK ? ' (mock agents)' : ''}`);
  await hub.start();
});

const shutdown = () => {
  hub.stop();
  server.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
