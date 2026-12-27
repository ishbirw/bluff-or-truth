(function () {
  'use strict';

  const LETTERS = ['A', 'B', 'C'];
  const SECTIONS = ['lobby', 'topics', 'generating', 'vote', 'reveal', 'ended'];
  const $ = (id) => document.getElementById(id);
  let socket = null;

  function connect() {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    socket = new WebSocket(`${scheme}://${location.host}/ws?role=host`);
    socket.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.type === 'state') render(msg.state);
      if (msg.type === 'error') $('status').textContent = msg.error;
    });
    socket.addEventListener('close', () => setTimeout(connect, 1000));
  }

  function send(type) {
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type }));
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
  }

  function renderTopics(state) {
    const grid = $('topicGrid');
    grid.replaceChildren();
    const options = state.topicOptions;
    const connected = state.players.filter((p) => p.connected);
    const voted = connected.filter((p) => p.voted).length;
    $('topicsHint').textContent = options
      ? `${voted} of ${connected.length} voted. Votes lock automatically when everyone has voted.`
      : 'Claude is thinking up topics…';
    $('closeTopics').disabled = !options;
    if (!options) return;
    const counts = state.topicCounts || [];
    options.forEach((topic, i) => {
      const tile = el('div', null, 'tile');
      tile.append(el('span', topic, 'tile-name'));
      tile.append(el('span', plural(counts[i] || 0, 'vote'), 'tile-count'));
      grid.append(tile);
    });
  }

  function renderStatementList(list, statements, counts, fakeIndex) {
    list.replaceChildren();
    statements.forEach((text, i) => {
      const item = el('li', null, 'statement' + (i === fakeIndex ? ' is-bluff' : ''));
      item.append(el('span', LETTERS[i], 'letter'));
      item.append(el('span', text, 'text'));
      if (counts) item.append(el('span', plural(counts[i] || 0, 'vote'), 'count'));
      if (i === fakeIndex) item.append(el('span', 'BLUFF', 'badge'));
      list.append(item);
    });
  }

  function renderVote(state) {
    $('voteTopic').textContent = state.topic || '';
    renderStatementList($('statements'), state.statements || [], state.guessCounts, null);
  }

  function renderReveal(state) {
    renderStatementList($('revealStatements'), state.statements || [], null, state.fakeIndex);
    $('explanation').textContent = state.explanation || '';
    const breakdown = $('breakdown');
    breakdown.replaceChildren();
    for (const row of state.breakdown || []) {
      const guess = row.guess === null ? 'no vote' : LETTERS[row.guess];
      const mark = row.guess === null ? '' : row.correct ? ' ✓' : ' ✗';
      breakdown.append(el('li', `${row.name}: ${guess}${mark}`, row.correct ? 'right' : ''));
    }
    $('next').textContent = state.willEnd ? 'Finish game' : 'Next round';
  }

  function render(state) {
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
    if (phase === 'ended') $('winnerText').textContent = `${state.winner} wins!`;

    renderScores(state);
  }

  $('start').addEventListener('click', () => send('start'));
  $('closeTopics').addEventListener('click', () => send('closeTopics'));
  $('closeVote').addEventListener('click', () => send('closeVote'));
  $('next').addEventListener('click', () => send('next'));
  $('skip').addEventListener('click', () => send('skip'));
  $('again').addEventListener('click', () => send('restart'));
  $('endGame').addEventListener('click', () => {
    if (window.confirm('End the game and return to the lobby?')) send('restart');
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
