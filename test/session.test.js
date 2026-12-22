'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { stopSession } = require('../src/session');

test('aborts an in-progress browser launch before destroying the client', async () => {
  const controller = new AbortController();
  let destroyed = false;
  await stopSession({
    destroy: async () => {
      assert.equal(controller.signal.aborted, true);
      destroyed = true;
    }
  }, controller);
  assert.equal(destroyed, true);
});

test('closes an established browser gracefully without aborting', async () => {
  const controller = new AbortController();
  await stopSession({
    pupBrowser: {},
    destroy: async () => assert.equal(controller.signal.aborted, false)
  }, controller);
  assert.equal(controller.signal.aborted, false);
});

test('aborts the browser process if graceful shutdown fails', async () => {
  const controller = new AbortController();
  await assert.rejects(stopSession({
    pupBrowser: {},
    destroy: async () => { throw new Error('close failed'); }
  }, controller), /close failed/);
  assert.equal(controller.signal.aborted, true);
});
