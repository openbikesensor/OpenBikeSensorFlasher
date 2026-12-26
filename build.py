"""Build the static installer from pinned release artifacts."""
import hashlib
import io
import json
from pathlib import Path
import shutil
import struct
import tarfile
import time
from urllib.request import urlopen
import zipfile

SITE = Path("site")
GITHUB = "https://github.com/openbikesensor"
TOOLS_VERSION = "10.5.2"
TOOLS_SHA512 = "8b9aac1efd5b9eb6fff6098a10deea21a0d330e332e8e72dae01555d2b6b536b3bf5ead8d99ec82b276f78d9347838504daadfc32478797b29394205ea461ac2"


def download(url, digest, algorithm="sha256"):
    for attempt in range(3):
        try:
            with urlopen(url, timeout=60) as response:
                data = response.read()
            break
        except OSError:
            if attempt == 2:
                raise
            time.sleep(2)
    if hashlib.new(algorithm, data).hexdigest() != digest:
        raise ValueError(f"Checksum mismatch for {url}")
    return io.BytesIO(data)


def check_partitions(table):
    # ESP32 partition records are 32 bytes. Reject layouts that move user data.
    expected = [
        (1, 2, 0x9000, 0x5000),    # NVS
        (1, 0, 0xE000, 0x2000),    # OTA state
        (0, 16, 0x10000, 0x380000),
        (0, 17, 0x390000, 0x40000),
        (1, 130, 0x3D0000, 0x30000),  # SPIFFS
    ]
    for i, record in enumerate(expected):
        if struct.unpack_from("<HBBII", table, i * 32) != (0x50AA, *record):
            raise ValueError("Unexpected OBS partition layout")


def customize_dialog():
    # Keep these substitutions specific to the pinned ESP Web Tools bundle.
    # ROM sync, logs and Improv stay at 115200 baud.
    dialog, = (SITE / "esp-web-tools").glob("install-dialog-*.js")
    script = dialog.read_text()
    script = 'import { initializeObs } from "../improv.mjs";\n' + script
    replacements = {
        "this._info=await e.initialize(i)":
            "this._info=await initializeObs(this,e,i,t)",
        # Keep the SDK's RPC deadline in sync with its discovery deadline.
        "await this.requestCurrentState(),i(void 0)":
            "this.requestCurrentState(t).then(i,s)",
        'this._renderProgress("Connecting")':
            'this._renderProgress(this.obsRestarted ? r`<obs-wifi-wait restart seconds="30"></obs-wifi-wait>` : "Connecting")',
        "baudrate:115200,enableTracing:":
            'baudrate:Number(document.getElementById("baud").value),enableTracing:',
        's="Wrapping up"':
            's=r`<obs-wifi-wait seconds="${this._manifest.new_install_improv_wait_time}"></obs-wifi-wait>`',
        '''This will take
          ${"ESP8266"===this._installState.chipFamily?"a minute":"2 minutes"}.<br />
          Keep this page visible for fastest installation.''':
            '''${this._installState.state === "writing"
            ? window.esploader.baudrate + (document.documentElement.lang === "de"
              ? " Baud · Lass diese Seite geöffnet." : " baud · Keep this page visible.")
            : ""}''',
        # If reopening the port fails, the original promise chain never leaves "Wrapping up".
        'this._initialize(!0))).then((()=>this.requestUpdate()))':
            '''this._initialize(!0))).catch(() => {
              this._state = "ERROR";
              this._error = document.documentElement.lang === "de"
                ? "Firmware geschrieben. USB-Port konnte nicht erneut geöffnet werden. Bitte neu verbinden."
                : "Firmware written. Could not reopen the USB port. Please reconnect.";
            }).then((()=>this.requestUpdate()))''',
    }
    for original, replacement in replacements.items():
        if script.count(original) != 1:
            raise ValueError(f"Review ESP Web Tools dialog override: {original}")
        script = script.replace(original, replacement)
    dialog.write_text(script)


def build():
    release = json.loads(Path("release.json").read_text())
    version = release["version"]
    archive = download(
        f"{GITHUB}/OpenBikeSensorFirmware/releases/download/v{version}/obs-v{version}-initial-flash.zip",
        release["sha256"],
    )
    flash_app = release["flashApp"]
    helper = download(
        f"{GITHUB}/OpenBikeSensorFlash/releases/download/v{flash_app['version']}/flash.bin",
        flash_app["sha256"],
    )
    tools = download(
        f"https://registry.npmjs.org/esp-web-tools/-/esp-web-tools-{TOOLS_VERSION}.tgz",
        TOOLS_SHA512, "sha512",
    )

    loader = download(
        "https://registry.npmjs.org/esptool-js/-/esptool-js-0.7.0.tgz",
        "9c7797cfbcac3a989ab85c52c9daaa65ffc0d538c273a055757b98bb846fdf1f",
    )
    source = Path("public-html")
    SITE.mkdir()
    for asset in ("favicon.ico", "logo.svg", "open-sans.woff2", "LICENSE-OpenSans-web.txt",
                  "style.css", "installer.js", "improv.mjs", "backup.js", "selftest.js", "diagnostics.mjs"):
        shutil.copyfile(source / asset, SITE / asset)
    manifest = json.loads((source / "manifest.json").read_text())
    manifest["version"] = "v" + version  # Match OBSVersion reported over Improv.
    parts = manifest["builds"][0]["parts"]
    with zipfile.ZipFile(archive) as firmware:
        check_partitions(firmware.read("0x08000.bin"))
        # The helper occupies the 256 KiB flashApp partition before SPIFFS.
        ends = [0x8000, 0x9000, 0x10000, 0x390000, 0x3D0000]
        for part, end in zip(parts, ends, strict=True):
            name = part["path"]
            data = helper.read() if name == "flash.bin" else firmware.read(name)
            if not 0 < len(data) <= end - part["offset"]:
                raise ValueError(f"Invalid flash size for {name}")
            part["path"] = hashlib.sha256(data).hexdigest()[:32] + "-" + name
            (SITE / part["path"]).write_bytes(data)

        copyright_file = ("COPYRIGHT-ESP.txt" if "COPYRIGHT-ESP.txt" in firmware.namelist()
                          else "COPYRIGHT-ESP.html")
        for name in (copyright_file, "LICENSE-ARDUINO-ESP32.md", "LICENSE-OpenSans.txt", "LICENSE"):
            firmware.extract(name, SITE)

    with tarfile.open(fileobj=tools, mode="r:gz") as package:
        for member in package:
            if member.isfile() and member.name.startswith("package/dist/web/"):
                package.extract(member, "tools", filter="data")
        package.extract("package/LICENSE", "tools", filter="data")
    shutil.copytree("tools/package/dist/web", SITE / "esp-web-tools")
    shutil.copyfile("tools/package/LICENSE", SITE / "esp-web-tools/LICENSE.txt")
    if not (SITE / "esp-web-tools/install-button.js").is_file():
        raise ValueError("Missing ESP Web Tools entry point")

    with tarfile.open(fileobj=loader, mode="r:gz") as package:
        for member, target in [("bundle.js", "esptool.js"), ("LICENSE", "esptool-LICENSE.txt")]:
            (SITE / target).write_bytes(package.extractfile("package/" + member).read())
    customize_dialog()
    (SITE / f"manifest-obs-{version}.json").write_text(json.dumps(manifest, indent=2))
    html = (source / "index.html").read_text()
    html = html.replace("COPYRIGHT_FILE", copyright_file)
    for prefix, component in (("FIRMWARE", release), ("FLASH_APP", flash_app)):
        html = html.replace(prefix + "_VERSION", component["version"])
        html = html.replace(prefix + "_STATUS_EN", "Prerelease" if component["prerelease"] else "Release")
        html = html.replace(prefix + "_STATUS_DE", "Vorabversion" if component["prerelease"] else "Version")
    (SITE / "index.html").write_text(html)


if __name__ == "__main__":
    build()
