'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createAI, validateTopics, validateStatements } = require('../lib/ai');

const GOOD_STATEMENTS = {
  statements: [
    { text: 'Octopuses have three hearts.', is_true: true },
    { text: 'Octopuses have bones.', is_true: false },
    { text: 'Octopuses can change colour.', is_true: true },
  ],
  explanation: 'Octopuses have no bones.',
};

// A stand-in for the Anthropic client: returns the given reply text.
function fakeClient(replyText) {
  const calls = [];
  return {
    calls,
    messages: {
      create: async (params) => {
        calls.push(params);
        return { content: [{ type: 'text', text: replyText }] };
      },
    },
  };
}

test('topics are cleaned, de-duplicated and skip recent topics', () => {
  const raw = {
    topics: ['  Octopuses ', 'Honey', 'honey', 'The Moon', 'Deserts', 'Fruit', 'Lightning', 'x', 'Volcanoes'],
  };
  // 'honey' is a duplicate, 'Deserts' was used recently, and 'x' is too short.
  const topics = validateTopics(raw, ['Deserts']);
  assert.deepEqual(topics, ['Octopuses', 'Honey', 'The Moon', 'Fruit', 'Lightning', 'Volcanoes']);
});

test('too few usable topics is an error', () => {
  assert.throws(() => validateTopics({ topics: ['One', 'Two'] }, []), /Not enough/);
});

test('statements need exactly three items with exactly one bluff', () => {
  const { items, explanation } = validateStatements(GOOD_STATEMENTS);
  assert.equal(items.length, 3);
  assert.equal(items.filter((i) => !i.isTrue).length, 1);
  assert.equal(explanation, 'Octopuses have no bones.');

  const twoBluffs = {
    ...GOOD_STATEMENTS,
    statements: GOOD_STATEMENTS.statements.map((s) => ({ ...s, is_true: false })),
  };
  assert.throws(() => validateStatements(twoBluffs), /exactly one bluff/);
  assert.throws(() => validateStatements({ ...GOOD_STATEMENTS, explanation: '' }), /explanation/);
});

test('with a working client, topics and statements come from Claude', async () => {
  const topicsClient = fakeClient(JSON.stringify({ topics: ['Octopuses', 'The Moon', 'Honey', 'Deserts', 'Fruit', 'Lightning'] }));
  const ai = createAI({ client: topicsClient, rng: () => 0.5 });
  const { topics, source } = await ai.generateTopics([]);
  assert.equal(source, 'ai');
  assert.equal(topics.length, 6);
  assert.equal(topicsClient.calls[0].model, 'claude-haiku-5-5');

  const statementsClient = fakeClient(`Here you go: ${JSON.stringify(GOOD_STATEMENTS)}`);
  const ai2 = createAI({ client: statementsClient });
  const result = await ai2.generateStatements('Octopuses');
  assert.equal(result.source, 'ai');
  assert.equal(result.items.length, 3);
});

test('a bad AI reply falls back to the built-in topics', async () => {
  const ai = createAI({ client: fakeClient('not json at all'), rng: () => 0.5, log: () => {} });
  const { topics, source } = await ai.generateTopics([]);
  assert.equal(source, 'fallback');
  assert.equal(topics.length, 6);
});

test('without a client, statements come from the built-in deck for that topic', async () => {
  const ai = createAI({ apiKey: '', log: () => {} });
  assert.equal(ai.hasAI, false);
  const { items, source } = await ai.generateStatements('Honey');
  assert.equal(source, 'fallback');
  assert.equal(items.filter((i) => !i.isTrue).length, 1);
});

test('a topic with no built-in statements and no AI is an error the server can handle', async () => {
  const ai = createAI({ apiKey: '', log: () => {} });
  await assert.rejects(() => ai.generateStatements('Not a real topic'), /no built-in statements/);
});

test('the built-in deck avoids questions already asked this game', async () => {
  const ai = createAI({ apiKey: '', log: () => {} });
  const first = await ai.generateStatements('Honey');
  const second = await ai.generateStatements('Honey', [first.questionKey]);
  assert.notEqual(second.questionKey, first.questionKey);
});

test('once every question on a topic is used, the deck still answers', async () => {
  const ai = createAI({ apiKey: '', log: () => {} });
  const a = await ai.generateStatements('Honey');
  const b = await ai.generateStatements('Honey', [a.questionKey]);
  const result = await ai.generateStatements('Honey', [a.questionKey, b.questionKey]);
  assert.equal(result.source, 'fallback');
  assert.equal(result.items.length, 3);
});
