const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Early device info can precede a blocking Wi-Fi scan. Reopening the dialog
// or switching to the self-test must not restart that scan in a loop.
const resetTimes = new WeakMap();
export function recentlyReset(port) {
  return performance.now() - resetTimes.get(port) < 30000;
}

export async function resetObs(port) {
  await port.setSignals({ dataTerminalReady: false, requestToSend: true });
  await sleep(200);
  await port.setSignals({ requestToSend: false });
  resetTimes.set(port, performance.now());
  await sleep(120);
}

// Only probe on the initial connection. Flashing already resets the board,
// and returning from the console should leave a running device alone.
export async function initializeObs(dialog, client, timeout, justInstalled) {
  if (justInstalled) resetTimes.set(dialog.port, performance.now());
  if (justInstalled || dialog.obsProbed || !dialog.port.setSignals) {
    return client.initialize(timeout);
  }
  dialog.obsProbed = true;
  const port = dialog.port;
  if (recentlyReset(port)) {
    dialog.obsRestarted = true;
    dialog.requestUpdate();
    try {
      return await client.initialize(30000);
    } finally {
      dialog.obsRestarted = false;
    }
  }
  let active = true;
  const stop = () => { active = false; };
  client.addEventListener("state-changed", stop, { once: true });
  client.addEventListener("disconnect", stop, { once: true });

  // Keep the same Improv reader and its one-second retries across the reset.
  const timer = setTimeout(async () => {
    if (!active || !dialog.isConnected || !port.readable || !port.writable) return;
    try {
      await resetObs(port);
      if (!active || !dialog.isConnected) return;
      dialog.obsRestarted = true;
      dialog.requestUpdate();
      // GET_CURRENT_STATE must reach Serial.peek() during OBS startup.
      if (active && dialog.isConnected) client._sendRPC(2, []);
    } catch (error) {
      // Some USB adapters cannot toggle RTS. Keep normal detection available.
      console.warn("OBS reset unavailable", error);
    }
  }, timeout);
  try {
    return await client.initialize(timeout + 200 + 30000);
  } finally {
    clearTimeout(timer);
    stop();
    client.removeEventListener("state-changed", stop);
    client.removeEventListener("disconnect", stop);
    dialog.obsRestarted = false;
  }
}
