'use strict';

// End-to-end: runs the real server (with no API key, so the built-in deck is
// used) and plays a full round over WebSockets with one host and three phones.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const WebSocket = require('ws');

const ROOT = path.join(__dirname, '..');
const PORT = 4100 + Math.floor(Math.random() * 800);
const BASE = `ws://127.0.0.1:${PORT}/ws`;
let child;

before(async () => {
  child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    env: { ...process.env, PORT: String(PORT), ANTHROPIC_API_KEY: '', REVEAL_SECONDS: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server did not start')), 5000);
    child.stdout.on('data', (chunk) => {
      if (String(chunk).includes('running')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.on('error', reject);
  });
});

after(() => {
  if (child) child.kill();
});

function open(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}

// Resolves with the first state message after `ws` starts listening that matches.
function waitForState(ws, predicate, label = 'state') {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${label}`)), 8000);
    const handler = (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'state' && predicate(msg.state)) {
        clearTimeout(timer);
        ws.off('message', handler);
        resolve(msg.state);
      }
    };
    ws.on('message', handler);
  });
}

function send(ws, payload) {
  ws.send(JSON.stringify(payload));
}

test('a full round over the network: topics, statements, votes, reveal and scores', async () => {
  const host = await open(`${BASE}?role=host`);
  const phones = [];
  for (let i = 0; i < 3; i += 1) {
    phones.push(await open(`${BASE}?role=player`));
  }

  // Phones join and the lobby sees them.
  await waitForState(host, (s) => s.phase === 'lobby' && s.players.length === 3, 'three players in lobby');

  // Host starts. The built-in topics arrive a moment later.
  send(host, { type: 'start' });
  const topicsState = await waitForState(host, (s) => s.phase === 'topics' && s.topicOptions, 'topic grid');
  assert.equal(topicsState.topicOptions.length, 6);
  assert.equal(topicsState.notice.includes('ANTHROPIC_API_KEY'), true);

  // Every phone votes for the first topic. The vote locks itself when all have voted.
  for (const phone of phones) send(phone, { type: 'voteTopic', index: 0 });
  const voteState = await waitForState(host, (s) => s.phase === 'vote' && s.statements, 'statements');
  assert.equal(voteState.statements.length, 3);
  assert.equal(voteState.topic, topicsState.topicOptions[0]);

  // Players never see the bluff position before the reveal.
  const playerView = await waitForState(phones[0], (s) => s.phase === 'vote' && s.statements, 'phone vote view');
  assert.equal(playerView.fakeIndex, undefined);

  // Two phones vote for the bluff (found from the reveal later), one votes elsewhere.
  // We do not know which statement is the bluff until reveal, so each phone votes A.
  // The vote locks automatically when all three have voted.
  for (const phone of phones) send(phone, { type: 'voteBluff', index: 0 });
  const revealState = await waitForState(host, (s) => s.phase === 'reveal', 'reveal');
  assert.equal(typeof revealState.fakeIndex, 'number');
  assert.equal(revealState.statements.length, 3);
  assert.ok(revealState.explanation.length > 0);

  // Scores match the bluff position: voting A scores only if A is the bluff.
  const expected = revealState.fakeIndex === 0 ? 1 : 0;
  for (const player of revealState.players) {
    assert.equal(player.score, expected);
  }
  const breakdown = revealState.breakdown;
  assert.equal(breakdown.length, 3);
  assert.ok(breakdown.every((row) => row.guess === 0));

  // A phone sees its own result, including the bluff.
  const phoneReveal = await waitForState(phones[1], (s) => s.phase === 'reveal', 'phone reveal');
  assert.equal(phoneReveal.fakeIndex, revealState.fakeIndex);
  assert.equal(phoneReveal.you.result, revealState.fakeIndex === 0 ? 'correct' : 'wrong');

  // The game moves on to the next round by itself.
  const nextRound = await waitForState(host, (s) => s.phase === 'topics' && s.roundNumber === 2, 'round two');
  assert.equal(nextRound.phase, 'topics');

  for (const ws of [host, ...phones]) ws.close();
});

test('a phone that joins after the game started is turned away', async () => {
  // The previous test left a game running in the topics phase.
  // Listen from the moment the socket exists: the rejection can arrive before `open` resolves.
  const late = new WebSocket(`${BASE}?role=player`);
  const reason = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no error received')), 5000);
    late.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'error') {
        clearTimeout(timer);
        resolve(msg.error);
      }
    });
    late.on('error', reject);
  });
  assert.equal(reason, 'The game has already started');
  late.close();
});
