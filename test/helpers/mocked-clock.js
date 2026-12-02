"use strict";

/**
 * @file test/helpers/mocked-clock.js
 * @description Runs code that waits on timers to its end under the test
 *   runner's mocked clock, for the tests of a pace: how far apart the
 *   requests to a service start.
 *
 *   Code that keeps a pace waits with `setTimeout` and reads `Date.now()`.
 *   Under the runner's mock neither moves by itself, so a test would
 *   wait for ever. `mockedClock` mocks both for one test and gives `run`,
 *   which starts the work and then moves the clock on, a step at a time,
 *   until the work has ended. The test takes no real time, and the
 *   clock's own reading (`now`) at each request tells how long the code
 *   waited before it.
 */

/** How many turns of the event loop the work is given between steps. */
const _TURNS_BETWEEN_STEPS = 5;

/** One turn of the event loop, on a timer the mock leaves alone. */
const _turn = () => new Promise((resolve) => setImmediate(resolve));

/**
 * Mock `setTimeout` and `Date` for one test.
 *
 * @param {object} t  The test's context. Its mocks end with the test.
 * @param {number} [stepMs]  How far the clock moves at a time.
 * @returns {{now: () => number, pass: (ms: number) => Promise<void>,
 *   run: (work: () => Promise<*>) => Promise<*>}}
 *   `now` reads the mocked clock, in milliseconds from its start at 0.
 *   `pass` moves the clock on by a time, giving code that waits its
 *   turns of the event loop on the way. `run` runs `work` to its end,
 *   moving the clock on while the work waits, and answers or throws what
 *   the work does.
 */
function mockedClock(t, stepMs = 50) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  return {
    now: () => Date.now(),
    pass: async (ms) => {
      for (let passed = 0; passed < ms; passed += stepMs) {
        for (let i = 0; i < _TURNS_BETWEEN_STEPS; i += 1) await _turn();
        t.mock.timers.tick(stepMs);
      }
      for (let i = 0; i < _TURNS_BETWEEN_STEPS; i += 1) await _turn();
    },
    run: async (work) => {
      let ended = false;
      const outcome = work().then(
        (value) => {
          ended = true;
          return { value };
        },
        (error) => {
          ended = true;
          return { error };
        },
      );
      while (!ended) {
        for (let i = 0; i < _TURNS_BETWEEN_STEPS && !ended; i += 1)
          await _turn();
        if (!ended) t.mock.timers.tick(stepMs);
      }
      const { value, error } = await outcome;
      if (error !== undefined) throw error;
      return value;
    },
  };
}

module.exports = { mockedClock };
