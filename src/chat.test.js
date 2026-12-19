import test from 'node:test';
import assert from 'node:assert/strict';
import { createChat } from './chat.js';

function element() {
  return {
    value: '',
    classList: { add() {}, remove() {}, toggle() {} },
    append() {}, replaceChildren() {}, focus() {},
  };
}

function setupChat(t, send = async () => {}) {
  const input = element();
  const form = { querySelector: element };
  const panel = {
    ...element(),
    querySelector: selector => ({ input, form })[selector] ?? element(),
  };
  const previous = globalThis.document;
  globalThis.document = { querySelector: () => panel, createElement: element };
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });

  const sounds = [];
  const errors = [];
  const state = { myUserId: 'me', roomState: { room_id: 'room-1' } };
  const chat = createChat({
    state, send,
    avatar() {}, refresh() {},
    error: err => errors.push(err),
    playMessage: kind => sounds.push(kind),
  });
  return { chat, state, input, form, sounds, errors };
}

const peer = { id: 'ali', name: 'Ali', status: 'online' };
const sentMsg = { room_id: 'room-1', from: 'me', to: 'ali', text: 'selam', sent_at: Date.now() };
const receivedMsg = { room_id: 'room-1', from: 'ali', to: 'me', text: 'merhaba', sent_at: Date.now() };

test('plays received and sent sounds when chat is open', t => {
  const ctx = setupChat(t);

  ctx.chat.open(peer);
  ctx.chat.receive(sentMsg);
  ctx.chat.receive(receivedMsg);

  assert.deepEqual(ctx.sounds, ['sent', 'received']);
});

test('plays received and sent sounds when chat is closed', t => {
  const ctx = setupChat(t);

  ctx.chat.receive(receivedMsg);
  ctx.chat.receive(sentMsg);

  assert.deepEqual(ctx.sounds, ['received', 'sent']);
});

test('ignores foreign rooms, uninvolved users, and missing myUserId', t => {
  const ctx = setupChat(t);

  ctx.chat.receive({ ...receivedMsg, room_id: 'other-room' });
  ctx.chat.receive({ ...receivedMsg, from: 'x', to: 'y' });
  ctx.state.myUserId = null;
  ctx.chat.receive(receivedMsg);

  assert.deepEqual(ctx.sounds, []);
});

test('waits for a server echo before playing the sent sound', async t => {
  const ctx = setupChat(t);
  ctx.chat.open(peer);
  ctx.input.value = sentMsg.text;
  await ctx.form.onsubmit({ preventDefault() {} });
  assert.deepEqual(ctx.sounds, []);
  ctx.chat.receive(sentMsg);
  assert.deepEqual(ctx.sounds, ['sent']);
});

test('a rejected send stays silent', async t => {
  const ctx = setupChat(t, async () => { throw new Error('rejected'); });
  ctx.chat.open(peer);
  ctx.input.value = sentMsg.text;
  await ctx.form.onsubmit({ preventDefault() {} });
  assert.deepEqual(ctx.sounds, []);
  assert.equal(ctx.errors.length, 1);
});

test('does not replay sound on re-render', t => {
  const ctx = setupChat(t);

  ctx.chat.receive(receivedMsg);
  assert.deepEqual(ctx.sounds, ['received']);

  ctx.chat.open(peer);
  ctx.chat.sync([peer]);
  ctx.chat.close();
  ctx.chat.open(peer);

  assert.deepEqual(ctx.sounds, ['received']);
});
