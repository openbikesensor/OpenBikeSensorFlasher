const size = 4 * 1024 * 1024;
const header = 10; // OBS1, then the original board's six MAC bytes.
const digest = data => crypto.subtle.digest("SHA-256", data);
const equal = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const t = (en, de) => document.documentElement.lang === "de" ? de : en;
const byId = id => document.getElementById(id);
const status = byId("status");
const progress = document.querySelector("progress");
const file = byId("image");
const baud = byId("baud");
const tabs = byId("tabs");
const magic = new TextEncoder().encode("OBS1");

async function saveBackup(mac, data) {
  const payload = new Uint8Array(header + size);
  payload.set(magic);
  payload.set(mac, 4);
  payload.set(data, header);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([payload, await digest(payload)]));
  link.download = "OpenBikeSensor-" + new Date().toISOString().replaceAll(":", "-") + ".obs";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

async function parseBackup(input, mac) {
  const invalid = t("Invalid or damaged backup.", "Ungültige oder beschädigte Sicherung.");
  if (input.size !== header + size + 32) throw Error(invalid);
  const bytes = new Uint8Array(await input.arrayBuffer());
  const payload = bytes.subarray(0, header + size);
  if (!equal(payload.subarray(0, 4), magic) ||
      !equal(bytes.subarray(payload.length), new Uint8Array(await digest(payload)))) throw Error(invalid);
  if (!equal(payload.subarray(4, header), mac)) {
    throw Error(t("Backup belongs to another device.", "Sicherung gehört zu einem anderen Gerät."));
  }
  return payload.subarray(header);
}

async function transfer(restore) {
  const input = file.files[0];
  const tell = message => { status.textContent = message; progress.value = 0; };
  const update = (done, total) => { progress.value = 100 * done / total; };
  let transport, loader;
  const warn = event => { event.preventDefault(); event.returnValue = true; };
  window.addEventListener("beforeunload", warn);
  tabs.inert = file.disabled = baud.disabled = byId("backup").disabled = byId("restore").disabled = true;
  progress.hidden = false;
  try {
    tell(t("Choose the OBS port…", "OBS-Port auswählen …"));
    const port = await navigator.serial.requestPort();
    const { ESPLoader, Transport } = await import("./esptool.js");
    transport = new Transport(port);
    loader = new ESPLoader({ transport, baudrate: Number(baud.value), serialOptions: { bufferSize: 65536 } });
    tell(t("Connecting…", "Verbindung wird aufgebaut …"));
    await loader.main();
    if (loader.chip.CHIP_NAME !== "ESP32" || !loader.IS_STUB || await loader.detectFlashSize() !== "4MB") {
      throw Error(t("Requires a 4 MiB ESP32.", "Nur für ESP32 mit 4 MiB."));
    }
    const id = await loader.chip.readMac(loader);
    const mac = Uint8Array.from(id.split(":"), hex => parseInt(hex, 16));
    const read = async () => {
      const data = await loader.readFlash(0, size, (_, done, total) => update(done, total));
      // esptool-js 0.7 returns before the stub's final digest frame.
      // Consume it before another command. We verify the actual bytes below.
      const trailer = await transport.read(5000);
      if (trailer.length !== 16) throw Error(t("Incomplete read.", "Unvollständige Übertragung."));
      return data;
    };
    let image;
    if (restore) {
      image = await parseBackup(input, mac);
      if (!confirm(t("Overwrite all firmware and settings on ", "Firmware und Einstellungen vollständig überschreiben auf ") +
          id + "?\n" + t("Keep USB and power connected.", "USB und Stromversorgung nicht trennen."))) {
        tell(t("Cancelled.", "Abgebrochen."));
        return;
      }
      tell(t("Restoring… Do not disconnect.", "Wiederherstellung … Verbindung nicht trennen."));
      await loader.writeFlash({
        fileArray: [{ address: 0, data: image }], flashMode: "keep", flashFreq: "keep",
        flashSize: "keep", eraseAll: false, compress: true, reportProgress: (_, done, total) => update(done, total)
      });
    } else {
      tell(t("Reading flash…", "Flash wird gelesen …"));
      image = await read();
    }
    tell(t("Verifying all 4 MiB…", "Alle 4 MiB werden geprüft …"));
    if (image.length !== size || !equal(image, await read())) {
      throw Error(t("Verification failed.", "Überprüfung fehlgeschlagen."));
    }
    if (!restore) await saveBackup(mac, image);
    tell(restore ? t("Restore verified.", "Wiederherstellung überprüft.") :
      t("Backup verified. Check your downloads.", "Sicherung überprüft. Prüfe deine Downloads."));
  } catch (error) {
    tell(t("Operation stopped. ", "Vorgang gestoppt. ") + error.message);
  } finally {
    try { await loader?.after(); } catch { /* Port may already be disconnected. */ }
    try { await transport?.disconnect(); } catch { /* Port may already be closed. */ }
    tabs.inert = file.disabled = baud.disabled = byId("backup").disabled = false;
    byId("restore").disabled = !file.files.length;
    progress.hidden = true;
    window.removeEventListener("beforeunload", warn);
  }
}

if (navigator.serial) {
  byId("serial-needed").hidden = true;
  byId("backup").disabled = false;
  byId("backup").onclick = () => transfer(false);
  file.onchange = () => { byId("restore").disabled = !file.files.length; };
  byId("restore").onclick = () => transfer(true);
}
