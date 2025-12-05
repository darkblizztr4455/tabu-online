const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, 'public')));

io.on('connection', socket => {
  console.log('socket connected:', socket.id);

  socket.on('join-room', ({room, name}) => {
    socket.join(room);
    socket.data.name = name || 'Guest';
    socket.data.room = room;
    // inform others
    socket.to(room).emit('peer-joined', {id: socket.id, name: socket.data.name});
    // send current participants
    const clients = Array.from(io.sockets.adapter.rooms.get(room) || [])
      .filter(id => id !== socket.id)
      .map(id => ({id, name: io.sockets.sockets.get(id).data.name}));
    socket.emit('participants', clients);
  });

  // WebRTC signaling: offer, answer, ice-candidate
  socket.on('webrtc-offer', ({to, sdp}) => {
    io.to(to).emit('webrtc-offer', {from: socket.id, sdp});
  });
  socket.on('webrtc-answer', ({to, sdp}) => {
    io.to(to).emit('webrtc-answer', {from: socket.id, sdp});
  });
  socket.on('webrtc-ice', ({to, candidate}) => {
    io.to(to).emit('webrtc-ice', {from: socket.id, candidate});
  });

  // Game events
  socket.on('start-round', ({room, wordData}) => {
    socket.to(room).emit('round-started', {wordData});
  });

  socket.on('score-update', ({room, scores}) => {
    io.to(room).emit('score-update', {scores});
  });

  socket.on('next-word', ({room, wordData}) => {
    io.to(room).emit('next-word', {wordData});
  });

  socket.on('disconnect', () => {
    const room = socket.data.room;
    if (room) {
      socket.to(room).emit('peer-left', {id: socket.id, name: socket.data.name});
    }
    console.log('socket disconnected:', socket.id);
  });
});

server.listen(PORT, () => {
  console.log('Server listening on port', PORT);
});
