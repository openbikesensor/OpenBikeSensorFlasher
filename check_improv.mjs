import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { initializeObs } from "./public-html/improv.mjs";

function setup() {
  const events = [];
  const dialog = {
    isConnected: true,
    port: {
      readable: true, writable: true,
      setSignals: async signals => events.push(signals)
    },
    requestUpdate: () => events.push("restart")
  };
  const client = Object.assign(new EventTarget(), {
    _sendRPC: (code, args) => events.push([code, args])
  });
  return { dialog, client, events };
}

test("reset once, release RTS, then ask for state during startup", async () => {
  const { dialog, client, events } = setup();
  client.initialize = async timeout => {
    assert.equal(timeout, 30210);
    await wait(450);
    return "OBS";
  };
  assert.equal(await initializeObs(dialog, client, 10, false), "OBS");
  assert.deepEqual(events, [
    { dataTerminalReady: false, requestToSend: true },
    { requestToSend: false }, "restart", [2, []]
  ]);
  assert.equal(dialog.obsRestarted, false);
  client.initialize = async timeout => assert.equal(timeout, 1500);
  await initializeObs(dialog, client, 1500, false);
});

for (const type of ["state-changed", "disconnect"]) {
  test(type + " suppresses reset while initialization is pending", async () => {
    const { dialog, client, events } = setup();
    client.initialize = async () => {
      client.dispatchEvent(new Event(type));
      await wait(30);
    };
    await initializeObs(dialog, client, 10, false);
    assert.deepEqual(events, []);
  });
}

test("post-flash initialization keeps the existing timeout and skips reset", async () => {
  const { dialog, client, events } = setup();
  client.initialize = async timeout => assert.equal(timeout, 60000);
  await initializeObs(dialog, client, 60000, true);
  assert.deepEqual(events, []);
});

test("no delayed reset after failed initialization", async () => {
  const { dialog, client, events } = setup();
  client.initialize = async () => { throw Error("Port unavailable"); };
  await assert.rejects(initializeObs(dialog, client, 10, false), /Port unavailable/);
  await wait(30);
  assert.deepEqual(events, []);
});

test("rapid reconnect to the same port waits for startup without another RTS", async () => {
  const { dialog, client, events } = setup();
  client.initialize = async timeout => timeout;
  await initializeObs(dialog, client, 60000, true);
  assert.equal(await initializeObs({ ...dialog }, client, 10, false), 30000);
  assert.deepEqual(events, ["restart"]);
});
