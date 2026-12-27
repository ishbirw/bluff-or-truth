'use strict';

// Claude calls for Bluff or Truth. Topics and statements are asked for as JSON
// and checked before use. If there is no API key or a call fails, the built-in
// built-in deck in data/deck.json is used so the game keeps running.
//
// The API key is read on the server only. It is never sent to a phone or the host page.

const fs = require('fs');
const path = require('path');
const SDK = require('@anthropic-ai/sdk');
const { shuffle, TOPIC_COUNT, STATEMENT_COUNT } = require('./game');

const Anthropic = SDK.default || SDK;
const MODEL = 'claude-haiku-5-5';
const DECK = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'data', 'deck.json'), 'utf8'),
);

const TOPIC_SYSTEM =
  'You write topics for a party game where players guess which of three facts is false. ' +
  'Topics should be broad, fun and family-friendly. Reply with JSON only, no other text.';

const STATEMENT_SYSTEM =
  'You write facts for a party game called Bluff or Truth. For the topic you are given, ' +
  'write exactly three statements. Exactly two must be true and well established. Exactly ' +
  'one must be false, but plausible and not silly. Each statement is under 25 words and ' +
  'stands on its own. Then give a one-sentence explanation that says what is false and ' +
  'what is true. Reply with JSON only, no other text.';

function norm(text) {
  return text.trim().toLowerCase();
}

function topicPrompt(used) {
  const recent = used.slice(-20).join(', ') || 'none';
  return (
    `Suggest ${TOPIC_COUNT} different topics. Each is 1 to 4 words, for example "Octopuses" ` +
    `or "The Roman Empire". Do not repeat these recent topics: ${recent}. ` +
    'Reply as {"topics": ["...", "..."]}.'
  );
}

function statementPrompt(topic) {
  return (
    `Topic: ${topic}\n` +
    'Reply as {"statements": [{"text": "...", "is_true": true}, {"text": "...", "is_true": false}, ' +
    '{"text": "...", "is_true": true}], "explanation": "..."}. Exactly one is_true must be false.'
  );
}

function parseJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('AI reply had no JSON');
  return JSON.parse(text.slice(start, end + 1));
}

function validateTopics(raw, used) {
  if (!raw || !Array.isArray(raw.topics)) throw new Error('AI reply had no topics');
  const seen = new Set(used.map(norm));
  const topics = [];
  for (const entry of raw.topics) {
    if (typeof entry !== 'string') continue;
    const clean = entry.trim().replace(/\s+/g, ' ');
    if (clean.length < 2 || clean.length > 40) continue;
    if (seen.has(norm(clean))) continue;
    seen.add(norm(clean));
    topics.push(clean);
  }
  if (topics.length < TOPIC_COUNT) throw new Error('Not enough usable topics');
  return topics.slice(0, TOPIC_COUNT);
}

function validateStatements(raw) {
  if (!raw || !Array.isArray(raw.statements) || raw.statements.length !== STATEMENT_COUNT) {
    throw new Error('AI reply did not have three statements');
  }
  const items = raw.statements.map((s) => {
    if (!s || typeof s.text !== 'string' || typeof s.is_true !== 'boolean') {
      throw new Error('AI statement was malformed');
    }
    const text = s.text.trim();
    if (text.length < 5 || text.length > 300) throw new Error('AI statement length is out of range');
    return { text, isTrue: s.is_true };
  });
  if (items.filter((i) => !i.isTrue).length !== 1) throw new Error('AI reply did not have exactly one bluff');
  const explanation = typeof raw.explanation === 'string' ? raw.explanation.trim().slice(0, 400) : '';
  if (!explanation) throw new Error('AI reply had no explanation');
  return { items, explanation };
}

// Identifies a question by its statement texts, so the game can avoid repeats.
function questionKey(items) {
  return items.map((item) => item.text).join('|');
}

function fallbackTopics(used, rng) {
  const pool = DECK.topics.map((entry) => entry.topic);
  const fresh = pool.filter((topic) => !used.includes(topic));
  return shuffle(fresh.length >= TOPIC_COUNT ? fresh : pool, rng).slice(0, TOPIC_COUNT);
}

function createAI({
  apiKey = process.env.ANTHROPIC_API_KEY,
  client: injected,
  rng = Math.random,
  log = (message) => console.warn(message),
} = {}) {
  const client = injected || (apiKey ? new Anthropic({ apiKey, timeout: 30000, maxRetries: 2 }) : null);

  async function ask(system, user) {
    const message = await client.messages.create({
      model: MODEL,
      max_tokens: 1024,
      system,
      messages: [{ role: 'user', content: user }],
    });
    const text = message.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('');
    return parseJson(text);
  }

  // Returns { topics, source }. Never throws: falls back to the built-in deck.
  async function generateTopics(used = []) {
    if (client) {
      try {
        const raw = await ask(TOPIC_SYSTEM, topicPrompt(used));
        return { topics: validateTopics(raw, used), source: 'ai' };
      } catch (err) {
        log(`Topic generation failed, using built-in topics: ${err.message}`);
      }
    }
    return { topics: fallbackTopics(used, rng), source: 'fallback' };
  }

  // Returns { items: [{ text, isTrue }], explanation, questionKey, source }.
  // `usedKeys` lists questions already asked this game; the built-in deck avoids them
  // when it can. Throws if no statements can be found, so the server can skip the round.
  async function generateStatements(topic, usedKeys = []) {
    if (client) {
      try {
        const raw = await ask(STATEMENT_SYSTEM, statementPrompt(topic));
        const checked = validateStatements(raw);
        return { ...checked, questionKey: questionKey(checked.items), source: 'ai' };
      } catch (err) {
        log(`Statement generation failed for "${topic}": ${err.message}`);
      }
    }
    const entry = DECK.topics.find((t) => t.topic === topic);
    if (!entry || entry.questions.length === 0) throw new Error(`no built-in statements for "${topic}"`);
    const fresh = entry.questions.filter((q) => {
      const items = q.statements.map((s) => ({ text: s.text, isTrue: s.is_true }));
      return !usedKeys.includes(questionKey(items));
    });
    const pool = fresh.length ? fresh : entry.questions;
    const chosen = pool[Math.floor(rng() * pool.length)];
    const items = chosen.statements.map((s) => ({ text: s.text, isTrue: s.is_true }));
    return {
      items,
      explanation: chosen.explanation,
      questionKey: questionKey(items),
      source: 'fallback',
    };
  }

  return { generateTopics, generateStatements, hasAI: Boolean(client) };
}

module.exports = { createAI, validateTopics, validateStatements, questionKey, MODEL };
