import assert from "node:assert/strict";
import { test } from "node:test";
import { deviceInfo, monitor, networkState, snapshot } from "./public-html/diagnostics.mjs";

const encode = text => new TextEncoder().encode(text);
const sample = {
  variant: "OBS Pro v2.1", panel: "ST7567 · SPI",
  "Left (cm)": 999, "Right (cm)": 158, "Left raw": 0, "Right raw": 160,
  messages: 14, fix: false, buttonDown: false, buttonChanged: 345, sd: true, sdMHz: 20
};
const line = encode("OBS SELFTEST " + JSON.stringify(sample) + "\r\n");

function result(command, values) {
  const data = values.flatMap(s => [s.length, ...encode(s)]);
  const frame = [...encode("IMPROV"), 1, 4, data.length + 2, command, data.length, ...data];
  return Uint8Array.of(...frame, frame.reduce((a, b) => a + b), 10);
}

const infoFrame = () => result(3, ["OpenBikeSensor", "v0.24-dev", sample.variant, "0123456789"]);
const url = "https://192.168.1.23/";

test("Improv network status only links to a connected OBS HTTPS address", () => {
  assert.deepEqual(networkState(result(7, ["3", url])), { connected: true, url });
  assert.deepEqual(networkState(result(7, ["2", url])), { connected: false, url: null });
  assert.deepEqual(networkState(result(7, ["2"])), { connected: false, url: null });
  assert.equal(networkState(infoFrame()), undefined);
  for (const bad of ["javascript:alert(1)", "https://192.168.1.23@host/", "https://999.1.1.1/", "http://example.org/"]) {
    assert.equal(networkState(result(7, ["3", bad])).url, null);
  }
  const broken = result(7, ["3", url]);
  broken[12] ^= 1;
  assert.equal(networkState(broken), undefined);
});

test("binary device info with embedded LF, boot noise and checksum", () => {
  const frame = infoFrame();
  assert.equal(deviceInfo(frame.slice(0, -2)), undefined);
  assert.deepEqual(deviceInfo(Uint8Array.of(10, 0, ...frame)), { firmware: "v0.24-dev", variant: sample.variant });
  frame[15] ^= 1;
  assert.equal(deviceInfo(frame), undefined);
});

test("incomplete or invalid snapshots never replace live readings", () => {
  assert.equal(snapshot(line.slice(0, -1)), undefined);
  assert.equal(snapshot(encode("OBS SELFTEST {}\nOBS SELFTEST bad\n")), undefined);
  assert.deepEqual(snapshot(Uint8Array.of(0, 10, ...line)), sample);
});

test("fragmented USB replies, cancellation and lock release", async () => {
  const controller = new AbortController();
  const states = [];
  let source;
  const port = {
    readable: new ReadableStream({ start(c) { source = c; } }),
    writable: new WritableStream({ write(bytes) {
      if (!states.length) {
        assert.equal(bytes[9], 3);
        assert.equal(bytes[11], bytes.slice(0, 11).reduce((a, b) => a + b) & 255);
        source.enqueue(infoFrame());
      } else if (bytes[9] === 7) {
        assert.equal(bytes[11], bytes.slice(0, 11).reduce((a, b) => a + b) & 255);
        const frame = result(7, ["3", url]);
        source.enqueue(frame.slice(0, 15));
        source.enqueue(frame.slice(15));
      } else {
        assert.equal(new TextDecoder().decode(bytes), "OBS SELFTEST\n");
        source.enqueue(line.slice(0, 14));
        source.enqueue(line.slice(14));
      }
    } })
  };
  await monitor(port, controller.signal, (state, info, data, network) => {
    states.push(state);
    if (state === "live") {
      assert.deepEqual(data, sample);
      assert.deepEqual(network, { connected: true, url });
      controller.abort();
    }
  });
  assert.deepEqual(states, ["starting", "live"]);
  assert.ok(!port.readable.locked && !port.writable.locked);
});
