# Tafel Card

Karten für Home Assistant im Stil einer Abfahrtstafel. Farben wechseln je nach Zustand, Sub-Buttons lösen Aktionen direkt aus, und eine durchsichtige Raumleiste bleibt fest am unteren Rand.

![Übersicht](bilder/uebersicht.png)

Getestet mit Home Assistant 2026.12.

## Installation

**Mit HACS:** HACS → Menü oben rechts → *Benutzerdefinierte Repositories* → `https://github.com/Lars-IdeenWelt/ha-tafel-card` eintragen, Typ *Dashboard* → *Tafel Card* herunterladen → Browser neu laden.

**Von Hand:** `dist/tafel-card.js` nach `/config/www/` kopieren. Dann unter *Einstellungen → Dashboards → Menü → Ressourcen* `/local/tafel-card.js` als *JavaScript-Modul* eintragen und den Browser neu laden.

Danach im Dashboard *Karte hinzufügen* und nach „Tafel“ suchen. Alles lässt sich im visuellen Editor einstellen. Eine ganze Beispielansicht liegt in [`beispiele/dashboard.yaml`](beispiele/dashboard.yaml).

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
| `tap_action` | Antippen der Karte. Standard: aufklappen, falls möglich, sonst nichts |
| `hold_action` | Lange drücken. Standard: Details öffnen |

`secondary`, `badge` und `value` nehmen `text` oder `entity`, dazu optional `attribute`, `prefix` und `suffix`.

### Farbregeln

Die erste passende Regel gilt. Mehrere Bedingungen in einer Regel müssen alle zutreffen.

| Option | Bedeutung |
|---|---|
| `state`, `state_not` | Zustand ist / ist nicht, mehrere mit Komma: `cleaning, returning` |
| `above`, `below` | Zahlenwert über / unter |
| `entity`, `attribute` | Andere Entität oder ein Attribut prüfen |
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
| `confirmation` | `true`: Erst beim zweiten Tippen wird ausgelöst |
| `hold_action` | Lange drücken. Standard: Details öffnen |

Ohne `tap_action` schaltet der Button seine `entity` direkt um (Licht, Schalter, Ventilator, Rollo …), drückt Taster und startet Skripte und Szenen. Für andere Geräte, z. B. Schlösser und Alarmanlagen, muss die Aktion angegeben werden.

Aktionen: `perform-action`, `toggle`, `navigate`, `url`, `more-info`, `none`.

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
| `opacity` | Deckkraft in Prozent, 10 bis 100 (Standard 74) |
| `blur` | Unschärfe dahinter in Pixeln (Standard 5) |
| `fixed` | `false`: Leiste scrollt mit |

`navigation_path` mit `#…` öffnet auch Pop-ups von Bubble Card mit demselben Hash. Ohne `tap_action` schaltet ein Raum mit `entity` direkt das Licht.
