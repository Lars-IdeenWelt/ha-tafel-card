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
| `secondary` | Statuszeile, ohne Angabe der Zustand |
| `badge` | Kleines Feld rechts, mit eigener `color` und `color_rules` |
| `value` | Großer Wert rechts |
| `sub_buttons` | Buttons, siehe unten |
| `sub_button_layout` | `inline` (rechts, Standard) oder `row` (eigene Reihe) |
| `expand_buttons` | Buttons, die erst beim Aufklappen erscheinen |
| `popup` | Fenster zur Karte, siehe unten |
| `tap_action` | Antippen der Karte. Standard: Fenster öffnen oder aufklappen, falls möglich, sonst nichts |
| `hold_action` | Lange drücken. Standard: Details öffnen |

| `style` | `glass`: durchscheinend, die Farbe steckt dann in Symbol und Regler. Ohne Angabe farbig |
| `layout` | `separator` (Trennzeile, auf Wunsch mit Sub-Buttons) oder `gauge` (Rundanzeige, dazu `min` und `max`) |
| `size`, `sub_button_size` | Größe der Karte und der Sub-Buttons: `small`, `medium`, `large` oder 50 bis 200 (Prozent) |
| `slider` | `true`: Regler für Helligkeit, Rollo-Position, Lautstärke, Lüfter oder Zahlen |

`secondary: last_changed` zeigt, seit wann der Zustand gilt, z. B. „Vor 5 Minuten“.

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

Antippen öffnet das Fenster. Hat der Button schon eine `tap_action`, öffnet es sich bei langem Drücken. Zum Schließen: X, daneben tippen, Zurück-Taste oder Esc.

## Lichterliste: `custom:tafel-lichter`

Alle Lichter mit Regler, die eingeschalteten oben. `area` beschränkt auf einen Bereich, `show_off: false` blendet ausgeschaltete aus, `style: solid` zeigt farbige Karten.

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
| `fixed` | `false`: Leiste scrollt mit |

`navigation_path` mit `#…` öffnet auch Pop-ups von Bubble Card mit demselben Hash. Ohne `tap_action` schaltet ein Raum mit `entity` direkt das Licht.
