import test from 'node:test';
import assert from 'node:assert/strict';
import { createPreparer } from './music-prepare.js';

function flushMicrotasks() {
  return new Promise(resolve => setImmediate(resolve));
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('preparer limits concurrency to 2 and drains queue in order', async () => {
  const jobs = new Map();
  const started = [];
  let inFlight = 0;
  let maxInFlight = 0;

  const preparer = createPreparer({
    concurrency: 2,
    run: (id, early) => {
      started.push({ id, early });
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const d = deferred();
      jobs.set(id, d);
      return d.promise.finally(() => {
        inFlight -= 1;
      });
    },
  });

  preparer.request('yt:1', true);
  preparer.request('yt:2', false);
  preparer.request('yt:3', false);
  preparer.request('yt:4', true);

  assert.equal(started.length, 2);
  assert.deepEqual(started, [
    { id: 'yt:1', early: true },
    { id: 'yt:2', early: false },
  ]);
  assert.equal(maxInFlight, 2);

  jobs.get('yt:1').resolve(true);
  await flushMicrotasks();
  assert.equal(started.length, 3);
  assert.deepEqual(started[2], { id: 'yt:3', early: false });

  jobs.get('yt:2').resolve(true);
  jobs.get('yt:3').resolve(true);
  await flushMicrotasks();
  assert.equal(started.length, 4);
  assert.deepEqual(started[3], { id: 'yt:4', early: true });

  jobs.get('yt:4').resolve(true);
  await flushMicrotasks();
  assert.equal(inFlight, 0);
  assert.equal(maxInFlight, 2);
});

test('preparer dedupes in-flight and completed ids', async () => {
  const jobs = new Map();
  const calls = [];
  const preparer = createPreparer({
    run: (id, early) => {
      calls.push({ id, early });
      const d = deferred();
      jobs.set(id, d);
      return d.promise;
    },
  });

  preparer.request('yt:1', false);
  preparer.request('yt:1', false);
  preparer.request('yt:1', true);
  assert.equal(calls.length, 1);

  jobs.get('yt:1').resolve(true);
  await flushMicrotasks();

  preparer.request('yt:1', false);
  preparer.request('yt:1', true);
  assert.equal(calls.length, 1);
});

test('preparer upgrades early false result to full on later request and does not rerun early', async () => {
  const calls = [];
  const preparer = createPreparer({
    run: async (id, early) => {
      calls.push({ id, early });
      return !early;
    },
  });

  preparer.request('yt:long', true);
  await flushMicrotasks();
  assert.deepEqual(calls, [{ id: 'yt:long', early: true }]);

  // Another early request stays skipped.
  preparer.request('yt:long', true);
  await flushMicrotasks();
  assert.equal(calls.length, 1);

  // Full request runs and caches it.
  preparer.request('yt:long', false);
  await flushMicrotasks();
  assert.deepEqual(calls, [
    { id: 'yt:long', early: true },
    { id: 'yt:long', early: false },
  ]);

  // Done now, so neither early nor full reruns.
  preparer.request('yt:long', false);
  preparer.request('yt:long', true);
  await flushMicrotasks();
  assert.equal(calls.length, 2);
});

test('preparer upgrades queued or in-flight early job when full request arrives', async () => {
  const jobs = [];
  const calls = [];
  const preparer = createPreparer({
    concurrency: 1,
    run: (id, early) => {
      calls.push({ id, early });
      const d = deferred();
      jobs.push({ id, early, d });
      return d.promise;
    },
  });

  preparer.request('yt:a', true);
  preparer.request('yt:b', true);
  // Upgrade queued yt:b to full before it starts.
  preparer.request('yt:b', false);
  // Upgrade in-flight yt:a to full while it is running.
  preparer.request('yt:a', false);

  // yt:a returns false (skipped as early) -> must rerun as full.
  jobs[0].d.resolve(false);
  await flushMicrotasks();

  // yt:b was upgraded in queue so it starts as full immediately.
  assert.deepEqual(calls[1], { id: 'yt:b', early: false });
  jobs[1].d.resolve(true);
  await flushMicrotasks();

  // yt:a reruns as full after yt:b finishes.
  assert.deepEqual(calls[2], { id: 'yt:a', early: false });
  jobs[2].d.resolve(true);
  await flushMicrotasks();
  assert.equal(calls.length, 3);
});

test('preparer retries after failure silently and ignores stale runs after reset', async () => {
  let attempt = 0;
  const stale = deferred();
  const calls = [];
  const preparer = createPreparer({
    concurrency: 2,
    run: (id, early) => {
      calls.push({ id, early });
      if (id === 'yt:stale') return stale.promise;
      attempt += 1;
      if (attempt === 1) return Promise.reject(new Error('network error'));
      return Promise.resolve(true);
    },
  });

  preparer.request('yt:flaky', false);
  await flushMicrotasks();
  assert.equal(calls.length, 1);

  preparer.request('yt:flaky', false);
  await flushMicrotasks();
  assert.equal(calls.length, 2);

  // Now done; should not retry again.
  preparer.request('yt:flaky', false);
  await flushMicrotasks();
  assert.equal(calls.length, 2);

  // Reset drops stale in-flight completion and allows fresh requests.
  preparer.request('yt:stale', false);
  preparer.reset();
  stale.resolve(true);
  await flushMicrotasks();

  preparer.request('yt:stale', false);
  await flushMicrotasks();
  assert.deepEqual(
    calls.filter(c => c.id === 'yt:stale'),
    [
      { id: 'yt:stale', early: false },
      { id: 'yt:stale', early: false },
    ]
  );
});
