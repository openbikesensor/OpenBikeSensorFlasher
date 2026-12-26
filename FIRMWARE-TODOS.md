# OpenBikeSensor Firmware – Improv über USB und WLAN-Einrichtung

## Nachtest auf `feature/improv` · Stand 80f1392

Die Punkte A bis E aus dem ursprünglichen Vorschlag sind im [Firmware-Branch](https://github.com/openbikesensor/OpenBikeSensorFirmware/tree/80f1392) umgesetzt. Die vollständige Abnahme auf allen Platinen steht noch aus. Der lokale Flasher enthält jetzt einen eigenen USB-Selbsttest. Seit der Vorabversion v0.24.1170 enthält auch die gebündelte Firmware den seriellen Selbsttest.

**Geprüft am OBS Pro v2.1 mit v0.24-dev**

- Geräteinfo 2,83 s nach Reset mit korrekter Hardwarevariante. In derselben Messung war HTTPS nach 19,19 s bereit.
- Zehn Status- und Netzwerkabfragen im Offline-Zustand, Fehlerantwort auf unbekannten RPC, Lesen von Hostname und Geräte-ID erfolgreich. Ein Wechsel der WLAN-Zugangsdaten oder des Hostnamens wurde nicht ausgeführt.
- Mehrere Antworten auf `OBS SELFTEST` über USB mit Sensorwerten, Tasterzustand, GPS-Zähler, SD-Takt, Akkuspannung und Displaytyp. Im Chrome-Test mit serieller Testbrücke erschienen nach einem Neustart nach rund 12,6 s Live-Werte. Die Zeit hängt vom WLAN-Start ab.

**Empfehlungen für die nächste Iteration**

1. Während des WLAN-Starts die serielle Schnittstelle weiter bedienen. Nach der ersten Geräteinfo kann die nächste Improv-Anfrage für mehrere Sekunden unbeantwortet bleiben. Im Test führte das beim schnellen Wiederverbinden zu einem zweiten Reset. Der Flasher unterdrückt ihn für 30 s auf demselben Port. Als Regressionstest während des Starts jede Sekunde GET_DEVICE_INFO senden und die längste Antwortpause messen.
2. In [startServer() und handleConfigSerial()](https://github.com/openbikesensor/OpenBikeSensorFirmware/blob/80f1392/src/configServer.cpp) denselben Parser verwenden. Derzeit verarbeitet die frühe Startphase nur Improv. Eine frühe `OBS SELFTEST`-Anfrage kann verloren gehen. Eine einzelne Anfrage bis zur ersten Messung vormerken oder explizit mit einem dokumentierten Startstatus antworten. Mehrfache Anfragen zusammenfassen. Die Trennung von binären Improv-Paketen und Textbefehlen beibehalten.
3. Optional eine versionierte USB-Fähigkeitsabfrage ergänzen. Damit kann der Flasher zwischen fehlender Unterstützung und laufendem Start unterscheiden, auch bei mehreren Builds mit identischem `v0.24-dev`. Ein Beispiel wäre `OBS CAPABILITIES` mit einer Antwort wie `OBS CAPABILITIES {"selftest":1,"ready":false}`. Keine PIN, SSID, Zugangsdaten oder Position ausgeben.

## Ursprüngliche Aufgaben und Abnahmekriterien

**Vorschlag für das nächste Release** · A bis D einplanen, E optional. C vor B umsetzen, damit die regelmäßige Statusabfrage keine Konfigurationsdateien schreibt.

Grundlage ist der [Firmware-Stand 40e3cc5](https://github.com/openbikesensor/OpenBikeSensorFirmware/tree/40e3cc5) mit der neuen Weboberfläche. Die Hardwaretests liefen mit dem OBS Pro v2.1, der Vorabversion v0.24.1072 und ESP Web Tools 10.5.2. Die neue Weboberfläche und der Selbsttest kamen erst danach auf `main`.

## Hintergrund

Der Web-Flasher unterstützt OBS Classic, OBS Pro v2.1 und OBS Pro v2.2/v2.3 mit einem gemeinsamen Firmware-Image. Nach dem Flashen oder beim späteren Verbinden soll der Nutzer die Platine erkennen, WLAN einrichten und zur Geräteoberfläche wechseln können.

Der Flasher fragt zuerst über Improv bei 115200 Baud an. Bleibt die Antwort 1,5 Sekunden aus, startet er den OBS einmal per RTS neu und fragt 120 ms später erneut an. Danach wartet er bis zu 30 Sekunden. Nach dem Flashen übernimmt ESP Web Tools den Reset und lässt 60 Sekunden für Improv. Die höhere Flash-Baudrate von 921600 gilt nur für die Übertragung des Images.

Die vorhandene Weboberfläche bietet bereits [Selbsttest und Geräteinformationen](https://github.com/openbikesensor/OpenBikeSensorFirmware/blob/40e3cc5/web/js/diagnostics.js). Mit einer verlässlichen Geräte-URL kann der Flasher auf `/#selftest` und `/#device` verlinken, sofern der Rechner das Gerät im Netzwerk erreicht. PIN-Abfrage und Diagnose bleiben beim OBS. Dafür ist keine zusätzliche Web-API erforderlich.

## A · Erkannte Hardwarevariante über Improv melden

**Warum?** In [createImprovServer()](https://github.com/openbikesensor/OpenBikeSensorFirmware/blob/40e3cc5/src/configServer.cpp#L1013-L1021) liefert `ESP.getChipModel()` den ESP32-Chip. Mehrere OBS-Platinen verwenden denselben Chip. Gerade nach dem Wechsel auf eine gemeinsame Firmware möchten Nutzer prüfen, welche Platine erkannt wurde.

- [ ] Bei `setDeviceInfo()` als drittes Feld `obsVariantName()` verwenden. Die [Improv-Spezifikation](https://www.improv-wifi.com/serial/) sieht hier Chip oder Hardwarevariante vor.
- [ ] Firmware-Name, Versionsstring und Geräte-ID unverändert lassen. ESP Web Tools nutzt den Namen zur Erkennung von Updates, der [Smoke-Test](https://github.com/openbikesensor/OpenBikeSensorFirmware/blob/40e3cc5/tools/obs_smoke.py#L269-L284) die Geräte-ID zur Zuordnung.

**Abnahme** · `GET_DEVICE_INFO` (0x03) und `GET /api/v1/status` liefern dieselbe [Variantenbezeichnung](https://github.com/openbikesensor/OpenBikeSensorFirmware/blob/40e3cc5/src/variant.cpp#L51-L57). Auf Classic, Pro v2.1 und Pro v2.2/v2.3 prüfen. Die gemeinsame Bezeichnung für v2.2/v2.3 ist beabsichtigt.

## B · Netzwerkstatus über Improv beantworten

**Warum?** Beim Hardwaretest hat ESP Web Tools nach der Geräteerkennung den Befehl 0x07 gesendet. Der [RPC-Handler](https://github.com/openbikesensor/OpenBikeSensorFirmware/blob/40e3cc5/src/obsimprov.cpp#L88-L112) protokolliert ihn als unbekannt und antwortet nicht. Der Browser kann dadurch Verbindungsverlust und eine geänderte IP-Adresse über diesen Befehl nicht erkennen.

- [ ] `GET_NETWORK_STATE` (0x07) in `src/obsimprov.h` ergänzen und in `src/obsimprov.cpp` als `RPC_RESULT` beantworten.
- [ ] Den aktuellen Verbindungszustand und dieselbe HTTPS-URL wie bei der WLAN-Einrichtung verwenden. Keine Zugangsdaten übertragen.
- [ ] Das Bitfeld gemäß [Improv Serial – Get Network State](https://www.improv-wifi.com/serial/) als **Dezimalstring** senden. Unbekannte RPCs mit `UNKNOWN_RPC` (0x02) beantworten.

| Zustand des OBS | Erwartete Strings im Ergebnis |
| --- | --- |
| WLAN unterstützt, keine Verbindung als Station, auch im reinen Hotspot-Betrieb | `"2"` ohne URL |
| WLAN verbunden und gültige IP-Adresse vorhanden | `"3"`, beispielsweise `"https://192.168.1.42/"` |

**Abnahme** · Bei offener USB-Verbindung WLAN trennen und wieder verbinden. Antworten müssen den Wechsel anzeigen. Nach einem IP-Wechsel muss die neue URL zurückkommen. Wiederholte Abfragen dürfen keine Schreibzugriffe auslösen.

## C · Konfiguration beim Lesen der Geräte-URL unangetastet lassen

**Warum?** [improvCallbackGetDeviceUrl()](https://github.com/openbikesensor/OpenBikeSensorFirmware/blob/40e3cc5/src/configServer.cpp#L1001-L1011) ruft bei bestehender WLAN-Verbindung `saveConfig()` auf. [saveConfig()](https://github.com/openbikesensor/OpenBikeSensorFirmware/blob/40e3cc5/src/config.cpp#L89-L110) ersetzt die vorherige Sicherung und schreibt die Konfiguration in SPIFFS. Bereits eine Statusabfrage kann dadurch Flash-Schreibzugriffe auslösen und die vorherige Konfigurationsversion verdrängen.

- [ ] `saveConfig()` aus dem URL-Callback entfernen. Die URL ausschließlich aus dem aktuellen Netzwerkzustand bilden.
- [ ] Geänderte WLAN-Einstellungen nach erfolgreicher Prüfung einmal speichern und das Ergebnis auswerten. Siehe D.

**Abnahme** · Bei verbundenem WLAN den Aufrufzähler von `saveConfig()` beobachten. Je zehn Abfragen von `GET_CURRENT_STATE` und nach Umsetzung von B auch `GET_NETWORK_STATE` ausführen. Erwartet werden null zusätzliche Aufrufe. Eine erfolgreiche Änderung der Zugangsdaten muss nach einem Neustart erhalten bleiben.

## D · WLAN über Improv und Weboberfläche konsistent verwalten

**Warum?** [initWifi()](https://github.com/openbikesensor/OpenBikeSensorFirmware/blob/40e3cc5/src/configServer.cpp#L966-L988) schreibt neue Zugangsdaten in die alten Felder für ein einzelnes Netzwerk. [ObsConfig](https://github.com/openbikesensor/OpenBikeSensorFirmware/blob/40e3cc5/src/config.cpp#L469-L532) bevorzugt jedoch die Netzwerkliste. Ist das bisherige WLAN A erreichbar, kann der OBS sich wieder mit A verbinden und die Einrichtung von B trotzdem als erfolgreich melden. Dieser Fehlerfall ergibt sich aus dem Code und muss am Gerät reproduziert werden.

- [ ] Die übermittelte SSID und das Passwort mit denselben Regeln wie in der [Web-API](https://github.com/openbikesensor/OpenBikeSensorFirmware/blob/40e3cc5/src/configApi.inc#L362-L378) prüfen. Die übermittelten Zugangsdaten zunächst gezielt für dieses Netz ausprobieren. Während des Versuchs keinen automatischen Wechsel auf gespeicherte Alternativen zulassen.
- [ ] Erst nach erfolgreicher Verbindung zur gewünschten SSID den Eintrag im aktiven Profil über `setWifiConfig()` aktualisieren oder über `addWifiConfig()` ergänzen. Andere Netze und bestehende Vertrauenseinstellungen erhalten. Neue Netze standardmäßig als nicht vertrauenswürdig anlegen.
- [ ] Bei einer alten Einzelnetz-Konfiguration das bisherige Netz beim Übergang zur Liste übernehmen. Andernfalls wäre es nach dem Hinzufügen des ersten Listeneintrags nicht mehr sichtbar.
- [ ] Bei Verbindungsfehlern `UNABLE_TO_CONNECT` zurückgeben und die bisherige Konfiguration erhalten. Bei Speicherfehlern keinen Erfolg melden. In beiden Fällen muss ein weiterer Einrichtungsversuch möglich bleiben.

**Abnahme**

| Test | Erwartetes Ergebnis |
| --- | --- |
| Erstinstallation ohne gespeichertes WLAN | B lässt sich einrichten und bleibt nach Neustart verfügbar. |
| A und B erreichbar, A bereits gespeichert | Improv verbindet mit B. Beide Netze erscheinen in der Weboberfläche. Nach Neustart mit ausschließlich B verbindet sich der OBS mit B. |
| Nur A in der alten Einzelnetz-Konfiguration | Nach Hinzufügen von B bleiben A und B auswählbar. |
| Passwort eines bekannten Netzes ändern | Das neue Passwort funktioniert nach Neustart. Es gibt keinen doppelten Eintrag. |
| Passwort für B falsch, A erreichbar | Improv meldet einen Fehler. A bleibt erhalten. Der nächste Versuch mit dem korrekten Passwort funktioniert. |
| Speichern schlägt fehl | Keine Erfolgsmeldung. Die letzte gültige Konfiguration bleibt nutzbar. |

## E · Optional – Improv beim Start früher beantworten

**Warum?** Am Pro v2.1 dauerte die Erkennung aus dem Messbetrieb inklusive automatischem Reset rund 16 bis 20 Sekunden. Im laufenden Konfigurationsmodus gelang sie in unter einer halben Sekunde. Im [aktuellen Startablauf](https://github.com/openbikesensor/OpenBikeSensorFirmware/blob/40e3cc5/src/configServer.cpp#L1058-L1082) laufen unter anderem WLAN-Verbindungsversuch, GPS-Initialisierung und gegebenenfalls NTP und ALP vor dem Start von Improv. Wie viel Zeit jeder Schritt benötigt, ist auf dem aktuellen Stand noch zu messen.

- [ ] Zuerst Zeitpunkte für Reset, erste gültige Improv-Anfrage, erste Statusantwort, Geräteinformation und verfügbare HTTPS-Oberfläche messen.
- [ ] Im Konfigurationsmodus Status- und Geräteabfragen früh bedienen. Dafür muss auch `obsImprov->handle()` während der Startphase laufen. Das Vorziehen von `createImprovServer()` allein reicht nicht aus.
- [ ] Blockierende Arbeiten schrittweise verschieben. Parallele WLAN-Verbindungsversuche vermeiden und die Geräte-URL erst melden, wenn die Oberfläche erreichbar ist. Den normalen Messstart ohne USB-Anfrage beibehalten.

**Abnahme** · Vorher und nachher auf derselben Platine mit erreichbarem WLAN, nicht erreichbarem gespeicherten WLAN und leerer Konfiguration messen. Als Zielwert für die erste Geräteinformation weniger als fünf Sekunden ab Reset prüfen. Der Verbindungsaufbau darf weiterlaufen. Anschließend WLAN-Einrichtung, HTTPS-Zugriff und regulären Messstart testen. E kann separat nach dem Release umgesetzt werden.
