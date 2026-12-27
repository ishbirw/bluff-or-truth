'use strict';

// Checks the built-in deck (data/deck.json) used when there is no API key.
// Every topic needs at least five questions. Each question needs exactly three
// statements, exactly one of them a bluff, and an explanation. Topics must be unique.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const deck = require('../data/deck.json');

test('the deck has at least 115 topics, all different', () => {
  assert.ok(deck.topics.length >= 115, `expected at least 115 topics, got ${deck.topics.length}`);
  const names = deck.topics.map((t) => t.topic.toLowerCase());
  assert.equal(new Set(names).size, names.length, 'topic names must be unique');
});

test('every topic has at least five questions', () => {
  for (const entry of deck.topics) {
    assert.ok(entry.questions.length >= 5, `"${entry.topic}" has ${entry.questions.length} question(s)`);
  }
});

for (const entry of deck.topics) {
  for (const [index, question] of entry.questions.entries()) {
    test(`"${entry.topic}" question ${index + 1} has three statements, one bluff and an explanation`, () => {
      assert.equal(question.statements.length, 3);
      assert.equal(question.statements.filter((s) => s.is_true === false).length, 1, 'exactly one bluff');
      assert.equal(question.statements.filter((s) => s.is_true === true).length, 2, 'exactly two truths');
      for (const statement of question.statements) {
        assert.equal(typeof statement.text, 'string');
        assert.ok(statement.text.trim().length >= 10, 'statement is too short');
        assert.ok(statement.text.split(/\s+/).length <= 25, `statement is too long: ${statement.text}`);
      }
      assert.ok(question.explanation && question.explanation.trim().length > 0, 'explanation is required');
    });
  }
}

test('no two questions on the same topic are identical', () => {
  for (const entry of deck.topics) {
    const keys = entry.questions.map((q) => q.statements.map((s) => s.text).join('|'));
    assert.equal(new Set(keys).size, keys.length, `"${entry.topic}" repeats a question`);
  }
});
