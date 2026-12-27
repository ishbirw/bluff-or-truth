'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Game, shuffle, TOPIC_COUNT } = require('../lib/game');

const TOPICS = ['Octopuses', 'The Moon', 'Honey', 'Deserts', 'Fruit', 'Lightning'];
const ITEMS = [
  { text: 'First true fact.', isTrue: true },
  { text: 'The bluff.', isTrue: false },
  { text: 'Second true fact.', isTrue: true },
];

function gameWithPlayers(count, options = {}) {
  const game = new Game({ rng: () => 0.5, ...options });
  const tokens = Array.from({ length: count }, (_, i) => `token-${i}`);
  for (const token of tokens) assert.equal(game.join(token).ok, true);
  return { game, tokens };
}

// Starts a game, loads topics and gets to the vote phase. Returns the round id.
function startRoundToVote(game, tokens, topicIndex = 0) {
  assert.equal(game.start().ok, true);
  const id = game.round.id;
  assert.equal(game.setTopicOptions(id, TOPICS).ok, true);
  for (const token of tokens) assert.equal(game.voteTopic(token, topicIndex).ok, true);
  assert.equal(game.allVoted(), true);
  const locked = game.closeTopics();
  assert.equal(locked.ok, true);
  assert.equal(locked.topic, TOPICS[topicIndex]);
  assert.equal(game.setStatements(id, ITEMS, 'The bluff is the one about bluffs.', 'ai').ok, true);
  return id;
}

test('the game needs at least three connected phones to start', () => {
  const { game } = gameWithPlayers(2);
  assert.equal(game.start().ok, false);
  game.join('token-2');
  assert.equal(game.start().ok, true);
  assert.equal(game.phase, 'topics');
});

test('no new phones can join once the game has started', () => {
  const { game } = gameWithPlayers(3);
  game.start();
  assert.equal(game.join('late').ok, false);
  // A phone that was already in the game can reconnect.
  assert.equal(game.join('token-0').ok, true);
});

test('topics cannot be voted on until the server has loaded them', () => {
  const { game, tokens } = gameWithPlayers(3);
  game.start();
  assert.equal(game.voteTopic(tokens[0], 0).ok, false);
  assert.equal(game.setTopicOptions(game.round.id, TOPICS).ok, true);
  assert.equal(game.voteTopic(tokens[0], 0).ok, true);
});

test('the most-voted topic wins the round', () => {
  const { game, tokens } = gameWithPlayers(3);
  game.start();
  game.setTopicOptions(game.round.id, TOPICS);
  game.voteTopic(tokens[0], 4);
  game.voteTopic(tokens[1], 4);
  game.voteTopic(tokens[2], 1);
  const locked = game.closeTopics();
  assert.equal(locked.topic, 'Fruit');
  assert.equal(game.phase, 'generating');
});

test('a tied topic vote is broken by the rng', () => {
  const { game, tokens } = gameWithPlayers(3, { rng: () => 0.99 });
  game.start();
  game.setTopicOptions(game.round.id, TOPICS);
  game.voteTopic(tokens[0], 1);
  game.voteTopic(tokens[1], 3);
  game.voteTopic(tokens[2], 5);
  // All three are tied at one vote; rng 0.99 picks the last tied index (5).
  assert.equal(game.closeTopics().topic, 'Lightning');
});

test('a topic that was already used is recorded for later rounds', () => {
  const { game, tokens } = gameWithPlayers(3);
  startRoundToVote(game, tokens, 2);
  assert.deepEqual(game.usedTopics, ['Honey']);
});

test('results for an old round are ignored', () => {
  const { game, tokens } = gameWithPlayers(3);
  game.start();
  const staleId = game.round.id;
  game.skip();
  assert.equal(game.setTopicOptions(staleId, TOPICS).ok, false);
  assert.equal(game.round.topicOptions, null);
  assert.equal(game.round.id > staleId, true);
  assert.equal(game.voteTopic(tokens[0], 0).ok, false);
});

test('statements are shuffled but keep exactly one bluff at the recorded index', () => {
  const { game, tokens } = gameWithPlayers(3, { rng: () => 0.1 });
  const id = startRoundToVote(game, tokens);
  assert.equal(game.round.statements.length, 3);
  assert.deepEqual([...game.round.statements].sort(), ITEMS.map((i) => i.text).sort());
  assert.equal(game.round.statements[game.round.fakeIndex], 'The bluff.');
  assert.equal(game.phase, 'vote');
  assert.equal(game.round.id, id);
});

test('statements with two bluffs or no bluff are rejected', () => {
  const { game, tokens } = gameWithPlayers(3);
  game.start();
  const id = game.round.id;
  game.setTopicOptions(id, TOPICS);
  for (const token of tokens) game.voteTopic(token, 0);
  game.closeTopics();
  const twoBluffs = [
    { text: 'a', isTrue: false },
    { text: 'b', isTrue: false },
    { text: 'c', isTrue: true },
  ];
  assert.equal(game.setStatements(id, twoBluffs, '', 'ai').ok, false);
  const noBluff = ITEMS.map((item) => ({ ...item, isTrue: true }));
  assert.equal(game.setStatements(id, noBluff, '', 'ai').ok, false);
  assert.equal(game.phase, 'generating');
});

test('only players who spot the bluff score a point', () => {
  const { game, tokens } = gameWithPlayers(3);
  startRoundToVote(game, tokens);
  const fake = game.round.fakeIndex;
  const wrong = (fake + 1) % 3;
  game.voteBluff(tokens[0], fake);
  game.voteBluff(tokens[1], wrong);
  // tokens[2] does not vote and scores nothing.
  assert.equal(game.allVoted(), false);
  game.voteBluff(tokens[2], fake);
  assert.equal(game.allVoted(), true);
  assert.equal(game.closeVote().ok, true);
  assert.equal(game.phase, 'reveal');
  assert.equal(game.players.get(tokens[0]).score, 1);
  assert.equal(game.players.get(tokens[1]).score, 0);
  assert.equal(game.players.get(tokens[2]).score, 1);
});

test('a player can change their vote until the bluff is revealed', () => {
  const { game, tokens } = gameWithPlayers(3);
  startRoundToVote(game, tokens);
  const fake = game.round.fakeIndex;
  game.voteBluff(tokens[0], (fake + 1) % 3);
  game.voteBluff(tokens[0], fake);
  game.closeVote();
  assert.equal(game.players.get(tokens[0]).score, 1);
});

test('next() opens a new topic round', () => {
  const { game, tokens } = gameWithPlayers(3);
  startRoundToVote(game, tokens);
  game.closeVote();
  const result = game.next();
  assert.deepEqual(result, { ok: true, ended: false });
  assert.equal(game.phase, 'topics');
  assert.equal(game.roundNumber, 2);
});

test('the game ends once a player reaches the win score', () => {
  const { game, tokens } = gameWithPlayers(3, { winScore: 1 });
  startRoundToVote(game, tokens);
  const fake = game.round.fakeIndex;
  game.voteBluff(tokens[1], fake);
  game.voteBluff(tokens[0], (fake + 1) % 3);
  game.voteBluff(tokens[2], (fake + 1) % 3);
  game.closeVote();
  const result = game.next();
  assert.equal(result.ended, true);
  assert.equal(game.phase, 'ended');
  assert.equal(game.winner, 'Player 2');
});

test('players who reach the win score together are joint winners', () => {
  const { game, tokens } = gameWithPlayers(3, { winScore: 1 });
  startRoundToVote(game, tokens);
  const fake = game.round.fakeIndex;
  game.voteBluff(tokens[0], fake);
  game.voteBluff(tokens[1], fake);
  game.voteBluff(tokens[2], (fake + 1) % 3);
  game.closeVote();
  assert.equal(game.viewFor({ role: 'host' }).willEnd, true);
  assert.equal(game.next().ended, true);
  assert.equal(game.winner, 'Player 1 & Player 2');
});

test('a tie on the win score goes to the more accurate player', () => {
  const { game, tokens } = gameWithPlayers(3, { winScore: 2 });
  Object.assign(game.players.get(tokens[0]), { score: 1, answered: 3 });
  Object.assign(game.players.get(tokens[1]), { score: 1, answered: 1 });
  startRoundToVote(game, tokens);
  game.voteBluff(tokens[0], game.round.fakeIndex);
  game.voteBluff(tokens[1], game.round.fakeIndex);
  game.closeVote();
  assert.equal(game.next().ended, true);
  assert.equal(game.winner, 'Player 2');
});

test('vote counts per statement are not sent to any screen', () => {
  const { game, tokens } = gameWithPlayers(3);
  startRoundToVote(game, tokens);
  game.voteBluff(tokens[0], 0);
  assert.equal(game.viewFor({ role: 'host' }).guessCounts, undefined);
});

test('the host can choose the points to win, in the lobby only', () => {
  const { game } = gameWithPlayers(3);
  assert.equal(game.setWinScore(0).ok, false);
  assert.equal(game.setWinScore(2.5).ok, false);
  assert.equal(game.setWinScore(21).ok, false);
  assert.equal(game.setWinScore(7).ok, true);
  game.start();
  assert.equal(game.setWinScore(3).ok, false);
  game.restart();
  assert.equal(game.viewFor({ role: 'host' }).winScore, 7);
});

test('skipping a round scores nothing and opens a new one', () => {
  const { game, tokens } = gameWithPlayers(3);
  startRoundToVote(game, tokens);
  const fake = game.round.fakeIndex;
  game.voteBluff(tokens[0], fake);
  assert.equal(game.skip().ok, true);
  assert.equal(game.phase, 'topics');
  assert.equal(game.roundNumber, 2);
  for (const token of tokens) assert.equal(game.players.get(token).score, 0);
});

test('the bluff and explanation are hidden from every viewer until reveal', () => {
  const { game, tokens } = gameWithPlayers(3);
  startRoundToVote(game, tokens);
  const explanation = game.round.explanation;
  for (const viewer of [{ role: 'host' }, { role: 'player', token: tokens[0] }]) {
    const state = game.viewFor(viewer);
    assert.equal(state.fakeIndex, undefined);
    assert.equal(state.explanation, undefined);
    assert.equal(JSON.stringify(state).includes(explanation), false);
  }
  game.closeVote();
  const revealed = game.viewFor({ role: 'player', token: tokens[0] });
  assert.equal(revealed.fakeIndex, game.round.fakeIndex);
  assert.equal(revealed.explanation, explanation);
});

test('player views never contain other players tokens', () => {
  const { game, tokens } = gameWithPlayers(3);
  startRoundToVote(game, tokens);
  game.voteBluff(tokens[0], 0);
  game.closeVote();
  const json = JSON.stringify(game.viewFor({ role: 'player', token: tokens[1] }));
  for (const token of tokens) assert.equal(json.includes(token), false);
});

test('a player sees their own result and the host sees the breakdown', () => {
  const { game, tokens } = gameWithPlayers(3);
  startRoundToVote(game, tokens);
  const fake = game.round.fakeIndex;
  game.voteBluff(tokens[0], fake);
  game.voteBluff(tokens[1], (fake + 1) % 3);
  game.closeVote();
  assert.equal(game.viewFor({ role: 'player', token: tokens[0] }).you.result, 'correct');
  assert.equal(game.viewFor({ role: 'player', token: tokens[1] }).you.result, 'wrong');
  assert.equal(game.viewFor({ role: 'player', token: tokens[2] }).you.result, 'none');
  const host = game.viewFor({ role: 'host' });
  assert.equal(host.breakdown.length, 3);
  assert.equal(host.breakdown[0].correct, true);
});

test('restart returns to the lobby, resets scores and drops disconnected phones', () => {
  const { game, tokens } = gameWithPlayers(3);
  startRoundToVote(game, tokens);
  game.voteBluff(tokens[0], game.round.fakeIndex);
  game.closeVote();
  game.disconnect(tokens[2]);
  assert.equal(game.restart().ok, true);
  assert.equal(game.phase, 'lobby');
  assert.deepEqual(game.order, [tokens[0], tokens[1]]);
  assert.equal(game.players.get(tokens[0]).score, 0);
});

test('shuffle returns a permutation and leaves the input alone', () => {
  const input = [1, 2, 3, 4, 5];
  const out = shuffle(input, () => 0.42);
  assert.deepEqual([...out].sort(), [1, 2, 3, 4, 5]);
  assert.deepEqual(input, [1, 2, 3, 4, 5]);
  assert.equal(TOPICS.length, TOPIC_COUNT);
});

test('the end-of-game summary ranks players, counts answers and rounds, and hides tokens', () => {
  const { game, tokens } = gameWithPlayers(3, { winScore: 1 });
  startRoundToVote(game, tokens);
  const right = game.round.fakeIndex;
  const wrong = (right + 1) % 3;
  assert.equal(game.voteBluff(tokens[0], right).ok, true);
  assert.equal(game.voteBluff(tokens[1], wrong).ok, true);
  assert.equal(game.voteBluff(tokens[2], wrong).ok, true);
  game.closeVote();
  assert.equal(game.next().ended, true);

  const view = game.viewFor({ role: 'player', token: tokens[1] });
  assert.equal(view.summary.roundsPlayed, 1);
  assert.equal(view.summary.winner, 'Player 1');
  assert.deepEqual(
    view.summary.leaderboard.map((row) => [row.rank, row.name, row.score, row.answered, row.isYou]),
    [
      [1, 'Player 1', 1, 1, false],
      [2, 'Player 2', 0, 1, true],
      [2, 'Player 3', 0, 1, false],
    ],
  );
  assert.equal(view.summary.leaderboard[0].accuracy, 1);
  assert.ok(!JSON.stringify(view.summary).includes('token-'));
});

test('the summary is only sent once the game has ended', () => {
  const { game, tokens } = gameWithPlayers(3);
  startRoundToVote(game, tokens);
  assert.equal(game.viewFor({ role: 'host' }).summary, undefined);
});
