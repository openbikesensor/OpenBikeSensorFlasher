// Exercise the page's backup and restore flow with a simulated serial device.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const flash = new Uint8Array(4 * 1024 * 1024);
flash.set([3, 5, 7], 0x3D0000);
let mac = "01:02:03:04:05:06";
let writes = 0;
let confirmed = true;
let invalidRead = false;
let saved;
class ESPLoader {
  chip = { CHIP_NAME: "ESP32", readMac: () => mac };
  IS_STUB = true;
  main() {}
  after() {}
  detectFlashSize() { return "4MB"; }
  readFlash() {
    const data = flash.slice();
    if (invalidRead) data[0] ^= 1;
    return data;
  }
  writeFlash({ fileArray: [part] }) {
    assert.equal(part.address, 0);
    flash.set(part.data);
    writes++;
  }
}
const controls = { image: { files: [] }, baud: { value: "921600" } };
const element = id => controls[id] ??= {};
const source = await readFile("public-html/backup.js", "utf8");
vm.runInNewContext(source.replace('await import("./esptool.js")', "library"), {
  document: {
    documentElement: { lang: "en" }, getElementById: element, querySelector: element,
    createElement: () => ({ click() {} })
  },
  window: { addEventListener() {}, removeEventListener() {} },
  navigator: { serial: { requestPort() {} } },
  library: { ESPLoader, Transport: class { read() { return new Uint8Array(16); } disconnect() {} } },
  URL: { createObjectURL(blob) { saved = blob; } },
  Blob, crypto, TextEncoder, setTimeout() {}, confirm: () => confirmed
});

await controls.backup.onclick();
assert.equal(saved.size, flash.length + 42);
flash.fill(0);
const restore = async blob => {
  controls.image.files = [blob];
  await controls.restore.onclick();
  return controls.status.textContent;
};
assert.match(await restore(saved.slice(1)), /damaged/);
const damaged = new Uint8Array(await saved.arrayBuffer());
damaged[12345] ^= 1;
assert.match(await restore(new Blob([damaged])), /damaged/);
mac = "01:02:03:04:05:07";
assert.match(await restore(saved), /another device/);
mac = "01:02:03:04:05:06";
confirmed = false;
assert.match(await restore(saved), /Cancelled/);
assert.equal(writes, 0);
confirmed = true;
assert.match(await restore(saved), /Restore verified/);
assert.equal(writes, 1);
assert.equal(flash[0x3D0000], 3);
invalidRead = true;
assert.match(await restore(saved), /Verification failed/);
