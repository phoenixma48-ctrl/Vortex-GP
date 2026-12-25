// VORTEX GP - Multiplayer Server

import express from 'express';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import path from 'node:path';
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const threeBuild = path.dirname(require.resolve('three'));
if (!fs.existsSync(path.join(threeBuild, 'three.module.js'))) throw new Error('Three.js build missing; run npm install');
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
app.use('/vendor/addons', express.static(path.join(threeBuild, '..', 'examples', 'jsm')));
app.use('/vendor/three', express.static(threeBuild, { setHeaders(res, file) { if (file.endsWith('.js')) res.type('application/javascript'); } }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    rooms: rooms.size,
    threeAvailable: fs.existsSync(path.join(threeBuild, 'three.module.js'))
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
    race: room.race || null,
    serverNow: Date.now(),
    finished: [...(room.finished || [])],
    roster: [...room.players.entries()].map(
      ([id, player]) => ({
        id,
        name: player.name,
        pitSlot: player.pitSlot,
        state: player.state
      })
    )
  };
}

// Leave room
function leaveRoom(socket) {
  clearTimeout(reconnectTimers.get(socket.id)); reconnectTimers.delete(socket.id);
  const code = socket.data.room;
  if (!code) return;

  const room = rooms.get(code);

  if (room) {
    if (!room.players.has(socket.id)) { socket.data.room=null; return; }
    room.players.delete(socket.id);
    room.finished?.delete(socket.id);
    if(room.started && room.players.size && [...room.players.keys()].every(id=>room.finished?.has(id))) {room.started=false;io.to(code).emit('race-complete',{code,raceId:room.race?.raceId});}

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
    raceId: typeof state?.raceId === 'string' ? state.raceId : null,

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

    speed: n(state?.speed, 0, 1500),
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
    tyres: state?.tyres ? 1 : 0,
    pit: state?.pit && ['entry','service','ready','exit'].includes(state.pit.stage) && Number.isFinite(state.pit.lap) ? {
      stage:state.pit.stage, elapsed:n(state.pit.elapsed,0,120), lap:n(state.pit.lap,0,2), serviced:Boolean(state.pit.serviced), offset:n(state.pit.offset,-100,100)
    } : null,

    tyreDamaged: Boolean(state?.tyreDamaged),
    finishTime: state?.finishTime == null ? null : n(state.finishTime,0,100000),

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
      pitSlot: 0,
      clientId: socket.data.clientId,
      state: null
    });

    rooms.set(code, {
      host: socket.id,
      players,
      started: false,
      map: validateMap(payload?.map) || 'grand-prix',
      seed: Math.floor(Math.random() * 1e9),
      aiState: [],
      race: null,
      finished: new Set()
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
      if(socket.data.room && socket.data.room!==code) leaveRoom(socket);
      clearTimeout(reconnectTimers.get(oldId)); reconnectTimers.delete(oldId);
      const old = room.players.get(oldId);
      if (oldId !== socket.id) {
        const previous = io.sockets.sockets.get(oldId);
        if (previous) { previous.data.room=null; previous.leave(code); previous.emit('session-replaced'); }
      }
      room.players.delete(oldId);
      if (room.host === oldId) room.host = socket.id;
      room.players.set(socket.id, {...old, state:old.state?{...old.state,id:socket.id}:null});
      if(room.finished?.delete(oldId))room.finished.add(socket.id);
      socket.to(code).emit('player-left',{id:oldId,players:room.players.size});
      if(room.host===socket.id)io.to(code).emit('host-changed',{host:socket.id});
      socket.data.clientId=clientId; socket.data.room=code; socket.join(code);
      if (typeof callback === 'function') callback({ok:true,...roomSummary(code),aiState:room.aiState});
      io.to(code).emit('room-update',roomSummary(code));
      return;
    }
    if (room.started) {
      if(typeof callback==='function') callback({ok:false,error:'Race in progress. Join after the race.'});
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

    const usedPitSlots=new Set([...room.players.values()].map(p=>p.pitSlot));
    const pitSlot=Array.from({length:10},(_,i)=>i).find(i=>!usedPitSlots.has(i));
    room.players.set(socket.id, {
      pitSlot:pitSlot??0,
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

    if (!room || room.host !== socket.id) {if(typeof callback==='function')callback({ok:false,error:'Only host can start.'});return;}

    if (typeof payload === 'function') {
      callback = payload;
      payload = null;
    }

    if(room.started){if(typeof callback==='function')callback({ok:false,error:'Race already in progress.'});return;}
    if (payload && typeof payload === 'object') {
      const selected = validateMap(
        payload.mapId || payload.map
      );

      if (selected) room.map = selected;
    }

    if(room.started){if(typeof callback==='function')callback({ok:false,error:'Race already in progress. Wait or reset the room.'});return;}
    room.started = true;
    for(const p of room.players.values())p.state=null;
    room.finished = new Set();
    room.aiState = [];

    const raceData = {
      code,
      map: room.map,
      mapId: room.map,
      selectedMap: room.map,
      seed: room.seed,
      laps: 3,
      startTime: Date.now() + 3000,
      serverNow: Date.now(),
      raceId: `${Date.now()}-${Math.random().toString(36).slice(2,8)}`
    };
    room.race = raceData;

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

    if (!room || !room.started || !state || state.raceId !== room.race?.raceId) return;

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

    if (!room || room.host !== socket.id || !room.started || payload?.raceId !== room.race?.raceId) return;

    const list = Array.isArray(payload)
      ? payload
      : payload?.cars;

    if (!Array.isArray(list)) return;

    room.aiState = list.slice(0, 9).map(v => {
      if(!v || !Number.isFinite(v.progress) || !v.pos || ![v.pos.x,v.pos.y,v.pos.z].every(Number.isFinite)) return null;
      const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
      const pit=v.pit && ['entry','service','ready','exit'].includes(v.pit.stage) ? {stage:v.pit.stage,elapsed:clamp(Number(v.pit.elapsed)||0,0,1000),lap:clamp(Number(v.pit.lap)||0,0,3),serviced:Boolean(v.pit.serviced),offset:clamp(Number(v.pit.offset)||0,-100,100)} : null;
      return {progress:clamp(v.progress,-1,3),finishTime:Number.isFinite(v.finishTime)?clamp(v.finishTime,0,100000):null,tyres:v.tyres?1:0,pit,pos:{x:clamp(v.pos.x,-100000,100000),y:clamp(v.pos.y,-200,500),z:clamp(v.pos.z,-100000,100000)},heading:Number.isFinite(v.heading)?clamp(v.heading,-100,100):0};
    });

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

  socket.on('player-finished', (payload) => {
    const code=socket.data.room, room=rooms.get(code);
    if(!room || !room.started || !room.players.has(socket.id) || payload?.raceId!==room.race?.raceId || !Number.isFinite(payload?.time) || room.finished.has(socket.id)) return;
    room.finished ||= new Set(); room.finished.add(socket.id);
    const player=room.players.get(socket.id);
    const time=Math.max(0,Math.min(100000,payload.time));
    if(player){player.state ||= {id:socket.id,name:player.name,raceId:room.race.raceId};player.state.finishTime=time;player.state.progress=3;}
    io.to(code).emit('player-finished',{id:socket.id,raceId:room.race.raceId,time});
    if([...room.players.keys()].every(id=>room.finished.has(id))){
      room.started=false; room.aiState=[];
      io.to(code).emit('race-complete', {code, raceId:room.race?.raceId});
      io.to(code).emit('room-update',roomSummary(code));
    }
  });

  // LEAVE
  socket.on('leave-room', () => {
    leaveRoom(socket);
  });

  socket.on('disconnect', () => {
    const code=socket.data.room;
    if(!code) return;
    const room=rooms.get(code);
    if(room && room.host===socket.id){
      const next=[...room.players.keys()].find(id=>id!==socket.id && io.sockets.sockets.get(id)?.connected);
      if(next){room.host=next;io.to(code).emit('host-changed',{host:next});io.to(code).emit('room-update',roomSummary(code));}
    }
    reconnectTimers.set(socket.id,setTimeout(()=>{reconnectTimers.delete(socket.id);leaveRoom(socket);},15000));
  });
  socket.on('return-lobby', () => {
    const code=socket.data.room, room=rooms.get(code);
    if(!room || room.host!==socket.id) return;
    room.started=false; room.aiState=[]; room.finished=new Set(); room.race=null;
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
