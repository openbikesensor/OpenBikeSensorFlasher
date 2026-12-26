import { recentlyReset, resetObs } from "./improv.mjs";

const encode = text => new TextEncoder().encode(text);
function rpc(command) {
  const frame = Uint8Array.of(...encode("IMPROV"), 1, 3, 2, command, 0, 0, 10);
  frame[11] = frame.slice(0, 11).reduce((a, b) => a + b, 0);
  return frame;
}
const infoRequest = rpc(3);
const networkRequest = rpc(7);
const selfTest = encode("OBS SELFTEST\n");

// Improv results can arrive between boot logs, in fragments, or with an LF
// inside a length-prefixed field. Parse the frame before decoding any text.
function rpcResult(bytes, command) {
  const magic = [...encode("IMPROV"), 1, 4];
  for (let i = 0; i + 12 <= bytes.length; i++) {
    if (!magic.every((byte, j) => bytes[i + j] === byte)) continue;
    const end = i + 9 + bytes[i + 8];
    if (end >= bytes.length || bytes[i + 9] !== command || bytes[i + 10] !== bytes[i + 8] - 2) continue;
    if ((bytes.slice(i, end).reduce((a, b) => a + b, 0) & 255) !== bytes[end]) continue;
    const fields = [];
    let pos = i + 11;
    while (pos < end) {
      const length = bytes[pos++];
      fields.push(new TextDecoder().decode(bytes.slice(pos, pos + length)));
      pos += length;
    }
    if (pos === end) return fields;
  }
}

export function deviceInfo(bytes) {
  const fields = rpcResult(bytes, 3);
  if (fields?.length >= 4 && fields[0] === "OpenBikeSensor") {
    return { firmware: fields[1], variant: fields[2] };
  }
}

export function networkState(bytes) {
  const fields = rpcResult(bytes, 7);
  if (!fields || !/^\d{1,3}$/.test(fields[0]) || Number(fields[0]) > 255) return;
  const flags = Number(fields[0]);
  if (!(flags & 2)) return;
  const connected = Boolean(flags & 1);
  // Only link to the HTTPS IPv4 root sent by OBS firmware. Never fetch it.
  const url = connected && fields.slice(1).find(value => {
    const match = /^https:\/\/((?:\d{1,3}\.){3}\d{1,3})\/?$/.exec(value);
    return match && match[1].split(".").every(n => Number(n) <= 255 && String(Number(n)) === n);
  });
  return { connected, url: url || null };
}

export function snapshot(bytes) {
  const lines = new TextDecoder().decode(bytes).split("\n");
  lines.pop(); // The last serial line may still be incomplete.
  for (const line of lines.reverse()) {
    if (!line.startsWith("OBS SELFTEST ")) continue;
    try {
      const data = JSON.parse(line.slice(13));
      if (typeof data?.variant === "string" && typeof data.panel === "string" &&
          ["Left (cm)", "Right (cm)", "Left raw", "Right raw", "messages", "buttonChanged", "sdMHz"]
            .every(key => Number.isFinite(data[key])) &&
          ["buttonDown", "fix", "sd"].every(key => typeof data[key] === "boolean")) return data;
    } catch { /* Discard interrupted lines. Never display raw serial logs. */ }
  }
}

export async function monitor(port, signal, report) {
  const reader = port.readable.getReader();
  const writer = port.writable.getWriter();
  const cancel = () => reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  let pending;
  async function request(data, parse, timeout) {
    await writer.write(data);
    let bytes = new Uint8Array();
    let timer;
    const expiry = new Promise(resolve => { timer = setTimeout(resolve, timeout); });
    try {
      while (!signal.aborted) {
        // Keep one outstanding read across retries so no reply is discarded.
        pending ??= reader.read();
        const result = await Promise.race([pending, expiry]);
        if (!result) return;
        pending = undefined;
        if (result.done) throw Error("disconnected");
        const chunk = result.value.slice(-4096);
        bytes = Uint8Array.of(...bytes, ...chunk).slice(-4096);
        const parsed = parse(bytes);
        if (parsed) return parsed;
      }
    } finally { clearTimeout(timer); }
  }
  try {
    let info = await request(infoRequest, deviceInfo, 1500);
    if (!info && !signal.aborted && recentlyReset(port)) {
      report("starting");
      for (let n = 0; !info && !signal.aborted && n < 15; n++) {
        info = await request(infoRequest, deviceInfo, 2000);
      }
    }
    if (!info && !signal.aborted) {
      report("reset");
      await resetObs(port);
      for (let n = 0; !info && !signal.aborted && n < 10; n++) {
        info = await request(infoRequest, deviceInfo, 1000);
      }
    }
    if (signal.aborted) return;
    if (!info) throw Error("unknown");
    if (info.firmware === "v0.24.1072") throw Error("unsupported");
    report("starting", info);
    // During startup the firmware handles Improv before it accepts SELFTEST.
    let deadline = Date.now() + 60000;
    let live = false;
    let network;
    let nextPoll = 0;
    while (!signal.aborted) {
      const data = await request(selfTest, snapshot, live ? 2500 : 2000);
      if (signal.aborted) return;
      if (data) {
        // Share the serial reader. A missing network response must not stop diagnostics.
        if (Date.now() >= nextPoll) {
          network = await request(networkRequest, networkState, 800);
          if (signal.aborted) return;
          nextPoll = Date.now() + 4000;
        }
        report("live", info, data, network);
        live = true;
        deadline = Date.now() + 8000;
        await new Promise(resolve => setTimeout(resolve, 750));
      } else if (Date.now() >= deadline) {
        throw Error(live ? "disconnected" : "unsupported");
      } else if (live) report("retry");
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    await cancel();
    reader.releaseLock();
    writer.releaseLock();
  }
}
