(function () {
  'use strict';

  const LETTERS = ['A', 'B', 'C'];
  const SECTIONS = ['lobby', 'topics', 'generating', 'vote', 'reveal', 'ended'];
  const TOKEN_KEY = 'bluffOrTruthToken';
  const $ = (id) => document.getElementById(id);

  let socket = null;
  let token = localStorage.getItem(TOKEN_KEY);
  let rejected = false;

  function connect() {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    const query = token ? `&token=${encodeURIComponent(token)}` : '';
    socket = new WebSocket(`${scheme}://${location.host}/ws?role=player${query}`);
    socket.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.type === 'joined') {
        token = msg.token;
        localStorage.setItem(TOKEN_KEY, token);
      }
      if (msg.type === 'state') render(msg.state);
      if (msg.type === 'error') {
        $('me').textContent = msg.error;
        if (msg.error.includes('already started') || msg.error.includes('full')) {
          rejected = true;
          showOnly('notInGame');
        }
      }
    });
    socket.addEventListener('close', () => {
      if (!rejected) setTimeout(connect, 1000);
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

  function choiceButton(label, pressed, onPress) {
    const button = el('button', label, 'choice');
    button.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    button.addEventListener('click', onPress);
    return button;
  }

  function renderTopics(state) {
    const box = $('topicButtons');
    box.replaceChildren();
    const connected = state.players.filter((p) => p.connected);
    const voted = connected.filter((p) => p.voted).length;
    if (!state.topicOptions) {
      $('topicsHint').textContent = 'Claude is thinking up topics…';
      return;
    }
    $('topicsHint').textContent = `${voted} of ${connected.length} voted`;
    state.topicOptions.forEach((topic, i) => {
      box.append(choiceButton(topic, state.you && state.you.topicVote === i, () => send('voteTopic', { index: i })));
    });
  }

  function renderVote(state) {
    const box = $('voteButtons');
    box.replaceChildren();
    (state.statements || []).forEach((text, i) => {
      const pressed = Boolean(state.you) && state.you.guess === i;
      box.append(choiceButton(`${LETTERS[i]}: ${text}`, pressed, () => send('voteBluff', { index: i })));
    });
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

  function renderStatus(state) {
    const you = state.you;
    if (!you) return '';
    return `${you.name} · score ${you.score}${state.phase === 'lobby' ? '' : ' · round ' + state.roundNumber}`;
  }

  function render(state) {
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
      $('winner').textContent = `${state.winner} wins! Final score: ${state.you.score}`;
    }
  }

  $('nameForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const name = $('nameInput').value;
    send('rename', { name });
    $('nameInput').value = '';
  });

  connect();
})();
