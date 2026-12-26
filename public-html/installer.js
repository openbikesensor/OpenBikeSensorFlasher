const language = new URLSearchParams(location.search).get("lang") || navigator.language;
const german = /^de(-|$)/i.test(language);
document.documentElement.lang = german ? "de" : "en";
document.querySelector(`[hreflang="${document.documentElement.lang}"]`).setAttribute("aria-current", "page");

const tabs = [...document.querySelectorAll('[role="tab"]')];
function selectTab(selected) {
  for (const tab of tabs) {
    const active = tab === selected;
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
    document.getElementById(tab.getAttribute("aria-controls")).hidden = !active;
  }
  document.getElementById("transfer").hidden = !["backup-tab", "restore-tab"].includes(selected.id);
  document.querySelector("footer").hidden = selected.id === "test-tab";
  document.getElementById("status").textContent = "";
  selected.focus();
}
tabs.forEach((tab, index) => {
  tab.onclick = () => selectTab(tab);
  tab.onkeydown = event => {
    const next = {
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0, End: tabs.length - 1
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    selectTab(tabs[next]);
  };
});

// The connection retry and post-install wait have different deadlines.
customElements.define("obs-wifi-wait", class extends HTMLElement {
  connectedCallback() {
    const start = Date.now();
    const reason = this.hasAttribute("restart")
      ? (german ? "OBS neu gestartet." : "OBS restarted.")
      : (german ? "Firmware geschrieben." : "Firmware written.");
    const update = () => {
      const remaining = Math.max(0, Number(this.getAttribute("seconds")) - Math.floor((Date.now() - start) / 1000));
      this.textContent = german
        ? `${reason} Warte auf die WLAN-Einrichtung des OBS (noch bis zu ${remaining} s).`
        : `${reason} Waiting for OBS Wi-Fi setup (up to ${remaining} s remaining).`;
    };
    update();
    this.timer = setInterval(update, 1000);
  }
  disconnectedCallback() { clearInterval(this.timer); }
});
