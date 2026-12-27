'use strict';

// Pure game logic for Bluff or Truth. No I/O and no timers, so it can be unit
// tested. The server owns the AI calls and calls these methods when they finish.
//
// Round flow:
//   topics     -> phones vote on a grid of topics (the grid loads first)
//   generating -> the AI writes three statements about the winning topic
//   vote       -> phones vote on which statement is the bluff
//   reveal     -> the bluff and an explanation are shown, and points are scored
//   ended      -> someone has reached winScore
// The host can skip a round before reveal. A skipped round scores nothing.

const WIN_SCORE = 5; // default; the host can change it in the lobby
const MAX_WIN_SCORE = 20;
const TOPIC_COUNT = 6;
const STATEMENT_COUNT = 3;
const MIN_PLAYERS = 3;
const MAX_PLAYERS = 8;
const MAX_NAME_LENGTH = 16;
const RECENT_TOPICS_KEPT = 40;

function fail(error) {
  return { ok: false, error };
}

function shuffle(items, rng = Math.random) {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function countVotes(votes, size) {
  const counts = new Array(size).fill(0);
  for (const vote of votes) counts[vote] += 1;
  return counts;
}

function maxIndices(counts) {
  const top = Math.max(...counts);
  return counts.map((count, i) => (count === top ? i : -1)).filter((i) => i >= 0);
}

function isIndex(value, size) {
  return Number.isInteger(value) && value >= 0 && value < size;
}

class Game {
  constructor({ rng = Math.random, winScore = WIN_SCORE } = {}) {
    this.rng = rng;
    this.winScore = winScore;
    this.players = new Map(); // token -> { token, name, score, connected }
    this.order = []; // tokens in join order
    this.phase = 'lobby';
    this.round = null;
    this.roundNumber = 0;
    this.roundSeq = 0; // round ids, so late AI results for an old round are ignored
    this.usedTopics = [];
    this.usedQuestions = []; // keys of questions already asked, so repeats are avoided
    this.winner = null; // name of the winner once the game has ended
    this.roundsPlayed = 0; // rounds that reached reveal (skipped rounds do not count)
  }

  // ----- players -----

  join(token) {
    const existing = this.players.get(token);
    if (existing) {
      existing.connected = true;
      return { ok: true };
    }
    if (this.phase !== 'lobby') return fail('The game has already started');
    if (this.order.length >= MAX_PLAYERS) return fail('The room is full');
    this.players.set(token, { token, name: null, score: 0, answered: 0, connected: true });
    this.order.push(token);
    return { ok: true };
  }

  disconnect(token) {
    const player = this.players.get(token);
    if (!player) return;
    if (this.phase === 'lobby') {
      this.players.delete(token);
      this.order = this.order.filter((t) => t !== token);
    } else {
      player.connected = false;
    }
  }

  rename(token, name) {
    const player = this.players.get(token);
    if (!player) return fail('You are not in this game');
    const clean = String(name ?? '').trim().slice(0, MAX_NAME_LENGTH);
    if (!clean) return fail('Enter a name');
    player.name = clean;
    return { ok: true };
  }

  connectedTokens() {
    return this.order.filter((t) => this.players.get(t).connected);
  }

  isConnectedPlayer(token) {
    const player = this.players.get(token);
    return Boolean(player && player.connected);
  }

  displayName(token) {
    const player = this.players.get(token);
    return player.name || `Player ${this.order.indexOf(token) + 1}`;
  }

  // ----- settings -----

  setWinScore(points) {
    if (this.phase !== 'lobby') return fail('Points can only be changed in the lobby');
    if (!Number.isInteger(points) || points < 1 || points > MAX_WIN_SCORE) {
      return fail(`Choose between 1 and ${MAX_WIN_SCORE} points`);
    }
    this.winScore = points;
    return { ok: true };
  }

  // ----- round flow -----

  start() {
    if (this.phase !== 'lobby') return fail('The game has already started');
    if (this.connectedTokens().length < MIN_PLAYERS) {
      return fail(`Need at least ${MIN_PLAYERS} phones connected`);
    }
    this.roundNumber = 0;
    this.openRound();
    return { ok: true };
  }

  // Starts a fresh topic round. The topic options are null until the server
  // supplies them with setTopicOptions().
  openRound() {
    this.roundNumber += 1;
    this.roundSeq += 1;
    this.round = {
      id: this.roundSeq,
      topicOptions: null,
      topicVotes: new Map(), // token -> topic index
      topic: null,
      topicCounts: null,
      statements: null,
      fakeIndex: null,
      explanation: null,
      source: null, // 'ai' or 'fallback'
      guesses: new Map(), // token -> statement index
      correct: new Set(), // tokens who picked the bluff
    };
    this.phase = 'topics';
    return this.round.id;
  }

  isCurrent(id, phase) {
    return Boolean(this.round) && this.round.id === id && this.phase === phase;
  }

  setTopicOptions(id, options) {
    if (!this.isCurrent(id, 'topics') || this.round.topicOptions) return fail('Round changed');
    if (!Array.isArray(options) || options.length !== TOPIC_COUNT) {
      return fail(`Need ${TOPIC_COUNT} topics`);
    }
    this.round.topicOptions = options.slice();
    return { ok: true };
  }

  voteTopic(token, index) {
    if (this.phase !== 'topics' || !this.round.topicOptions) {
      return fail('Topics are not open for voting yet');
    }
    if (!this.isConnectedPlayer(token)) return fail('You are not in this game');
    if (!isIndex(index, TOPIC_COUNT)) return fail('Pick one of the topics');
    this.round.topicVotes.set(token, index);
    return { ok: true };
  }

  // Locks the topic vote. Ties are broken at random with the injected rng.
  closeTopics() {
    if (this.phase !== 'topics' || !this.round.topicOptions) {
      return fail('Topics are not ready to lock');
    }
    const round = this.round;
    const counts = countVotes(round.topicVotes.values(), TOPIC_COUNT);
    const best = maxIndices(counts);
    const pick = best[Math.floor(this.rng() * best.length)];
    round.topicCounts = counts;
    round.topic = round.topicOptions[pick];
    this.usedTopics = [...this.usedTopics, round.topic].slice(-RECENT_TOPICS_KEPT);
    this.phase = 'generating';
    return { ok: true, id: round.id, topic: round.topic };
  }

  setStatements(id, items, explanation, source, questionKey = null) {
    if (!this.isCurrent(id, 'generating')) return fail('Round changed');
    const valid =
      Array.isArray(items) &&
      items.length === STATEMENT_COUNT &&
      items.filter((item) => item.isTrue === true).length === STATEMENT_COUNT - 1 &&
      items.filter((item) => item.isTrue === false).length === 1;
    if (!valid) return fail('Need three statements with exactly one bluff');
    const order = shuffle(items, this.rng);
    const round = this.round;
    round.statements = order.map((item) => item.text);
    round.fakeIndex = order.findIndex((item) => item.isTrue === false);
    round.explanation = String(explanation || '');
    round.source = source;
    if (questionKey) this.usedQuestions = [...this.usedQuestions, questionKey].slice(-RECENT_TOPICS_KEPT);
    this.phase = 'vote';
    return { ok: true };
  }

  voteBluff(token, index) {
    if (this.phase !== 'vote') return fail('Voting is not open');
    if (!this.isConnectedPlayer(token)) return fail('You are not in this game');
    if (!isIndex(index, STATEMENT_COUNT)) return fail('Pick one of the statements');
    this.round.guesses.set(token, index);
    return { ok: true };
  }

  // Ends the vote and scores it: one point for each correct guess.
  closeVote() {
    if (this.phase !== 'vote') return fail('Nothing to reveal yet');
    const round = this.round;
    for (const [token, guess] of round.guesses) {
      const player = this.players.get(token);
      player.answered += 1;
      if (guess === round.fakeIndex) {
        round.correct.add(token);
        player.score += 1;
      }
    }
    this.roundsPlayed += 1;
    this.phase = 'reveal';
    return { ok: true };
  }

  // True when every connected player has voted in the current topic or bluff vote.
  allVoted() {
    const tokens = this.connectedTokens();
    if (!tokens.length || !this.round) return false;
    let votes = null;
    if (this.phase === 'topics') votes = this.round.topicVotes;
    if (this.phase === 'vote') votes = this.round.guesses;
    return Boolean(votes) && tokens.every((t) => votes.has(t));
  }

  reachedWinScore() {
    return this.order.some((t) => this.players.get(t).score >= this.winScore);
  }

  // Everyone ranked first once someone has reached winScore. The leaderboard
  // ranks by score, then accuracy, so equals on both are joint winners.
  winnerNames() {
    if (!this.reachedWinScore()) return [];
    return this.summary().leaderboard.filter((row) => row.rank === 1).map((row) => row.name);
  }

  // From reveal: either end the game (someone reached winScore) or open the next round.
  next() {
    if (this.phase !== 'reveal') return fail('Nothing to continue from');
    const names = this.winnerNames();
    if (names.length) {
      this.phase = 'ended';
      this.winner = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} & ${names.at(-1)}`;
      return { ok: true, ended: true };
    }
    this.openRound();
    return { ok: true, ended: false };
  }

  // Host skips the current round before reveal. Nothing is scored.
  skip() {
    if (!['topics', 'generating', 'vote'].includes(this.phase)) return fail('Nothing to skip');
    this.openRound();
    return { ok: true };
  }

  // Back to the lobby. Scores reset; phones that dropped out are removed.
  restart() {
    for (const token of [...this.order]) {
      const player = this.players.get(token);
      if (player.connected) {
        player.score = 0;
        player.answered = 0;
      } else {
        this.players.delete(token);
      }
    }
    this.order = this.order.filter((t) => this.players.has(t));
    this.phase = 'lobby';
    this.round = null;
    this.roundNumber = 0;
    this.roundsPlayed = 0;
    this.winner = null;
    return { ok: true };
  }

  // End-of-game leaderboard. Ranked by score, then accuracy. Players on the same
  // score and accuracy share a rank. Contains no tokens.
  summary(viewerToken = null) {
    const rows = this.order.map((t) => {
      const player = this.players.get(t);
      return {
        token: t,
        name: this.displayName(t),
        score: player.score,
        answered: player.answered,
        accuracy: player.answered ? player.score / player.answered : 0,
      };
    });
    rows.sort((a, b) => b.score - a.score || b.accuracy - a.accuracy || a.name.localeCompare(b.name));
    let rank = 0;
    const leaderboard = rows.map((row, i) => {
      const prev = rows[i - 1];
      const tied = prev && prev.score === row.score && prev.accuracy === row.accuracy;
      if (!tied) rank = i + 1;
      return {
        rank,
        name: row.name,
        score: row.score,
        answered: row.answered,
        accuracy: row.accuracy,
        isYou: row.token === viewerToken,
      };
    });
    return { roundsPlayed: this.roundsPlayed, winner: this.winner, leaderboard };
  }

  hasVoted(token) {
    if (!this.round) return false;
    if (this.phase === 'topics') return this.round.topicVotes.has(token);
    if (this.phase === 'vote') return this.round.guesses.has(token);
    return false;
  }

  // What one viewer may see. Tokens never leave the server. The bluff's
  // position and the explanation are only sent once the round is revealed.
  viewFor(viewer = {}) {
    const isHost = viewer.role === 'host';
    const token = viewer.token || null;
    const phase = this.phase;
    const round = this.round;
    const revealed = phase === 'reveal' && Boolean(round);

    const players = this.order.map((t) => {
      const player = this.players.get(t);
      return {
        name: this.displayName(t),
        score: player.score,
        connected: player.connected,
        voted: this.hasVoted(t),
        isYou: t === token,
        correct: revealed && round.correct.has(t),
      };
    });

    const state = {
      phase,
      roundNumber: this.roundNumber,
      winScore: this.winScore,
      minPlayers: MIN_PLAYERS,
      canStart: phase === 'lobby' && this.connectedTokens().length >= MIN_PLAYERS,
      players,
      winner: this.winner,
      topic: round ? round.topic : null,
      topicOptions: phase === 'topics' && round ? round.topicOptions : null,
      statements: round && (phase === 'vote' || revealed) ? round.statements : null,
      source: round ? round.source : null,
      willEnd: revealed && this.reachedWinScore(),
    };

    if (revealed) {
      state.fakeIndex = round.fakeIndex;
      state.explanation = round.explanation;
    }

    if (phase === 'ended') state.summary = this.summary(token);

    if (isHost) {
      if (phase === 'topics' && round && round.topicOptions) {
        state.topicCounts = countVotes(round.topicVotes.values(), TOPIC_COUNT);
      }
      if (revealed) {
        state.breakdown = this.order.map((t) => {
          const guess = round.guesses.get(t);
          return {
            name: this.displayName(t),
            guess: guess === undefined ? null : guess,
            correct: round.correct.has(t),
          };
        });
      }
    } else if (this.players.has(token)) {
      const player = this.players.get(token);
      const guess = round ? round.guesses.get(token) : undefined;
      let result = null;
      if (revealed) {
        if (guess === undefined) result = 'none';
        else result = guess === round.fakeIndex ? 'correct' : 'wrong';
      }
      state.you = {
        name: this.displayName(token),
        score: player.score,
        topicVote: phase === 'topics' && round ? round.topicVotes.get(token) ?? null : null,
        guess: (phase === 'vote' || revealed) && guess !== undefined ? guess : null,
        result,
      };
    } else {
      state.you = null;
    }

    return state;
  }
}

module.exports = {
  Game,
  shuffle,
  WIN_SCORE,
  TOPIC_COUNT,
  STATEMENT_COUNT,
  MIN_PLAYERS,
  MAX_PLAYERS,
};
