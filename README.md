# OpenBikeSensorFlasher

The [web installer](https://install.openbikesensor.org/) flashes an ESP32 over USB.
Starting with the unified v0.24.1072 prerelease, OBS Classic, OBS Pro v2.1 and
OBS Pro v2.2/v2.3 use one image. The firmware detects the board at startup.
Older releases with separate Classic and Pro images are incompatible with this build.

## Run locally

    docker build -t obs-flasher .
    docker run --rm -p 127.0.0.1:8080:80 obs-flasher

Open [localhost](http://localhost:8080/) in Chrome or Edge. Use HTTPS when
hosting remotely. The browser handles USB, so the container needs no device access.
To check the page, licenses, manifest, offsets and binary hashes while it runs, use

    python3 check_site.py http://localhost:8080

## Update firmware and Flash App

1. Check both GitHub releases. Confirm that the Classic and Pro initial-flash
   ZIPs have identical SHA-256 digests. For example, with GitHub CLI, run

       gh api repos/openbikesensor/OpenBikeSensorFirmware/releases/tags/v0.24.1170 \
         --jq '{prerelease, assets: [.assets[] | select(.name | endswith("-initial-flash.zip")) | [.name, .digest]]}'
       gh api repos/openbikesensor/OpenBikeSensorFlash/releases/tags/v0.5.142 \
         --jq '{prerelease, assets: [.assets[] | select(.name == "flash.bin") | [.name, .digest]]}'

2. Set the top-level firmware fields in `release.json` from the OBS initial-flash
   ZIP. Set the nested `flashApp` fields from `flash.bin`. Omit the leading
   `v` and `sha256:` prefixes. Copy each release's own `prerelease` flag.
3. Build and check locally. On each board revision, verify first startup, board
   detection, Wi-Fi setup and both distance sensors before promoting a release.
4. When GitHub promotes an existing tag, recheck its digest. If the artifact
   is unchanged, only flip that component's `prerelease` flag to `false`.
   CI selects the stable channel only when both flags are explicitly false.

Pull requests build and test locally in CI. Pushes to main publish the tested
image to `ghcr.io/openbikesensor/openbikesensorflasher:preview` for prereleases
or `:main` for stable releases. Existing stable deployments can keep using
`:main` while the unified firmware is in preview.

[ESP Web Tools](https://github.com/esphome/esp-web-tools/releases) and
esptool-js are pinned separately in `build.py`. The container serves all
installer assets locally.

## Browser and device behavior

The page follows the browser language. Use `?lang=de` or `?lang=en` to override
it. Install opens by default. Backup and Restore have separate tabs.
The container serves all resources locally. The releases link opens GitHub
only when followed. There is no runtime API request for versions.

The [logo by Lukas Betzler](https://github.com/turbo-distortion/OpenBikeSensor-Logo)
is distributed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
The unmodified black SVG comes from
[OpenBikeSensor-Logo](https://github.com/openbikesensor/OpenBikeSensor-Logo/tree/ba5842d98e8b6fa3c153e0fd5a149096cc52872a).
The Latin variable Open Sans font is from `@fontsource-variable/open-sans`
6.0.0, with its OFL license in `public-html/LICENSE-OpenSans-web.txt`.

### USB self-test

Select Self-test and finish any recording before connecting. The page uses
desktop Web Serial at 115200 baud. It reads Improv device information and
polls the firmware's `OBS SELFTEST` command for live readings. No Wi-Fi
connection, SD writes or firmware installation are required. The test requires
firmware supporting USB diagnostics, such as v0.24.1170.

During startup, Improv may respond before diagnostics become available.
The page retries while the configuration server starts. After an automatic
reset it allows the same port 30 seconds to respond without resetting again.
While readings are live, the page also requests Improv network status about
every four seconds. The OBS web interface link appears when firmware reports
a connected station and a valid HTTPS address. The browser only contacts the
device when you follow the link. Hotspot mode supplies no URL over Improv.
Stop the test to release the port. No raw serial logs are displayed or stored.

Run `node --test check_diagnostics.mjs check_improv.mjs` to check parsing,
connection timing and stream cleanup.

### Speed and recovery

The speed selector applies to firmware installation, backup and restore.
921600 is the default. If the connection fails, try 460800 or 115200.
ROM synchronization, Improv and console communication stay at 115200.
The build customizes the pinned ESP Web Tools dialog to show the actual
loader rate during writing and a separate countdown after reset. It fails
if the expected code changes. On connection the installer first queries Improv at 115200 baud. If no
state arrives within 1.5 seconds, it restarts the OBS once via RTS. This
interrupts an active recording. The installer sends a new status request
120 ms after reset and waits up to 30 seconds for a response. An OBS that
already answers stays running. Run `node --test check_improv.mjs` to test
the retry logic.

After flashing, ESP Web Tools already resets the device. That path keeps
the 60-second Improv detection window and skips the additional reset. If Wi-Fi setup is unavailable, hold the OBS button
during startup and reconnect to configure Wi-Fi without reflashing.

For a settings-only backup, use Backup & Restore in the OBS web interface.
When reinstalling, leave Erase device unchecked. The build checks the incoming
partition table and keeps NVS and SPIFFS outside the firmware write ranges.

For a full snapshot, close the installation dialog and select Backup
in a desktop Web Serial browser. The browser uses a local copy of esptool-js.
It resets the ESP32 and reads its entire 4 MiB flash twice before offering the
download. No running OBS firmware or Wi-Fi is required. This excludes the SD
card and hardware eFuses. The file is unencrypted and can contain passwords,
tokens and privacy zones. Store it privately.

Restore only a trusted backup. It replaces firmware and configuration together.
The page checks file length, checksum and board MAC, asks for confirmation,
then writes and compares the full image before rebooting. Keep USB and power
connected throughout. If interrupted, retry with the same backup.

The binary file contains the four ASCII bytes `OBS1`, six MAC bytes in display
order, 4194304 flash bytes and a 32-byte SHA-256 digest of all preceding bytes.
This detects accidental corruption. It does not authenticate the file.
Run `node check_backup.mjs` to test this workflow with simulated hardware.

### Wi-Fi regression test for firmware releases

Test a fresh device and one with saved networks. With network A saved and
reachable, use Change Wi-Fi to join B. Verify the connected SSID is B, reboot
with only B available and confirm it reconnects. Retry with a bad password
and verify the previous configuration survives.
