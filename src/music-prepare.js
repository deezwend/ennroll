export function createPreparer({ run, concurrency = 2 } = {}) {
  const max = Math.max(1, Number(concurrency) || 2);
  let epoch = 0;
  let active = 0;
  const queue = [];
  const queuedMap = new Map();
  const inFlight = new Map();
  const done = new Set();
  const earlySkipped = new Set();

  function drain() {
    if (typeof run !== 'function') return;
    while (active < max && queue.length > 0) {
      const entry = queue.shift();
      queuedMap.delete(entry.id);
      const { id, early } = entry;
      const runEpoch = epoch;
      const flight = { early, needFull: false };
      inFlight.set(id, flight);
      active += 1;

      let promise;
      try {
        promise = Promise.resolve(run(id, early));
      } catch {
        promise = Promise.reject();
      }

      promise.then(
        ok => {
          if (runEpoch !== epoch) return;
          inFlight.delete(id);
          active -= 1;
          if (ok) {
            done.add(id);
            earlySkipped.delete(id);
          } else if (early) {
            earlySkipped.add(id);
            if (flight.needFull) {
              request(id, false);
            }
          }
          drain();
        },
        () => {
          if (runEpoch !== epoch) return;
          inFlight.delete(id);
          active -= 1;
          if (flight.needFull) {
            request(id, false);
          }
          drain();
        }
      );
    }
  }

  function request(id, early = false) {
    if (!id || typeof id !== 'string') return;
    if (done.has(id)) return;
    if (early && earlySkipped.has(id)) return;

    const flight = inFlight.get(id);
    if (flight) {
      if (!early && flight.early) flight.needFull = true;
      return;
    }

    const queued = queuedMap.get(id);
    if (queued) {
      if (!early && queued.early) queued.early = false;
      return;
    }

    const entry = { id, early: Boolean(early) };
    queue.push(entry);
    queuedMap.set(id, entry);
    drain();
  }

  function reset() {
    epoch += 1;
    active = 0;
    queue.length = 0;
    queuedMap.clear();
    inFlight.clear();
    done.clear();
    earlySkipped.clear();
  }

  return { request, reset };
}
