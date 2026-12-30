# Tafel Card

Karten für Home Assistant im Stil einer Abfahrtstafel. Farben wechseln je nach Zustand, Sub-Buttons lösen Aktionen direkt aus, Fenster öffnen sich direkt aus dem Button, und eine durchsichtige Raumleiste bleibt fest am unteren Rand.

![Übersicht](bilder/uebersicht.png)

Getestet mit Home Assistant 2026.12.

## Installation

**Mit HACS:** HACS → Menü oben rechts → *Benutzerdefinierte Repositories* → `https://github.com/Lars-IdeenWelt/ha-tafel-card` eintragen, Typ *Dashboard* → *Tafel Card* herunterladen → Browser neu laden.

**Von Hand:** `dist/tafel-card.js` nach `/config/www/` kopieren. Dann unter *Einstellungen → Dashboards → Menü → Ressourcen* `/local/tafel-card.js` als *JavaScript-Modul* eintragen und den Browser neu laden.

Eine ganze Beispielansicht liegt in [`beispiele/dashboard.yaml`](beispiele/dashboard.yaml).

## Einrichten ohne YAML

Im Dashboard *Karte hinzufügen*, nach „Tafel“ suchen und **Tafel Card** wählen. Dann aussuchen, was es werden soll:

![Auswahl](bilder/editor-auswahl.png)

**Button:** Gerät auswählen, Farben und Sub-Buttons werden passend vorgeschlagen. Danach antippen, was du ändern willst: den Button, einen Sub-Button oder das Plus.

![Editor für einen Button](bilder/editor-button.png)

**Raumleiste:** Räume ankreuzen (sie kommen aus den Bereichen in Home Assistant) oder von Hand anlegen. Ein Tipp auf den Raum öffnet sein Pop-up zum Gestalten: Teile hinzufügen, antippen zum Ändern, gedrückt halten zum Verschieben. Die Räume selbst sortierst du unter *Reihenfolge*.

![Editor für ein Pop-up](bilder/editor-popup.png)

**Querstapel:** Mit dem Plus Buttons hinzufügen. Aus einem fertigen Button wird über *Weitere Buttons daneben* ein Querstapel.

**Lichter, Heizung, Fenster und Türen:** Fertige Listen, für das Dashboard oder ein Pop-up. Häkchen entfernen, was nicht dabei sein soll. Der Button dazu zeigt von selbst, wie viele Lichter an, Fenster offen oder Heizungen an sind.

Seltene Einstellungen stehen unter *Mehr Optionen*. Alles Weitere hier ist nur für YAML nötig.

## Karte: `custom:tafel-card`

```yaml
type: custom:tafel-card
entity: vacuum.staubsauger
name: Staubsauger
color: "#0063b1"
color_rules:
  - state: cleaning
    color: "#2e7d32"
  - state: error
    color: "#c62828"
    blink: true
badge:
  entity: sensor.staubsauger_akku
sub_buttons:
  - icon: mdi:play
    tap_action:
      action: perform-action
      perform_action: vacuum.start
      target:
        entity_id: vacuum.staubsauger
```

| Option | Bedeutung |
|---|---|
| `entity`, `name`, `icon` | Gerät, Name und Icon |
| `color`, `text_color` | Grundfarbe. Die Schriftfarbe wird ohne Angabe automatisch gewählt |
| `color_rules` | Farbregeln, siehe unten |
| `secondary` | Statuszeile, ohne Angabe der Zustand. `none` blendet sie aus |
| `badge` | Kleines Feld rechts, mit eigener `color` und `color_rules` |
| `value` | Großer Wert rechts |
| `sub_buttons` | Buttons, siehe unten |
| `sub_button_layout` | `inline` (rechts, Standard) oder `row` (eigene Reihe) |
| `expand_buttons` | Buttons, die erst beim Aufklappen erscheinen |
| `popup` | Fenster zur Karte, siehe unten |
| `count` | Anzahl anzeigen, siehe unten |
| `tap_action` | Antippen der Karte. Standard: Fenster öffnen oder aufklappen, falls möglich. Bei Fenster-, Tür- und anderen Meldern der Verlauf, sonst nichts |
| `hold_action` | Lange drücken. Standard: Details öffnen |

| `style` | `glass`: durchscheinend, die Farbe steckt dann in Symbol und Regler. Ohne Angabe farbig |
| `layout` | `separator` (Trennzeile, auf Wunsch mit Sub-Buttons), `gauge` (Rundanzeige, dazu `min` und `max`) oder `media` (großer Media Player mit Bild, Tasten und Lautstärke) |
| `size`, `sub_button_size` | Größe der Karte und der Sub-Buttons: `small`, `medium`, `large` oder 50 bis 200 (Prozent) |
| `slider` | `true`: Regler für Helligkeit, Rollo-Position, Lautstärke, Lüfter oder Zahlen |
| `members` | Ist die `entity` eine Lichtgruppe aus Home Assistant, klappt ein Pfeil die einzelnen Lampen auf, jede mit eigenem Regler. `false`: ohne Pfeil, `true`: auch bei Buttons mit eigenem Pop-up |

`secondary: last_changed` zeigt, seit wann der Zustand gilt, z. B. „Vor 5 Minuten“. `secondary: state_since` schreibt den Zustand dazu, z. B. „Geöffnet seit 5 Minuten“.

`secondary`, `badge` und `value` nehmen `text` oder `entity`, dazu optional `attribute`, `prefix` und `suffix`.

### Farbregeln

Die erste passende Regel gilt. Mehrere Bedingungen in einer Regel müssen alle zutreffen.

| Option | Bedeutung |
|---|---|
| `state`, `state_not` | Zustand ist / ist nicht, mehrere mit Komma: `cleaning, returning` |
| `above`, `below` | Zahlenwert über / unter |
| `entity`, `attribute` | Andere Entität oder ein Attribut prüfen |
| `area` | ID eines Bereichs: Die Regel passt, sobald dort ein Licht den Zustand hat, z. B. `area: kueche` mit `state: "on"` |
| `color`, `text_color`, `blink` | Farbe, Schriftfarbe, Blinken |
| `icon` | Anderes Icon |
| `text` | Anderer Statustext (nur Hauptkarte) |
| `name`, `tap_action` | Anderer Name oder andere Aktion (nur Buttons), z. B. Start wird zu Pause |

`state` ist der Rohwert, also `cleaning` und nicht „Reinigt“. Du findest ihn unter *Entwicklerwerkzeuge → Zustände*.

### Sub-Buttons

| Option | Bedeutung |
|---|---|
| `name`, `icon`, `entity` | Beschriftung, Icon und Gerät |
| `color`, `color_rules` | Eigene Farben. Ohne eigene `entity` gilt die der Karte |
| `show_state` | Zustand anzeigen |
| `tap_action` | Aktion beim Antippen, wird sofort ausgeführt |
| `popup` | Fenster zum Button, siehe unten |
| `confirmation` | `true`: Erst beim zweiten Tippen wird ausgelöst |
| `hold_action` | Lange drücken. Standard: Details öffnen |

Ohne `tap_action` schaltet der Button seine `entity` direkt um (Licht, Schalter, Ventilator, Rollo …), drückt Taster und startet Skripte und Szenen. Für andere Geräte, z. B. Schlösser und Alarmanlagen, muss die Aktion angegeben werden.

Aktionen: `perform-action`, `toggle`, `popup`, `navigate`, `url`, `more-info`, `none` und `step` (Heizung um `step` Grad verstellen, z. B. `step: 0.5`).

Verlangt eine Alarmanlage oder ein Schloss einen Code, erscheint beim Antippen ein Zahlenfeld. Der Code wird nicht gespeichert. Ist in Home Assistant ein Standardcode hinterlegt, wird nicht gefragt.

### Anzahl: `count`

Zeigt, wie viele Lichter an sind (gelb), wie viele Fenster und Türen offen stehen (blau) und wie viele Räume gerade heizen (orange). In der Raumleiste und an Sub-Buttons steht die Zahl in der Ecke und verschwindet bei null, an Karten steht sie als Text unter dem Namen.

Ohne Angabe zählt ein Button das, was als Liste in seinem Pop-up steht: `tafel-lichter`, `tafel-fenster`, `tafel-heizung` oder `tafel-person`. Was dort ausgeschlossen ist, zählt nicht mit.

| Option | Bedeutung |
|---|---|
| `count` | `false`: keine Zahl. Sonst eine Liste aus `lights`, `windows`, `heating` und `persons` (Personen zu Hause, ohne Tiere und Gegenstände) |
| `count_area` | Nur in diesem Bereich zählen. Ohne Angabe der Bereich aus den Farbregeln, sonst das ganze Haus |

```yaml
- name: Küche
  icon: mdi:fridge
  count: [lights, windows]
  count_area: kueche
```

## Fenster: `popup`

![Fenster](bilder/fenster.png)

Räume, Sub-Buttons und ganze Karten können ein Fenster öffnen, das aus dem Button herauswächst.

```yaml
popup:
  position: button
  area: kueche
  cards:
    - type: tile
      entity: light.kueche
      grid_options:
        columns: 6
```

| Option | Bedeutung |
|---|---|
| `position` | `button` (direkt am Button) oder `center` (Mitte). Standard: Raumleiste `button`, sonst `center`. Bei wenig Platz, z. B. auf dem Handy, immer Mitte |
| `area` | ID eines Bereichs: zeigt dessen wichtigste Geräte automatisch |
| `cards` | Eigene Karten, erscheinen nach denen des Bereichs. `grid_options.columns: 6` ist halbe Breite |
| `title`, `icon`, `color` | Kopfzeile. Standard: wie der Button, auch die wechselnde Farbe |
| `style` | `glass`: durchscheinendes Fenster. Im Editor ist das die Vorgabe |
| `sub_buttons` | Kleine Felder in der Kopfzeile, z. B. Temperatur mit `show_state: true` |
| `width` | Breite in Pixeln (Standard 560, farbig am Button 460) |
| `columns` | `2` oder `3` Spalten auf Computer und Tablet. Bei 3 nimmt das Fenster drei Viertel des Bildschirms ein. Ein hochkantes Tablet zeigt höchstens 2, auf dem Handy steht alles untereinander |

![Raum mit drei Spalten](bilder/spalten.png)

In welcher Spalte eine Karte steht, sagt `view_layout: { column: 2 }`. Im Editor ziehst du die Abschnitte einfach dorthin.

Antippen öffnet das Fenster. Hat der Button schon eine `tap_action`, öffnet es sich bei langem Drücken. Zum Schließen: X, daneben tippen, Zurück-Taste oder Esc.

## Lichterliste: `custom:tafel-lichter`

Alle Lichter mit Regler, die eingeschalteten oben. Neue Lichter kommen von selbst dazu.

![Listen bearbeiten](bilder/bearbeiten.png)

Über **Bearbeiten** oben in der Liste blendest du Lichter aus (Auge) und gibst ihnen eigene Namen (Stift). Beides gilt nur in der Karte, dort aber auf allen Geräten. Den Knopf gibt es auch bei Fenstern, Heizung und in den Meldungen zu Batterien und stillen Sensoren (dort nur Namen). Ihn sehen nur Administratoren, und nur bei Dashboards, die sich in der Oberfläche bearbeiten lassen. Steht dieselbe Liste mehrfach im Dashboard, ändern sich alle gleich eingestellten.

Im YAML stehen die Namen unter `items`, zum Beispiel `items: { light.kueche: { name: Herd } }`.

| Option | Bedeutung |
|---|---|
| `exclude` | Lichter, die fehlen sollen. Sie zählen auch nicht mit |
| `area` | Nur dieser Bereich |
| `size` | `small`, `medium`, `large` oder 50 bis 200 (Prozent) |
| `last_changed` | `true` oder `false`: Zeile „Vor 5 Minuten“ zeigen. Ohne Angabe fehlt sie nur bei `small` und unter 90 Prozent |
| `columns` | `2`: zwei nebeneinander |
| `show_off` | `false`: ausgeschaltete ausblenden |
| `style` | `solid`: farbige Karten |

## Fenster und Türen: `custom:tafel-fenster`

Alle Fenster- und Türsensoren, die offenen oben. Antippen zeigt, wann das Fenster auf und zu war. Es gelten dieselben Optionen wie bei der Lichterliste, `show_off: false` blendet geschlossene aus. Dazu:

| Option | Bedeutung |
|---|---|
| `include` | Weitere Sensoren, die Home Assistant nicht als Fenster oder Tür kennt |
| `items` | Einzelne anpassen: `name`, `icon`, `tap_action`, `popup` und alle anderen Optionen der Karte |

```yaml
type: custom:tafel-fenster
exclude:
  - binary_sensor.kellerfenster
items:
  binary_sensor.balkontuer:
    name: Balkon
    popup:
      cards:
        - type: custom:tafel-card
          entity: cover.balkon
```

## Heizung: `custom:tafel-heizung`

![Heizung, Fenster und Anzahl](bilder/heizung.png)

Bedient die Integration [Raumheizung](https://github.com/Lars-IdeenWelt/ha-raumheizung): Betriebsart, Temperatur und der Zeitplan von heute. Orange heizt gerade, bei Blau ist ein Fenster oder eine Tür offen. Antippen öffnet den Raum in der Raumheizung. Regeln und Zeitpläne bleiben dort. Ohne diese Integration zeigt die Karte die Thermostate aus Home Assistant, dann ohne Zeitplan und Betriebsart.

| Option | Bedeutung |
|---|---|
| `entity` | Nur ein Raum, z. B. `climate.heizung_kueche`. Dann auch mit eigenem `name` und `icon` |
| `area` | Nur dieser Bereich |
| `exclude` | Räume, die fehlen sollen |
| `modes` | `false`: ohne Betriebsart |
| `plan` | `false`: ohne Zeitplan |
| `title` | Überschrift (Standard „Heizung“) |
| `tap_action` | Andere Aktion beim Antippen |
| `size`, `style` | Wie bei der Lichterliste |

## Meldeleiste: `custom:tafel-meldungen`

![Meldeleiste](bilder/meldeleiste.png)

Zeigt nur, was gerade los ist, und verschwindet sonst ganz. Sie steht von selbst fest am oberen Rand und geht über alle Spalten, egal wo die Karte im Dashboard liegt. Auf dem Handy erscheinen nur kleine Symbole, ein Tipp darauf zeigt den Rest. Liegen mehrere Meldeleisten in einer Ansicht, erscheint alles zusammen und nichts doppelt. Beim Bearbeiten zeigt die Karte ein Beispiel. In einem Pop-up stehen die Meldungen als einzelne Karten.

| Option | Bedeutung |
|---|---|
| `items` | Liste der Meldungen, siehe unten |
| `look` | Aussehen auf Tablet und Computer: ohne Angabe einzelne Buttons, sonst eine durchgehende Leiste, `color` (jede Meldung in ihrer Farbe), `dark` oder `blue` |
| `mobile` | `bar`: auch auf dem Handy wie am Computer statt kleiner Symbole |
| `size` | `small`, `large` oder Prozent |
| `hide_machines` | Status-Sensoren gefundener Maschinen, die nicht erscheinen sollen |
| `fixed` | `false`: einzelne Karten dort, wo die Karte im Dashboard liegt |
| `style` | Nur mit `fixed: false` und in Pop-ups. `solid`: farbige Karten |

Waschmaschine, Trockner und Geschirrspüler mit Status und Restzeit findet die Leiste von selbst, sie müssen nicht unter `items` stehen. In Pop-ups erscheint nur, was eingetragen ist.

Jede Meldung hat einen `type` und auf Wunsch `name`, `icon` und `color`:

| `type` | Meldet | Optionen |
|---|---|---|
| `machine` | Maschine läuft, mit Restzeit, danach „Fertig“ | `entity`: Status. `time`: Restzeit in Minuten, Stunden oder als Endzeit. `door`: Türkontakt. `running`: Zustände, die „läuft“ bedeuten (sonst automatisch) |
| `mail` | Post ist da | `entity`: Kontakt an der Einwurfklappe. `door`: Kontakt an der Tür zum Rausnehmen |
| `batteries` | Leere Batterien | Kommt aus der Integration [Batterien](https://github.com/Lars-IdeenWelt/ha-batterien) |
| `silent` | Sensor meldet sich nicht mehr | `hours`: ab wann, Standard `24`. `exclude`: Batterie-Sensoren, die nicht überwacht werden |
| `dwd` | Wetterwarnungen vom Deutschen Wetterdienst | Kommt aus der Integration [DWD Wetterwarnungen](https://www.home-assistant.io/integrations/dwd_weather_warnings/). `level`: ab welcher Stufe, `1` (alle) bis `4`. `advance: false`: erst zeigen, wenn die Warnung gilt. `region`: Warnzellen-ID, wenn mehrere Gegenden eingerichtet sind |
| `custom` | Gerät hat einen bestimmten Zustand | `entity`, `state` (Liste, Standard `on`), `minutes`: erst nach dieser Zeit, `text`, `tick: true`: Haken zum Wegtippen |

„Fertig“ und „Post ist da“ verschwinden, wenn die Tür (`door`) aufgeht, oder mit einem Tipp auf den Haken. Der Haken gilt für den angemeldeten Benutzer auf allen seinen Geräten, „Fertig“ verschwindet nach zwei Tagen von selbst. Beides braucht den Verlauf (`recorder`) der Geräte.

`silent` überwacht die Geräte, die in der Integration Batterien ausgewählt sind. Geräte mit Messwerten wie Temperatur melden sich, wenn kein Wert mehr kommt. Fenster- und Türkontakte sind auch dann still, wenn nur niemand sie öffnet. Bei ihnen kommt die Meldung, wenn Home Assistant sie nicht mehr erreicht. Nach einem Neustart von Home Assistant beginnt die Zeit neu.

```yaml
type: custom:tafel-meldungen
items:
  - type: machine
    name: Trockner
    entity: sensor.trockner_status
    time: sensor.trockner_restzeit
    door: binary_sensor.trockner_tuer
  - type: mail
    entity: binary_sensor.briefkasten_klappe
    door: binary_sensor.briefkasten_tuer
  - type: batteries
  - type: dwd
  - type: silent
    hours: 24
```

## Kalender: `custom:tafel-kalender`

Ein Button, der leuchtet, wenn heute noch etwas ansteht. Antippen öffnet den Kalender, auf Computer und Tablet über drei Viertel des Bildschirms. Tag antippen, „Arzt“, „Augenarzt“, Person auswählen, speichern.

Die Karte zeigt alle Kalender aus Home Assistant. Ein *Lokaler Kalender* reicht für alle, den kannst du direkt im Editor anlegen. Beim Eintragen wählst du, für wen der Termin ist. Der Name steht dann vorne im Termin, z. B. „Lisa: Augenarzt“, und bestimmt die Farbe. Dort kannst du auch ICS-Links hinzufügen, z. B. für Müll oder Ferien. Diese Kalender sind nur zum Lesen, und Home Assistant lädt sie einmal am Tag neu. Bei Google-Kalendern kannst du eintragen und löschen, aber nicht ändern.

```yaml
type: custom:tafel-kalender
exclude: [calendar.feiertage]
persons:
  - name: Lisa
    color: "#6a1b9a"
  - name: Tom
```

| Option | Bedeutung |
|---|---|
| `view` | Ohne Angabe ein Button. `month` oder `list` zeigt den Kalender direkt |
| `exclude`, `colors` | Kalender ausblenden, Farbe je Kalender |
| `persons` | Für wen Termine sein können, mit `name` und `color`. Ohne Angabe die Personen aus Home Assistant, wenn es mindestens zwei sind |
| `today_color`, `color` | Farbe des Buttons, wenn heute etwas ansteht (Standard Orange), und sonst |
| `start` | `list`: Das Fenster öffnet mit der Liste statt mit dem Monat |
| `popup_size` | `normal`: kleineres Fenster |
| `days` | Wie viele Tage die Liste zeigt, Standard 14 |
| `quick` | Schnellauswahl beim Eintragen: Liste mit `name`, `icon`, `items` (zweite Auswahl), `all_day` und `repeat` |
| `name`, `icon`, `size`, `style` | Wie bei der Karte, `style: solid` ist farbig |

## Personen, Tiere, Gegenstände: `custom:tafel-person`

![Personen](bilder/personen.png)

Zeigt, ob jemand zu Hause ist. Der Status ändert sich von selbst und kommt aus Home Assistant: „Zuhause“, der Name einer Zone wie „Arbeit“ oder „Unterwegs“. Antippen öffnet ein eigenes Pop-up mit Landkarte, Entfernung nach Hause (Luftlinie), Adresse, Notizen und den Geräten. Antippen eines Geräts holt es in die Mitte der Landkarte.

GPS-Tracker werden mit `devices` zugeordnet. Bei einer Person ändern sie nur die Landkarte, nicht den Status. Für ein Tier oder ein Auto ist der Tracker selbst die `entity`.

| Option | Bedeutung |
|---|---|
| `entity` | Person, bei Tieren und Gegenständen der Tracker (`device_tracker`) |
| `kind` | `person` (Standard), `pet` oder `thing` |
| `name`, `icon` | Ohne `icon` erscheint das Foto aus Home Assistant, falls es eins gibt |
| `devices` | Geräte auf der Landkarte. Ohne Angabe die der Person in Home Assistant |
| `device_names` | Eigene Namen für Geräte |
| `hours` | Weg der letzten Stunden auf der Landkarte, z. B. `12`. Standard aus |
| `address` | Sensor mit der Adresse. Ohne Angabe der Standort-Sensor der Home-Assistant-App, `false` blendet sie aus |
| `notes` | `false`: keine Notizen |
| `templates` | Vorlagen für Notizen, je `text` und `icon` |
| `home_color`, `away_color` | Farben, Standard Grün und Blau |
| `style`, `size` | `solid` für die farbige Karte, `small`, `large` oder Prozent |
| `popup` | `style`, `width` und `cards` für weitere Karten unter dem Inhalt |

Notizen gibt es nur für Personen und nur mit der Integration Notizboard. Ohne sie fehlen Symbol und Abschnitt. Die Adresse steht nur da, wenn das Handy sie meldet. In der Home-Assistant-App heißt der Sensor „Geocoded Location“ und muss dort eingeschaltet sein.

```yaml
type: custom:tafel-person
entity: person.lars
icon: mdi:face-man
devices:
  - device_tracker.handy_lars
  - device_tracker.autoschluessel
hours: 12
```

## Querstapel: `custom:tafel-querstapel`

![Editor für einen Querstapel](bilder/editor-querstapel.png)

Mehrere Buttons nebeneinander, im Dashboard oder in einem Pop-up. Weitere rutschen in die nächste Zeile.

```yaml
type: custom:tafel-querstapel
columns: 4
style: glass
cards:
  - type: custom:tafel-card
    style: glass
    entity: light.kueche
    tap_action:
      action: toggle
```

| Option | Bedeutung |
|---|---|
| `columns` | Anzahl nebeneinander, 1 bis 6 (Standard 3). Ab 3 steht der Text unter dem Symbol |
| `cards` | Beliebige Karten |
| `size` | Größe aller Buttons ohne eigene Größe |

## Raumleiste: `custom:tafel-raumleiste`

Einmal pro Ansicht einfügen, die Stelle ist egal. Im Bearbeitungsmodus steht sie zum Einstellen im normalen Ablauf.

```yaml
type: custom:tafel-raumleiste
opacity: 74
rooms:
  - name: Küche
    icon: mdi:fridge
    entity: light.kueche
    tap_action:
      action: navigate
      navigation_path: "#kueche"
```

| Option | Bedeutung |
|---|---|
| `rooms` | Räume, gleiche Optionen wie Sub-Buttons |
| `color`, `active_color` | Grundfarbe und Farbe, wenn die `entity` an ist |
| `style` | `glass`: durchscheinende Buttons mit Rahmen, ohne Angabe farbig |
| `size` | Größe der Buttons: `small`, `medium`, `large` oder 50 bis 200 (Prozent) |
| `size_mobile` | Andere Größe auf dem Handy |
| `labels` | `none`: nur Symbole, `desktop`: Namen nur auf großen Bildschirmen |
| `opacity` | Deckkraft in Prozent, 10 bis 100 (Standard 74) |
| `blur` | Unschärfe dahinter in Pixeln (Standard 5) |
| `mobile` | Auf dem Handy ist die Leiste ein runder Knopf unten rechts, der die Räume aufklappt. `bar`: auch dort als Leiste |
| `menu` | `list`: Räume nach dem Aufklappen untereinander, sonst als Kacheln |
| `fixed` | `false`: Leiste scrollt mit, auf dem Handy dann ohne Knopf |

`navigation_path` mit `#…` öffnet auch Pop-ups von Bubble Card mit demselben Hash. Ohne `tap_action` schaltet ein Raum mit `entity` direkt das Licht.
