import { monitor } from "./diagnostics.mjs";

const el = id => document.getElementById(id);
const de = document.documentElement.lang === "de";
const t = (en, german) => de ? german : en;
const button = el("test");
const status = el("test-status");
const labels = {
  connecting: t("Looking for the OBS…", "Suche OBS …"),
  reset: t("Restarting the OBS…", "OBS startet neu …"),
  starting: t("Waiting for diagnostics (up to 60 s)…", "Warte auf den Selbsttest (bis zu 60 s) …"),
  live: t("Live readings", "Live-Messung"),
  retry: t("Waiting for new readings…", "Warte auf neue Messwerte …"),
  stopped: t("Stopped. Last readings shown.", "Beendet. Letzte Messwerte werden angezeigt."),
  unknown: t("No OBS detected. Check the port.", "Kein OBS erkannt. Prüfe den USB-Port."),
  unsupported: t("No self-test response. Check firmware support.", "Keine Antwort auf OBS SELFTEST. Prüfe den Firmwarestand."),
  disconnected: t("Connection lost.", "Verbindung unterbrochen."),
  failed: t("Check the USB cable and close other serial applications.", "Prüfe das USB-Kabel und schließe andere serielle Programme.")
};

function distance(cm) {
  return cm > 0 && cm !== 999 ? cm + " cm" : t("No reading", "Kein Messwert");
}

function showNetwork(network) {
  const state = network == null ? t("Status unavailable", "Status unbekannt")
    : network.connected ? t("Connected", "Verbunden") : t("No connection reported", "Keine Verbindung gemeldet");
  if (el("wifi-state").textContent !== state) el("wifi-state").textContent = state;
  const link = el("device-link");
  if (network?.url) link.href = network.url;
  else link.removeAttribute("href");
  link.hidden = !network?.url;
}

function show(data, initial) {
  el("live").hidden = false;
  el("left").textContent = distance(data["Left (cm)"]);
  el("right").textContent = distance(data["Right (cm)"]);
  const row = (key, value) => {
    const item = document.createElement("div");
    const label = document.createElement("dt");
    const reading = document.createElement("dd");
    label.textContent = key;
    reading.textContent = value;
    item.append(label, reading);
    return item;
  };
  const displayError = data.displayAck === false || data.i2cError > 0;
  el("readings").replaceChildren(
    row(t("Last echo L / R", "Letztes Echo L / R"), distance(data["Left raw"]) + " / " + distance(data["Right raw"])),
    row(t("Button", "Taster"), data.buttonDown ? t("Pressed", "Gedrückt") :
      data.buttonChanged !== initial.buttonChanged ? t("Release detected", "Loslassen erkannt") : t("Press briefly", "Kurz drücken")),
    row("GPS", data.messages + t(" messages", " Nachrichten") + (data.fix ? " · Fix" : t(" · No fix", " · Kein Fix"))),
    row(t("SD card", "SD-Karte"), data.sd ? data.sdMHz + " MHz" + (data.sdMHz < 20 ? " · Fallback" : "") : t("Unavailable", "Nicht verfügbar")),
    row(t("Battery", "Akku"), Number.isFinite(data.voltage) ? data.voltage.toLocaleString(de ? "de" : "en", {maximumFractionDigits: 2}) + " V" : "—"),
    row("Display", data.panel + (displayError ? t(" · Check wiring", " · Verkabelung prüfen") : ""))
  );
}

let controller;
button.disabled = !navigator.serial;
if (button.disabled) status.textContent = t("Use desktop Web Serial.", "Web Serial am Computer erforderlich.");
button.onclick = async () => {
  if (controller) {
    button.disabled = true;
    controller.abort();
    return;
  }
  controller = new AbortController();
  const { signal } = controller;
  el("tabs").inert = true;
  el("live").hidden = true;
  el("test-help").hidden = true;
  button.textContent = t("Stop self-test", "Selbsttest beenden");
  status.textContent = labels.connecting;
  let port, initial;
  try {
    port = await navigator.serial.requestPort();
    await port.open({ baudRate: 115200, bufferSize: 8192 });
    await monitor(port, signal, (state, info, data, network) => {
      if (status.textContent !== labels[state]) status.textContent = labels[state];
      if (info) el("board").textContent = (data?.variant ?? info.variant) + " · " + info.firmware;
      showNetwork(network);
      if (data) show(data, initial ??= data);
    });
  } catch (error) {
    status.textContent = error.name === "NotFoundError" ? "" : labels[error.message] ?? labels.failed;
  } finally {
    showNetwork();
    if (signal.aborted) status.textContent = initial ? labels.stopped : "";
    try { await port?.close(); } catch { /* Port disconnected or never opened. */ }
    el("test-help").hidden = false;
    controller = null;
    el("tabs").inert = false;
    button.disabled = false;
    button.textContent = t("Start self-test", "Selbsttest starten");
  }
};
