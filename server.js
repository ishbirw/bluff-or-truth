'use strict';

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');
require('./lib/env'); // must load before createAI() reads ANTHROPIC_API_KEY
const { Game } = require('./lib/game');
const { createAI } = require('./lib/ai');

const PORT = Number(process.env.PORT) || 3000;
// How long the answer stays up before the game moves on by itself.
const REVEAL_MS = (Number(process.env.REVEAL_SECONDS) || 12) * 1000;
const PUBLIC_DIR = path.join(__dirname, 'public');

const game = new Game();
const ai = createAI();
// Notices shown on the host screen: the AI status, plus any round that was skipped.
const offlineNotice = ai.hasAI ? '' : 'No ANTHROPIC_API_KEY set: using the built-in facts.';
let problem = '';

function noticeText() {
  return [offlineNotice, problem].filter(Boolean).join(' ');
}

// Connected clients: { ws, role, token }.
const clients = new Set();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function lanAddress() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return 'localhost';
}

function serveFile(res, filePath) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === '/') return serveFile(res, path.join(PUBLIC_DIR, 'host.html'));
  if (url.pathname === '/play') return serveFile(res, path.join(PUBLIC_DIR, 'play.html'));

  if (url.pathname === '/api/join') {
    const base = `http://${lanAddress()}:${PORT}`;
    const joinUrl = `${base}/play`;
    try {
      const qr = await QRCode.toDataURL(joinUrl, { margin: 1, width: 320 });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ url: joinUrl, qr }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Could not create QR code' }));
    }
    return;
  }

  // Static files under /public only.
  const safe = path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, safe);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end();
    return;
  }
  serveFile(res, filePath);
});

const wss = new WebSocketServer({ server, path: '/ws' });

function sendTo(client, payload) {
  if (client.ws.readyState === client.ws.OPEN) {
    client.ws.send(JSON.stringify(payload));
  }
}

function broadcast() {
  syncRevealTimer();
  const nextInMs = revealRound === null ? null : Math.max(0, revealEndsAt - Date.now());
  for (const client of clients) {
    const viewer = { role: client.role, token: client.token };
    const notice = client.role === 'host' ? noticeText() : problem;
    sendTo(client, { type: 'state', state: { ...game.viewFor(viewer), notice, nextInMs } });
  }
}

// ----- the answer screen moves on by itself -----

let revealRound = null; // id of the round whose countdown is running
let revealEndsAt = 0;
let revealTimer = null;

// Starts the countdown when a round reaches reveal, and drops it on leaving.
function syncRevealTimer() {
  const id = game.phase === 'reveal' ? game.round.id : null;
  if (id === revealRound) return;
  clearTimeout(revealTimer);
  revealRound = id;
  if (id === null) return;
  revealEndsAt = Date.now() + REVEAL_MS;
  revealTimer = setTimeout(() => {
    if (!game.isCurrent(id, 'reveal')) return;
    nextRound();
    broadcast();
  }, REVEAL_MS);
}

function nextRound() {
  const result = game.next();
  if (result.ok && !result.ended) {
    problem = '';
    loadTopics();
  }
  return result;
}

// ----- round flow: AI calls land back in the game when they finish -----

function skipIfCurrent(id, message) {
  if (!game.round || game.round.id !== id) return;
  problem = message;
  game.skip();
  loadTopics();
  broadcast();
}

function loadTopics() {
  const id = game.round.id;
  ai.generateTopics(game.usedTopics)
    .then(({ topics }) => {
      if (game.setTopicOptions(id, topics).ok) broadcast();
    })
    .catch((err) => {
      console.error(err);
      skipIfCurrent(id, `Could not load topics (${err.message}). Round skipped.`);
    });
}

function loadStatements(id, topic) {
  ai.generateStatements(topic, game.usedQuestions)
    .then(({ items, explanation, source, questionKey }) => {
      if (game.setStatements(id, items, explanation, source, questionKey).ok) broadcast();
    })
    .catch((err) => {
      console.error(err);
      skipIfCurrent(id, `Could not write statements about "${topic}" (${err.message}). Round skipped.`);
    });
}

function lockTopics() {
  const result = game.closeTopics();
  if (result.ok) loadStatements(result.id, result.topic);
  return result;
}

// When every connected phone has voted, move on without waiting for the host.
function autoAdvance() {
  if (!game.allVoted()) return;
  if (game.phase === 'topics') lockTopics();
  else if (game.phase === 'vote') game.closeVote();
}

function handleHostMessage(msg) {
  switch (msg.type) {
    case 'setWinScore':
      return game.setWinScore(msg.points);
    case 'start': {
      const result = game.start();
      if (result.ok) {
        problem = '';
        loadTopics();
      }
      return result;
    }
    case 'closeTopics':
      return lockTopics();
    case 'closeVote':
      return game.closeVote();
    case 'next':
      return nextRound();
    case 'skip': {
      const result = game.skip();
      if (result.ok) {
        problem = '';
        loadTopics();
      }
      return result;
    }
    case 'restart':
      problem = '';
      return game.restart();
    default:
      return { ok: false, error: 'Unknown host action' };
  }
}

function handlePlayerMessage(token, msg) {
  if (!token) return { ok: false, error: 'Your phone is not in this game' };
  switch (msg.type) {
    case 'rename':
      return game.rename(token, msg.name);
    case 'voteTopic': {
      const result = game.voteTopic(token, msg.index);
      if (result.ok) autoAdvance();
      return result;
    }
    case 'voteBluff': {
      const result = game.voteBluff(token, msg.index);
      if (result.ok) autoAdvance();
      return result;
    }
    default:
      return { ok: false, error: 'Unknown phone action' };
  }
}

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://localhost');
  const role = url.searchParams.get('role');
  const client = { ws, role: null, token: null };

  if (role === 'host') {
    client.role = 'host';
  } else if (role === 'player') {
    const token = url.searchParams.get('token') || crypto.randomUUID();
    const joined = game.join(token);
    if (!joined.ok) {
      sendTo(client, { type: 'error', error: joined.error });
      ws.close();
      return;
    }
    client.role = 'player';
    client.token = token;
    sendTo(client, { type: 'joined', token });
  } else {
    sendTo(client, { type: 'error', error: 'Unknown role' });
    ws.close();
    return;
  }

  clients.add(client);
  broadcast();

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const result =
      client.role === 'host'
        ? handleHostMessage(msg)
        : handlePlayerMessage(client.token, msg);
    if (result && result.ok === false) {
      sendTo(client, { type: 'error', error: result.error });
    }
    broadcast();
  });

  ws.on('close', () => {
    clients.delete(client);
    if (client.token) game.disconnect(client.token);
    broadcast();
  });
});

if (require.main === module) {
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Bluff or Truth running on port ${PORT}`);
    console.log(`Host screen:      http://localhost:${PORT}/`);
    console.log(`Phones join at:   http://${lanAddress()}:${PORT}/play`);
    if (offlineNotice) console.log(offlineNotice);
  });
}

module.exports = { server };
