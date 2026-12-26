"""Smoke-test the running installer without connecting hardware."""
import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path
import sys
from urllib.request import urlopen


def fetch(path):
    with urlopen(sys.argv[1].rstrip("/") + "/" + path, timeout=10) as response:
        return response.read()


class Installer(HTMLParser):
    def __init__(self):
        super().__init__()
        self.manifests = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "esp-web-install-button":
            self.manifests.append(attrs["manifest"])
        for attr in ("href", "src"):
            if attr in attrs and not attrs[attr].startswith(("https://", "?")):
                assert fetch(attrs[attr]), attrs[attr]


release = json.loads(Path("release.json").read_text())
version = release["version"]
html = fetch("").decode()
page = Installer()
page.feed(html)
assert page.manifests == [f"manifest-obs-{version}.json"]
for component, repo in [(release, "OpenBikeSensorFirmware"), (release["flashApp"], "OpenBikeSensorFlash")]:
    tag = "v" + component["version"]
    label = "Prerelease" if component["prerelease"] else "Release"
    assert f" {tag}" in html
    assert f'{repo}/releases/tag/{tag}"><span lang="en">{label}</span>' in html
assert 'id="backup"' in html and 'id="restore"' in html
assert '<option selected>921600</option>' in html
assert fetch("open-sans.woff2").startswith(b"wOF2")
assert html.count('role="tab"') == 4 and html.count('role="tabpanel"') == 4
assert 'aria-controls="install-panel" aria-selected="true"' in html
assert b"OBS SELFTEST" in fetch("diagnostics.mjs")
assert b"initializeObs" in fetch("improv.mjs")
assert b"ESPLoader" in fetch("esptool.js")
manifest = json.loads(fetch(page.manifests[0]))
assert manifest["version"] == "v" + version
build, = manifest["builds"]
assert build["chipFamily"] == "ESP32"
assert [p["offset"] for p in build["parts"]] == [0x1000, 0x8000, 0xE000, 0x10000, 0x390000]
for part in build["parts"]:
    data = fetch(part["path"])
    assert data and part["path"].startswith(hashlib.sha256(data).hexdigest()[:32] + "-")
    if part["offset"] == 0x390000:
        assert hashlib.sha256(data).hexdigest() == release["flashApp"]["sha256"]
    print(hex(part["offset"]), len(data), part["path"])
