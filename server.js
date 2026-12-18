// server.js
import express from 'express';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: true }, pingInterval: 25000, pingTimeout: 20000 });
const PORT = process.env.PORT || 3000;
const rooms = new Map();
const WORDS = ['amber','apex','arrow','atlas','blaze','comet','delta','drift','eagle','ember','falcon','flash','forest','frost','ghost','glory','gold','harbor','hazel','hero','jade','jet','karma','laser','legend','lunar','maple','marble','meteor','midnight','mint','monsoon','nebula','ocean','onyx','orbit','panda','phoenix','pilot','pixel','planet','racer','rapid','raven','rocket','saffron','shadow','silver','solar','spark','speed','spirit','storm','sunset','tiger','turbo','velvet','violet','wave','whisper','wild','zenith'];

app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (_req, res) => res.json({ ok: true, rooms: rooms.size }));

function makeCode() {
  let code;
  do { code = Array.from({ length: 5 }, () => WORDS[Math.floor(Math.random() * WORDS.length)]).join('-'); } while (rooms.has(code));
  return code;
}
function roomSummary(code) {
  const room = rooms.get(code);
  return { code, players: room?.players.size || 0, started: !!room?.started };
}
function leaveRoom(socket) {
  const code = socket.data.room;
  if (!code) return;
  const room = rooms.get(code);
  if (room) {
    room.players.delete(socket.id);
    socket.to(code).emit('player-left', { id: socket.id, players: room.players.size });
    io.to(code).emit('room-update', roomSummary(code));
    if (room.players.size === 0) rooms.delete(code);
  }
  socket.leave(code);
  socket.data.room = null;
}
function sanitizeState(id, state, fallbackName = 'RACER') {
  const n = (v, min, max, d = 0) => (Number.isFinite(Number(v)) ? Math.max(min, Math.min(max, Number(v))) : d);
  return {
    id,
    name: String(state?.name || fallbackName).slice(0, 16),
    x: n(state?.x, -10000, 10000),
    y: n(state?.y, -200, 500),
    z: n(state?.z, -10000, 10000),
    vy: n(state?.vy, -200, 200),
    heading: n(state?.heading, -Math.PI * 4, Math.PI * 4),
    speed: n(state?.speed, 0, 620),
    progress: n(state?.progress, -1, 12),
    subRoad: Number.isInteger(state?.subRoad) ? state.subRoad : -1,
    boostedAt: n(state?.boostedAt, 0, Date.now() + 10000),
    ts: Date.now()
  };
}

io.on('connection', socket => {
  socket.on('create-room', callback => {
    leaveRoom(socket);
    const code = makeCode();
    const players = new Map();
    players.set(socket.id, { name: 'HOST', state: null });
    rooms.set(code, { host: socket.id, players, started: false, seed: Math.floor(Math.random() * 1e9) });
    socket.join(code);
    socket.data.room = code;
    callback?.({ ok: true, ...roomSummary(code), seed: rooms.get(code).seed });
    io.to(code).emit('room-update', roomSummary(code));
  });

  socket.on('join-room', (rawCode, callback) => {
    const code = String(rawCode || '').toLowerCase().trim().replace(/[^a-z-]/g, '');
    const room = rooms.get(code);
    if (!room) { callback?.({ ok: false, error: 'Room not found. Ask the host to create a new room.' }); return; }
    if (room.players.size >= 8) { callback?.({ ok: false, error: 'This room is full (maximum 8 players).' }); return; }
    leaveRoom(socket);
    room.players.set(socket.id, { name: 'RACER', state: null });
    socket.join(code);
    socket.data.room = code;
    const roster = [...room.players.entries()].filter(([id]) => id !== socket.id && pState(room, id)).map(([id, p]) => p.state);
    callback?.({ ok: true, ...roomSummary(code), seed: room.seed, roster });
    socket.to(code).emit('player-joined', { id: socket.id, name: 'A friend', players: room.players.size });
    io.to(code).emit('room-update', roomSummary(code));
  });

  socket.on('start-race', () => {
    const code = socket.data.room;
    const room = rooms.get(code);
    if (room && room.host === socket.id) { room.started = true; io.to(code).emit('race-start'); }
  });

  socket.on('player-state', state => {
    const code = socket.data.room;
    const room = rooms.get(code);
    if (!room || !state || typeof state !== 'object') return;
    const entry = room.players.get(socket.id);
    if (!entry) return;
    const safe = sanitizeState(socket.id, state, entry.name);
    entry.state = safe;
    socket.to(code).emit('player-state', safe);
  });

  socket.on('boost-triggered', payload => {
    const code = socket.data.room;
    if (!code || !rooms.has(code)) return;
    socket.to(code).emit('boost-triggered', { id: socket.id, boosterId: String(payload?.boosterId || '') });
  });

  socket.on('disconnect', () => leaveRoom(socket));
});
function pState(room, id) { return room.players.get(id)?.state || null; }

httpServer.listen(PORT, '0.0.0.0', () => console.log(`F1 Grand Prix multiplayer server running on port ${PORT}`));
