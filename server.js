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
function makeCode(){
 let code;
 do { code = Array.from({length:5},()=>WORDS[Math.floor(Math.random()*WORDS.length)]).join('-'); } while(rooms.has(code));
 return code;
}
function roomSummary(code){ const room=rooms.get(code); return {code,players:room?.players.size||0,started:!!room?.started}; }
function leaveRoom(socket){
 const code=socket.data.room;
 if(!code)return;
 const room=rooms.get(code);
 if(room){
  room.players.delete(socket.id);
  socket.to(code).emit('player-left',{id:socket.id,players:room.players.size});
  io.to(code).emit('room-update',roomSummary(code));
  if(room.players.size===0)rooms.delete(code);
 }
 socket.leave(code);socket.data.room=null;
}
io.on('connection',socket=>{
 socket.on('create-room',callback=>{
  leaveRoom(socket);
  const code=makeCode();
  rooms.set(code,{host:socket.id,players:new Map(),started:false});
  const room=rooms.get(code);room.players.set(socket.id,{name:'HOST'});
  socket.join(code);socket.data.room=code;
  callback?.({ok:true,...roomSummary(code)});
  io.to(code).emit('room-update',roomSummary(code));
 });
 socket.on('join-room',(rawCode,callback)=>{
  const code=String(rawCode||'').toLowerCase().trim().replace(/[^a-z-]/g,'');
  const room=rooms.get(code);
  if(!room){callback?.({ok:false,error:'Room not found. Ask the host to create a new room.'});return;}
  if(room.players.size>=8){callback?.({ok:false,error:'This room is full (maximum 8 players).'});return;}
  leaveRoom(socket);
  room.players.set(socket.id,{name:'RACER'});socket.join(code);socket.data.room=code;
  callback?.({ok:true,...roomSummary(code)});
  socket.to(code).emit('player-joined',{id:socket.id,name:'A friend',players:room.players.size});
  io.to(code).emit('room-update',roomSummary(code));
 });
 socket.on('start-race',()=>{
  const code=socket.data.room;const room=rooms.get(code);
  if(room&&room.host===socket.id){room.started=true;io.to(code).emit('race-start');}
 });
 socket.on('player-state',state=>{
  const code=socket.data.room;const room=rooms.get(code);
  if(!room||!room.started||!state||typeof state!=='object')return;
  const n=v=>Number.isFinite(Number(v))?Math.max(-10000,Math.min(10000,Number(v))):0;
  const safe={id:socket.id,name:'RACER',x:n(state.x),y:n(state.y),z:n(state.z),heading:n(state.heading),speed:Math.max(0,Math.min(500,n(state.speed))),progress:Math.max(0,Math.min(6,n(state.progress)))};
  socket.to(code).volatile.emit('player-state',safe);
 });
 socket.on('disconnect',()=>leaveRoom(socket));
});
httpServer.listen(PORT,'0.0.0.0',()=>console.log(`F1 Grand Prix multiplayer server running on port ${PORT}`));
