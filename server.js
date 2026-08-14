const path = require('path');
const crypto = require('crypto');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const ROOM_TTL_MS = 3 * 60 * 60 * 1000; // abandoned rooms are cleaned up after 3 hours
const ROOM_SWEEP_INTERVAL_MS = 15 * 60 * 1000;
const MAX_OPTIONS = 12;
const MAX_OPTION_LEN = 120;
const MAX_QUESTION_LEN = 300;

app.use(express.static(path.join(__dirname, 'public')));

/**
 * Room model:
 * Each session lives in its own Room, keyed internally by a stable sessionId
 * (never shown to users) and reachable by a human-facing 6-digit joinCode
 * that the host can reroll at will. A room holds at most one "current" poll
 * at a time; creating a new poll auto-closes and archives whatever was
 * previously current into room.history.
 */

/** @type {Map<string, Room>} sessionId -> room */
const rooms = new Map();

/** @type {Map<string, string>} 6-digit joinCode -> sessionId */
const joinCodeIndex = new Map();

/** @type {Map<string, string>} socket.id -> sessionId, for the socket hosting that room */
const hostSessions = new Map();

/** @type {Map<string, string>} socket.id -> sessionId, for a participant socket */
const participantSessions = new Map();

let pollSeq = 1;
let optionSeq = 1;

function roomChannel(sessionId) {
  return `room:${sessionId}`;
}
function hostChannel(sessionId) {
  return `room:${sessionId}:host`;
}

function touch(room) {
  room.lastActivity = Date.now();
}

function generateJoinCode() {
  let code;
  do {
    code = String(Math.floor(100000 + Math.random() * 900000)); // always 6 digits
  } while (joinCodeIndex.has(code));
  return code;
}

function sanitizeText(value, maxLen) {
  return String(value == null ? '' : value).trim().slice(0, maxLen);
}

function tally(poll) {
  const counts = {};
  poll.options.forEach((opt) => (counts[opt.id] = 0));
  for (const chosen of poll.votes.values()) {
    for (const optId of chosen) {
      if (counts[optId] !== undefined) counts[optId] += 1;
    }
  }
  return counts;
}

// Participant-facing view. Result counts are only included when the poll is
// closed (always reveal once closed) or the host opted into live results for
// this poll - otherwise the participant just knows their vote was recorded.
function pollPublicView(poll, socketId) {
  if (!poll) return null;
  const showResults = poll.status === 'closed' || poll.liveResults;
  const myVote = poll.votes.get(socketId);
  return {
    id: poll.id,
    question: poll.question,
    type: poll.type,
    options: poll.options.map((o) => ({ id: o.id, text: o.text })),
    status: poll.status,
    liveResults: poll.liveResults,
    maxSelections: poll.maxSelections,
    hasVoted: poll.votes.has(socketId),
    myVote: myVote ? [...myVote] : [],
    results: showResults
      ? { counts: tally(poll), totalVotes: poll.votes.size }
      : null,
  };
}

// Host always sees full live results regardless of the liveResults flag,
// since that flag only controls what *participants* see.
function pollHostView(poll) {
  if (!poll) return null;
  return {
    id: poll.id,
    question: poll.question,
    type: poll.type,
    options: poll.options.map((o) => ({ id: o.id, text: o.text })),
    status: poll.status,
    liveResults: poll.liveResults,
    maxSelections: poll.maxSelections,
    results: { counts: tally(poll), totalVotes: poll.votes.size },
  };
}

function broadcastState(room) {
  const io_ = io;
  for (const [socketId] of room.participants) {
    io_.to(socketId).emit('state:update', {
      code: room.joinCode,
      poll: pollPublicView(room.currentPoll, socketId),
    });
  }
  io_.to(hostChannel(room.sessionId)).emit('host:state', {
    code: room.joinCode,
    participantCount: room.participants.size,
    poll: pollHostView(room.currentPoll),
    history: room.history.map(pollHostView),
  });
}

function getHostRoom(socket) {
  const sessionId = hostSessions.get(socket.id);
  return sessionId ? rooms.get(sessionId) : null;
}

function getParticipantRoom(socket) {
  const sessionId = participantSessions.get(socket.id);
  return sessionId ? rooms.get(sessionId) : null;
}

function closeRoom(sessionId, reason) {
  const room = rooms.get(sessionId);
  if (!room) return;
  io.to(roomChannel(sessionId)).emit('room:closed', { reason });

  joinCodeIndex.delete(room.joinCode);
  rooms.delete(sessionId);
  for (const [sid, sess] of hostSessions) {
    if (sess === sessionId) hostSessions.delete(sid);
  }
  for (const [sid, sess] of participantSessions) {
    if (sess === sessionId) participantSessions.delete(sid);
  }
}

// Safety net: rooms are meant to be closed immediately when the host
// disconnects, but this sweep catches anything left behind so memory doesn't
// grow unbounded.
setInterval(() => {
  const now = Date.now();
  for (const [sessionId, room] of rooms) {
    if (now - room.lastActivity > ROOM_TTL_MS) {
      closeRoom(sessionId, 'inactive_timeout');
    }
  }
}, ROOM_SWEEP_INTERVAL_MS);

const ALLOWED_COMPANIES = new Set(['five9']);

io.on('connection', (socket) => {
  socket.on('host:createRoom', ({ companyName } = {}) => {
    const cleanCompany = sanitizeText(companyName, 80);
    if (!ALLOWED_COMPANIES.has(cleanCompany.toLowerCase())) {
      socket.emit('host:authError', {
        message: 'Only Five9 can host polls right now. Check the company name and try again.',
      });
      return;
    }

    const sessionId = crypto.randomUUID();
    const joinCode = generateJoinCode();
    const room = {
      sessionId,
      joinCode,
      participants: new Map(), // socket.id -> { name }
      currentPoll: null,
      history: [],
      createdAt: Date.now(),
      lastActivity: Date.now(),
    };
    rooms.set(sessionId, room);
    joinCodeIndex.set(joinCode, sessionId);
    hostSessions.set(socket.id, sessionId);
    socket.join(hostChannel(sessionId));
    socket.emit('room:created', { code: joinCode });
    broadcastState(room);
  });

  socket.on('host:rerollCode', () => {
    const room = getHostRoom(socket);
    if (!room) return;
    joinCodeIndex.delete(room.joinCode);
    room.joinCode = generateJoinCode();
    joinCodeIndex.set(room.joinCode, room.sessionId);
    touch(room);
    io.to(hostChannel(room.sessionId)).emit('room:code', { code: room.joinCode });
    broadcastState(room);
  });

  socket.on('host:createPoll', ({ question, type, options, liveResults, maxSelections }) => {
    const room = getHostRoom(socket);
    if (!room) return;

    const cleanQuestion = sanitizeText(question, MAX_QUESTION_LEN);
    const cleanType = type === 'multiple' ? 'multiple' : 'single';
    const cleanOptions = (Array.isArray(options) ? options : [])
      .map((o) => sanitizeText(o, MAX_OPTION_LEN))
      .filter((o) => o.length > 0)
      .slice(0, MAX_OPTIONS);

    if (!cleanQuestion || cleanOptions.length < 2) {
      socket.emit('host:error', {
        message: 'A poll needs a question and at least 2 answer options.',
      });
      return;
    }

    // Only meaningful for multiple-choice polls - clamp to a sane range so a
    // participant can never be asked for more picks than there are options.
    let cleanMaxSelections = null;
    if (cleanType === 'multiple' && maxSelections != null && maxSelections !== '') {
      const parsed = Math.floor(Number(maxSelections));
      if (Number.isFinite(parsed) && parsed >= 1) {
        cleanMaxSelections = Math.min(parsed, cleanOptions.length);
      }
    }

    // Auto-archive whatever poll was current (closed or still open) before
    // starting the new one - a room only ever has one live poll at a time.
    if (room.currentPoll) {
      room.currentPoll.status = 'closed';
      room.history.unshift(room.currentPoll);
    }

    room.currentPoll = {
      id: String(pollSeq++),
      question: cleanQuestion,
      type: cleanType,
      options: cleanOptions.map((text) => ({ id: String(optionSeq++), text })),
      liveResults: !!liveResults,
      maxSelections: cleanMaxSelections,
      status: 'open',
      votes: new Map(), // socket.id -> Set(optionId)
    };
    touch(room);
    broadcastState(room);
  });

  socket.on('host:closePoll', () => {
    const room = getHostRoom(socket);
    if (!room || !room.currentPoll || room.currentPoll.status !== 'open') return;
    room.currentPoll.status = 'closed';
    touch(room);
    broadcastState(room);
  });

  socket.on('host:reopenPoll', () => {
    const room = getHostRoom(socket);
    if (!room || !room.currentPoll || room.currentPoll.status !== 'closed') return;
    room.currentPoll.status = 'open';
    touch(room);
    broadcastState(room);
  });

  socket.on('host:resetVotes', () => {
    const room = getHostRoom(socket);
    if (!room || !room.currentPoll) return;
    room.currentPoll.votes.clear();
    touch(room);
    broadcastState(room);
  });

  socket.on('participant:joinRoom', ({ code, name }) => {
    const sessionId = joinCodeIndex.get(sanitizeText(code, 12));
    const room = sessionId ? rooms.get(sessionId) : null;
    if (!room) {
      socket.emit('room:error', { message: 'Room not found. Check the code and try again.' });
      return;
    }
    const cleanName = sanitizeText(name, 24) || 'Guest';
    room.participants.set(socket.id, { name: cleanName });
    participantSessions.set(socket.id, sessionId);
    socket.join(roomChannel(sessionId));
    touch(room);
    socket.emit('registered', { name: cleanName, code: room.joinCode });
    broadcastState(room);
  });

  socket.on('participant:vote', ({ pollId, optionIds }) => {
    const room = getParticipantRoom(socket);
    if (!room || !room.currentPoll) return;
    const poll = room.currentPoll;
    if (poll.id !== pollId || poll.status !== 'open') return;

    const validIds = new Set(poll.options.map((o) => o.id));
    let chosen = (Array.isArray(optionIds) ? optionIds : []).filter((id) => validIds.has(id));

    if (poll.type === 'single') {
      chosen = chosen.slice(0, 1);
      if (chosen.length !== 1) return; // single-choice requires exactly one pick
    } else {
      if (poll.maxSelections) chosen = chosen.slice(0, poll.maxSelections);
      if (chosen.length === 0) return; // require at least one option selected
    }

    poll.votes.set(socket.id, new Set(chosen));
    touch(room);
    broadcastState(room);
  });

  socket.on('disconnect', () => {
    const hostedSessionId = hostSessions.get(socket.id);
    if (hostedSessionId) {
      closeRoom(hostedSessionId, 'host_disconnected');
      return;
    }
    const sessionId = participantSessions.get(socket.id);
    if (sessionId) {
      const room = rooms.get(sessionId);
      participantSessions.delete(socket.id);
      if (room) {
        room.participants.delete(socket.id);
        // Votes already cast stay counted in the tally even after a
        // participant disconnects - only their "connected" presence is removed.
        broadcastState(room);
      }
    }
  });
});

server.listen(PORT, () => {
  console.log(`Polling app running at http://localhost:${PORT}`);
});
