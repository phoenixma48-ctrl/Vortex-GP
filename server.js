// VORTEX GP - Multiplayer Server

import express from 'express';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(
  fileURLToPath(import.meta.url)
);

const app = express();
const httpServer = createServer(app);

const io = new Server(httpServer, {
  cors: { origin: true },
  pingInterval: 25000,
  pingTimeout: 20000
});

const PORT = process.env.PORT || 3000;
const rooms = new Map();
const reconnectTimers = new Map();

const MAPS = [
  'grand-prix',
  'neon-sprint',
  'canyon-run'
];

const WORDS = [
  'amber','apex','arrow','atlas','blaze',
  'comet','delta','drift','eagle','ember',
  'falcon','flash','forest','frost','ghost',
  'glory','gold','harbor','hazel','hero',
  'jade','jet','karma','laser','legend',
  'lunar','maple','marble','meteor','midnight',
  'mint','monsoon','nebula','ocean','onyx',
  'orbit','panda','phoenix','pilot','pixel',
  'planet','racer','rapid','raven','rocket',
  'saffron','shadow','silver','solar','spark',
  'speed','spirit','storm','sunset','tiger',
  'turbo','velvet','violet','wave','whisper',
  'wild','zenith'
];

// Serve the game
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    rooms: rooms.size
  });
});

// Generate unique room code
function makeCode() {
  let code;

  do {
    code = Array.from(
      { length: 5 },
      () => WORDS[
        Math.floor(Math.random() * WORDS.length)
      ]
    ).join('-');
  } while (rooms.has(code));

  return code;
}

// Validate selected map
function validateMap(value) {
  const map = String(value || '').toLowerCase().trim();

  const aliases = {
    '0': 'grand-prix',
    '1': 'neon-sprint',
    '2': 'canyon-run',
    'grand prix': 'grand-prix',
    'neon sprint': 'neon-sprint',
    'canyon run': 'canyon-run'
  };

  const normalized = aliases[map] || map;

  return MAPS.includes(normalized)
    ? normalized
    : null;
}

// Room information
function roomSummary(code) {
  const room = rooms.get(code);

  if (!room) return null;

  return {
    code,
    host: room.host,
    players: room.players.size,
    started: room.started,
    seed: room.seed,
    map: room.map,
    mapId: room.map,
    selectedMap: room.map,
    availableMaps: MAPS,
    roster: [...room.players.entries()].map(
      ([id, player]) => ({
        id,
        name: player.name,
        state: player.state
      })
    )
  };
}

// Leave room
function leaveRoom(socket) {
  const code = socket.data.room;
  if (!code) return;

  const room = rooms.get(code);

  if (room) {
    room.players.delete(socket.id);

    if (room.players.size === 0) {
      rooms.delete(code);
    } else {
      // Transfer host if the original host leaves
      if (room.host === socket.id) {
        room.host = room.players.keys().next().value;

        io.to(code).emit('host-changed', {
          host: room.host
        });
      }

      socket.to(code).emit('player-left', {
        id: socket.id,
        players: room.players.size
      });

      io.to(code).emit(
        'room-update',
        roomSummary(code)
      );
    }
  }

  socket.leave(code);
  socket.data.room = null;
}

// Sanitize player position
function sanitizeState(id, state, fallbackName = 'RACER') {
  const n = (v, min, max, d = 0) => {
    const value = Number(v);

    return Number.isFinite(value)
      ? Math.max(min, Math.min(max, value))
      : d;
  };

  return {
    id,

    name: String(
      state?.name || fallbackName
    ).slice(0, 16),

    x: n(state?.x, -100000, 100000),
    y: n(state?.y, -200, 500),
    z: n(state?.z, -100000, 100000),

    vy: n(state?.vy, -200, 200),

    heading: n(
      state?.heading,
      -Math.PI * 4,
      Math.PI * 4
    ),

    speed: n(state?.speed, 0, 620),
    progress: n(state?.progress, -1, 12),

    subRoad: Number.isInteger(state?.subRoad)
      ? state.subRoad
      : -1,

    boostedAt: n(
      state?.boostedAt,
      0,
      Date.now() + 10000
    ),

    color: String(state?.color || '').slice(0, 24),

    design: n(state?.design, 0, 9),

    pitting: Boolean(state?.pitting),

    tyreDamaged: Boolean(state?.tyreDamaged),

    ts: Date.now()
  };
}

// Multiplayer connection
io.on('connection', socket => {

  console.log('Player connected:', socket.id);

  // CREATE ROOM
  socket.on('create-room', (payload, callback) => {
    if (typeof payload === 'function') { callback = payload; payload = {}; }
    socket.data.clientId = String(payload?.clientId || socket.id).slice(0,100);
    leaveRoom(socket);

    const code = makeCode();

    const players = new Map();

    players.set(socket.id, {
      name: 'HOST',
      clientId: socket.data.clientId,
      state: null
    });

    rooms.set(code, {
      host: socket.id,
      players,
      started: false,
      map: 'grand-prix',
      seed: Math.floor(Math.random() * 1e9),
      aiState: []
    });

    socket.join(code);
    socket.data.room = code;

    const summary = roomSummary(code);

    if (typeof callback === 'function') {
      callback({
        ok: true,
        ...summary
      });
    }

    io.to(code).emit('room-update', summary);
  });

  // JOIN ROOM
  socket.on('join-room', (rawCode, callback) => {
    const clientId = String(rawCode?.clientId || socket.id).slice(0,100);
    const code = String(rawCode?.code || rawCode || '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z-]/g, '');

    const room = rooms.get(code);

    if (!room) {
      if (typeof callback === 'function') {
        callback({
          ok: false,
          error: 'Room not found.'
        });
      }
      return;
    }

    const oldId = [...room.players.entries()].find(([id,p]) => p.clientId === clientId)?.[0];
    if (oldId) {
      clearTimeout(reconnectTimers.get(oldId)); reconnectTimers.delete(oldId);
      const old = room.players.get(oldId); room.players.delete(oldId);
      if (room.host === oldId) room.host = socket.id;
      room.players.set(socket.id, {...old, state:null});
      socket.data.clientId=clientId; socket.data.room=code; socket.join(code);
      if (typeof callback === 'function') callback({ok:true,...roomSummary(code)});
      io.to(code).emit('room-update',roomSummary(code));
      return;
    }
    if (room.players.size >= 8) {
      if (typeof callback === 'function') {
        callback({
          ok: false,
          error: 'Room is full.'
        });
      }
      return;
    }

    leaveRoom(socket);

    room.players.set(socket.id, {
      name: 'RACER',
      clientId,
      state: null
    });

    socket.join(code);
    socket.data.room = code;

    if (typeof callback === 'function') {
      callback({
        ok: true,
        ...roomSummary(code),
        aiState: room.aiState
      });
    }

    socket.to(code).emit('player-joined', {
      id: socket.id,
      players: room.players.size
    });

    io.to(code).emit(
      'room-update',
      roomSummary(code)
    );
  });

  // HOST MAP SELECTION
  function selectMap(payload, callback) {
    const code = socket.data.room;
    const room = rooms.get(code);

    if (!room || room.host !== socket.id) {
      if (typeof callback === 'function') {
        callback({
          ok: false,
          error: 'Only the host can select the map.'
        });
      }
      return;
    }

    if (room.started) {
      if (typeof callback === 'function') {
        callback({
          ok: false,
          error: 'Race already started.'
        });
      }
      return;
    }

    const value = typeof payload === 'object'
      ? payload?.mapId || payload?.map
      : payload;

    const map = validateMap(value);

    if (!map) {
      if (typeof callback === 'function') {
        callback({
          ok: false,
          error: 'Invalid map.'
        });
      }
      return;
    }

    room.map = map;

    const summary = roomSummary(code);

    io.to(code).emit('map-selected', {
      map,
      mapId: map,
      selectedMap: map,
      seed: room.seed
    });

    io.to(code).emit('room-update', summary);

    if (typeof callback === 'function') {
      callback({
        ok: true,
        ...summary
      });
    }
  }

  socket.on('select-map', selectMap);
  socket.on('map-select', selectMap);
  socket.on('map-change', selectMap);

  // START RACE
  socket.on('start-race', (payload, callback) => {
    const code = socket.data.room;
    const room = rooms.get(code);

    if (!room || room.host !== socket.id) return;

    if (typeof payload === 'function') {
      callback = payload;
      payload = null;
    }

    if (payload && typeof payload === 'object') {
      const selected = validateMap(
        payload.mapId || payload.map
      );

      if (selected) room.map = selected;
    }

    room.started = true;
    room.aiState = [];

    const raceData = {
      code,
      map: room.map,
      mapId: room.map,
      selectedMap: room.map,
      seed: room.seed,
      laps: 3,
      startTime: Date.now() + 3000
    };

    io.to(code).emit('race-start', raceData);

    io.to(code).emit(
      'room-update',
      roomSummary(code)
    );

    if (typeof callback === 'function') {
      callback({ ok: true, ...raceData });
    }
  });

  // PLAYER POSITION SYNCHRONIZATION
  socket.on('player-state', state => {
    const code = socket.data.room;
    const room = rooms.get(code);

    if (!room || !state) return;

    const player = room.players.get(socket.id);
    if (!player) return;

    const safe = sanitizeState(
      socket.id,
      state,
      player.name
    );

    player.state = safe;

    socket.to(code).emit('player-state', safe);
  });

  // HOST AI SYNCHRONIZATION
  function syncAI(payload) {
    const code = socket.data.room;
    const room = rooms.get(code);

    if (!room || room.host !== socket.id) return;

    const list = Array.isArray(payload)
      ? payload
      : payload?.cars;

    if (!Array.isArray(list)) return;

    room.aiState = list.slice(0, 9);

    socket.to(code).emit('ai-state', room.aiState);
  }

  socket.on('ai-state', syncAI);
  socket.on('ai-update', syncAI);

  // BOOST
  socket.on('boost-triggered', payload => {
    const code = socket.data.room;
    if (!code || !rooms.has(code)) return;

    socket.to(code).emit('boost-triggered', {
      id: socket.id,
      boosterId: String(payload?.boosterId || '')
    });
  });

  // LEAVE
  socket.on('leave-room', () => {
    leaveRoom(socket);
  });

  socket.on('disconnect', () => {
    const code=socket.data.room;
    if(!code) return;
    reconnectTimers.set(socket.id,setTimeout(()=>{reconnectTimers.delete(socket.id);leaveRoom(socket);},15000));
  });
  socket.on('return-lobby', () => {
    const code=socket.data.room, room=rooms.get(code);
    if(!room || room.host!==socket.id) return;
    room.started=false; room.aiState=[];
    for(const p of room.players.values()) p.state=null;
    io.to(code).emit('race-reset'); io.to(code).emit('room-update',roomSummary(code));
  });
});

// Start server
httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(
    `VORTEX GP server running on port ${PORT}`
  );
});
