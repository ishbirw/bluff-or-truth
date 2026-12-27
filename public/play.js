(function () {
  'use strict';

  const LETTERS = ['A', 'B', 'C'];
  const SECTIONS = ['lobby', 'topics', 'generating', 'vote', 'reveal', 'ended'];
  const TOKEN_KEY = 'bluffOrTruthToken';
  const $ = (id) => document.getElementById(id);

  let socket = null;
  let token = localStorage.getItem(TOKEN_KEY);
  let rejected = false;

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
    const query = token ? `&token=${encodeURIComponent(token)}` : '';
    socket = new WebSocket(`${scheme}://${location.host}/ws?role=player${query}`);
    socket.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.type === 'joined') {
        rejected = false;
        banner('');
        token = msg.token;
        localStorage.setItem(TOKEN_KEY, token);
      }
      if (msg.type === 'state') render(msg.state);
      if (msg.type === 'error') {
        if (msg.error.includes('already started') || msg.error.includes('full')) {
          rejected = true;
          banner('');
          $('notInGameReason').textContent = `${msg.error}.`;
          showOnly('notInGame');
        } else {
          banner(msg.error, 4000);
        }
      }
    });
    // A refused phone keeps trying, so it gets in when the lobby reopens
    socket.addEventListener('close', () => {
      if (!rejected) banner('Connection lost. Reconnecting…');
      setTimeout(connect, rejected ? 3000 : 1000);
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
    for (const section of [...SECTIONS, 'notInGame']) $(section).hidden = section !== id;
  }

  function choiceButton(label, pressed, onPress, letter) {
    const button = el('button', label, 'choice');
    if (letter) button.dataset.letter = letter;
    button.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    button.addEventListener('click', onPress);
    return button;
  }

  function renderChoices(box, labels, selected, onPress, lettered) {
    const key = JSON.stringify(labels);
    if (box.dataset.key !== key) {
      box.dataset.key = key;
      box.replaceChildren(
        ...labels.map((label, i) => choiceButton(label, false, () => onPress(i), lettered ? LETTERS[i] : null))
      );
    }
    [...box.children].forEach((button, i) => button.style.setProperty('--i', i));
    [...box.children].forEach((button, i) => button.setAttribute('aria-pressed', selected === i ? 'true' : 'false'));
  }

  function renderTopics(state) {
    const box = $('topicButtons');
    const connected = state.players.filter((p) => p.connected);
    const voted = connected.filter((p) => p.voted).length;
    if (!state.topicOptions) {
      renderChoices(box, [], null, null, false);
      $('topicsHint').textContent = 'Claude is thinking up topics…';
      return;
    }
    $('topicsHint').textContent = `${voted} of ${connected.length} voted`;
    renderChoices(box, state.topicOptions, state.you ? state.you.topicVote : null, (index) => send('voteTopic', { index }), false);
  }

  function renderVote(state) {
    const selected = state.you ? state.you.guess : null;
    renderChoices($('voteButtons'), state.statements || [], selected, (index) => send('voteBluff', { index }), true);
  }

  function renderReveal(state) {
    const you = state.you;
    const result = $('result');
    if (!you) {
      result.textContent = '';
    } else if (you.result === 'correct') {
      result.textContent = 'Correct! You spotted the bluff. +1 point';
    } else if (you.result === 'wrong') {
      result.textContent = 'Not this one.';
    } else {
      result.textContent = 'You did not vote this round.';
    }
    const bluff = state.statements && state.statements[state.fakeIndex];
    $('revealText').textContent = bluff ? `The bluff was: “${bluff}”` : '';
    $('explanation').textContent = state.explanation || '';
  }

  function renderLeaderboard(list, rows) {
    list.replaceChildren();
    for (const row of rows) {
      const item = el('li', null, (row.isYou ? 'you' : '') + (row.rank === 1 ? ' top' : ''));
      item.append(el('span', `#${row.rank}`, 'rank'));
      item.append(el('span', row.isYou ? `${row.name} (you)` : row.name, 'score-name'));
      item.append(el('span', `${row.score} pt${row.score === 1 ? '' : 's'}`, 'score-value'));
      list.append(item);
    }
  }

  function renderEnded(state) {
    const summary = state.summary || { roundsPlayed: 0, leaderboard: [] };
    const mine = summary.leaderboard.find((row) => row.isYou);
    const winners = summary.leaderboard.filter((row) => row.rank === 1).length;
    $('winner').textContent = `${state.winner} ${winners > 1 ? 'win' : 'wins'}!`;
    const record = mine && mine.answered ? ` with ${mine.score} of ${mine.answered} right` : '';
    const rank = mine ? ` You finished #${mine.rank}${record}.` : '';
    $('gameStats').textContent = `${summary.roundsPlayed} round${summary.roundsPlayed === 1 ? '' : 's'} played.${rank}`;
    renderLeaderboard($('leaderboard'), summary.leaderboard);
  }

  // Sound cues for what changed on this phone. The first state after page load
  // is only recorded, so reloading does not play anything.
  let previous = null;

  function playCues(state) {
    const you = state.you;
    const now = {
      phase: state.phase,
      topicVote: you ? you.topicVote : null,
      guess: you ? you.guess : null,
    };
    const before = previous;
    previous = now;
    if (!before || !you) return;
    const sound = window.BluffSound;
    if (!sound) return;

    if (now.phase !== before.phase) {
      if (now.phase === 'vote') sound.play('round');
      if (now.phase === 'reveal') sound.play(you.result === 'correct' ? 'correct' : 'wrong');
      if (now.phase === 'ended') sound.play('win');
      if (now.phase === 'reveal' && you.result === 'correct' && window.Fx) window.Fx.burst(45);
      if (now.phase === 'ended' && state.summary.leaderboard.some((row) => row.isYou && row.rank === 1) && window.Fx) window.Fx.burst(120);
    } else if (
      (now.topicVote !== null && now.topicVote !== before.topicVote) ||
      (now.guess !== null && now.guess !== before.guess)
    ) {
      sound.play('vote');
    }
  }

  function syncMute() {
    const muted = window.BluffSound ? window.BluffSound.isMuted() : false;
    $('mute').textContent = muted ? 'Sound: off' : 'Sound: on';
  }

  function renderStatus(state) {
    const you = state.you;
    if (!you) return '';
    return `${you.name} · score ${you.score}${state.phase === 'lobby' ? '' : ' · round ' + state.roundNumber}`;
  }

  function render(state) {
    playCues(state);
    $('notice').textContent = state.notice || '';
    $('notice').hidden = !state.notice;
    $('me').textContent = renderStatus(state);
    if (state.you && state.you.name && !$('nameInput').matches(':focus') && !$('nameInput').value) {
      $('nameInput').placeholder = state.you.name;
    }
    if (!state.you) {
      showOnly('notInGame');
      return;
    }

    const phase = state.phase;
    if (phase === 'lobby') showOnly('lobby');
    if (phase === 'topics') {
      showOnly('topics');
      renderTopics(state);
    }
    if (phase === 'generating') showOnly('generating');
    if (phase === 'vote') {
      showOnly('vote');
      renderVote(state);
    }
    if (phase === 'reveal') {
      showOnly('reveal');
      renderReveal(state);
    }
    if (phase === 'ended') {
      showOnly('ended');
      renderEnded(state);
    }
  }

  $('mute').addEventListener('click', () => {
    if (window.BluffSound) window.BluffSound.toggle();
    syncMute();
  });
  syncMute();

  $('nameForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const name = $('nameInput').value;
    send('rename', { name });
    $('nameInput').value = '';
  });

  connect();
})();
