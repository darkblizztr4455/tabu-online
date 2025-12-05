const socket = io();
let localStream = null;
const pcs = {}; // peer connections keyed by socket id
const roomState = {scores: {}};
const WORDS = [
  // sample Turkish words with forbidden words
  {"word":"Elma","forbidden":["meyve","kırmızı","ağaç","çekirdek","tatlı"]},
  {"word":"Araba","forbidden":["tekerlek","sürmek","motor","trafik","hız"]},
  {"word":"Kedi","forbidden":["miyav","tüy","fare","evcil","pençe"]},
  {"word":"Deniz","forbidden":["su","plaj","tuzlu","gemi","kumsal"]},
  {"word":"Telefon","forbidden":["çağrı","mesaj","ekran","şarj","uygulama"]},
  {"word":"Okul","forbidden":["ders","öğrenci","sınıf","öğretmen","sınav"]},
  {"word":"Pazartesi","forbidden":["hafta","gün","iş","başlangıç","sabah"]},
  {"word":"Kitap","forbidden":["sayfa","okumak","yazar","kütüphane","kapak"]},
  {"word":"Uçak","forbidden":["uçmak","pilot","havaalanı","kabin","bagaj"]},
  {"word":"Kahve","forbidden":["sıcak","fincan","espresso","kafe","tat"]},
  // add more as you like
];

const nameInput = document.getElementById('name');
const roomInput = document.getElementById('room');
const joinBtn = document.getElementById('joinBtn');
const participantsEl = document.getElementById('participants');
const lobby = document.getElementById('lobby');
const game = document.getElementById('game');
const wordBox = document.getElementById('wordBox');
const forbiddenBox = document.getElementById('forbiddenBox');
const timerEl = document.getElementById('timer');
const startRoundBtn = document.getElementById('startRound');
const correctBtn = document.getElementById('correctBtn');
const passBtn = document.getElementById('passBtn');
const nextBtn = document.getElementById('nextBtn');
const scoresEl = document.getElementById('scores');
const logEl = document.getElementById('log');
const toggleMic = document.getElementById('toggleMic');

let currentRoom = null;
let myId = null;
let roundTimer = null;
let roundSeconds = 30;
let currentWord = null;
let micEnabled = false;

function log(msg){ const p = document.createElement('div'); p.textContent = msg; logEl.prepend(p); }

// Join flow
joinBtn.onclick = async () => {
  const name = nameInput.value.trim() || 'Anon';
  const room = roomInput.value.trim() || 'oda1';
  currentRoom = room;
  socket.emit('join-room', {room, name});
  lobby.classList.add('hidden');
  game.classList.remove('hidden');
  myId = socket.id;
  await ensureMic();
};

socket.on('connect', () => {
  myId = socket.id;
  log('Socket bağlandı: ' + socket.id);
});

socket.on('participants', list => {
  participantsEl.innerHTML = '';
  list.forEach(p => {
    const li = document.createElement('li');
    li.textContent = p.name + ' (' + p.id + ')';
    participantsEl.appendChild(li);
  });
});

socket.on('peer-joined', ({id, name}) => {
  const li = document.createElement('li');
  li.id = 'p-' + id;
  li.textContent = name + ' (' + id + ')';
  participantsEl.appendChild(li);
  // create connection to new peer (we will offer)
  createPeerConnection(id, true);
});

socket.on('peer-left', ({id, name}) => {
  const el = document.getElementById('p-' + id);
  if (el) el.remove();
  if (pcs[id]) {
    pcs[id].close();
    delete pcs[id];
  }
  log(name + ' ayrıldı.');
});

socket.on('webrtc-offer', async ({from, sdp}) => {
  await ensureMic();
  await handleOffer(from, sdp);
});

socket.on('webrtc-answer', async ({from, sdp}) => {
  const pc = pcs[from];
  if (!pc) {
    console.warn('Cevap için pc yok', from);
    return;
  }
  await pc.setRemoteDescription(new RTCSessionDescription(sdp));
});

socket.on('webrtc-ice', async ({from, candidate}) => {
  const pc = pcs[from];
  if (!pc) return;
  try {
    await pc.addIceCandidate(new RTCIceCandidate(candidate));
  } catch (e) {
    console.warn('ICE eklenirken hata', e);
  }
});

// Game events
startRoundBtn.onclick = () => {
  // choose random word
  const wordData = WORDS[Math.floor(Math.random() * WORDS.length)];
  currentWord = wordData;
  socket.emit('start-round', {room: currentRoom, wordData});
  showWord(wordData);
  startTimer(roundSeconds);
};

socket.on('round-started', ({wordData}) => {
  showWord(wordData);
  startTimer(roundSeconds);
});

nextBtn.onclick = () => {
  const wordData = WORDS[Math.floor(Math.random() * WORDS.length)];
  currentWord = wordData;
  socket.emit('next-word', {room: currentRoom, wordData});
  showWord(wordData);
};

socket.on('next-word', ({wordData}) => {
  showWord(wordData);
});

correctBtn.onclick = () => {
  // update local score
  const scorer = 'Takım';
  roomState.scores[scorer] = (roomState.scores[scorer] || 0) + 1;
  renderScores();
  socket.emit('score-update', {room: currentRoom, scores: roomState.scores});
};

socket.on('score-update', ({scores}) => {
  roomState.scores = scores;
  renderScores();
});

passBtn.onclick = () => {
  // pass - fewer points
  log('Pas yapıldı.');
  const wordData = WORDS[Math.floor(Math.random() * WORDS.length)];
  currentWord = wordData;
  socket.emit('next-word', {room: currentRoom, wordData});
  showWord(wordData);
};

// UI helpers
function showWord(wordData){
  if(!wordData) return;
  wordBox.textContent = wordData.word;
  forbiddenBox.textContent = wordData.forbidden.join(' • ');
}

function renderScores(){
  scoresEl.innerHTML = '';
  for(const k in roomState.scores){
    const li = document.createElement('li');
    li.textContent = `${k}: ${roomState.scores[k]}`;
    scoresEl.appendChild(li);
  }
}

// Timer
function startTimer(seconds){
  clearInterval(roundTimer);
  let s = seconds;
  timerEl.textContent = '00:' + String(s).padStart(2,'0');
  roundTimer = setInterval(()=>{
    s--;
    timerEl.textContent = '00:' + String(s).padStart(2,'0');
    if(s<=0){
      clearInterval(roundTimer);
      log('Tur bitti.');
    }
  },1000);
}

// --- WebRTC helpers (mesh approach) ---
async function ensureMic(){
  if(localStream) return;
  try{
    localStream = await navigator.mediaDevices.getUserMedia({audio:true});
    micEnabled = true;
    toggleMic.textContent = 'Mikrofon Kapat';
    log('Mikrofon açık.');
  }catch(e){
    micEnabled = false;
    toggleMic.textContent = 'Mikrofon Aç';
    log('Mikrofon açılamadı: ' + e.message);
  }
}

toggleMic.onclick = async () => {
  if(!localStream){
    await ensureMic();
    // attach tracks to existing pcs
    for(const id in pcs){
      localStream.getTracks().forEach(t=>pcs[id].addTrack(t, localStream));
    }
    return;
  }
  // toggle tracks
  localStream.getAudioTracks().forEach(t=>{
    t.enabled = !t.enabled;
    micEnabled = t.enabled;
    toggleMic.textContent = micEnabled ? 'Mikrofon Kapat' : 'Mikrofon Aç';
  });
};

// create peer connection and optionally offer
function createPeerConnection(peerId, doOffer=false){
  if(pcs[peerId]) return pcs[peerId];
  const pc = new RTCPeerConnection();
  pcs[peerId] = pc;

  // add local audio
  if(localStream){
    localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
  }

  pc.ontrack = (ev) => {
    // create or reuse audio element
    let audio = document.getElementById('audio-' + peerId);
    if(!audio){
      audio = document.createElement('audio');
      audio.id = 'audio-' + peerId;
      audio.autoplay = true;
      audio.controls = false;
      document.body.appendChild(audio);
    }
    audio.srcObject = ev.streams[0];
    log('Ses akışı alındı: ' + peerId);
  };

  pc.onicecandidate = (ev) => {
    if(ev.candidate){
      socket.emit('webrtc-ice', { to: peerId, candidate: ev.candidate });
    }
  };

  if(doOffer){
    // create offer
    pc.createOffer().then(desc=>{
      pc.setLocalDescription(desc);
      socket.emit('webrtc-offer', { to: peerId, sdp: desc });
    }).catch(err=>console.error(err));
  }

  return pc;
}

async function handleOffer(fromId, sdp){
  const pc = createPeerConnection(fromId, false);
  await pc.setRemoteDescription(new RTCSessionDescription(sdp));
  // ensure local stream
  if(!localStream){
    try{
      localStream = await navigator.mediaDevices.getUserMedia({audio:true});
      localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
    }catch(e){ console.warn('mikrofon hata', e); }
  } else {
    localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
  }
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  socket.emit('webrtc-answer', { to: fromId, sdp: answer });
}

// init simple UI state
renderScores();
