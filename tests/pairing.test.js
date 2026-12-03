import test from 'node:test';
import assert from 'node:assert/strict';
import { pairedUser, envText } from '../src/pairing.js';

const message = {
  from: { id: 42, first_name: 'Owner' }, chat: { id: 42, type: 'private' },
  text: '/pair random-code', date: 1000,
};
const find = (m) => pairedUser([{ update_id: 1, message: m }], 'random-code', 999);

test('pairing requires exact fresh nonce and private human sender', () => {
  assert.equal(find(message).id, 42);
  assert.equal(find({ ...message, text: '/pair wrong' }), null);
  assert.equal(find({ ...message, date: 998 }), null);
  assert.equal(find({ ...message, chat: { id: 42, type: 'group' } }), null);
  assert.equal(find({ ...message, via_bot: { id: 1 } }), null);
  assert.equal(find({ ...message, from: { id: 42, is_bot: true } }), null);
  assert.equal(pairedUser([{ edited_message: message }], 'random-code', 999), null);
});

test('configuration quotes paths and rejects dotenv line injection', () => {
  const values = { token: '123:abc_def', userId: 42, cwd: 'work with spaces' };
  assert.match(envText(values), /CC_CWD='work with spaces'/);
  assert.throws(() => envText({ ...values, cwd: "work\nEVIL=value" }));
  assert.throws(() => envText({ ...values, token: '123:abc\nOTHER=x' }));
});
