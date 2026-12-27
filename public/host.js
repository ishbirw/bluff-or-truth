(function () {
  'use strict';

  const LETTERS = ['A', 'B', 'C'];
  const SECTIONS = ['lobby', 'topics', 'generating', 'vote', 'reveal', 'ended'];
  const $ = (id) => document.getElementById(id);
  let socket = null;
  const pointButtons = document.querySelectorAll('[data-points]');

  // Errors and connection trouble. With no duration the message stays until cleared.
  let bannerTimer = null;
  function banner(text, duration) {
    clearTimeout(bannerTimer);
    $('banner').textContent = text;
    $('banner').hidden = !text;
    if (duration) bannerTimer = setTimeout(() => banner(''), duration);
  }

  function connect() {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    socket = new WebSocket(`${scheme}://${location.host}/ws?role=host`);
    socket.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.type === 'state') render(msg.state);
      if (msg.type === 'error') banner(msg.error, 4000);
    });
    socket.addEventListener('open', () => banner(''));
    socket.addEventListener('close', () => {
      banner('Connection lost. Reconnecting…');
      setTimeout(connect, 1000);
    });
  }

  function send(type, extra) {
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type, ...extra }));
    }
  }

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined && text !== null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function showOnly(id) {
    for (const section of SECTIONS) $(section).hidden = section !== id;
  }

  function plural(n, word) {
    return `${n} ${word}${n === 1 ? '' : 's'}`;
  }

  // Lists are only rebuilt when their content changes, so entry animations play
  // once rather than on every state update.
  function isNew(node, data) {
    const key = JSON.stringify(data);
    if (node.dataset.key === key) return false;
    node.dataset.key = key;
    node.replaceChildren();
    return true;
  }

  // Sets --i, which staggers the entry animation.
  function stagger(node, i) {
    node.style.setProperty('--i', i);
    return node;
  }

  function renderLeaderboard(list, rows) {
    if (!isNew(list, rows)) return;
    for (const row of rows) {
      const item = el('li', null, row.rank === 1 ? 'top' : '');
      item.append(el('span', `#${row.rank}`, 'rank'));
      item.append(el('span', row.name, 'score-name'));
      item.append(el('span', plural(row.score, 'point'), 'score-value'));
      item.append(el('span', row.answered ? `${row.score} of ${row.answered} right` : 'no votes', 'hint'));
      list.append(stagger(item, list.children.length));
    }
  }

  function renderEnded(state) {
    const summary = state.summary || { roundsPlayed: 0, leaderboard: [] };
    const winners = summary.leaderboard.filter((row) => row.rank === 1).length;
    $('winnerText').textContent = `${state.winner} ${winners > 1 ? 'win' : 'wins'}!`;
    $('gameStats').textContent = `${plural(summary.roundsPlayed, 'round')} played. First to ${state.winScore}.`;
    renderLeaderboard($('leaderboard'), summary.leaderboard);
  }

  // Sound cues for what just changed on the host screen. The first state after
  // page load is only recorded, so reloading the page does not play anything.
  let previous = null;

  function countVoted(state) {
    return state.players.filter((p) => p.connected && p.voted).length;
  }

  function playCues(state) {
    const now = {
      phase: state.phase,
      joined: state.players.filter((p) => p.connected).length,
      voted: countVoted(state),
    };
    const before = previous;
    previous = now;
    if (!before) return;
    const sound = window.BluffSound;
    if (!sound) return;

    if (now.phase === 'lobby' && now.joined > before.joined) sound.play('join');
    if (now.phase !== before.phase) {
      const wasRound = ['topics', 'generating', 'vote'].includes(before.phase);
      if (now.phase === 'topics') {
        if (before.phase === 'lobby') sound.play('start');
        else if (wasRound) sound.play('skip');
        else sound.play('round');
      } else if (now.phase === 'generating') {
        sound.play('round');
      } else if (now.phase === 'vote') {
        sound.play('round');
      } else if (now.phase === 'reveal') {
        sound.play('drumroll');
      } else if (now.phase === 'ended') {
        sound.play('win');
        if (window.Fx) window.Fx.burst(120);
      }
    } else if (now.voted > before.voted && (now.phase === 'topics' || now.phase === 'vote')) {
      sound.play('vote');
    }
  }

  function syncMute() {
    const muted = window.BluffSound ? window.BluffSound.isMuted() : false;
    $('mute').textContent = muted ? 'Sound: off' : 'Sound: on';
  }

  function renderScores(state) {
    const list = $('scores');
    list.replaceChildren();
    const ranked = [...state.players].sort((a, b) => b.score - a.score);
    for (const player of ranked) {
      const item = el('li', null, player.connected ? '' : 'away');
      item.append(el('span', player.name, 'score-name'));
      item.append(el('span', String(player.score), 'score-value'));
      if (player.correct) item.append(el('span', '✓', 'correct'));
      if (!player.connected) item.append(el('span', 'away', 'hint'));
      list.append(item);
    }
  }

  function renderLobby(state) {
    const connected = state.players.filter((p) => p.connected).length;
    $('lobbyText').textContent =
      connected < state.minPlayers
        ? `${connected} of ${state.minPlayers} phones needed to start.`
        : `${connected} phones connected. Ready when you are.`;
    $('start').disabled = !state.canStart;
    for (const button of pointButtons) {
      button.setAttribute('aria-pressed', String(Number(button.dataset.points) === state.winScore));
    }
  }

  function renderTopics(state) {
    const grid = $('topicGrid');
    const options = state.topicOptions;
    const connected = state.players.filter((p) => p.connected);
    const voted = connected.filter((p) => p.voted).length;
    $('topicsHint').textContent = options
      ? `${voted} of ${connected.length} voted. Votes lock automatically when everyone has voted.`
      : 'Claude is thinking up topics…';
    $('closeTopics').disabled = !options;
    if (isNew(grid, options)) {
      (options || []).forEach((topic, i) => {
        const tile = el('div', null, 'tile');
        tile.append(el('span', topic, 'tile-name'));
        tile.append(el('span', null, 'tile-count'));
        grid.append(stagger(tile, i));
      });
    }
    const counts = state.topicCounts || [];
    grid.querySelectorAll('.tile-count').forEach((node, i) => {
      node.textContent = plural(counts[i] || 0, 'vote');
    });
  }

  function renderStatementList(list, statements, fakeIndex) {
    if (!isNew(list, [statements, fakeIndex])) return;
    statements.forEach((text, i) => {
      const item = el('li', null, 'statement' + (i === fakeIndex ? ' is-bluff' : ''));
      item.append(el('span', LETTERS[i], 'letter'));
      item.append(el('span', text, 'text'));
      if (i === fakeIndex) item.append(el('span', 'BLUFF', 'badge'));
      list.append(stagger(item, i));
    });
  }

  function renderVote(state) {
    const connected = state.players.filter((p) => p.connected);
    $('voteTopic').textContent = state.topic || '';
    $('voteHint').textContent = `${connected.filter((p) => p.voted).length} of ${connected.length} voted`;
    renderStatementList($('statements'), state.statements || [], null);
  }

  // Counts down on the button until the server moves on by itself.
  let countdown = null;

  function showCountdown(state) {
    clearInterval(countdown);
    if (state.phase !== 'reveal') return;
    const label = state.willEnd ? 'Final results' : 'Next round';
    const endsAt = Date.now() + state.nextInMs;
    const tick = () => {
      $('next').textContent = `${label} (${Math.max(0, Math.ceil((endsAt - Date.now()) / 1000))})`;
    };
    tick();
    countdown = setInterval(tick, 250);
  }

  function renderReveal(state) {
    renderStatementList($('revealStatements'), state.statements || [], state.fakeIndex);
    $('explanation').textContent = state.explanation || '';
    const breakdown = $('breakdown');
    if (!isNew(breakdown, state.breakdown)) return;
    (state.breakdown || []).forEach((row, i) => {
      const guess = row.guess === null ? 'no vote' : LETTERS[row.guess];
      const mark = row.guess === null ? '' : row.correct ? ' ✓' : ' ✗';
      breakdown.append(stagger(el('li', `${row.name}: ${guess}${mark}`, row.correct ? 'right' : ''), i));
    });
  }

  function render(state) {
    playCues(state);
    const phase = state.phase;
    const sectionFor = { lobby: 'lobby', topics: 'topics', generating: 'generating', vote: 'vote', reveal: 'reveal', ended: 'ended' };
    showOnly(sectionFor[phase] || 'lobby');

    $('notice').textContent = state.notice || '';
    $('notice').hidden = !state.notice;
    $('status').textContent = state.phase === 'lobby' ? '' : `Round ${state.roundNumber} · first to ${state.winScore}`;
    $('endGame').hidden = phase === 'lobby';
    $('skip').hidden = !['topics', 'generating', 'vote'].includes(phase);
    $('roundInfo').textContent = state.source === 'fallback' ? 'Built-in facts (no AI)' : '';

    if (phase === 'lobby') renderLobby(state);
    if (phase === 'topics') renderTopics(state);
    if (phase === 'generating') $('genTitle').textContent = `Writing statements about “${state.topic}”…`;
    if (phase === 'vote') renderVote(state);
    if (phase === 'reveal') renderReveal(state);
    if (phase === 'ended') renderEnded(state);
    showCountdown(state);

    renderScores(state);
  }

  $('mute').addEventListener('click', () => {
    if (window.BluffSound) window.BluffSound.toggle();
    syncMute();
  });
  syncMute();

  $('start').addEventListener('click', () => send('start'));
  for (const button of pointButtons) {
    button.addEventListener('click', () => send('setWinScore', { points: Number(button.dataset.points) }));
  }
  $('closeTopics').addEventListener('click', () => send('closeTopics'));
  $('closeVote').addEventListener('click', () => send('closeVote'));
  $('next').addEventListener('click', () => send('next'));
  $('skip').addEventListener('click', () => send('skip'));
  $('again').addEventListener('click', () => send('restart'));
  // In-page confirmation (a native <dialog>), so no browser popup appears.
  // Escape and "Keep playing" both cancel.
  const confirmDialog = $('confirmEnd');
  $('endGame').addEventListener('click', () => confirmDialog.showModal());
  $('confirmCancel').addEventListener('click', () => confirmDialog.close());
  $('confirmOk').addEventListener('click', () => {
    confirmDialog.close();
    send('restart');
  });

  fetch('/api/join')
    .then((response) => response.json())
    .then((data) => {
      $('qr').src = data.qr;
      $('joinUrl').textContent = data.url;
    })
    .catch(() => {
      $('joinUrl').textContent = 'could not load the join link';
    });

  connect();
})();
