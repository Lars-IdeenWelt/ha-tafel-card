/**
 * Tafel Card – Karten im Stil einer Abfahrtstafel für Home Assistant.
 *   custom:tafel-card         Karte mit Farbregeln und Sub-Buttons
 *   custom:tafel-raumleiste   feste, durchsichtige Leiste am unteren Rand
 */
const VERSION = "0.15.2";
const BLUE = "#0063b1";
const YELLOW = "#ffd54f";
const RED = "#c62828";
const GREY = "#6b7680";
const HOLD_MS = 500;
const CONFIRM_MS = 3500;
const OFFLINE = ["unavailable", "unknown"];
const TOGGLE_DOMAINS = ["light", "switch", "fan", "input_boolean", "automation", "cover", "media_player", "humidifier", "siren"];

/* ---------- Hilfsfunktionen ---------- */

const list = (v) => (Array.isArray(v) ? v : v === undefined || v === null || v === "" ? [] : [v]);
const isRgb = (v) => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number");
const toHex = (rgb) => "#" + rgb.map((n) => Math.round(n).toString(16).padStart(2, "0")).join("");
const cssColor = (c) => (isRgb(c) ? toHex(c) : String(c));

/** Beliebige CSS-Farbe (Hex, Name, var(--x)) in [r, g, b] umrechnen. */
function parseColor(color, host) {
  if (isRgb(color)) return color;
  const hex = /^#([0-9a-f]{6})$/i.exec(String(color));
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].substr(i, 2), 16));
  const probe = document.createElement("span");
  probe.style.color = String(color);
  if (!probe.style.color) return null;
  probe.style.display = "none";
  (host && host.isConnected ? host.shadowRoot || host : document.body).appendChild(probe);
  const m = getComputedStyle(probe).color.match(/^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/);
  probe.remove();
  return m ? [+m[1], +m[2], +m[3]] : null;
}

/** Schwarze oder weiße Schrift, je nach Helligkeit der Fläche. */
function textOn(color, host) {
  const rgb = parseColor(color, host);
  if (!rgb) return "#ffffff";
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? "#15181c" : "#ffffff";
}

function rawValue(hass, entity, attribute) {
  const st = hass.states[entity];
  if (!st) return undefined;
  return attribute ? st.attributes[attribute] : st.state;
}

/** Alle Lichter eines Bereichs, zwischengespeichert bis sich die Geräteliste ändert. */
let areaCache = {};
function areaLights(hass, area) {
  if (areaCache.entities !== hass.entities || areaCache.devices !== hass.devices)
    areaCache = { entities: hass.entities, devices: hass.devices, lights: {} };
  if (!areaCache.lights[area])
    areaCache.lights[area] = Object.values(hass.entities || {})
      .filter((e) => {
        const device = e.device_id && hass.devices && hass.devices[e.device_id];
        return e.entity_id.startsWith("light.") && !e.hidden && (e.area_id || (device && device.area_id)) === area;
      })
      .map((e) => e.entity_id);
  return areaCache.lights[area];
}

/* ---------- Lichter, Fenster und Heizungen finden und zählen ---------- */

const CONTACT_CLASSES = ["window", "door", "opening", "garage_door"];
const LIGHTS = "custom:tafel-lichter";
const WINDOWS = "custom:tafel-fenster";
const HEATING = "custom:tafel-heizung";
const PERSON = "custom:tafel-person";
const NOTICES = "custom:tafel-meldungen";
const CALENDAR = "custom:tafel-kalender";
const ORANGE = "#e65100";
const GREEN = "#2e7d32";
/** Was sich zählen lässt. text steht unter dem Namen, say liest ein Vorleseprogramm vor. */
const COUNTS = {
  lights: { type: LIGHTS, color: YELLOW, label: "Lichter, die an sind", text: (n) => (n ? `${n} an` : "Alle aus"), say: (n) => `${n} ${n === 1 ? "Licht" : "Lichter"} an` },
  windows: { type: WINDOWS, color: BLUE, label: "Offene Fenster und Türen", text: (n) => (n ? `${n} offen` : "Alles zu"), say: (n) => `${n} offen` },
  heating: { type: HEATING, color: ORANGE, label: "Räume, die gerade heizen", text: (n) => (n ? `${n} ${n === 1 ? "heizt" : "heizen"}` : "Keine heizt"), say: (n) => `${n} ${n === 1 ? "Heizung heizt" : "Heizungen heizen"}` },
  persons: { type: PERSON, color: GREEN, label: "Personen, die zu Hause sind", text: (n) => (n ? `${n} zu Hause` : "Niemand zu Hause"), say: (n) => `${n} zu Hause` },
};
const isContact = (st) => !!st && st.entity_id.startsWith("binary_sensor.") && CONTACT_CLASSES.includes(st.attributes.device_class);

function areaOf(hass, id) {
  const e = (hass.entities || {})[id] || {};
  return e.area_id || ((hass.devices || {})[e.device_id] || {}).area_id;
}

/** Alle passenden Geräte: kind = lights, windows oder heating. cfg = { area, include, exclude }. */
function membersOf(hass, kind, cfg = {}) {
  const reg = hass.entities || {};
  const prefix = { lights: "light.", windows: "binary_sensor.", heating: "climate.", persons: "person." }[kind];
  let ids = Object.keys(hass.states).filter((id) => id.startsWith(prefix) && !(reg[id] || {}).hidden);
  if (kind === "windows") ids = ids.filter((id) => isContact(hass.states[id]));
  // Mit der Integration Raumheizung zählen deren Räume, nicht die einzelnen Thermostate darin.
  if (kind === "heating" && ids.some((id) => (reg[id] || {}).platform === "raumheizung")) ids = ids.filter((id) => (reg[id] || {}).platform === "raumheizung");
  if (cfg.area && kind !== "persons") ids = ids.filter((id) => areaOf(hass, id) === cfg.area);
  ids.push(...list(cfg.include).filter((id) => hass.states[id] && !ids.includes(id)));
  return ids.filter((id) => !list(cfg.exclude).includes(id));
}
const isActive = (kind, st) => (kind === "heating" ? st.attributes.hvac_action === "heating" : st.state === (kind === "persons" ? "home" : "on"));

/** Listen in einem Pop-up, auch in Stapeln. */
function listsIn(node, out = []) {
  list(node && node.cards).forEach((c) => {
    const kind = c && Object.keys(COUNTS).find((k) => COUNTS[k].type === c.type);
    if (kind) out.push({ kind, cfg: c });
    else if (c && typeof c === "object") listsIn(c, out);
  });
  return out;
}

/** Ohne Angabe wird gezählt, was als Liste im Pop-up steht. Eine einzelne Heizung ist keine Liste, Tiere sind keine Personen. */
const autoCounts = (node) => [...new Set(listsIn(node && node.popup).filter((x) => (x.kind === "persons" ? domainOf(x.cfg.entity) === "person" : !x.cfg.entity)).map((x) => x.kind))];
const countKinds = (node) => (node.count === false ? [] : node.count ? list(node.count).filter((k) => COUNTS[k]) : autoCounts(node));
const countArea = (node) => node.count_area || (list(node.color_rules).find((x) => x && x.area) || {}).area || (node.popup && node.popup.area);

function countSpecs(node) {
  return countKinds(node).map((kind) => {
    const found = listsIn(node.popup).filter((x) => x.kind === kind && (kind !== "persons" || domainOf(x.cfg.entity) === "person")).map((x) => x.cfg);
    return { kind, sources: found.length ? found : [{ area: countArea(node) }] };
  });
}
const allSpecs = (config) =>
  [config, ...["rooms", "sub_buttons", "expand_buttons"].flatMap((k) => list(config[k]))].filter(Boolean).flatMap(countSpecs);

// Jeder Stand von Home Assistant wird nur einmal ausgezählt, auch wenn viele Karten dasselbe zeigen.
const counted = new WeakMap();
function countNow(hass, spec) {
  if (!counted.has(hass.states)) counted.set(hass.states, new Map());
  const memo = counted.get(hass.states);
  const key = JSON.stringify([spec.kind, spec.sources.map((x) => [x.entity, x.area, x.include, x.exclude])]);
  if (!memo.has(key)) {
    const all = new Set(spec.sources.flatMap((x) => (x.entity ? [x.entity] : membersOf(hass, spec.kind, x))));
    // Lichtgruppen nicht doppelt zählen, wenn ihre Lampen selbst dabei sind.
    const group = (id) => spec.kind === "lights" && list(hass.states[id].attributes.entity_id).some((x) => x !== id && all.has(x));
    memo.set(key, [...all].filter((id) => hass.states[id] && isActive(spec.kind, hass.states[id]) && !group(id)).length);
  }
  return memo.get(key);
}

function ruleMatches(hass, rule, defaultEntity) {
  if (rule.area) {
    const { area, ...rest } = rule;
    return areaLights(hass, area).some((entity) => ruleMatches(hass, { ...rest, entity }));
  }
  const entity = rule.entity || defaultEntity;
  if (!entity) return false;
  const value = rawValue(hass, entity, rule.attribute);
  if (value === undefined || value === null) return false;
  const text = String(value);
  // "cleaning, returning" oder eine YAML-Liste
  const split = (v) => list(v).flatMap((x) => String(x).split(",")).map((x) => x.trim()).filter(Boolean);
  const is = split(rule.state);
  const not = split(rule.state_not);
  const has = (v) => v !== undefined && v !== null && v !== "";
  if (!is.length && !not.length && !has(rule.above) && !has(rule.below)) return false;
  if (is.length && !is.includes(text)) return false;
  if (!is.length && OFFLINE.includes(text)) return false;
  if (not.includes(text)) return false;
  const num = text.trim() === "" ? NaN : Number(text);
  if (has(rule.above) && !(num > Number(rule.above))) return false;
  if (has(rule.below) && !(num < Number(rule.below))) return false;
  return true;
}

/** Erste passende Regel gewinnt. */
const findRule = (hass, rules, entity) => list(rules).find((r) => r && ruleMatches(hass, r, entity)) || {};

/** Text aus { text } oder { entity, attribute, prefix, suffix }. */
function resolveText(hass, src, defaultEntity) {
  if (src === undefined || src === null || src === "") return "";
  if (typeof src !== "object") return String(src);
  if (src.text !== undefined && src.text !== "") return String(src.text);
  const entity = src.entity || (src.attribute ? defaultEntity : undefined);
  const st = entity && hass.states[entity];
  if (!st) return "";
  let out;
  if (src.attribute) {
    if (st.attributes[src.attribute] === undefined) return "";
    out = hass.formatEntityAttributeValue
      ? hass.formatEntityAttributeValue(st, src.attribute)
      : st.attributes[src.attribute];
  } else {
    out = hass.formatEntityState ? hass.formatEntityState(st) : st.state;
  }
  return `${src.prefix || ""}${out}${src.suffix || ""}`;
}

/** Alle in der Konfiguration genannten Entitäten einsammeln. */
/** Bereiche, die in Farbregeln vorkommen. */
const collectAreas = (config) =>
  [config, ...["rooms", "sub_buttons", "expand_buttons"].flatMap((k) => list(config[k]))]
    .flatMap((n) => list(n && n.color_rules))
    .filter((r) => r && r.area)
    .map((r) => r.area);

function collectEntities(node, out = new Set()) {
  if (Array.isArray(node)) node.forEach((n) => collectEntities(n, out));
  else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      if (k === "entity" && typeof v === "string") out.add(v);
      else if (k !== "popup" && !k.endsWith("_action")) collectEntities(v, out);
    }
  }
  return out;
}

const fire = (el, type, detail) =>
  el.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));

function defaultAction(entity) {
  if (!entity) return { action: "none" };
  const domain = entity.split(".")[0];
  const call = (service) => ({ action: "perform-action", perform_action: service, target: { entity_id: entity } });
  if (TOGGLE_DOMAINS.includes(domain)) return call(`${domain}.toggle`);
  if (domain === "button" || domain === "input_button") return call(`${domain}.press`);
  if (domain === "script" || domain === "scene") return call(`${domain}.turn_on`);
  return { action: "none" };
}

/** Antippen ohne eigene Aktion. Fenster, Türen und andere Melder zeigen, wann sie auf und zu waren. */
const tapDefault = (entity) => (String(entity || "").startsWith("binary_sensor.") ? { action: "more-info" } : defaultAction(entity));

/** Gerät, das für diese Aktion einen Code verlangt, sonst undefined. */
async function needsCode(hass, domain, service, data, target) {
  if (data.code || !["alarm_control_panel", "lock"].includes(domain)) return undefined;
  for (const id of list((target && target.entity_id) || data.entity_id)) {
    const st = hass.states[id];
    if (!st || !st.attributes.code_format) continue;
    if (domain === "alarm_control_panel" && service !== "alarm_disarm" && st.attributes.code_arm_required === false) continue;
    // In Home Assistant kann ein Standardcode hinterlegt sein, den setzt es selbst ein.
    const entry = await hass.callWS({ type: "config/entity_registry/get", entity_id: id }).catch(() => undefined);
    const options = (entry && entry.options && entry.options[domain]) || {};
    if (!options.default_code) return st;
  }
  return undefined;
}

const CODE_STYLE = `
  dialog { width: 300px; max-width: 92vw; padding: 18px; border: 0; border-radius: 24px; box-sizing: border-box; user-select: none;
    background: var(--card-background-color, #fff); color: var(--primary-text-color, #15181c); font-family: var(--ha-font-family-body, Roboto, sans-serif); }
  dialog::backdrop { background: rgba(0, 0, 0, .5); }
  h2 { margin: 0 0 12px; font-size: 18px; text-align: center; }
  input { width: 100%; box-sizing: border-box; height: 52px; margin-bottom: 12px; font-size: 24px; text-align: center; border-radius: 14px;
    border: 1px solid var(--divider-color, #ccc); background: none; color: inherit; }
  .pad { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
  button { height: 56px; border: 0; border-radius: 14px; font: inherit; font-size: 22px; cursor: pointer; color: inherit;
    background: var(--secondary-background-color, #e8e8e8); }
  .last { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 8px; }
  .last button { font-size: 16px; font-weight: 500; } .last .ok { background: #0063b1; color: #fff; }
`;

let codeOpen = false;

/** Fragt den Code ab. Er wird nur für diesen einen Aufruf benutzt und nirgends gespeichert. */
function askCode(el, st) {
  return new Promise((resolve) => {
    const make = (tag, text, onClick) => {
      const x = document.createElement(tag);
      x.textContent = text;
      if (onClick) {
        x.type = "button";
        x.addEventListener("click", onClick);
      }
      return x;
    };
    const dialog = document.createElement("dialog");
    const input = document.createElement("input");
    input.type = "password";
    input.autocomplete = "off";
    input.setAttribute("aria-label", "Code");
    const numeric = st.attributes.code_format === "number" || /^[\^(]*(\\d|\[0-9\])/.test(st.attributes.code_format);
    // Beim Zahlenfeld soll die Bildschirmtastatur nicht zusätzlich aufgehen.
    if (numeric) input.inputMode = "none";
    let code;
    const done = () => {
      code = input.value;
      dialog.close();
    };
    const pad = make("div", "");
    pad.className = "pad";
    if (numeric) {
      const type = (d) => () => (input.value += d);
      pad.append(...["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => make("button", d, type(d))), make("span", ""), make("button", "0", type("0")));
      const del = make("button", "⌫", () => (input.value = input.value.slice(0, -1)));
      del.setAttribute("aria-label", "Letzte Ziffer löschen");
      pad.append(del);
    }
    const ok = make("button", "Bestätigen", done);
    ok.className = "ok";
    const last = make("div", "");
    last.className = "last";
    last.append(make("button", "Abbrechen", () => dialog.close()), ok);
    dialog.append(make("style", CODE_STYLE), make("h2", `Code für ${st.attributes.friendly_name || st.entity_id}`), input, pad, last);
    // Tasten und Tipper gehören nur dem Codefeld, nicht der Karte oder dem Pop-up dahinter.
    ["click", "pointerdown", "keydown", "keyup"].forEach((t) => dialog.addEventListener(t, (e) => e.stopPropagation()));
    dialog.addEventListener("click", (e) => e.target === dialog && dialog.close());
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      // Sonst drückt dieselbe Taste gleich noch den Button, der den Fokus zurückbekommt.
      e.preventDefault();
      done();
    });
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(code);
    });
    // Eigener Schattenbereich, damit Stile weder hinein noch heraus wirken.
    const host = document.createElement("div");
    host.attachShadow({ mode: "open" }).append(dialog);
    dialog.addEventListener("close", () => host.remove());
    (el.shadowRoot || document.body).append(host);
    dialog.showModal();
    input.focus();
  });
}

async function runAction(el, hass, action, entity) {
  switch (action.action) {
    case "none":
      return;
    case "toggle": {
      const target = action.entity || entity;
      if (!target) throw new Error("toggle ohne Entität");
      const def = defaultAction(target);
      if (def.action !== "none") return runAction(el, hass, def, target);
      return hass.callService("homeassistant", "toggle", { entity_id: target });
    }
    case "perform-action":
    case "call-service": {
      const [domain, service] = String(action.perform_action || action.service || "").split(".");
      if (!domain || !service) throw new Error("perform_action fehlt");
      const data = action.data || action.service_data || {};
      const locked = await needsCode(hass, domain, service, data, action.target);
      if (!locked) return hass.callService(domain, service, data, action.target);
      // Schnelles Doppeltippen soll kein zweites Zahlenfeld öffnen.
      if (codeOpen) return undefined;
      codeOpen = true;
      const code = await askCode(el, locked).finally(() => (codeOpen = false));
      return code ? hass.callService(domain, service, { ...data, code }, action.target) : undefined;
    }
    case "step": {
      // Heizung um einen Schritt wärmer oder kälter stellen
      const id = action.entity || entity;
      const a = (hass.states[id] || { attributes: {} }).attributes;
      if (typeof a.temperature !== "number") throw new Error("Keine Zieltemperatur eingestellt");
      const temperature = Math.min(a.max_temp ?? 35, Math.max(a.min_temp ?? 5, a.temperature + Number(action.step)));
      return hass.callService("climate", "set_temperature", { temperature }, { entity_id: id });
    }
    case "navigate":
      history[action.navigation_replace ? "replaceState" : "pushState"](null, "", action.navigation_path);
      window.dispatchEvent(
        new CustomEvent("location-changed", { detail: { replace: !!action.navigation_replace } })
      );
      return;
    case "url":
      window.open(action.url_path, "_blank", "noopener");
      return;
    case "more-info":
      if (action.entity || entity) fire(el, "hass-more-info", { entityId: action.entity || entity });
      return;
    default:
      throw new Error(`Unbekannte Aktion: ${action.action}`);
  }
}

/** Tippen, langes Drücken und Tastatur. */
function bindPress(el, onTap, onHold) {
  let timer;
  let held = false;
  let start;
  const clear = () => clearTimeout(timer);
  el.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    held = false;
    start = [e.clientX, e.clientY];
    clear();
    timer = setTimeout(() => {
      held = true;
      onHold();
    }, HOLD_MS);
  });
  el.addEventListener("pointermove", (e) => {
    if (start && Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 10) clear();
  });
  ["pointerup", "pointercancel", "pointerleave"].forEach((t) => el.addEventListener(t, clear));
  el.addEventListener("contextmenu", (e) => e.preventDefault());
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    if (held) {
      held = false;
      return;
    }
    onTap();
  });
}

const h = (tag, cls, ...children) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (tag === "button") el.type = "button";
  el.append(...children.filter(Boolean));
  return el;
};
const setText = (el, text) => {
  if (el.textContent !== text) el.textContent = text;
  el.hidden = !text;
};
const setIcon = (el, icon) => {
  if (el.icon !== icon) el.icon = icon;
  el.hidden = !icon;
};

const STYLE = `
  :host { display: block; }
  [hidden] { display: none !important; }
  * { box-sizing: border-box; }
  button { font: inherit; color: inherit; border: 0; margin: 0; background: none; cursor: pointer; }
  .press { -webkit-tap-highlight-color: transparent; touch-action: manipulation; user-select: none; -webkit-user-select: none; }
  .press:focus-visible { outline: 3px solid currentColor; outline-offset: 2px; }
  .card { border-radius: var(--tafel-radius, calc(18px * var(--s, 1))); padding: calc(14px * var(--s, 1)) calc(16px * var(--s, 1)); font-family: var(--ha-font-family-body, Roboto, sans-serif);
    transition: background-color .35s, color .35s; }
  .top { display: flex; align-items: center; gap: calc(10px * var(--s, 1)); min-height: calc(46px * var(--s, 1)); }
  .main { flex: 1; min-width: 0; display: flex; align-items: center; gap: 14px; text-align: left; padding: 0; border-radius: 10px; }
  .main.idle { cursor: default; }
  .main > ha-icon, .main > ha-state-icon { --mdc-icon-size: calc(30px * var(--s, 1)); flex: none; }
  .text { flex: 1; min-width: 0; }
  .name, .sub { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .name { font-size: calc(18px * var(--s, 1)); font-weight: 700; line-height: 1.25; }
  .sub { font-size: calc(15px * var(--s, 1)); line-height: 1.35; }
  .badge { font-size: calc(14px * var(--s, 1)); font-weight: 500; padding: calc(5px * var(--s, 1)) calc(9px * var(--s, 1)); border-radius: calc(8px * var(--s, 1)); white-space: nowrap; }
  .value { font-size: calc(30px * var(--s, 1)); font-weight: 700; white-space: nowrap; line-height: 1; }
  .subs { display: flex; gap: 10px; flex: none; }
  .row { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 10px; margin-top: 12px; }
  .btn { display: flex; align-items: center; justify-content: center; gap: calc(8px * var(--b, 1)); height: calc(44px * var(--b, 1)); min-width: calc(44px * var(--b, 1)); padding: 0 calc(10px * var(--b, 1));
    border-radius: calc(13px * var(--b, 1)); font-size: calc(15px * var(--b, 1)); font-weight: 500; white-space: nowrap; overflow: hidden;
    background: color-mix(in srgb, currentColor 18%, transparent); transition: background-color .35s, color .35s, transform .1s; }
  .btn span { overflow: hidden; text-overflow: ellipsis; }
  .btn ha-icon { --mdc-icon-size: calc(22px * var(--b, 1)); flex: none; }
  .btn:active { transform: scale(.95); }
  .chev { padding: 8px 0 8px 4px; }
  .chev ha-icon { display: block; transition: transform .2s; }
  .chev.open ha-icon { transform: rotate(180deg); }
  .off { opacity: .7; }
  .light { box-shadow: inset 0 0 0 1px rgba(0, 0, 0, .12); }
  .btn.add { background: none; border: 2px dashed currentColor; }
  .btn.selected { outline: 3px solid currentColor; outline-offset: 2px; }
  .btn.drag { opacity: .5; }
  .top.wrap { flex-wrap: wrap; } .top.wrap .main { flex: 1 1 170px; } .top.wrap .subs { flex: 0 1 auto; flex-wrap: wrap; }
  :host([compact]) .card { padding: calc(12px * var(--s, 1)) calc(6px * var(--s, 1)); }
  :host([compact]) .top, :host([compact]) .main { flex-direction: column; gap: 6px; text-align: center; width: 100%; }
  :host([compact]) .text { width: 100%; } :host([compact]) .name { font-size: calc(14px * var(--s, 1)); } :host([compact]) .sub { font-size: calc(13px * var(--s, 1)); }
  :host([compact]) .value { font-size: calc(20px * var(--s, 1)); }
  .slider { position: relative; flex: 0 1 44%; min-width: calc(80px * var(--s, 1)); height: calc(44px * var(--s, 1)); border-radius: calc(22px * var(--s, 1)); overflow: hidden; cursor: pointer;
    touch-action: pan-y; background: color-mix(in srgb, var(--fill, currentColor) 28%, transparent); }
  .slider:focus-visible { outline: 3px solid currentColor; outline-offset: 2px; }
  .slider i { position: absolute; inset: 0 auto 0 0; min-width: 0; border-radius: 22px; background: var(--fill, currentColor); transition: width .2s; }
  .slider.move i { transition: none; }
  .slider i::after { content: ""; position: absolute; right: 9px; top: 25%; bottom: 25%; width: 4px; border-radius: 2px; background: #fff; box-shadow: 0 0 2px rgba(0, 0, 0, .5); }
  .slider.zero i::after { display: none; }
  .line { flex: 1; min-width: 12px; height: 4px; border-radius: 2px; background: color-mix(in srgb, currentColor 30%, transparent); }
  :host([layout="separator"]) .card { background: none !important; border: 0 !important; box-shadow: none; padding: 4px 6px; color: var(--primary-text-color, #15181c) !important; }
  :host([layout="separator"]) .main { flex: 0 1 auto; } :host([layout="separator"]) .subs { flex: 0 1 auto; flex-wrap: wrap; justify-content: flex-end; }
  :host([layout="gauge"]) .card { padding: 12px 8px; }
  :host([layout="gauge"]) .main { flex-direction: column; gap: 2px; text-align: center; }
  :host([layout="gauge"]) .main > ha-icon, :host([layout="gauge"]) .main > ha-state-icon { display: none !important; }
  :host([layout="gauge"]) .text { width: 100%; } :host([layout="gauge"]) .name { font-size: calc(15px * var(--s, 1)); font-weight: 500; }
  .arc { position: relative; width: 100%; max-width: 130px; } .arc svg { display: block; width: 100%; }
  .arc b { position: absolute; left: 0; right: 0; bottom: 0; font-size: calc(17px * var(--s, 1)); font-weight: 500; white-space: nowrap; }
  .arc path { fill: none; stroke-width: 11; } .arc path:first-child { stroke: color-mix(in srgb, currentColor 18%, transparent); }
  .arc path + path { stroke: var(--bg); transition: stroke-dasharray .4s; }
  :host([glass]) .card { background: color-mix(in srgb, var(--card-background-color, #fff) 45%, transparent);
    border: 1px solid color-mix(in srgb, var(--primary-text-color, #15181c) 22%, transparent); box-shadow: none; padding: calc(9px * var(--s, 1)) 14px; border-radius: 24px; }
  :host([glass]) .main > ha-icon, :host([glass]) .main > ha-state-icon { --mdc-icon-size: calc(26px * var(--s, 1)); width: calc(46px * var(--s, 1)); height: calc(46px * var(--s, 1)); border-radius: 50%;
    display: grid; place-items: center; background: var(--chip, color-mix(in srgb, currentColor 14%, transparent)); color: var(--chip-text, inherit); transition: background-color .35s; }
  :host([glass]) .name { font-size: calc(17px * var(--s, 1)); font-weight: 500; }
  :host([glass]) .value { font-size: calc(20px * var(--s, 1)); font-weight: 500; }
  :host([glass]) .btn { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--primary-text-color, #15181c) 16%, transparent); }
  :host([glass][layout="separator"]) .main > ha-icon, :host([glass][layout="separator"]) .main > ha-state-icon { width: auto; height: auto; background: none; color: inherit; }
  :host([glass][compact]) .card { padding: calc(9px * var(--s, 1)) 6px; } :host([glass][compact]) .name { font-size: calc(15px * var(--s, 1)); line-height: 1.2; }
  :host([compact]) .arc { max-width: 104px; } :host([compact]) .arc b { font-size: calc(15px * var(--s, 1)); }
  :host([compact]) .slider { flex: none; width: 100%; }
  :host([fill]), :host([fill]) .card { height: 100%; }
  :host([fill]) .card { display: grid; align-content: center; grid-template-columns: minmax(0, 1fr); }
  :host([compact]) .name { white-space: normal; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow-wrap: anywhere; hyphens: auto; }
  :host([half]) .top { flex-wrap: wrap; } :host([half]) .main { flex: 1 1 100%; } :host([half]) .slider { flex: 1 1 100%; } :host([half]) .sub { white-space: normal; }
  .btn.counted { position: relative; overflow: visible; }
  .btn .counts { position: absolute; top: -6px; right: -5px; display: flex; gap: 3px; overflow: visible; }
  .counts b { min-width: 22px; height: 22px; padding: 0 5px; border-radius: 11px; display: grid; place-items: center; font-size: 13px; font-weight: 700; line-height: 1;
    box-shadow: 0 0 0 2px var(--card-background-color, #fff); }
  .card.grouped { container-type: inline-size; } :host([fill]) .card.grouped { width: 100%; }
  .grouped .chev { flex: none; width: 44px; height: 44px; padding: 0; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, currentColor 13%, transparent); }
  .grouped .slider { flex-basis: 36%; }
  .members { --chip: initial; --chip-text: initial; display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; margin-top: 10px; padding: 8px 10px; border-radius: 18px; background: var(--card-background-color, #fff); color: var(--primary-text-color, #15181c); }
  :host([glass]) .members { margin: 8px 0 2px 12px; padding: 0 0 0 12px; border-radius: 0; background: none; border-left: 3px solid color-mix(in srgb, currentColor 18%, transparent); }
  :host([plain]) .card { background: none !important; border: 0; border-radius: 0; padding: 0; color: inherit !important; } :host([plain]) .top { min-height: 44px; } :host([plain]) .main { min-height: 44px; }
  :host([plain]) .top { gap: 8px; } :host([plain]) .main { gap: 9px; } :host([plain]) .slider { min-width: var(--narrow, 80px); flex-basis: var(--share, 46%); height: max(36px, calc(44px * var(--s, 1))); } :host([plain]) .name { font-size: max(15px, calc(17px * var(--s, 1))); }
  @container (max-width: 345px) { .grouped > .top { gap: 8px; } .grouped > .top .main { gap: 10px; } .grouped > .top .slider { flex-basis: 27%; } .grouped .chev { width: 40px; } }
  @container (max-width: 290px) { :host([glass]) .grouped .members { margin-left: 0; padding-left: 0; border: 0; } .grouped .members { --narrow: 56px; --share: 30%; } .grouped > .top { flex-wrap: wrap; } .grouped > .top .main { flex: 1 1 calc(100% - 60px); } .grouped > .top .chev { order: 1; } .grouped > .top .slider { order: 2; flex: 1 1 100%; } }
  :host([half]) .grouped > .top .main { flex: 1 1 calc(100% - 60px); } :host([half]) .grouped > .top .chev { order: 1; } :host([half]) .grouped > .top .slider { order: 2; flex: 1 1 100%; }
  :host([narrow]) .top { flex-wrap: wrap; } :host([narrow]) .main { flex: 1 1 150px; gap: 10px; } :host([narrow]) .top > .slider { flex: 1 1 130px; }
  :host([narrow][glass]) .main > ha-icon, :host([narrow][glass]) .main > ha-state-icon { width: calc(40px * var(--s, 1)); height: calc(40px * var(--s, 1)); }
  :host([narrow][layout="separator"]) .main { flex: 0 1 auto; }
  .cover { position: relative; width: 100%; aspect-ratio: 16 / 9; max-height: 230px; margin-bottom: 10px; border-radius: 16px; overflow: hidden; display: grid; place-items: center; background: color-mix(in srgb, currentColor 10%, transparent); --mdc-icon-size: 56px; }
  .cover img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .keys { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 10px; } .keys button { flex: none; width: 46px; height: 46px; padding: 0; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, currentColor 14%, transparent); }
  .keys .play { width: 52px; height: 52px; background: ${BLUE}; color: #fff; } .keys .slider { flex: 1 1 100px; min-width: 50px; } .keys .slider:first-child { margin: 0; }
  :host([layout="media"]) .main { flex: 1 1 100%; } :host([layout="media"]) .name, :host([layout="media"]) .sub { white-space: normal; overflow-wrap: anywhere; }
  :host([compact]) .grouped .chev, :host([compact]) .members { display: none; }
  .blink { animation: blink 1s ease-in-out infinite; }
  .ok { animation: ok .5s ease-out; }
  @keyframes blink { 50% { filter: brightness(1.45); box-shadow: 0 0 0 4px color-mix(in srgb, var(--bg, ${RED}) 40%, transparent); } }
  @keyframes ok { 0% { box-shadow: 0 0 0 0 #ffffffcc; } 100% { box-shadow: 0 0 0 10px #ffffff00; } }
  @media (prefers-reduced-motion: reduce) { .blink, .ok { animation: none; } .blink { outline: 3px solid ${YELLOW}; } }
`;

/* ---------- Fenster (Pop-up) ---------- */

const POPUP_STYLE = `
  :host { position: fixed; inset: 0; z-index: 7; display: flex; align-items: center; justify-content: center; padding: 16px;
    font-family: var(--ha-font-family-body, Roboto, sans-serif); }
  * { box-sizing: border-box; }
  .back { position: absolute; inset: 0; background: rgba(0, 0, 0, .45); }
  .win { position: relative; width: 100%; max-height: 100%; display: flex; flex-direction: column; outline: none;
    border-radius: var(--tafel-radius, 18px); background: var(--primary-background-color, #fafafa); color: var(--primary-text-color, #15181c);
    box-shadow: 0 12px 48px rgba(0, 0, 0, .4); }
  .head { display: flex; align-items: center; gap: 14px; padding: 12px 12px 12px 18px; flex: none; transition: background-color .35s, color .35s;
    border-radius: var(--tafel-radius, 18px) var(--tafel-radius, 18px) 0 0; }
  .head ha-icon { --mdc-icon-size: 30px; flex: none; }
  .names { flex: 1; min-width: 0; } .state { display: block; font-size: 15px; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .title { margin: 0; font-size: 20px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .close { font: inherit; color: inherit; border: 0; cursor: pointer; width: 44px; height: 44px; border-radius: 13px; padding: 0;
    background: color-mix(in srgb, currentColor 18%, transparent); }
  .close ha-icon { --mdc-icon-size: 24px; display: block; }
  .close:focus-visible { outline: 3px solid currentColor; outline-offset: -3px; }
  .arrow { position: absolute; width: 20px; height: 20px; transform: rotate(45deg); border-radius: 3px; background: inherit; display: none; }
  :host(.anchored) .back { background: rgba(0, 0, 0, .2); }
  :host(.anchored) .win { position: fixed; }
  :host(.anchored) .arrow { display: block; }
  .body { position: relative; border-radius: 0 0 var(--tafel-radius, 18px) var(--tafel-radius, 18px); min-height: 0; padding: 16px; overflow-y: auto; overscroll-behavior: contain; display: grid; gap: 10px;
    grid-template-columns: repeat(12, minmax(0, 1fr)); align-items: start; }
  .body > * { min-width: 0; } .body.naming > :not(tafel-namen) { display: none; }
  .body.cols { grid-template-columns: repeat(var(--cols), minmax(0, 1fr)); gap: 20px; }
  .col { display: grid; gap: 10px; grid-template-columns: repeat(12, minmax(0, 1fr)); align-content: start; } .col > * { min-width: 0; }
  .col > tafel-kalender, .col > tafel-standort { grid-column: 1 / -1 !important; }
  .extra { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; flex: 0 1 auto; }
  .extra:empty { display: none; }
  .extra .btn { height: 38px; padding: 0 9px; gap: 4px; font-size: 14px; } .extra .btn ha-icon { --mdc-icon-size: 18px; width: 18px; height: 18px; display: block; }
  :host(.big) .win { height: 75vh; } :host(.big) .body { flex: 1; align-content: start; }
  .body > tafel-kalender, .body > tafel-termin { grid-column: 1 / -1 !important; }
  .body > tafel-standort { grid-column: 1 / -1 !important; }
  @media (max-width: 500px) { .head { flex-wrap: wrap; } .extra { order: 1; flex: 1 1 100%; justify-content: flex-start; } }
  :host([glass]) .back { background: rgba(0, 0, 0, .25); }
  :host([glass]) .win { border-radius: 30px; background: color-mix(in srgb, var(--card-background-color, #fff) 58%, transparent);
    backdrop-filter: blur(22px) saturate(1.3); -webkit-backdrop-filter: blur(22px) saturate(1.3);
    border: 1px solid color-mix(in srgb, var(--primary-text-color, #15181c) 25%, transparent); }
  :host([glass]) .arrow { display: none; }
  :host([glass]) .head { margin: 14px 82px 0 14px; padding: 7px 12px 7px 8px; min-height: 62px; border-radius: 26px;
    border: 1px solid color-mix(in srgb, var(--primary-text-color, #15181c) 25%, transparent); }
  :host([glass]) .head > ha-icon { width: 46px; height: 46px; border-radius: 16px; display: grid; place-items: center; --mdc-icon-size: 28px;
    background: color-mix(in srgb, currentColor 14%, transparent); }
  :host([glass]) .close { position: absolute; top: 15px; right: 14px; width: 60px; height: 60px; border-radius: 50%; display: grid; place-items: center;
    color: var(--primary-text-color, #15181c); }
  .empty { grid-column: 1 / -1; text-align: center; padding: 24px 8px; color: var(--secondary-text-color, #555); }
`;

const AREA_DOMAINS = ["light", "switch", "input_boolean", "cover", "climate", "fan", "media_player", "vacuum", "lock", "humidifier", "scene"];
const AREA_CLASSES = {
  sensor: ["temperature", "humidity", "carbon_dioxide", "power"],
  binary_sensor: ["window", "door", "opening", "garage_door", "motion", "occupancy", "presence", "smoke", "moisture"],
};

/** Kachel-Karten für alle wichtigen Geräte eines Bereichs. */
function areaCards(hass, area) {
  const order = [...AREA_DOMAINS, "binary_sensor", "sensor"];
  return Object.values(hass.entities || {})
    .filter((e) => {
      const st = hass.states[e.entity_id];
      if (!st || e.hidden || e.entity_category) return false;
      const device = e.device_id && hass.devices && hass.devices[e.device_id];
      if ((e.area_id || (device && device.area_id)) !== area) return false;
      const domain = e.entity_id.split(".")[0];
      return AREA_DOMAINS.includes(domain) || (AREA_CLASSES[domain] || []).includes(st.attributes.device_class);
    })
    .map((e) => e.entity_id)
    .sort((a, b) => order.indexOf(a.split(".")[0]) - order.indexOf(b.split(".")[0]) || a.localeCompare(b))
    .map((entity) => ({ type: "tile", entity, grid_options: { columns: 6 } }));
}

/** Breite einer Karte im Pop-up in Zwölfteln. */
const columnsOf = (cfg) => {
  const cols = Number(cfg.grid_options && cfg.grid_options.columns);
  return cols ? Math.min(12, Math.max(1, cols)) : 12;
};

/* Pop-ups mit mehreren Spalten. Die Spalte steht in view_layout, das lassen auch fremde Karten zu. */
const COLUMN_NAMES = { 2: ["Links", "Rechts"], 3: ["Links", "Mitte", "Rechts"] };
const popupColumns = (p) => Math.min(3, Math.max(1, Math.round(Number(p && p.columns)) || 1));
const ownColumn = (cfg) => Number(cfg && cfg.view_layout && cfg.view_layout.column) || 0;
const columnOf = (cfg, n) => Math.min(n, Math.max(1, ownColumn(cfg)));
const withColumn = (card, column) => ({ ...card, view_layout: { ...(card.view_layout || {}), column } });
const isHeader = (c) => !!c && ((c.type === "custom:tafel-card" && c.layout === "separator") || c.type === "heading");

/** Abschnitte: eine Überschrift mit allem, was darunter gehört. Liefert Listen von Positionen. */
function sectionsOf(cards, indexes = cards.map((_, i) => i)) {
  const out = [];
  let open;
  indexes.forEach((i) => {
    if (isHeader(cards[i])) out.push((open = [i]));
    else if (open) open.push(i);
    else out.push([i]);
  });
  return out;
}

/** Karten sinnvoll verteilen: links Licht und Heizung, dann Rollos und Fenster, rechts Medien und der Rest. */
function spreadColumns(cards, n) {
  const groups = sectionsOf(cards);
  const wish = (group) => {
    const parts = group.map((i) => cards[i]);
    const main = parts.filter((c) => !isHeader(c));
    const kinds = (main.length ? main : parts).flatMap((c) => (c.type === LIGHTS || c.type === HEATING ? ["light"] : c.type === WINDOWS ? ["binary_sensor"] : [...collectEntities(c)].map(domainOf)));
    const left = kinds.some((k) => k === "light" || k === "climate");
    if (n === 2) return left ? 1 : 2;
    return left ? 1 : kinds.some((k) => k === "cover" || k === "binary_sensor") ? 2 : 3;
  };
  let to = groups.map(wish);
  if (new Set(to).size < Math.min(n, groups.length)) {
    // Sonst bliebe eine Spalte leer: der Reihe nach gleichmäßig füllen.
    const size = groups.map((g) => g.reduce((sum, i) => sum + columnsOf(cards[i]) / 12, 0));
    const share = size.reduce((a, b) => a + b, 0) / n;
    let column = 1;
    let sum = 0;
    to = groups.map((_, i) => {
      const rest = groups.length - i;
      if (sum > 0 && column < n && (sum + size[i] / 2 > share * column || rest <= n - column)) column++;
      sum += size[i];
      return column;
    });
  }
  const out = [...cards];
  groups.forEach((g, i) => g.forEach((k) => (out[k] = withColumn(cards[k], to[i]))));
  return out;
}

/** Erzeugt Karten für owner._cards und tauscht sie aus, wenn sie (z. B. aus HACS nachgeladen) darum bitten. */
function cardMaker(helpers, owner, prepare) {
  const create = (cfg) => {
    const card = helpers.createCardElement(cfg);
    prepare(card, cfg);
    card.hass = owner._hass;
    card.addEventListener(
      "ll-rebuild",
      (ev) => {
        ev.stopPropagation();
        const i = owner._cards.indexOf(card);
        if (i < 0) return;
        owner._cards[i] = create(cfg);
        card.replaceWith(owner._cards[i]);
      },
      { once: true }
    );
    return card;
  };
  return create;
}

let popupCount = 0;

class TafelPopup extends HTMLElement {
  /** opts: { config, position, source, title, icon, color } – color ist eine Funktion, damit der Kopf mitfärbt. */
  static open(host, opts) {
    const el = document.createElement("tafel-popup");
    // Ein Button in einem Fenster öffnet darüber, sonst ersetzt das neue Fenster das alte.
    const before = TafelPopup.current;
    if (before && closestDeep(host, "tafel-popup") === before) el._parent = before;
    else if (before) before.close(false);
    el._host = host;
    el._opts = opts;
    el._cards = [];
    el._build();
    // Dort hängt Home Assistant auch seine eigenen Dialoge ein.
    const root = document.querySelector("home-assistant");
    ((root && root.shadowRoot) || document.body).appendChild(el);
    TafelPopup.current = el;
    el._opened();
    return el;
  }

  _build() {
    const { config, title, icon } = this._opts;
    const ico = document.createElement("ha-icon");
    setIcon(ico, config.icon || icon);
    const x = document.createElement("ha-icon");
    x.icon = "mdi:close";
    const close = h("button", "close", x);
    close.setAttribute("aria-label", "Schließen");
    close.addEventListener("click", () => this.close());
    const heading = h("h2", "title");
    heading.textContent = config.title || title || "";
    // Kleine Felder in der Kopfzeile, z. B. Temperatur und Luftfeuchte
    this._buttons = list(config.sub_buttons).filter(Boolean).map((cfg) => new TafelButton(this, cfg, { opacity: 100 }));
    this._state = h("span", "state");
    this._head = h("div", "head", ico, h("div", "names", heading, this._state), h("div", "extra", ...this._buttons.map((b) => b.el)), close);
    this.toggleAttribute("glass", config.style === "glass");
    this._body = h("div", "body");
    this._arrow = h("div", "arrow");
    this._win = h("div", "win", this._arrow, this._head, this._body);
    this._win.tabIndex = -1;
    this._win.setAttribute("role", "dialog");
    this._win.setAttribute("aria-modal", "true");
    this._win.setAttribute("aria-label", heading.textContent || "Fenster");
    this._back = h("div", "back");
    this._back.addEventListener("click", (e) => this._outside(e));
    const style = document.createElement("style");
    style.textContent = STYLE.replace(":host { display: block; }", "") + POPUP_STYLE;
    this.attachShadow({ mode: "open" }).append(style, this._back, this._win);
    this._loadCards();
    this.update();
  }

  get _hass() {
    return this._host._hass;
  }

  async _loadCards() {
    const hass = this._host._hass;
    const { config } = this._opts;
    this._cols = popupColumns(config);
    const auto = config.area ? areaCards(hass, config.area) : [];
    const configs = [...(this._cols > 1 ? spreadColumns(auto, this._cols) : auto), ...list(config.cards).filter(Boolean)];
    if (!configs.length) {
      const empty = h("div", "empty");
      empty.textContent = config.area ? "In diesem Bereich wurden keine Geräte gefunden." : "Noch keine Karten in diesem Fenster.";
      this._body.append(empty);
      return;
    }
    const helpers = await window.loadCardHelpers();
    if (this._closed) return;
    const create = cardMaker(helpers, this, (card, cfg) => {
      card.style.gridColumn = `span ${columnsOf(cfg)}`;
      card.toggleAttribute("compact", columnsOf(cfg) <= 3);
    });
    this._cards = configs.map(create);
    if (this._cols > 1) {
      this._order = configs.map((cfg) => columnOf(cfg, this._cols));
      this._arrange();
    } else this._body.append(...this._cards);
  }

  /** Karten auf die Spalten verteilen: am Handy eine, auf dem hochkanten Tablet höchstens zwei. */
  _arrange() {
    if (!this._order) return;
    const vw = document.documentElement.clientWidth;
    const n = vw < 600 ? 1 : vw < 1000 ? Math.min(2, this._cols) : this._cols;
    if (n !== this._shown) {
      this._shown = n;
      const columns = Array.from({ length: n }, () => h("div", "col"));
      for (let c = 1; c <= this._cols; c++) this._cards.forEach((card, i) => this._order[i] === c && columns[Math.min(c, n) - 1].append(card));
      this._body.classList.add("cols");
      this._body.style.setProperty("--cols", n);
      this._body.replaceChildren(...columns);
    }
    const width = n > 1 ? this._body.clientWidth / n : 0;
    this._cards.forEach((card) => card.toggleAttribute("narrow", width > 0 && width < 375));
  }

  /** Fenster in die Mitte oder an den Button setzen. */
  _place() {
    const { config, source } = this._opts;
    const wanted = config.position || this._opts.position || "center";
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const s = this._win.style;
    const gap = 14;
    const rect = source.getBoundingClientRect();
    const above = rect.top > vh - rect.bottom;
    const space = (above ? rect.top : vh - rect.bottom) - gap - 8;
    // Auf dem Handy oder bei zu wenig Platz immer in die Mitte.
    const cols = popupColumns(config);
    const anchored = cols === 1 && wanted === "button" && vw >= 600 && space >= 240 && rect.width > 0;
    this.classList.toggle("anchored", anchored);
    // Drei Viertel des Bildschirms, auf dem Handy die volle Breite.
    const big = (!!config.big || cols === 3) && vw >= 600;
    this.classList.toggle("big", big);
    // Zwei Spalten brauchen weniger, auf dem hochkanten Tablet aber fast die ganze Breite.
    const share = cols > 1 && vw < 1000 ? 0.92 : cols === 2 ? 0.58 : 0.75;
    const width = big || (cols > 1 && vw >= 600) ? Math.round(vw * share) : Math.min(Number(config.width) || (anchored && config.style !== "glass" ? 460 : 560), vw - 16);
    if (!anchored) {
      s.width = s.left = s.top = s.bottom = s.maxHeight = "";
      s.maxWidth = `${width}px`;
      this._arrange();
      return;
    }
    const mid = rect.left + rect.width / 2;
    const left = Math.min(Math.max(8, rect.left), vw - width - 8);
    s.maxWidth = "none";
    s.width = `${width}px`;
    s.left = `${left}px`;
    s.maxHeight = `${space}px`;
    s.bottom = above ? `${vh - rect.top + gap}px` : "auto";
    s.top = above ? "auto" : `${rect.bottom + gap}px`;
    const a = this._arrow.style;
    a.left = `${Math.min(Math.max(18, mid - left - 10), width - 38)}px`;
    a.top = above ? "auto" : "-8px";
    a.bottom = above ? "-8px" : "auto";
    a.backgroundColor = above ? "" : this._head.style.backgroundColor;
  }

  /** Tipp neben das Fenster: schließen, oder direkt zum angetippten Raum wechseln. */
  _outside(e) {
    this.style.display = "none";
    let el = document.elementFromPoint(e.clientX, e.clientY);
    while (el && el.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(e.clientX, e.clientY);
      if (!inner || inner === el) break;
      el = inner;
    }
    this.style.display = "";
    const button = el && closestDeep(el, ".bar .btn");
    if (button && button !== this._opts.source) button.click();
    this.close();
  }

  update() {
    const color = this._opts.config.color || this._opts.color() || BLUE;
    this._color = color;
    const plain = this._opts.config.style === "glass" && !this._opts.config.color;
    this._head.style.backgroundColor = plain ? "color-mix(in srgb, var(--card-background-color, #fff) 45%, transparent)" : cssColor(color);
    this._head.style.color = plain ? "inherit" : textOn(color, this);
    setText(this._state, this._opts.sub ? this._opts.sub() : "");
    this._buttons.forEach((b) => b.update());
    if (this._popup && !this._popup._closed) this._popup.update();
    if (this.isConnected) this._place();
    this._cards.forEach((c) => (c.hass = this._host._hass));
  }

  _opened() {
    this._id = `tafel-${++popupCount}`;
    // Eigener Verlaufseintrag, damit die Zurück-Taste das Fenster schließt.
    const replace = !this._parent && history.state && history.state.tafelPopup;
    history[replace ? "replaceState" : "pushState"]({ tafelPopup: this._id }, "");
    this._onPop = () => {
      if (!history.state || history.state.tafelPopup !== this._id) this.close(false);
    };
    this._onNav = () => this.close(false);
    this._onKey = (e) => {
      // Liegt ein Dialog von Home Assistant darüber, gehört die Taste ihm.
      if (!history.state || history.state.tafelPopup !== this._id) return;
      if (e.key === "Escape") this.close();
    };
    window.addEventListener("popstate", this._onPop);
    window.addEventListener("location-changed", this._onNav);
    window.addEventListener("keydown", this._onKey);
    this._onMove = () => this._place();
    window.addEventListener("resize", this._onMove);
    window.addEventListener("scroll", this._onMove, { passive: true });
    this._place();
    this._win.focus({ preventScroll: true });
    this._animate(false);
  }

  /** Das Fenster wächst aus dem Button heraus und schrumpft beim Schließen dorthin zurück. */
  _animate(reverse) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return Promise.resolve();
    const from = this._opts.source.getBoundingClientRect();
    const to = this._win.getBoundingClientRect();
    if (!from.width || !to.width) return Promise.resolve();
    const dx = from.left + from.width / 2 - (to.left + to.width / 2);
    const dy = from.top + from.height / 2 - (to.top + to.height / 2);
    const small = `translate(${dx}px, ${dy}px) scale(${from.width / to.width}, ${from.height / to.height})`;
    const opt = { duration: reverse ? 180 : 280, easing: "cubic-bezier(.2, .8, .2, 1)", direction: reverse ? "reverse" : "normal", fill: "both" };
    this._back.animate([{ opacity: 0 }, { opacity: 1 }], opt);
    const anim = this._win.animate([{ transform: small, opacity: 0.2 }, { transform: "none", opacity: 1 }], opt);
    return anim.finished.then(() => {
      if (!reverse) anim.cancel();
    }, () => {});
  }

  async close(goBack = true) {
    if (this._closed) return;
    this._closed = true;
    if (TafelPopup.current === this) TafelPopup.current = this._parent && !this._parent._closed ? this._parent : undefined;
    window.removeEventListener("resize", this._onMove);
    window.removeEventListener("scroll", this._onMove);
    window.removeEventListener("popstate", this._onPop);
    window.removeEventListener("location-changed", this._onNav);
    window.removeEventListener("keydown", this._onKey);
    if (goBack && history.state && history.state.tafelPopup === this._id) history.back();
    this.style.pointerEvents = "none";
    await this._animate(true);
    this.remove();
    if (TafelPopup.current === (this._parent && !this._parent._closed ? this._parent : undefined) && this._opts.source.isConnected) this._opts.source.focus({ preventScroll: true });
  }
}

/** „small“, „medium“, „large“ oder Prozent. */
/** Zeigt die Lichterliste, seit wann ein Licht an oder aus ist? Ohne Angabe nur, wenn die Zeilen groß genug sind. */
const showsSince = (c) => (typeof c.last_changed === "boolean" ? c.last_changed : sizeOf(c.size) >= 0.9);
const sizeOf = (v) => ({ small: 0.78, medium: 1, large: 1.3 })[v] || Math.min(2, Math.max(0.5, (Number(v) || 100) / 100));

/* ---------- Button (Sub-Button und Raum) ---------- */

function plusButton(label, onClick) {
  const icon = document.createElement("ha-icon");
  icon.icon = "mdi:plus";
  const el = h("button", "btn add", icon);
  el.setAttribute("aria-label", label);
  el.addEventListener("click", onClick);
  return el;
}

class TafelButton {
  /** opts: { fallbackEntity, defaultColor, opacity, onHint } */
  constructor(host, config, opts = {}) {
    this.host = host;
    this.config = config;
    this.opts = opts;
    this.icon = document.createElement("ha-icon");
    this.label = h("span");
    this.counts = h("span", "counts");
    this.counts.hidden = true;
    this.el = h("button", "btn press", this.icon, this.label, this.counts);
    this.specs = countSpecs(config);
    if (opts.selected) this.el.classList.add("selected");
    bindPress(this.el, () => this.tap(), () => this.hold());
  }

  get ruleEntity() {
    return this.config.entity || this.opts.fallbackEntity;
  }

  update(hass = this.host._hass) {
    if (!hass) return;
    const c = this.config;
    const st = c.entity && hass.states[c.entity];
    const rule = findRule(hass, c.color_rules, this.ruleEntity);
    this.rule = rule;
    let color = rule.color || c.color || this.opts.defaultColor;
    let name = rule.name || c.name || "";
    if (c.show_state && st) name = [name, resolveText(hass, { entity: c.entity })].filter(Boolean).join(" ");
    if (this.failed) color = RED;
    if (this.asking) {
      color = YELLOW;
      if (name || this.opts.alwaysLabel) name = "Sicher?";
    }
    const icon = rule.icon || c.icon || (st && st.attributes.icon) || (name ? "" : "mdi:gesture-tap");
    setIcon(this.icon, this.asking ? "mdi:help-circle" : icon);
    setText(this.label, name);
    const hits = this.specs.map((x) => [COUNTS[x.kind], countNow(hass, x)]).filter(([, n]) => n);
    const key = hits.map(([k, n]) => k.type + n).join();
    if (key !== this.countKey) {
      this.countKey = key;
      this.counts.replaceChildren(
        ...hits.map(([k, n]) => {
          const b = h("b");
          b.textContent = n > 99 ? "99+" : n;
          Object.assign(b.style, { background: k.color, color: textOn(k.color) });
          return b;
        })
      );
      this.counts.hidden = !hits.length;
      this.el.classList.toggle("counted", !!hits.length);
    }
    this.el.setAttribute("aria-label", [name || c.entity || icon, ...hits.map(([k, n]) => k.say(n))].join(", "));
    this.el.classList.toggle("blink", !!rule.blink || !!this.asking);
    this.el.classList.toggle("off", !!c.entity && (!st || st.state === "unavailable"));
    this.color = rule.color || c.color || this.opts.defaultColor;
    const s = this.el.style;
    if (color) {
      const css = cssColor(color);
      const pct = this.opts.opacity;
      s.setProperty("--bg", css);
      s.backgroundColor = pct < 100 ? `color-mix(in srgb, ${css} ${pct}%, transparent)` : css;
      s.color = (!this.failed && !this.asking && (rule.text_color || c.text_color) && cssColor(rule.text_color || c.text_color)) || textOn(color, this.host);
    } else {
      s.removeProperty("--bg");
      s.backgroundColor = "";
      s.color = "";
    }
  }

  async tap() {
    if (this.opts.onEdit) return this.opts.onEdit();
    const hass = this.host._hass;
    if (!hass) return;
    // Die Aktion wird beim Tippen frisch bestimmt, damit sie zum aktuellen Zustand passt.
    const rule = findRule(hass, this.config.color_rules, this.ruleEntity);
    const action =
      rule.tap_action || this.config.tap_action || (this.config.popup ? { action: "popup" } : tapDefault(this.config.entity));
    if (action.action === "popup") return this.openPopup();
    if (action.action === "none") return;
    if ((action.confirmation || this.config.confirmation) && !this.asking) {
      this.ask(action);
      return;
    }
    this.stopAsking();
    this.el.classList.remove("ok");
    void this.el.offsetWidth;
    this.el.classList.add("ok");
    try {
      await runAction(this.host, hass, action, this.config.entity);
    } catch (err) {
      console.error("tafel-card:", err);
      this.failed = true;
      this.update();
      setTimeout(() => {
        this.failed = false;
        this.update();
      }, 1800);
    }
  }

  ask(action) {
    this.asking = true;
    const text = action.confirmation && action.confirmation.text;
    if (this.opts.onHint) this.opts.onHint(text || "Zum Bestätigen nochmal tippen");
    this.update();
    this.askTimer = setTimeout(() => this.stopAsking(), CONFIRM_MS);
  }

  stopAsking() {
    if (!this.asking) return;
    clearTimeout(this.askTimer);
    this.asking = false;
    if (this.opts.onHint) this.opts.onHint("");
    this.update();
  }

  openPopup() {
    const c = this.config;
    if (this.host.preview) return;
    const st = c.entity && this.host._hass.states[c.entity];
    this.host._popup = TafelPopup.open(this.host, {
      config: c.popup || {},
      position: this.opts.popupPosition,
      source: this.el,
      title: c.name || (st && st.attributes.friendly_name),
      icon: c.icon || (st && st.attributes.icon),
      color: () => this.color || this.host._color,
    });
  }

  hold() {
    if (this.opts.onEdit) return;
    // Hat das Antippen schon eine andere Aufgabe, öffnet langes Drücken das Fenster.
    const busy = this.config.tap_action && this.config.tap_action.action !== "popup";
    const action = this.config.hold_action || { action: this.config.popup && busy ? "popup" : "more-info" };
    if (action.action === "popup") return this.openPopup();
    runAction(this.host, this.host._hass, action, this.ruleEntity).catch((e) => console.error("tafel-card:", e));
  }
}

/* ---------- Gemeinsame Basis ---------- */

class TafelBase extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
  }

  set hass(hass) {
    const old = this._hass;
    this._hass = hass;
    if (!this._config) return;
    const counts = this._specs && this._specs.length ? this._specs.map((x) => countNow(hass, x)).join() : "";
    const recount = counts !== this._countKey;
    this._countKey = counts;
    const changed =
      !old ||
      recount ||
      old.locale !== hass.locale ||
      old.formatEntityState !== hass.formatEntityState ||
      [...this._entities, ...this._areas.flatMap((a) => areaLights(hass, a))].some((e) => old.states[e] !== hass.states[e]);
    if (changed) this._update();
    if (this._popup && !this._popup._closed) this._popup.update();
  }

  get hass() {
    return this._hass;
  }

  connectedCallback() {
    if (this._config && this._hass) this._update();
  }

  disconnectedCallback() {
    if (this._popup) this._popup.close();
    this._popup = undefined;
  }
}

/* ---------- Karte ---------- */

/** Was sich an einem Gerät schieben lässt: Wert 0 bis 100 und der passende Aufruf. */
function sliderOf(st) {
  if (!st) return undefined;
  const a = st.attributes;
  const domain = st.entity_id.split(".")[0];
  const can = (bit) => ((a.supported_features || 0) & bit) !== 0;
  const pct = (v) => Math.round(Number(v) || 0);
  if (domain === "light" && list(a.supported_color_modes).some((m) => m !== "onoff" && m !== "unknown"))
    return { value: st.state === "on" ? Math.max(1, pct(a.brightness / 2.55)) : 0, color: st.state === "on" && isRgb(a.rgb_color) ? a.rgb_color : undefined, call: (v) => ["light", "turn_on", { brightness_pct: v }] };
  if (domain === "cover" && can(4)) return { value: pct(a.current_position), call: (v) => ["cover", "set_cover_position", { position: v }] };
  if (domain === "media_player" && can(4)) return { value: pct(a.volume_level * 100), call: (v) => ["media_player", "volume_set", { volume_level: v / 100 }] };
  if (domain === "fan" && can(1)) return { value: st.state === "on" ? pct(a.percentage) : 0, call: (v) => ["fan", "set_percentage", { percentage: v }] };
  if (domain === "number" || domain === "input_number") {
    const span = a.max - a.min;
    const step = Number(a.step) || 1;
    return { value: pct(((st.state - a.min) / span) * 100), call: (v) => [domain, "set_value", { value: Number((a.min + Math.round((v * span) / 100 / step) * step).toFixed(4)) }] };
  }
  return undefined;
}

/** Lampen einer Lichtgruppe aus Home Assistant. Ohne Gruppe leer. */
function groupLights(hass, id) {
  const st = domainOf(id) === "light" && hass.states[id];
  const ids = st ? list(st.attributes.entity_id).filter((x) => x !== id && domainOf(x) === "light" && hass.states[x]) : [];
  return ids.length > 1 ? ids : [];
}

/** „Wohnzimmer Deckenlampe Links“ heißt unter der Deckenlampe nur „Links“. */
function memberName(hass, id, group, title) {
  const area = (hass.areas || {})[areaOf(hass, id)];
  const st = hass.states[group];
  const cut = [area && area.name, st && st.attributes.friendly_name, title].filter(Boolean).map((x) => x.toLowerCase());
  let name = entityName(hass, id);
  for (let i = 0; i < 2; i++) cut.forEach((x) => name.toLowerCase().startsWith(`${x} `) && (name = name.slice(x.length + 1).trim() || name));
  return name;
}

/** „Vor 38 Minuten“ in der Sprache von Home Assistant. */
function sinceText(hass, st) {
  const sec = Math.max(0, (Date.now() - new Date(st.last_changed).getTime()) / 1000);
  const [unit, size] = [["day", 86400], ["hour", 3600], ["minute", 60], ["second", 1]].find(([, n]) => sec >= n) || ["second", 1];
  const text = new Intl.RelativeTimeFormat((hass.locale && hass.locale.language) || "de", { numeric: "auto" }).format(-Math.floor(sec / size), unit);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** „Offen seit 12 Minuten“ */
const stateSinceText = (hass, st) => sinceWords(st, resolveText(hass, { entity: st.entity_id }));
function sinceWords(st, state) {
  const sec = Math.max(0, (Date.now() - new Date(st.last_changed).getTime()) / 1000);
  const [one, many, size] = [["Tag", "Tagen", 86400], ["Stunde", "Stunden", 3600], ["Minute", "Minuten", 60]].find(([, , n]) => sec >= n) || [];
  const n = Math.floor(sec / size);
  return `${state}${size ? ` seit ${n} ${n === 1 ? one : many}` : ", gerade eben"}`;
}

/** Startwert aus der Kartenauswahl. Solange er unverändert ist, fragt der Editor nach dem Gerät. */
const FRESH_CARD = { name: "Neuer Button", icon: "mdi:gesture-tap-button", color: BLUE };
const isFreshCard = (c) =>
  c.name === FRESH_CARD.name && !c.entity && !c.popup && !c.tap_action && !list(c.sub_buttons).length && !list(c.color_rules).length;

class TafelCard extends TafelBase {
  static getConfigElement() {
    return document.createElement("tafel-card-editor");
  }

  static getStubConfig() {
    return { ...FRESH_CARD };
  }

  setConfig(config) {
    if (!config) throw new Error("Keine Konfiguration");
    ["color_rules", "sub_buttons", "expand_buttons"].forEach((k) => {
      if (config[k] && !Array.isArray(config[k])) throw new Error(`${k} muss eine Liste sein`);
    });
    this._config = config;
    this.toggleAttribute("glass", config.style === "glass");
    this.style.setProperty("--s", sizeOf(config.size));
    this.style.setProperty("--b", sizeOf(config.sub_button_size));
    if (config.layout) this.setAttribute("layout", config.layout);
    else this.removeAttribute("layout");
    this._entities = collectEntities(config);
    this._areas = collectAreas(config);
    this._specs = allSpecs(config);
    this._build();
    if (this._hass) this._update();
  }

  connectedCallback() {
    super.connectedCallback();
    // „Vor 5 Minuten“ altert auch ohne neue Daten.
    this._clock = setInterval(() => this._config && ["last_changed", "state_since"].includes(this._config.secondary) && this._update(), 20000);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    clearInterval(this._clock);
  }

  /** Schieberegler. Gesendet wird erst beim Loslassen. */
  _buildSlider() {
    const fill = h("i");
    const el = h("div", "slider", fill);
    el.tabIndex = 0;
    el.setAttribute("role", "slider");
    el.setAttribute("aria-valuemin", "0");
    el.setAttribute("aria-valuemax", "100");
    const show = (v) => {
      this._slide = v;
      fill.style.width = v ? `max(26px, ${v}%)` : "0";
      el.classList.toggle("zero", !v);
      el.setAttribute("aria-valuenow", String(v));
    };
    const send = (v) => {
      show(v);
      // Bis das Gerät antwortet, soll der Regler nicht zurückspringen.
      this._slideHold = Date.now() + 2000;
      clearTimeout(this._slideTimer);
      this._slideTimer = setTimeout(() => this._update(), 2100);
      const s = sliderOf(this._hass.states[this._config.entity]);
      if (!s) return;
      const [domain, service, data] = s.call(v);
      this._hass.callService(domain, service, data, { entity_id: this._config.entity }).catch((err) => {
        console.error("tafel-card:", err);
        this._slideHold = 0;
        this._update();
      });
    };
    let before;
    const at = (e) => {
      const r = el.getBoundingClientRect();
      return Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * 100);
    };
    const stop = () => {
      this._sliding = false;
      el.classList.remove("move");
    };
    if (!this.editing) {
      el.addEventListener("pointerdown", (e) => {
        if (e.button) return;
        before = this._slide;
        this._sliding = true;
        el.setPointerCapture(e.pointerId);
      });
      el.addEventListener("pointermove", (e) => {
        if (!this._sliding) return;
        el.classList.add("move");
        show(at(e));
      });
      el.addEventListener("pointerup", (e) => {
        if (!this._sliding) return;
        stop();
        send(at(e));
      });
      // Wird stattdessen gescrollt, bleibt alles beim Alten.
      el.addEventListener("pointercancel", () => {
        stop();
        show(before);
      });
      el.addEventListener("keydown", (e) => {
        const by = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5 }[e.key];
        if (!by) return;
        e.preventDefault();
        send(Math.min(100, Math.max(0, this._slide + by)));
      });
    } else el.style.pointerEvents = "none";
    this._slider = el;
    this._showSlide = show;
    return el;
  }

  _updateSlider(st, accent) {
    if (!this._slider) return;
    const s = sliderOf(st);
    this._slider.hidden = !s || st.state === "unavailable";
    if (!s) return;
    this._slider.style.setProperty("--fill", cssColor(s.color || accent));
    this._slider.setAttribute("aria-label", `${this._name.textContent} einstellen`);
    if (!this._sliding && Date.now() > (this._slideHold || 0)) this._showSlide(s.value);
  }

  /** Großer Media Player: Bild, Titel, Tasten und Lautstärke. */
  _buildMedia() {
    const img = h("img");
    img.alt = "";
    img.addEventListener("error", () => (img.hidden = true));
    img.addEventListener("load", () => (img.hidden = false));
    this._cover = h("div", "cover", ico("mdi:music"), img);
    this._cover.img = img;
    const key = (icon, label, service, cls = "") => {
      const b = h("button", `press ${cls}`, ico(icon));
      b.setAttribute("aria-label", label);
      if (!this.editing)
        b.addEventListener("click", () => this._hass.callService("media_player", service, {}, { entity_id: this._config.entity }).catch((err) => console.error("tafel-card:", err)));
      return b;
    };
    this._keys = {
      power: key("mdi:power", "Ein oder aus", "toggle"),
      prev: key("mdi:skip-previous", "Zurück", "media_previous_track"),
      play: key("mdi:play", "Wiedergabe oder Pause", "media_play_pause", "play"),
      next: key("mdi:skip-next", "Weiter", "media_next_track"),
    };
    this._keyRow = h("div", "keys", ...Object.values(this._keys), this._buildSlider());
    this._card.prepend(this._cover);
    this._card.append(this._keyRow);
  }

  _updateMedia(st) {
    const on = !!st && !["off", "standby", ...OFFLINE].includes(st.state);
    const a = st ? st.attributes : {};
    const can = (bit) => ((a.supported_features || 0) & bit) !== 0;
    const playing = !!st && ["playing", "buffering"].includes(st.state);
    this._cover.hidden = !on || (!a.entity_picture && !playing && st.state !== "paused");
    const url = a.entity_picture ? (this._hass.hassUrl ? this._hass.hassUrl(a.entity_picture) : a.entity_picture) : "";
    const img = this._cover.img;
    if (!url) {
      img.removeAttribute("src");
      img.hidden = true;
    } else if (img.getAttribute("src") !== url) img.src = url;
    this._keys.power.hidden = !(on ? can(256) : can(128));
    this._keys.prev.hidden = !on || !can(16);
    this._keys.next.hidden = !on || !can(32);
    this._keys.play.hidden = !on || !(can(1) || can(16384));
    setIcon(this._keys.play.firstChild, playing ? "mdi:pause" : "mdi:play");
    if (!on) this._slider.hidden = true;
    this._keyRow.hidden = [...this._keyRow.children].every((x) => x.hidden);
  }

  _updateGauge(st) {
    const c = this._config;
    const min = Number(c.min ?? 0);
    const max = Number(c.max ?? 100);
    const v = st ? Number(st.state) : NaN;
    const part = isNaN(v) || max <= min ? 0 : Math.min(1, Math.max(0, (v - min) / (max - min)));
    this._arc.setAttribute("stroke-dasharray", `${part * 100} 200`);
    this._arcText.textContent = st ? resolveText(this._hass, { entity: c.entity }) : "?";
  }

  getCardSize() {
    return this._config && this._config.sub_button_layout === "row" ? 3 : 2;
  }

  getGridOptions() {
    return { columns: 12, min_columns: 3 };
  }

  _build() {
    const c = this._config;
    this._icon = document.createElement("ha-icon");
    this._name = h("span", "name");
    this._sub = h("span", "sub");
    this._badge = h("span", "badge");
    this._value = h("span", "value");
    this._stateIcon = document.createElement("ha-state-icon");
    this._main = h("button", "main press", this._icon, this._stateIcon, h("span", "text", this._name, this._sub), this._badge, this._value);
    this._main.classList.toggle("idle", this._tapAction().action === "none");
    // Im Editor wählt Antippen nur aus: { selected, onEdit, onSort, plus }
    const edit = this.editing;
    if (edit) bindPress(this._main, () => edit.onEdit("main"), () => {});
    else bindPress(this._main, () => this._tap(), () => this._hold());

    const make = (key) => (cfg, i) =>
      new TafelButton(this, cfg, {
        onEdit: edit && (() => edit.onEdit(key, i)),
        selected: edit && edit.selected === `${key},${i}`,
        fallbackEntity: c.entity,
        opacity: 100,
        onHint: (text) => {
          this._hint = text;
          this._update();
        },
      });
    const media = c.layout === "media";
    const subs = media ? [] : list(c.sub_buttons).filter(Boolean).map(make("sub_buttons"));
    const extra = list(c.expand_buttons).filter(Boolean).map(make("expand_buttons"));
    this._buttons = [...subs, ...extra];

    const top = h("div", "top", this._main);
    this._slider = undefined;
    if (c.slider && !c.layout) top.append(this._buildSlider());
    if (c.layout === "separator") top.append(h("div", "line"));
    if (c.layout === "gauge") {
      const arc = h("span", "arc");
      const d = "M8 56 A47 47 0 0 1 102 56";
      arc.innerHTML = `<svg viewBox="0 0 110 60" aria-hidden="true"><path pathLength="100" d="${d}"/><path pathLength="100" d="${d}"/></svg><b></b>`;
      this._arc = arc.querySelectorAll("path")[1];
      this._arcText = arc.querySelector("b");
      this._main.prepend(arc);
    }
    this._card = h("div", "card", top);
    this._keys = undefined;
    if (media) this._buildMedia();
    if (subs.length || (edit && edit.plus)) {
      const inRow = c.sub_button_layout === "row";
      const box = h("div", inRow ? "row" : "subs", ...subs.map((b) => b.el));
      if (edit && edit.plus) box.append(plusButton("Sub-Button hinzufügen", () => edit.onEdit("plus")));
      if (edit) top.classList.add("wrap");
      if (edit && edit.onSort) sortable(subs.map((b) => b.el), (order) => edit.onSort("sub_buttons", order));
      (inRow ? this._card : top).append(box);
    }
    // Ob das Gerät eine Lampengruppe ist, zeigt sich erst mit den Daten aus Home Assistant.
    const group = this._canGroup();
    this._members = undefined;
    if (extra.length || group) {
      const icon = document.createElement("ha-icon");
      icon.icon = "mdi:chevron-down";
      this._chev = h("button", "chev press", icon);
      this._chev.setAttribute("aria-label", "Mehr anzeigen");
      this._extra = extra.length ? h("div", "row", ...extra.map((b) => b.el)) : undefined;
      this._chev.addEventListener("click", () => this._toggleExpand());
      top.append(this._chev);
      if (this._extra) this._card.append(this._extra);
      if (group) {
        this._members = h("div", "members");
        this._card.append(this._members);
        this._memberCards = [];
        this._memberKey = "";
        this._chev.hidden = !extra.length;
      }
      this._setExpand(!!this._open || (!!edit && !!extra.length));
    } else {
      this._chev = this._extra = undefined;
    }
    const style = document.createElement("style");
    style.textContent = STYLE;
    this.shadowRoot.replaceChildren(style, this._card);
  }

  _setExpand(open) {
    this._open = open;
    if (this._extra) this._extra.hidden = !open;
    if (this._members) this._members.hidden = !open || !this._memberCards.length;
    this._chev.classList.toggle("open", open);
    this._chev.setAttribute("aria-expanded", String(open));
  }

  _toggleExpand() {
    if (this._chev) this._setExpand(!this._open);
  }

  /** Lampen einer Gruppe lassen sich aufklappen. Buttons mit eigenem Pop-up bleiben schlicht, außer es ist eingeschaltet. */
  _canGroup() {
    const c = this._config;
    return !c.layout && domainOf(c.entity) === "light" && (c.members === undefined ? !c.popup : !!c.members);
  }

  _updateMembers(hass, name) {
    if (!this._members) return;
    const c = this._config;
    const ids = groupLights(hass, c.entity);
    const key = JSON.stringify([ids, name]);
    if (key !== this._memberKey) {
      this._memberKey = key;
      ids.forEach((id) => this._entities.add(id));
      this._memberCards = ids.map((id) => {
        const card = document.createElement("tafel-card");
        card.setAttribute("plain", "");
        card.setConfig({ entity: id, name: memberName(hass, id, c.entity, name), style: "glass", size: Math.max(60, Math.round(sizeOf(c.size) * 82)), members: false, secondary: "none", slider: true, color_rules: [{ state: "on", color: YELLOW }], tap_action: defaultAction(id) });
        return card;
      });
      this._members.replaceChildren(...this._memberCards);
      this._card.classList.toggle("grouped", ids.length > 0);
      this._chev.hidden = !ids.length && !this._extra;
      this._chev.setAttribute("aria-label", ids.length ? `${name}: Lampen einzeln zeigen` : "Mehr anzeigen");
      this._setExpand(!!this._open);
    }
    this._memberCards.forEach((card) => (card.hass = hass));
  }

  _tapAction() {
    const c = this._config;
    if (c.tap_action) return c.tap_action;
    if (c.popup) return { action: "popup" };
    if (list(c.expand_buttons).length) return { action: "expand" };
    return String(c.entity || "").startsWith("binary_sensor.") ? { action: "more-info" } : { action: "none" };
  }

  _tap() {
    const action = this._tapAction();
    if (action.action === "expand") return this._toggleExpand();
    if (action.action === "popup") return this._openPopup();
    if (action.confirmation && !this._asking) {
      this._asking = true;
      this._hint = action.confirmation.text || "Zum Bestätigen nochmal tippen";
      this._update();
      this._askTimer = setTimeout(() => this._endAsk(), CONFIRM_MS);
      return;
    }
    this._endAsk();
    runAction(this, this._hass, action, this._config.entity).catch((err) => {
      console.error("tafel-card:", err);
      this._hint = "Aktion fehlgeschlagen";
      this._update();
      setTimeout(() => this._endHint(), 1800);
    });
  }

  _endAsk() {
    if (!this._asking) return;
    clearTimeout(this._askTimer);
    this._asking = false;
    this._endHint();
  }

  _endHint() {
    this._hint = "";
    this._update();
  }

  _openPopup() {
    if (this.preview) return;
    this._popup = TafelPopup.open(this, {
      config: this._config.popup || {},
      source: this._card,
      title: this._name.textContent,
      icon: this._icon.icon,
      color: () => this._color,
    });
  }

  _hold() {
    const busy = this._config.tap_action && this._config.tap_action.action !== "popup";
    const action = this._config.hold_action || { action: this._config.popup && busy ? "popup" : "more-info" };
    if (action.action === "popup") return this._openPopup();
    runAction(this, this._hass, action, this._config.entity).catch((e) => console.error("tafel-card:", e));
  }

  _update() {
    const hass = this._hass;
    const c = this._config;
    if (!hass || !this._card) return;
    const st = c.entity && hass.states[c.entity];
    const rule = findRule(hass, c.color_rules, c.entity);
    const offline = !!c.entity && (!st || st.state === "unavailable");
    const counts = countSpecs(c).map((x) => [COUNTS[x.kind], countNow(hass, x)]);
    const lit = (counts.find(([, n]) => n) || [])[0];
    const color = rule.color || (offline ? GREY : (lit && lit.color) || c.color || BLUE);

    this._color = color;
    this._card.style.setProperty("--bg", cssColor(color));
    this._card.style.backgroundColor = cssColor(color);
    const fg = rule.text_color || c.text_color;
    this._card.style.color = fg ? cssColor(fg) : textOn(color, this);
    const gauge = c.layout === "gauge";
    const glass = c.style === "glass";
    const tint = rule.color || (lit && lit.color) || c.color;
    // Glas: Die Farbe steckt in Symbol und Regler. Nur Warnungen (blinkend) füllen die ganze Karte.
    if ((glass || gauge) && !rule.blink) {
      this._card.style.backgroundColor = glass ? "" : "var(--card-background-color, #fff)";
      this._card.style.color = fg ? cssColor(fg) : "var(--primary-text-color, #15181c)";
    }
    const s = c.slider && !offline && sliderOf(st);
    const chip = glass && !rule.blink && !offline && ((s && s.color) || tint);
    this._card.style.setProperty("--chip", chip ? cssColor(chip) : "");
    this._card.style.setProperty("--chip-text", chip ? textOn(chip, this) : "");
    this._card.classList.toggle("blink", !!rule.blink);
    this._card.classList.toggle("light", !glass && textOn(color, this) !== "#ffffff");

    // Ohne eigenes Symbol zeichnet Home Assistant das passende zum Gerät.
    const icon = rule.icon || c.icon || (st || c.layout ? "" : "mdi:information-outline");
    setIcon(this._icon, icon);
    this._stateIcon.hidden = !!icon || !st;
    if (!icon && st) Object.assign(this._stateIcon, { hass, stateObj: st });
    this._main.hidden = c.layout === "separator" && !c.name && !c.icon && !c.entity && !this.editing;
    setText(this._name, c.name || (st && st.attributes.friendly_name) || c.entity || "");
    this._updateMembers(hass, this._name.textContent);
    const lamps = (this._memberCards && this._members && this._memberCards.length && groupLights(hass, c.entity)) || [];
    const lampsOn = lamps.filter((id) => hass.states[id].state === "on").length;
    let sub;
    if (this._hint) sub = this._hint;
    else if (c.entity && !st) sub = "Entität nicht gefunden";
    else if (rule.text) sub = String(rule.text);
    else if (c.secondary === "none") sub = "";
    else if (lampsOn && (!c.secondary || c.secondary === "last_changed")) sub = lampsOn === lamps.length ? `Alle ${lampsOn} an` : `${lampsOn} von ${lamps.length} an`;
    else if (c.secondary === "state_since") sub = st ? stateSinceText(hass, st) : "";
    else if (counts.length && !c.secondary) sub = counts.map(([k, n], i) => (i ? k.text(n).toLowerCase() : k.text(n))).join(", ");
    else if (c.secondary === "last_changed") sub = st ? sinceText(hass, st) : "";
    else if (c.layout === "media" && !c.secondary) sub = st ? [st.attributes.media_title, st.attributes.media_artist || st.attributes.media_series_title].filter(Boolean).join(", ") || resolveText(hass, { entity: c.entity }) : "";
    else if (c.layout && !c.secondary) sub = "";
    else if (c.secondary !== undefined && c.secondary !== "") sub = resolveText(hass, c.secondary, c.entity);
    else sub = c.entity ? resolveText(hass, { entity: c.entity }) : "";
    setText(this._sub, sub);

    const b = c.badge;
    setText(this._badge, resolveText(hass, b, c.entity));
    if (b && !this._badge.hidden) {
      const bRule = findRule(hass, b.color_rules, b.entity || c.entity);
      const bColor = bRule.color || b.color || YELLOW;
      this._badge.style.backgroundColor = cssColor(bColor);
      this._badge.style.color = textOn(bColor, this);
    }
    setText(this._value, resolveText(hass, c.value, c.entity));
    this._buttons.forEach((x) => x.update(hass));
    this._updateSlider(st, glass ? tint || YELLOW : "currentColor");
    if (gauge) this._updateGauge(st);
    if (this._keys) this._updateMedia(st);
  }
}

/* ---------- Lichter- und Fensterliste ---------- */

/** Das offene Dashboard, wenn man es bearbeiten darf. Darüber speichert auch Home Assistant selbst. */
function openDashboard(hass) {
  if (!hass || !hass.user || !hass.user.is_admin) return undefined;
  let el = document.querySelector("home-assistant");
  for (const tag of ["home-assistant-main", "ha-panel-lovelace", "hui-root"]) el = el && el.shadowRoot && el.shadowRoot.querySelector(tag);
  const lovelace = el && el.lovelace;
  return lovelace && lovelace.mode === "storage" && lovelace.saveConfig ? lovelace : undefined;
}

/** Ersetzt jede Karte, die genau so eingestellt ist wie old. Der Rest bleibt unberührt. */
function swapCard(node, old, next, found) {
  if (Array.isArray(node)) return node.map((x) => swapCard(x, old, next, found));
  if (!node || typeof node !== "object") return node;
  if (node.type === old.type && JSON.stringify(node) === JSON.stringify(old)) {
    found.count++;
    return next;
  }
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, swapCard(v, old, next, found)]));
}

const EDIT_STYLE = `
  [hidden] { display: none !important; }
  .first { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; } .first > tafel-card { flex: 1 1 260px; min-width: 0; } .first > .pill { margin-left: auto; }
  .pill, .lamp, .editbar { font-family: var(--ha-font-family-body, Roboto, sans-serif); color: var(--primary-text-color, #15181c); }
  .pill, .lamp button { font-size: inherit; border: 0; cursor: pointer; -webkit-tap-highlight-color: transparent; }
  .pill:focus-visible, .lamp button:focus-visible, .lamp input:focus-visible { outline: 3px solid ${BLUE}; outline-offset: 1px; }
  .pill { flex: none; display: flex; align-items: center; gap: 7px; min-height: 44px; padding: 0 14px; border-radius: 22px; font-size: 14px; font-weight: 500; background: color-mix(in srgb, currentColor 12%, transparent); --mdc-icon-size: 20px; }
  .pill.ok { background: ${BLUE}; color: #fff; } .pill:disabled { opacity: .5; }
  .editbar { position: sticky; top: 0; z-index: 2; display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 10px; padding: 8px 8px 8px 14px; border-radius: 22px; background: var(--card-background-color, #fff); box-shadow: 0 2px 10px #0003; }
  .editbar > span { flex: 1 1 130px; min-width: 0; font-size: 15px; line-height: 1.25; }
  .lamp { box-sizing: border-box; display: flex; align-items: center; gap: 4px; min-width: 0; min-height: 56px; padding: 5px 6px 5px 16px; border-radius: 20px; font-size: 16px; background: color-mix(in srgb, var(--card-background-color, #fff) 55%, transparent); border: 1px solid color-mix(in srgb, currentColor 18%, transparent); }
  .lamp .who { flex: 1; min-width: 0; min-height: 44px; padding: 0; text-align: left; font-family: inherit; color: inherit; background: none; overflow-wrap: anywhere; line-height: 1.25; } .lamp small { display: block; font-size: 13px; }
  .lamp input { flex: 1; box-sizing: border-box; min-width: 0; height: 44px; margin-left: -8px; padding: 0 10px; border: 1px solid ${BLUE}; border-radius: 12px; font: inherit; font-size: 16px; color: inherit; background: var(--card-background-color, #fff); }
  .lamp .tool { flex: none; width: 44px; height: 44px; padding: 0; display: grid; place-items: center; border-radius: 50%; color: inherit; background: color-mix(in srgb, currentColor 9%, transparent); --mdc-icon-size: 21px; }
  .lamp.gone { border-style: dashed; background: none; } .lamp.gone .who { opacity: .65; }
`;

/** Neue Fassung des Dashboards, in der old durch next ersetzt ist. undefined, wenn old dort nicht zu finden ist. */
function savePlan(hass, old, next) {
  const lovelace = openDashboard(hass);
  if (!lovelace) return undefined;
  const found = { count: 0 };
  const config = swapCard(lovelace.rawConfig || lovelace.config, old, next, found);
  return found.count ? { lovelace, config } : undefined;
}

const editPill = (label, onClick) => {
  const b = h("button", "pill press", ico("mdi:pencil"), txt("span", "", label));
  b.addEventListener("click", onClick);
  return b;
};

/** items = { id: { name, … } } mit neuen Namen. Leere Einträge fallen weg. */
function withNames(config, names) {
  const { items, ...rest } = config;
  const next = { ...(items || {}) };
  names.forEach((name, id) => {
    const { name: old, ...other } = next[id] || {};
    next[id] = name ? { ...other, name } : other;
    if (!Object.keys(next[id]).length) delete next[id];
  });
  return Object.keys(next).length ? { ...rest, items: next } : rest;
}

/**
 * Bearbeiten direkt in der geöffneten Liste. rows = [{ id, original, name, out }], hide: mit Auge zum Ausblenden.
 * leave() beendet ohne Änderung, save(names, gone) speichert: names = Map der geänderten Namen, gone = ausgeblendete IDs.
 */
function editList({ rows, hide, leave, save }) {
  const text = txt("span", "", hide ? "Stift: Name ändern. Auge: ausblenden." : "Tippe auf einen Stift, um den Namen zu ändern.");
  const cancel = txt("button", "pill press", "Abbrechen");
  const ok = txt("button", "pill press ok", "Speichern");
  const state = rows.map((x) => ({ ...x, now: x.name || "", hidden: !!x.out }));
  cancel.addEventListener("click", leave);
  ok.addEventListener("click", async () => {
    const names = new Map(state.filter((x) => x.now !== (x.name || "")).map((x) => [x.id, x.now]));
    if (!names.size && state.every((x) => x.hidden === !!x.out)) return leave();
    ok.disabled = cancel.disabled = true;
    setText(text, "Wird gespeichert …");
    try {
      await save(names, state.filter((x) => x.hidden).map((x) => x.id));
    } catch (err) {
      console.error("tafel-card:", err);
      setText(text, "Speichern hat nicht geklappt. Lade die Seite neu und versuch es noch einmal.");
      ok.disabled = cancel.disabled = false;
    }
  });
  const tool = (icon, label) => {
    const b = h("button", "tool press", ico(icon));
    b.setAttribute("aria-label", label);
    return b;
  };
  const nodes = state.map((x) => {
    const title = h("span");
    const note = h("small");
    const who = h("button", "who", title, note);
    const input = h("input");
    input.type = "text";
    input.placeholder = x.original;
    input.setAttribute("aria-label", `Name für ${x.original}`);
    input.hidden = true;
    const pencil = tool("mdi:pencil", `${x.original} umbenennen`);
    const eye = hide && tool("mdi:eye", `${x.original} ausblenden`);
    const row = h("div", "lamp wide", who, input, pencil, eye);
    const draw = () => {
      setText(title, x.now || x.original);
      setText(note, [x.hidden && "Ausgeblendet", x.now && `Eigentlich: ${x.original}`].filter(Boolean).join(", "));
      note.hidden = !note.textContent;
      row.classList.toggle("gone", x.hidden);
      if (!eye) return;
      setIcon(eye.firstChild, x.hidden ? "mdi:eye-off" : "mdi:eye");
      eye.setAttribute("aria-pressed", String(x.hidden));
    };
    const typing = (on) => {
      who.hidden = on;
      input.hidden = !on;
      setIcon(pencil.firstChild, on ? "mdi:check" : "mdi:pencil");
      if (!on) return draw();
      input.value = x.now || x.original;
      input.focus();
      input.select();
    };
    input.addEventListener("input", () => {
      const v = input.value.trim();
      x.now = v === x.original ? "" : v;
    });
    // Tasten sollen im Feld bleiben: Home Assistant und das Pop-up hören sonst mit.
    ["keydown", "keyup", "keypress"].forEach((t) => input.addEventListener(t, (e) => {
      e.stopPropagation();
      if (t === "keydown" && (e.key === "Enter" || e.key === "Escape")) typing(false);
    }));
    input.addEventListener("blur", () => setTimeout(() => !input.hidden && typing(false), 150));
    who.addEventListener("click", () => typing(true));
    // Der Haken ist beim Antippen schon durch das Verlassen des Feldes dran, deshalb den Stand vorher merken.
    let open = false;
    pencil.addEventListener("pointerdown", () => (open = !input.hidden));
    pencil.addEventListener("click", (e) => (typing(e.detail ? !open : input.hidden), (open = false)));
    if (eye) eye.addEventListener("click", () => ((x.hidden = !x.hidden), draw()));
    draw();
    return row;
  });
  return [h("div", "wide editbar", text, cancel, ok), ...nodes];
}

/** Speichert next anstelle von old im Dashboard. */
async function saveCard(hass, old, next) {
  const plan = savePlan(hass, old, next);
  if (!plan) throw new Error("Liste im Dashboard nicht gefunden");
  await plan.lovelace.saveConfig(plan.config);
}
const withHidden = ({ exclude, ...rest }, gone) => (gone.length ? { ...rest, exclude: gone } : rest);

/** Gemeinsame Basis: alles Aktive oben. Die Liste sortiert sich selbst um. */
class TafelListe extends HTMLElement {
  static getStubConfig() {
    return {};
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._cards = new Map();
  }

  setConfig(config) {
    this._config = config || {};
    this._cards.clear();
    this._key = undefined;
    this._editing = false;
    if (this._hass) this.hass = this._hass;
  }

  getCardSize() {
    return 6;
  }

  getGridOptions() {
    return { columns: 12, min_columns: 6 };
  }

  _card(id) {
    if (!this._cards.has(id)) {
      const card = document.createElement("tafel-card");
      const c = this._config;
      card.toggleAttribute("half", Number(c.columns) === 2);
      card.setConfig({ ...(c.style === "solid" ? {} : { style: "glass" }), ...(c.size ? { size: c.size } : {}), ...this._cardConfig(id) });
      this._cards.set(id, card);
    }
    return this._cards.get(id);
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._config || this._editing) return;
    const c = this._config;
    const all = membersOf(hass, this._kind, c).filter((id) => !OFFLINE.includes(hass.states[id].state));
    const pick = (active) =>
      all.filter((id) => isActive(this._kind, hass.states[id]) === active).sort((a, b) => hass.states[b].last_changed.localeCompare(hass.states[a].last_changed));
    const on = pick(true);
    const off = c.show_off === false ? [] : pick(false);
    // Nur neu ordnen, wenn ein Gerät die Seite wechselt, sonst springen Zeilen unter dem Finger weg.
    const key = JSON.stringify([[...on].sort(), [...off].sort()]);
    if (key !== this._key) {
      this._key = key;
      const head = ([icon, text]) => {
        const el = document.createElement("tafel-card");
        el.className = "wide";
        el.setConfig({ layout: "separator", icon, name: text });
        el.hass = hass;
        return el;
      };
      const [top, bottom] = this._heads(on.length, all.length);
      const style = document.createElement("style");
      style.textContent = `:host { display: grid; gap: ${c.size === "small" ? 7 : 10}px; grid-template-columns: repeat(${Number(c.columns) === 2 ? 2 : 1}, minmax(0, 1fr)); } .wide { grid-column: 1 / -1; }`;
      style.textContent += EDIT_STYLE;
      const first = h("div", "wide first", head(top));
      this._first = first;
      this._offered = false;
      this._tries = 0;
      this.shadowRoot.replaceChildren(style, first, ...on.map((id) => this._card(id)), ...(off.length ? [head(bottom), ...off.map((id) => this._card(id))] : []));
    }
    [...on, ...off].forEach((id) => (this._card(id).hass = hass));
    this._offerEdit();
  }

  /** Knopf zum Bearbeiten. Beim Laden der Seite ist das Dashboard manchmal erst etwas später da. */
  _offerEdit() {
    if (this._offered || this._tries > 5) return;
    this._tries++;
    if (!savePlan(this._hass, this._config, this._config)) return;
    this._offered = true;
    this._first.append(editPill("Bearbeiten", () => this._edit()));
  }

  _edit() {
    this._editing = true;
    const hass = this._hass;
    const c = this._config;
    const items = c.items || {};
    const rows = membersOf(hass, this._kind, { area: c.area, include: c.include })
      .map((id) => ({ id, original: entityName(hass, id), name: (items[id] || {}).name, out: list(c.exclude).includes(id) }))
      .sort((a, b) => (a.name || a.original).localeCompare(b.name || b.original));
    // Was es gerade nicht gibt, bleibt trotzdem ausgeblendet.
    const lost = list(c.exclude).filter((id) => !rows.some((x) => x.id === id));
    const leave = () => {
      this._editing = false;
      this._key = undefined;
      this.hass = this._hass;
    };
    const save = async (names, gone) => {
      const next = withHidden(withNames(c, names), [...lost, ...gone]);
      await saveCard(this._hass, c, next);
      this.setConfig(next);
    };
    this.shadowRoot.replaceChildren(this.shadowRoot.querySelector("style"), ...editList({ rows, hide: true, leave, save }));
  }
}

class TafelLichter extends TafelListe {
  static getConfigElement() {
    return document.createElement("tafel-lichter-editor");
  }

  get _kind() {
    return "lights";
  }

  _heads(on) {
    return [["mdi:lightbulb-on", on ? "Eingeschaltete Lichter" : "Kein Licht an"], ["mdi:lightbulb-off-outline", "Ausgeschaltete Lichter"]];
  }

  _cardConfig(id) {
    const c = this._config;
    const { color, ...card } = suggestCard(this._hass, id, true);
    return { ...card, ...(c.style === "solid" ? { color } : {}), secondary: showsSince(c) ? "last_changed" : "none", slider: true, ...((c.items || {})[id] || {}) };
  }
}

const CONTACT_ICONS = { window: ["mdi:window-closed-variant", "mdi:window-open-variant"], garage_door: ["mdi:garage", "mdi:garage-open"] };
const contactIcons = (st) => CONTACT_ICONS[st && st.attributes.device_class] || ["mdi:door-closed", "mdi:door-open"];

/** Fenster und Türen. items: { "binary_sensor.x": { name, icon, tap_action, popup } } ändert einzelne. */
class TafelFenster extends TafelListe {
  static getConfigElement() {
    return document.createElement("tafel-fenster-editor");
  }

  get _kind() {
    return "windows";
  }

  _heads(on, all) {
    return [["mdi:window-open-variant", on ? `${on} offen` : all ? "Alles zu" : "Keine Fenster gefunden"], ["mdi:window-closed-variant", "Geschlossen"]];
  }

  _cardConfig(id) {
    const [shut, open] = contactIcons(this._hass.states[id]);
    return {
      entity: id,
      icon: shut,
      ...(this._config.style === "solid" ? { color: "#455a64" } : {}),
      secondary: "state_since",
      color_rules: [{ state: "on", color: this._config.active_color || BLUE, icon: open }],
      ...((this._config.items || {})[id] || {}),
    };
  }
}

/* ---------- Heizung ---------- */

/**
 * Daten der Integration Raumheizung (github.com/Lars-IdeenWelt/ha-raumheizung). Ein Abo für alle Karten der Seite.
 * data: undefined = lädt, null = nicht installiert, false = gerade nicht erreichbar.
 */
const heat = { subs: new Set(), data: undefined, conn: undefined, off: undefined };
function watchHeat(hass, cb) {
  const start = () => {
    clearTimeout(heat.retry);
    const mine = (heat.off = hass.connection.subscribeMessage((d) => {
      heat.data = d;
      heat.subs.forEach((f) => f());
    }, { type: "raumheizung/subscribe" }));
    // Ist die Integration deaktiviert oder startet noch, kommt keine Absage, aber auch nichts anderes.
    heat.slow = setTimeout(() => {
      if (heat.data !== undefined) return;
      heat.data = Object.values(hass.entities || {}).some((e) => e.platform === "raumheizung" && hass.states[e.entity_id]) ? false : null;
      heat.subs.forEach((f) => f());
    }, 3000);
    mine.catch((err) => {
      if (heat.off !== mine) return;
      heat.off = undefined;
      heat.data = err && err.code === "unknown_command" ? null : false;
      heat.subs.forEach((f) => f());
      // Beim Neustart von Home Assistant kann die Integration etwas später da sein als die Seite.
      heat.retry = setTimeout(() => heat.subs.size && !heat.off && start(), heat.data === null ? 60000 : 15000);
    });
  };
  if (heat.conn !== hass.connection) Object.assign(heat, { conn: hass.connection, data: undefined, off: undefined });
  heat.subs.add(cb);
  if (!heat.off && heat.data === undefined) start();
  return () => {
    heat.subs.delete(cb);
    if (heat.subs.size) return;
    clearTimeout(heat.retry);
    clearTimeout(heat.slow);
    if (heat.off) heat.off.then((f) => f()).catch(() => {});
    Object.assign(heat, { off: undefined, data: undefined });
  };
}

const HEAT_MODES = { schedule: ["Zeitplan", "mdi:calendar-clock"], eco: ["Eco", "mdi:leaf"], away: ["Abwesend", "mdi:home-export-outline"], off: ["Aus", "mdi:power"] };
const PLAN_COLORS = { night: "#3b6fb6", eco: "#1f8a70", comfort: "#e8833a", warm: "#c8372d", fix: "#6b5b95" };
const degrees = (v) => (v === undefined || v === null ? "–" : `${Number(v).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}°`);

/** Zeitplan von heute mit Ausnahmen, so wie ihn die Raumheizung rechnet. */
function planToday(cfg, profileId) {
  const now = new Date();
  const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const ex = list(cfg.schedule.exceptions).find((x) => x.start <= iso && iso <= x.end);
  if (ex && ex.type === "temp") return [{ from: 0, to: 1440, temp: ex.temp, level: "fix" }];
  const profile = cfg.schedule.profiles.find((x) => x.id === profileId) || cfg.schedule.profiles[0];
  const day = profile.days[ex ? ex.day : (now.getDay() + 6) % 7];
  return day.map((b, i) => ({ from: b.start, to: day[i + 1] ? day[i + 1].start : 1440, temp: b.temp ?? cfg.temps[b.level], level: b.level }));
}

/** Alle Heizungen in einer Form, egal ob aus der Raumheizung oder als gewöhnliche Thermostate. */
function heatRooms(hass, cfg = {}) {
  const wanted = (id) => (cfg.entity ? id === cfg.entity : !list(cfg.exclude).includes(id) && (!cfg.area || areaOf(hass, id) === cfg.area));
  if (heat.data)
    return heat.data.rooms.filter((x) => wanted(x.status.entity_id)).map(({ config: c, status: st }) => {
      const open = ["window", "door"].includes(st.source) || list(st.windows_open).length > 0;
      const text = list(st.windows_open).length || st.source === "window" ? "Fenster offen" : st.source === "door" ? "Tür offen"
        : st.heating ? (st.source === "preheat" ? "heizt vor" : "heizt") : st.off ? "aus" : st.temp === null ? "keine Temperatur" : st.temp >= st.target - 0.3 ? "warm genug" : "wartet";
      return {
        id: st.entity_id, room: c.id, name: c.name, icon: c.icon, temp: st.temp, humidity: st.humidity, off: st.off, heating: st.heating, open, text, manual: st.manual,
        target: st.target, base: st.off ? c.temps.comfort : Math.round(st.target * 2) / 2, min: 5, max: 30, step: 0.5, plan: planToday(c, st.profile),
        warnings: [...(st.mold ? ["Schimmelgefahr, bitte lüften"] : []), ...list(st.warnings)],
      };
    });
  return (cfg.entity ? [cfg.entity] : membersOf(hass, "heating", cfg)).filter((id) => hass.states[id]).map((id) => {
    const st = hass.states[id];
    const a = st.attributes;
    const heating = a.hvac_action === "heating";
    const area = areaOf(hass, id);
    const open = !!area && membersOf(hass, "windows", { area }).some((w) => hass.states[w].state === "on");
    const off = st.state === "off" || st.state === "unavailable";
    return {
      id, name: a.friendly_name || id, icon: a.icon || "mdi:radiator", temp: a.current_temperature, humidity: a.current_humidity, off, heating, open,
      text: open ? "Fenster offen" : heating ? "heizt" : st.state === "unavailable" ? "nicht erreichbar" : off ? "aus" : "heizt gerade nicht",
      target: a.temperature, base: a.temperature ?? undefined, min: a.min_temp ?? 5, max: a.max_temp ?? 30, step: a.target_temp_step || 0.5, warnings: [],
    };
  });
}

const HEAT_STYLE = `
  .all { display: grid; gap: 10px; grid-template-columns: minmax(0, 1fr); }
  .facts { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 2px 12px; padding: 2px 6px; color: var(--primary-text-color, #15181c); font-family: var(--ha-font-family-body, Roboto, sans-serif); }
  .facts > .pill { align-self: center; margin-left: auto; } .facts b { font-size: 17px; font-weight: 500; } .facts span { font-size: 14px; opacity: .8; }
  .modes { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
  .mode { display: grid; justify-items: center; align-content: center; gap: 3px; min-height: 60px; padding: 6px 2px; border-radius: 18px; font-size: 13px; overflow: hidden; font-family: var(--ha-font-family-body, Roboto, sans-serif);
    color: var(--primary-text-color, #15181c); background: color-mix(in srgb, var(--card-background-color, #fff) 45%, transparent); border: 1px solid color-mix(in srgb, var(--primary-text-color, #15181c) 22%, transparent); }
  .mode ha-icon { --mdc-icon-size: 22px; } .mode[aria-pressed="true"] { background: ${BLUE}; border-color: ${BLUE}; color: #fff; }
  .pm { display: flex; align-items: center; gap: 4px; flex: none; }
  .pm b { min-width: calc(54px * var(--s, 1)); text-align: center; font-size: calc(18px * var(--s, 1)); font-weight: 500; }
  .pm button { width: max(40px, calc(44px * var(--s, 1))); height: max(40px, calc(44px * var(--s, 1))); padding: 0; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, currentColor 13%, transparent); }
  .pm button:active { transform: scale(.94); } .pm button:disabled { opacity: .4; cursor: default; }
  .plan { position: relative; height: 9px; margin: 9px 4px 5px; } .plan i { position: absolute; top: 0; bottom: 0; border-radius: 3px; }
  .plan u { position: absolute; top: -4px; bottom: -4px; width: 3px; margin-left: -1px; border-radius: 2px; background: currentColor; }
  :host(:not([glass])) .plan { height: 13px; background: #fff; border-radius: 5px; } :host(:not([glass])) .plan i { top: 2px; bottom: 2px; }
  .chips { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; } .chips:empty { display: none; }
  .chip { display: inline-flex; align-items: center; gap: 7px; min-height: 40px; padding: 4px 13px; border-radius: 20px; font-size: 14px; background: color-mix(in srgb, currentColor 11%, transparent); --mdc-icon-size: 18px; text-align: left; }
  .none { margin: 0; padding: 18px; text-align: center; border-radius: 18px; border: 2px dashed var(--divider-color, #ccc); color: var(--secondary-text-color, #555); }
  @container (max-width: 330px) { .top { flex-wrap: wrap; } .pm { flex: 1 1 100%; justify-content: center; } }
  .all { container-type: inline-size; }
`;

class TafelHeizung extends HTMLElement {
  static getConfigElement() {
    return document.createElement("tafel-heizung-editor");
  }

  static getStubConfig() {
    return {};
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._want = {};
    this._timer = {};
  }

  setConfig(config) {
    this._config = config || {};
    this.toggleAttribute("glass", this._config.style !== "solid");
    this.style.setProperty("--s", sizeOf(this._config.size));
    const style = document.createElement("style");
    style.textContent = STYLE + HEAT_STYLE + EDIT_STYLE;
    this._box = h("div", "all");
    this._editing = false;
    this._shape = undefined;
    this.shadowRoot.replaceChildren(style, this._box);
    this._update();
  }

  set hass(hass) {
    const old = this._hass;
    this._hass = hass;
    this._join();
    // Mit Raumheizung kommen neue Werte über deren Abo, sonst direkt von den Thermostaten.
    if (!old || (!heat.data && old.states !== hass.states)) this._update();
  }

  get hass() {
    return this._hass;
  }

  connectedCallback() {
    this._join();
    this._clock = setInterval(() => this._update(), 60000);
  }

  disconnectedCallback() {
    if (this._leave) this._leave();
    this._leave = undefined;
    clearInterval(this._clock);
  }

  _join() {
    if (this._hass && this.isConnected && !this._leave) {
      this._leave = watchHeat(this._hass, () => this._update());
      this._update();
    }
  }

  getCardSize() {
    return this._config && this._config.entity ? 2 : 6;
  }

  getGridOptions() {
    return { columns: 12, min_columns: 6 };
  }

  _fail(err, id) {
    console.error("tafel-card:", err);
    if (id) {
      delete this._want[id];
      this._update();
    }
    fire(this, "hass-notification", { message: (err && err.message) || "Das hat nicht geklappt" });
  }

  _send(type, data) {
    return this._hass.connection.sendMessagePromise({ type: `raumheizung/${type}`, ...data });
  }

  /** Mehrere schnelle Tipper werden zu einem Auftrag zusammengefasst. */
  _nudge(id, dir) {
    const x = heatRooms(this._hass, { entity: id })[0];
    const from = this._want[id] ?? (x && x.base);
    if (from === undefined || from === null) return;
    this._want[id] = Math.min(x.max, Math.max(x.min, Number((from + dir * x.step).toFixed(2))));
    this._update();
    clearTimeout(this._timer[id]);
    this._timer[id] = setTimeout(() => {
      const temp = this._want[id];
      const sent = x.room ? this._send("override", { room_id: x.room, action: "temp", temp }) : this._hass.callService("climate", "set_temperature", { temperature: temp }, { entity_id: id });
      sent.then(
        // Kurz stehen lassen, bis der neue Wert angekommen ist.
        () => {
          if (this._want[id] !== temp) return;
          this._timer[id] = setTimeout(() => {
            delete this._want[id];
            this._update();
          }, 1200);
        },
        (err) => this._fail(err, id)
      );
    }, 600);
  }

  _open(id) {
    const x = heatRooms(this._hass, { entity: id })[0];
    const action = this._config.tap_action || (x && x.room ? { action: "navigate", navigation_path: `/raumheizung/room/${x.room}` } : { action: "more-info" });
    runAction(this, this._hass, action, id).catch((err) => this._fail(err));
  }

  _row(id) {
    const icon = ico("mdi:radiator");
    const name = h("span", "name");
    const sub = h("span", "sub");
    const main = h("button", "main press", icon, h("span", "text", name, sub));
    main.addEventListener("click", () => this._open(id));
    const step = (sym, dir) => {
      const b = h("button", "press", ico(sym));
      b.addEventListener("click", () => this._nudge(id, dir));
      return b;
    };
    const minus = step("mdi:minus", -1);
    const plus = step("mdi:plus", 1);
    const value = h("b");
    const plan = h("div", "plan");
    plan.setAttribute("role", "img");
    const chips = h("div", "chips");
    const el = h("div", "card", h("div", "top", main, h("div", "pm", minus, value, plus)), plan, chips);
    return { el, icon, name, sub, minus, plus, value, plan, chips };
  }

  _fill(row, x) {
    const c = this._config;
    const glass = c.style !== "solid";
    const color = x.open ? BLUE : x.heating ? ORANGE : undefined;
    if (glass) {
      row.el.style.setProperty("--chip", color || "");
      row.el.style.setProperty("--chip-text", color ? "#fff" : "");
    } else Object.assign(row.el.style, { backgroundColor: color || "#455a64", color: "#fff" });
    const own = (c.items || {})[x.id] || {};
    setIcon(row.icon, (c.entity && c.icon) || own.icon || x.icon);
    const name = (c.entity && c.name) || own.name || x.name;
    setText(row.name, name);
    setText(row.sub, [degrees(x.temp), c.entity && typeof x.humidity === "number" && `${Math.round(x.humidity)} %`, x.text].filter(Boolean).join(", "));
    const want = this._want[x.id];
    row.value.textContent = want === undefined && x.off ? "Aus" : degrees(want ?? x.target);
    row.minus.disabled = row.plus.disabled = x.base === undefined;
    row.minus.setAttribute("aria-label", `${name} kälter`);
    row.plus.setAttribute("aria-label", `${name} wärmer`);
    row.plan.hidden = !x.plan || c.plan === false;
    if (!row.plan.hidden) {
      const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
      const key = JSON.stringify(x.plan);
      if (key !== row.planKey) {
        row.planKey = key;
        const parts = x.plan.map((s) => {
          const i = h("i");
          Object.assign(i.style, { left: `${s.from / 14.4}%`, width: `calc(${(s.to - s.from) / 14.4}% - 2px)`, background: PLAN_COLORS[s.level] || PLAN_COLORS.fix });
          i.title = `${hm(s.from)} bis ${hm(s.to)}: ${degrees(s.temp)}`;
          return i;
        });
        row.now = h("u");
        row.plan.replaceChildren(...parts, row.now);
        row.plan.setAttribute("aria-label", `Zeitplan heute: ${parts.map((i) => i.title).join(", ")}`);
      }
      const now = new Date();
      row.now.style.left = `${(now.getHours() * 60 + now.getMinutes()) / 14.4}%`;
    }
    const chipKey = JSON.stringify([x.manual, x.warnings]);
    if (chipKey !== row.chipKey) {
      row.chipKey = chipKey;
      row.chips.replaceChildren();
      if (x.manual) {
        const b = h("button", "chip press", ico("mdi:calendar-clock"), "Zurück zum Zeitplan");
        b.addEventListener("click", () => {
          clearTimeout(this._timer[x.id]);
          delete this._want[x.id];
          this._send("override", { room_id: x.room, action: "clear" }).catch((err) => this._fail(err));
        });
        row.chips.append(b);
      }
      row.chips.append(...x.warnings.map((w) => h("span", "chip", ico("mdi:alert"), String(w))));
    }
  }

  _edit() {
    this._editing = true;
    const c = this._config;
    const items = c.items || {};
    const rows = heatRooms(this._hass, { area: c.area }).map((x) => ({ id: x.id, original: x.name, name: (items[x.id] || {}).name, out: list(c.exclude).includes(x.id) }));
    const lost = list(c.exclude).filter((id) => !rows.some((x) => x.id === id));
    const leave = () => {
      this._editing = false;
      this._shape = undefined;
      this._update();
    };
    const save = async (names, gone) => {
      const next = withHidden(withNames(c, names), [...lost, ...gone]);
      await saveCard(this._hass, c, next);
      this.setConfig(next);
    };
    this._box.replaceChildren(...editList({ rows, hide: true, leave, save }));
  }

  _update() {
    if (!this._config || !this._hass || !this._box || this._editing) return;
    const c = this._config;
    const full = heat.data;
    const loading = full === undefined;
    const rooms = loading || full === false ? [] : heatRooms(this._hass, c);
    const single = !!c.entity;
    const modes = !!full && !single && c.modes !== false;
    const shape = JSON.stringify([rooms.map((x) => x.id), modes, single, loading, full === false]);
    if (shape !== this._shape) {
      this._shape = shape;
      this._rows = new Map(rooms.map((x) => [x.id, this._row(x.id)]));
      this._facts = h("span");
      const title = h("b");
      title.textContent = c.title || "Heizung";
      this._modes = Object.entries(modes ? HEAT_MODES : {}).map(([key, [label, icon]]) => {
        const b = h("button", "mode press", ico(icon), label);
        b._mode = key;
        b.addEventListener("click", () => this._send("set_mode", { mode: key }).catch((err) => this._fail(err)));
        return b;
      });
      const none = h("p", "none");
      none.textContent = loading ? "Lädt …" : full === false ? "Raumheizung ist gerade nicht erreichbar." : single ? "Diese Heizung gibt es nicht mehr." : "Noch keine Heizung gefunden.";
      this._box.replaceChildren(
        ...(single || !rooms.length ? [] : [(this._head = h("div", "facts", title, this._facts))]),
        ...(modes && rooms.length ? [h("div", "modes", ...this._modes)] : []),
        ...(rooms.length ? [...this._rows.values()].map((row) => row.el) : [none])
      );
      this._offered = single || !rooms.length;
      this._tries = 0;
    }
    if (!this._offered && this._tries < 6) {
      this._tries++;
      if (savePlan(this._hass, c, c)) {
        this._offered = true;
        this._head.append(editPill("Bearbeiten", () => this._edit()));
      }
    }
    const open = rooms.filter((x) => x.open).length;
    this._facts.textContent = [full && typeof full.outdoor === "number" && `Außen ${degrees(full.outdoor)}`, `${rooms.filter((x) => x.heating).length} von ${rooms.length} heizen`, open && `Fenster offen: ${open}`].filter(Boolean).join(", ");
    this._modes.forEach((b) => b.setAttribute("aria-pressed", String(full.global.mode === b._mode)));
    rooms.forEach((x) => this._fill(this._rows.get(x.id), x));
  }
}

/* ---------- Personen, Tiere und Gegenstände ---------- */

const WHO = {
  person: { label: "Person", icon: "mdi:account", icons: ["mdi:face-man", "mdi:face-woman", "mdi:account", "mdi:human-child", "mdi:baby-face-outline", "mdi:human-cane"] },
  pet: { label: "Tier", icon: "mdi:paw", icons: ["mdi:paw", "mdi:cat", "mdi:dog-side", "mdi:horse", "mdi:rabbit"] },
  thing: { label: "Gegenstand", icon: "mdi:map-marker", icons: ["mdi:car", "mdi:bicycle", "mdi:motorbike", "mdi:key-variant", "mdi:bag-suitcase", "mdi:trailer"] },
};
const whoOf = (c) => WHO[c.kind] || WHO[!c.entity || domainOf(c.entity) === "person" ? "person" : "thing"];
const NOTE_COLORS = { yellow: "#fff4a3", pink: "#ffc8dd", blue: "#bde0fe", green: "#c7f2c4", orange: "#ffd6a5", purple: "#dcc6ff" };
const NOTE_COLOR_NAMES = { yellow: "Gelb", pink: "Rosa", blue: "Blau", green: "Grün", orange: "Orange", purple: "Lila" };
const NOTE_TEMPLATES = [
  { text: "Bin auf Arbeit", icon: "mdi:briefcase-outline" },
  { text: "Bin beim Arzt", icon: "mdi:doctor" },
  { text: "Bin einkaufen", icon: "mdi:cart-outline" },
  { text: "Bin unterwegs", icon: "mdi:car-outline" },
];

const hasPlace = (st) => !!st && typeof st.attributes.latitude === "number" && typeof st.attributes.longitude === "number";
const placeOf = (st) => [st.attributes.latitude, st.attributes.longitude];

function placeText(hass, st) {
  if (!st) return "Nicht gefunden";
  if (st.state === "home") return "Zuhause";
  if (st.state === "not_home") return "Unterwegs";
  return OFFLINE.includes(st.state) ? "Unbekannt" : resolveText(hass, { entity: st.entity_id }) || st.state;
}
const placeColor = (c, st) => (!st || OFFLINE.includes(st.state) ? GREY : st.state === "home" ? c.home_color || GREEN : c.away_color || BLUE);
const placeIcon = (st) => (!st || OFFLINE.includes(st.state) ? "mdi:map-marker-question" : st.state === "home" ? "mdi:home" : "mdi:map-marker");

/** Luftlinie zwischen zwei Punkten in Metern. */
function metersBetween([lat1, lon1], [lat2, lon2]) {
  const rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(a)));
}
function distanceText(m) {
  if (m < 995) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  return `${(m / 1000).toLocaleString("de-DE", m < 99950 ? { minimumFractionDigits: 1, maximumFractionDigits: 1 } : { maximumFractionDigits: 0 })} km`;
}
const homePlace = (hass) => {
  const zone = hass.states["zone.home"];
  if (hasPlace(zone)) return placeOf(zone);
  return hass.config && typeof hass.config.latitude === "number" ? [hass.config.latitude, hass.config.longitude] : undefined;
};

/** Geräte einer Person: selbst ausgewählt, sonst die in Home Assistant hinterlegten. */
const devicesOf = (hass, c) => {
  if (c.devices) return list(c.devices);
  const st = hass.states[c.entity];
  return domainOf(c.entity) === "person" ? list(st && st.attributes.device_trackers) : c.entity ? [c.entity] : [];
};
/** Andere Entitäten desselben Geräts, z. B. Akku und Adresse vom Handy. */
function siblings(hass, id) {
  const reg = hass.entities || {};
  const device = (reg[id] || {}).device_id;
  return device ? Object.keys(reg).filter((x) => reg[x].device_id === device && hass.states[x]) : [];
}
function batteryOf(hass, id) {
  const st = hass.states[id];
  const own = st && (st.attributes.battery_level ?? st.attributes.battery);
  if (typeof own === "number") return Math.round(own);
  const hit = siblings(hass, id).find((x) => x.startsWith("sensor.") && hass.states[x].attributes.device_class === "battery" && isNumeric(hass.states[x]));
  return hit ? Math.round(Number(hass.states[hit].state)) : undefined;
}
/** Adresse aus der Home-Assistant-App. Der Sensor heißt je nach Sprache anders, seine Attribute nicht. */
function addressOf(hass, c) {
  if (c.address === false) return "";
  const known = (st) => {
    const keys = Object.keys(st.attributes).map((k) => k.toLowerCase().replace(/ /g, "_"));
    return keys.includes("locality") && (keys.includes("postal_code") || keys.includes("thoroughfare"));
  };
  const id = c.address || devicesOf(hass, c).flatMap((d) => siblings(hass, d)).find((x) => x.startsWith("sensor.") && known(hass.states[x]));
  const st = id && hass.states[id];
  return st && !OFFLINE.includes(st.state) ? st.state.split(/\s*\n\s*/).filter(Boolean).join(", ") : "";
}

/** Zähler der Person aus der Integration Notizboard. Notizen gibt es dort nur für Personen. */
function noteSensor(hass, c) {
  if (c.notes === false || domainOf(c.entity) !== "person" || !(hass.services && hass.services.notizboard)) return undefined;
  const reg = hass.entities || {};
  return Object.keys(hass.states).find((id) => id.startsWith("sensor.") && (reg[id] || {}).platform === "notizboard" && hass.states[id].attributes.person === c.entity);
}
const notesOf = (hass, id) => list(id && hass.states[id] && hass.states[id].attributes.notes);
/** Dieselbe Regel wie im Notizboard: wer geschrieben hat, die Person selbst und Admins. */
function mayDelete(hass, note) {
  const user = hass.user;
  if (!user || user.is_admin || !note.user_id || note.user_id === user.id) return true;
  const st = hass.states[note.person];
  return !!st && st.attributes.user_id === user.id;
}

const PERSON_STYLE = `
  .card { position: relative; display: grid; grid-template-columns: minmax(0, 1fr); gap: calc(9px * var(--s, 1)); }
  .card, :host([glass]) .card { padding: calc(11px * var(--s, 1)) 12px; }
  .top { gap: 6px; } .main { width: 100%; gap: 11px; } .face { width: calc(46px * var(--s, 1)); height: calc(46px * var(--s, 1)); border-radius: 50%; object-fit: cover; flex: none; }
  .note { position: relative; flex: none; width: clamp(40px, calc(42px * var(--s, 1)), 46px); height: clamp(40px, calc(42px * var(--s, 1)), 46px); padding: 0; border-radius: 50%; display: grid; place-items: center; --mdc-icon-size: calc(25px * var(--s, 1)); }
  .note b { position: absolute; top: -2px; right: -3px; min-width: 21px; height: 21px; padding: 0 5px; border-radius: 11px; display: grid; place-items: center; font-size: 13px; font-weight: 700; line-height: 1;
    background: ${RED}; color: #fff; box-shadow: 0 0 0 2px var(--card-background-color, #fff); }
  .pill { display: flex; align-items: center; justify-content: center; gap: 6px; min-width: 0; min-height: calc(42px * var(--s, 1)); padding: 4px 8px; border-radius: calc(16px * var(--s, 1)); font-size: calc(15.5px * var(--s, 1));
    font-weight: 500; --mdc-icon-size: calc(21px * var(--s, 1)); transition: background-color .35s, color .35s; }
  .pill span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .pill ha-icon { flex: none; }
  :host(:not([glass])) .pill { background: color-mix(in srgb, currentColor 18%, transparent) !important; color: inherit !important; }
  :host([compact]) .top { position: relative; } :host([compact]) .note { position: absolute; top: -4px; right: -2px; } :host([compact]) .pill { font-size: 13px; padding: 4px; } :host([compact]) .pill ha-icon { display: none; }
`;

class TafelPerson extends TafelBase {
  static getConfigElement() {
    return document.createElement("tafel-person-editor");
  }

  static getStubConfig() {
    return {};
  }

  setConfig(config) {
    this._config = config || {};
    this._entities = new Set([this._config.entity].filter(Boolean));
    this._areas = [];
    this.toggleAttribute("glass", this._config.style !== "solid");
    this.style.setProperty("--s", sizeOf(this._config.size));
    this._icon = document.createElement("ha-icon");
    this._face = h("img", "face");
    this._face.alt = "";
    this._face.addEventListener("error", () => {
      this._broken = this._face.src;
      this._update();
    });
    this._name = h("span", "name");
    this._main = h("button", "main press", this._icon, this._face, h("span", "text", this._name));
    this._count = h("b");
    this._note = h("button", "note press", ico("mdi:note-edit-outline"), this._count);
    this._note.addEventListener("click", () => this._open("notes"));
    this._pillIcon = ico("mdi:home");
    this._pillText = h("span");
    this._pill = h("button", "pill press", this._pillIcon, this._pillText);
    [this._main, this._pill].forEach((el) => bindPress(el, () => this._tap(this._config.tap_action), () => this._tap(this._config.hold_action || { action: "more-info" })));
    this._card = h("div", "card", h("div", "top", this._main, this._note), this._pill);
    const style = document.createElement("style");
    style.textContent = STYLE + PERSON_STYLE;
    this.shadowRoot.replaceChildren(style, this._card);
    if (this._hass) this._update();
  }

  getCardSize() {
    return 2;
  }

  getGridOptions() {
    return { columns: 6, min_columns: 3 };
  }

  _tap(action) {
    if (!action || action.action === "popup") return this._open();
    runAction(this, this._hass, action, this._config.entity).catch((e) => console.error("tafel-card:", e));
  }

  _open(jump) {
    const { grid_options, layout_options, view_layout, visibility, size, tap_action, hold_action, ...c } = this._config;
    if (this.preview || !c.entity) return;
    const own = c.popup || {};
    this._popup = TafelPopup.open(this, {
      config: { style: "glass", ...own, cards: [{ ...c, popup: undefined, type: "custom:tafel-standort", jump }, ...list(own.cards)] },
      source: this._card,
      title: this._name.textContent,
      icon: this._icon.icon || whoOf(c).icon,
      color: () => this._color,
      sub: () => {
        const st = this._hass.states[c.entity];
        return st ? sinceWords(st, placeText(this._hass, st)) : "Nicht gefunden";
      },
    });
  }

  _update() {
    const hass = this._hass;
    const c = this._config;
    const st = hass.states[c.entity];
    const sensor = noteSensor(hass, c);
    this._entities = new Set([c.entity, sensor || "sensor.notizboard"].filter(Boolean));
    this._color = placeColor(c, st);
    const name = c.name || (st && st.attributes.friendly_name) || c.entity || "Noch niemand ausgewählt";
    setText(this._name, name);
    const picture = !c.icon && st && st.attributes.entity_picture;
    const url = picture ? (hass.hassUrl ? hass.hassUrl(picture) : picture) : "";
    if (url && this._face.getAttribute("src") !== url) this._face.src = url;
    this._face.hidden = !url || this._broken === this._face.src;
    setIcon(this._icon, this._face.hidden ? c.icon || (st && st.attributes.icon) || whoOf(c).icon : "");
    const text = c.entity ? placeText(hass, st) : "Bitte auswählen";
    this._pillText.textContent = text;
    setIcon(this._pillIcon, placeIcon(st));
    const color = cssColor(this._color);
    this._pill.style.backgroundColor = color;
    this._pill.style.color = textOn(this._color, this);
    this._card.style.backgroundColor = this.hasAttribute("glass") ? "" : color;
    this._card.style.color = this.hasAttribute("glass") ? "var(--primary-text-color, #15181c)" : textOn(this._color, this);
    this._main.setAttribute("aria-label", `${name}, ${text}`);
    const n = sensor ? notesOf(hass, sensor).length : 0;
    this._note.hidden = !sensor;
    this._count.hidden = !n;
    this._count.textContent = n > 99 ? "99+" : n;
    this._note.setAttribute("aria-label", n ? `Notizen von ${name}, ${n}` : `Notiz für ${name} schreiben`);
  }
}

const PLACE_STYLE = `
  .all { display: grid; gap: 10px; grid-template-columns: minmax(0, 1fr); font-family: var(--ha-font-family-body, Roboto, sans-serif); color: var(--primary-text-color, #15181c); }
  .map { position: relative; border-radius: 22px; overflow: hidden; border: 1px solid color-mix(in srgb, var(--primary-text-color, #15181c) 22%, transparent); --ha-card-border-width: 0; --ha-card-border-radius: 22px; }
  .map p, .none { margin: 0; padding: 22px 14px; text-align: center; color: var(--secondary-text-color, #555); }
  h3 { margin: 8px 6px 0; font-size: 17px; font-weight: 500; }
  .card .name, .card .sub { white-space: normal; overflow-wrap: anywhere; }
  .dev.on .card { outline: 3px solid ${BLUE}; outline-offset: -1px; }
  .paper { display: flex; align-items: center; gap: 8px; padding: 9px 6px 9px 15px; border-radius: 18px; color: #15181c; } .paper > span { flex: 1; min-width: 0; overflow-wrap: anywhere; white-space: pre-wrap; font-size: 16px; }
  .paper small { display: block; font-size: 13px; opacity: .78; margin-top: 2px; white-space: normal; } .paper button { min-width: 44px; height: 44px; padding: 0 10px; border-radius: 22px; font-size: 14px; font-weight: 500; flex: none; }
  .paper button.sure { background: ${RED}; color: #fff; }
  .quick { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .quick button, textarea, .long { background: color-mix(in srgb, var(--card-background-color, #fff) 45%, transparent); border: 1px solid color-mix(in srgb, var(--primary-text-color, #15181c) 22%, transparent); }
  .quick button { display: flex; align-items: center; gap: 9px; min-height: 48px; padding: 6px 13px; border-radius: 18px; font-size: 15px; text-align: left; } .quick ha-icon { flex: none; --mdc-icon-size: 21px; }
  textarea { font: inherit; font-size: 16px; color: inherit; width: 100%; min-height: 76px; padding: 12px 14px; border-radius: 18px; resize: vertical; }
  .opts { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .long { display: flex; padding: 3px; border-radius: 15px; } .long button { min-height: 38px; padding: 0 11px; border-radius: 12px; font-size: 14px; } .long .on { background: ${BLUE}; color: #fff; }
  .inks { display: flex; gap: 2px; } .inks button { width: 30px; height: 40px; padding: 0; display: grid; place-items: center; } .inks i { width: 26px; height: 26px; border-radius: 50%; border: 1px solid rgba(0, 0, 0, .25); }
  .inks .on i { box-shadow: 0 0 0 2px var(--card-background-color, #fff), 0 0 0 4px var(--primary-text-color, #15181c); }
  .save { margin-left: auto; min-height: 44px; padding: 0 18px; border-radius: 16px; font-size: 15px; font-weight: 500; background: ${BLUE}; color: #fff; } .save:disabled { opacity: .5; }
  .oops { margin: 0 6px; color: var(--error-color, ${RED}); font-size: 14px; }
  textarea:focus-visible { outline: 3px solid ${BLUE}; outline-offset: 0; }
`;

/** Inhalt des Pop-ups: Landkarte, Entfernung, Adresse, Notizen und Geräte. */
class TafelStandort extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._ink = "yellow";
    this._keep = "today";
  }

  setConfig(config) {
    this._config = config || {};
    const style = document.createElement("style");
    style.textContent = STYLE + PLACE_STYLE;
    const card = () => document.createElement("tafel-card");
    this._mapBox = h("div", "map");
    this._way = card();
    this._notes = h("div", "all");
    this._devices = h("div", "all");
    this.shadowRoot.replaceChildren(style, h("div", "all", this._mapBox, this._way, this._notes, this._devices));
    this._mapKey = this._noteKey = this._devKey = undefined;
    if (this._hass) this.hass = this._hass;
  }

  getCardSize() {
    return 8;
  }

  connectedCallback() {
    this._clock = setInterval(() => {
      const win = closestDeep(this, "tafel-popup");
      if (win) win.update();
      else if (this._hass) this.hass = this._hass;
    }, 20000);
    if (this._config && this._config.jump === "notes") this._jump();
  }

  disconnectedCallback() {
    clearInterval(this._clock);
  }

  /** Erst wenn das Pop-up aufgeklappt ist, stimmt die Stelle. */
  _jump() {
    setTimeout(() => this.isConnected && this._notes.childElementCount && this._notes.scrollIntoView({ block: "start", behavior: "smooth" }), 420);
  }

  get hass() {
    return this._hass;
  }

  set hass(hass) {
    this._hass = hass;
    const c = this._config;
    if (!c) return;
    const st = hass.states[c.entity];
    const ids = devicesOf(hass, c).filter((id) => hass.states[id]);
    const home = homePlace(hass);
    const at = hasPlace(st) ? st : ids.map((id) => hass.states[id]).find(hasPlace);
    const away = !!st && st.state !== "home" && !OFFLINE.includes(st.state);

    const show = (el, cfg) => {
      const key = JSON.stringify(cfg);
      if (el._key !== key) {
        el._key = key;
        el.setConfig({ style: "glass", tap_action: { action: "none" }, ...cfg });
      }
      el.hass = hass;
    };
    const address = addressOf(hass, c);
    const far = away && home && at ? metersBetween(placeOf(at), home) : undefined;
    // Unterwegs steht die Adresse unter der Entfernung, sonst in einer eigenen Zeile.
    if (far !== undefined) show(this._way, { name: `${distanceText(far)} bis nach Hause`, icon: "mdi:home-map-marker", color: placeColor(c, st), secondary: { text: address || "Luftlinie" } });
    else if (address) show(this._way, { name: "Adresse", icon: "mdi:map-marker-radius", color: placeColor(c, st), secondary: { text: address } });
    this._way.hidden = far === undefined && !address;

    this._updateMap(ids, st, far !== undefined ? [placeOf(at), home] : undefined);
    this._updateNotes();
    this._updateDevices(ids);
  }

  /* --- Landkarte: die Karte „map“ aus Home Assistant --- */

  _updateMap(ids, st, line) {
    const hass = this._hass;
    const c = this._config;
    this._line = line;
    const placed = ids.filter((id) => hasPlace(hass.states[id]));
    // Ohne Gerät mit Standort zeigt die Landkarte die Person selbst.
    const who = placed.length ? placed : hasPlace(st) ? [c.entity] : [];
    if (!who.includes(this._focus)) this._focus = undefined;
    const names = c.device_names || {};
    const zone = !this._focus && hasPlace(hass.states["zone.home"]);
    const entities = [
      ...(zone ? [{ entity: "zone.home", focus: true }] : []),
      ...(this._focus ? [this._focus] : who).map((id) => ({ entity: id, name: names[id] || entityName(hass, id), label_mode: "icon", color: placeColor(c, hass.states[id]) })),
    ];
    const key = JSON.stringify([who, this._focus, c.hours, entities.map((x) => x.color)]);
    if (key !== this._mapKey) {
      this._mapKey = key;
      if (!who.length) {
        this._map = undefined;
        const p = h("p");
        p.textContent = "Noch kein Standort bekannt.";
        this._mapBox.replaceChildren(p);
        return;
      }
      const config = { type: "map", entities, hours_to_show: Number(c.hours) || 0, auto_fit: true, fit_zones: true, default_zoom: 14, aspect_ratio: "16:10" };
      if (this._map) this._map.setConfig(config);
      else
        window.loadCardHelpers().then((helpers) => {
          if (key !== this._mapKey) return this._hass && ((this._mapKey = undefined), (this.hass = this._hass));
          const mount = () => {
            this._map = helpers.createCardElement(config);
            this._map.addEventListener("ll-rebuild", (e) => (e.stopPropagation(), mount()), { once: true });
            this._map.hass = this._hass;
            this._mapBox.replaceChildren(this._map);
          };
          mount();
          [600, 1500, 3500].forEach((t) => setTimeout(() => this._drawLine(), t));
        });
    }
    if (this._map) this._map.hass = hass;
    this._drawLine();
  }

  /**
   * Gepunktete Luftlinie. Die Karte „map“ kennt dafür keine Option, deshalb kommt sie zu den Wegen der
   * Landkarte darin dazu. Ändert Home Assistant das einmal, fehlt nur die Linie.
   */
  _drawLine() {
    const map = this._map && this._map.shadowRoot && this._map.shadowRoot.querySelector("ha-map");
    if (!map) return;
    // Platz für die Sprechblasen, die über ihrem Punkt stehen.
    if (!map.fitPadding) map.fitPadding = { top: 48 };
    const line = this._focus ? undefined : this._line;
    const key = JSON.stringify(line || "");
    const paths = list(map.paths);
    const old = paths.filter((x) => x.tafel);
    if (line ? old.length && old[0].tafel === key : !old.length) return;
    const [a, b] = line || [];
    const n = 14;
    const dots = line
      ? Array.from({ length: n - 1 }, (_, i) => ({
          tafel: key,
          name: "Luftlinie nach Hause",
          color: cssColor(BLUE),
          points: [{ point: [a[0] + ((b[0] - a[0]) * (i + 1)) / n, a[1] + ((b[1] - a[1]) * (i + 1)) / n], timestamp: new Date() }],
        }))
      : [];
    map.paths = [...paths.filter((x) => !x.tafel), ...dots];
  }

  /* --- Geräte --- */

  _updateDevices(ids) {
    const hass = this._hass;
    const c = this._config;
    const key = ids.join();
    if (key !== this._devKey) {
      this._devKey = key;
      const title = h("h3");
      title.textContent = ids.length === 1 ? "Gerät" : "Geräte";
      this._cards = ids.map((id) => {
        const card = document.createElement("tafel-card");
        const box = h("div", "dev", card);
        // Antippen holt das Gerät in die Mitte der Landkarte, nochmal zeigt wieder alles.
        box.addEventListener("click", () => {
          if (!hasPlace(this._hass.states[id])) return;
          this._focus = this._focus === id ? undefined : id;
          this.hass = this._hass;
          if (this._focus) this._mapBox.scrollIntoView({ block: "nearest", behavior: "smooth" });
        }, true);
        return { id, card, box };
      });
      this._devices.replaceChildren(...(ids.length ? [title, ...this._cards.map((x) => x.box)] : []));
    }
    this._cards.forEach(({ id, card, box }) => {
      const st = hass.states[id];
      const battery = batteryOf(hass, id);
      box.classList.toggle("on", this._focus === id);
      const cfg = {
        style: "glass",
        name: (c.device_names || {})[id] || entityName(hass, id),
        icon: st.attributes.icon || ((hass.entities[id] || {}).platform === "mobile_app" ? "mdi:cellphone" : "mdi:crosshairs-gps"),
        color: placeColor(c, st),
        secondary: { text: [placeText(hass, st), battery !== undefined && `Akku ${battery} %`].filter(Boolean).join(", ") },
        tap_action: { action: "none" },
      };
      const now = JSON.stringify(cfg);
      if (card._key !== now) {
        card._key = now;
        card.setConfig(cfg);
      }
      card.hass = hass;
      card.shadowRoot.querySelector(".main").classList.toggle("idle", !hasPlace(st));
    });
  }

  /* --- Notizen --- */

  _call(service, data) {
    this._oops.textContent = "";
    return this._hass.callService("notizboard", service, data).then(
      () => true,
      (err) => {
        this._oops.textContent = (err && err.message) || "Das hat nicht geklappt.";
        return false;
      }
    );
  }

  async _write(text, field) {
    const note = String(text || "").trim();
    if (!note || this._busy) return;
    const data = { text: note, person: this._config.entity, color: this._ink };
    if (this._keep === "4h") data.expires_in = 4;
    if (this._keep === "today") data.expires_in = Math.max(0.05, Math.round((new Date().setHours(23, 59, 59, 0) - Date.now()) / 36000) / 100);
    this._busy = this._save.disabled = true;
    const ok = await this._call("add_note", data);
    this._busy = this._save.disabled = false;
    if (ok && field) field.value = "";
  }

  _buildNotes() {
    const c = this._config;
    const title = h("h3");
    title.textContent = "Notizen";
    this._papers = h("div", "all");
    const quick = list(c.templates || NOTE_TEMPLATES).map((t) => (typeof t === "string" ? { text: t } : t)).filter((t) => t && t.text).map((t) => {
      const b = h("button", "press", t.icon ? ico(t.icon) : null, t.text);
      b.addEventListener("click", () => this._write(t.text));
      return b;
    });
    const text = h("textarea");
    text.maxLength = 1000;
    text.placeholder = "Eigene Notiz schreiben …";
    text.setAttribute("aria-label", "Eigene Notiz");
    const choice = (cls, options, now, pick) => {
      const box = h("div", cls);
      const draw = (value) => [...box.children].forEach((b) => {
        b.classList.toggle("on", b._value === value);
        b.setAttribute("aria-pressed", String(b._value === value));
      });
      box.append(...options.map(([value, inner, label]) => {
        const b = h("button", "press", inner);
        b._value = value;
        if (label) b.setAttribute("aria-label", label);
        b.addEventListener("click", () => (pick(value), draw(value)));
        return b;
      }));
      draw(now);
      return box;
    };
    const long = choice("long", [["today", "Heute"], ["4h", "4 Std."], ["none", "Dauerhaft"]], this._keep, (v) => (this._keep = v));
    const inks = choice("inks", Object.entries(NOTE_COLORS).map(([k, color]) => {
      const dot = h("i");
      dot.style.background = color;
      return [k, dot, NOTE_COLOR_NAMES[k]];
    }), this._ink, (v) => (this._ink = v));
    this._save = h("button", "save press", "Speichern");
    this._save.addEventListener("click", () => this._write(text.value, text));
    this._oops = h("p", "oops");
    this._oops.setAttribute("role", "alert");
    this._notes.replaceChildren(title, this._papers, h("div", "quick", ...quick), text, h("div", "opts", long, inks, this._save), this._oops);
  }

  _updateNotes() {
    const hass = this._hass;
    const sensor = noteSensor(hass, this._config);
    if (!sensor) {
      if (this._noteKey !== null) this._notes.replaceChildren();
      this._noteKey = null;
      return;
    }
    // Das Schreibfeld bleibt stehen, damit angefangener Text nicht verschwindet.
    if (!this._noteKey) this._buildNotes();
    const notes = notesOf(hass, sensor);
    const key = JSON.stringify([notes, Math.floor(Date.now() / 60000)]);
    if (key === this._noteKey) return;
    this._noteKey = key;
    const none = h("p", "none");
    none.textContent = "Noch keine Notizen.";
    this._papers.replaceChildren(
      ...notes.map((n) => {
        const ago = (t) => (Date.now() - new Date(t) < 60000 ? "gerade eben" : sinceText(hass, { last_changed: t }).replace(/^./, (x) => x.toLowerCase()));
        const small = h("small");
        const until = n.expires && new Date(n.expires);
        const time = until && until.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
        const today = until && until.toDateString() === new Date().toDateString();
        small.textContent = [n.author, ago(n.created), until && (today && until.getHours() === 23 && until.getMinutes() > 57 ? "nur heute" : `bis ${today ? "" : `${until.toLocaleDateString("de-DE", { day: "numeric", month: "numeric" })} `}${time} Uhr`)].filter(Boolean).join(", ");
        const text = h("span");
        text.textContent = n.text;
        text.append(small);
        const el = h("div", "paper", n.pinned ? ico("mdi:pin") : null, text);
        el.style.background = NOTE_COLORS[n.color] || NOTE_COLORS.yellow;
        if (mayDelete(hass, n)) {
          const del = h("button", "press", ico("mdi:delete-outline"));
          del.setAttribute("aria-label", `Notiz löschen: ${n.text}`);
          // Erst der zweite Tipp löscht.
          del.addEventListener("click", () => {
            if (del.classList.contains("sure")) return this._call("delete_note", { note_id: n.id });
            del.classList.add("sure");
            del.replaceChildren("Löschen?");
            del.setAttribute("aria-label", `Wirklich löschen: ${n.text}`);
            setTimeout(() => {
              del.classList.remove("sure");
              del.replaceChildren(ico("mdi:delete-outline"));
            }, CONFIRM_MS);
          });
          el.append(del);
        }
        return el;
      }),
      ...(notes.length ? [] : [none])
    );
  }
}

/* ---------- Meldeleiste ---------- */

const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Zustände, in denen eine Maschine nicht läuft. Alles andere gilt als „läuft“, solange nichts eingestellt ist. */
const IDLE = ("off power_off poweroff power_fail none idle ready initial initializing standby sleep end ended finish finished done complete completed running_end cleaning_is_done " +
  "cooling_done error fault cancel cancelled canceled aborted stop stopped inactive not_running reserved reservation scheduled delay delayed delayed_start delay_start " +
  "aus bereit beendet fertig fehler abgebrochen geplant getrennt verzögerter_start disconnected false").split(" ");
const slug = (state) => String(state).trim().toLowerCase().replace(/[\s-]+/g, "_");
const isNumber = (state) => String(state).trim() !== "" && !Number.isNaN(Number(state));

/** Haier, Hoover und Candy (Erweiterung hOn) melden Zahlen: 7 heißt „beendet“, nicht „läuft“. */
const HON = { 0: "off", 1: "ready", 2: "running", 3: "paused", 4: "scheduled", 5: "scheduled", 6: "error", 7: "finished", 8: "running", 9: "running" };

/** Zustand als Wort. Zahlen übersetzt Home Assistant oft selbst, zum Beispiel „7“ in „Beendet“. */
function stateWord(hass, id, state) {
  const st = hass && id && hass.states[id];
  if (!st || !isNumber(state) || st.attributes.unit_of_measurement) return slug(state);
  const reg = (hass.entities || {})[id] || {};
  if (reg.platform === "hon" && HON[Number(state)]) return reg.translation_key === "dishwasher_mode" && Number(state) === 3 ? "scheduled" : HON[Number(state)];
  const label = hass.formatEntityState ? hass.formatEntityState(st, state) : "";
  return /[a-zäöü]/i.test(label || "") ? slug(label) : slug(state);
}

function isRunning(hass, item, state) {
  if (list(item.running).length) return list(item.running).includes(state);
  const word = stateWord(hass, item.entity, state);
  return !IDLE.includes(word) && !(isNumber(word) && Number(word) <= 0);
}
const isPaused = (word) => /^(pause|paused|pausiert)$/.test(word);

const NOTICE = {
  machine: { label: "Maschine", sub: "Waschmaschine, Trockner, Geschirrspüler", icon: "mdi:washing-machine" },
  batteries: { label: "Leere Batterien", sub: "Aus der Erweiterung Batterien", icon: "mdi:battery-alert", color: RED },
  silent: { label: "Sensor meldet sich nicht", sub: "Zum Beispiel seit einem Tag", icon: "mdi:access-point-off", color: ORANGE },
  dwd: { label: "Wetterwarnungen", sub: "Vom Deutschen Wetterdienst (DWD)", icon: "mdi:alert", color: ORANGE },
  mail: { label: "Post", sub: "Kontakt am Briefkasten", icon: "mdi:mailbox-up", color: YELLOW },
  custom: { label: "Eigene Meldung", sub: "Wenn ein Gerät einen bestimmten Zustand hat", icon: "mdi:bell", color: BLUE },
};
const machineIcon = (name) => (/sp(ü|ue)l|dish/i.test(name) ? "mdi:dishwasher" : /trockn|dry/i.test(name) ? "mdi:tumble-dryer" : "mdi:washing-machine");
const noticeName = (hass, x) => x.name || (x.type === "mail" ? "Post ist da" : x.entity ? entityName(hass, x.entity) : NOTICE[x.type] ? NOTICE[x.type].label : "Meldung");

/** 85 Minuten → „1 Std. 25 Min.“ */
function durationText(ms) {
  const min = Math.max(1, Math.ceil(ms / MINUTE - 0.01));
  const [h, m] = [Math.floor(min / 60), min % 60];
  return [h && `${h} Std.`, m && `${m} Min.`].filter(Boolean).join(" ");
}
/** 85 Minuten → „1:25 Std.“, wenn wenig Platz ist */
function shortTime(ms) {
  const min = Math.max(1, Math.ceil(ms / MINUTE - 0.01));
  return min < 60 ? `${min} Min.` : `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")} Std.`;
}
/** Zeitpunkt des Endes, egal ob das Gerät Minuten, „1:25:00“ oder Datum und Uhrzeit meldet. */
function endOf(st) {
  if (!st || OFFLINE.includes(st.state)) return undefined;
  const text = st.state.trim();
  const from = new Date(st.last_changed).getTime();
  if (text !== "" && !Number.isNaN(Number(text))) {
    const unit = { d: DAY, h: HOUR, std: HOUR, s: 1000, sec: 1000, ms: 1 }[String(st.attributes.unit_of_measurement || "min").toLowerCase().replace(".", "")] || MINUTE;
    return Number(text) > 0 ? from + Number(text) * unit : undefined;
  }
  const clock = text.match(/^(\d+):(\d\d)(?::(\d\d))?$/);
  if (clock) {
    const ms = clock[1] * HOUR + clock[2] * MINUTE + (clock[3] || 0) * 1000;
    return ms ? from + ms : undefined;
  }
  const end = /^\d{4}-\d\d-\d\d/.test(text) ? new Date(text).getTime() : NaN;
  return Number.isNaN(end) ? undefined : end;
}
const clockText = (t) => {
  const at = new Date(t);
  const day = at.toDateString() === new Date().toDateString() ? "" : `${at.toLocaleDateString("de-DE", { weekday: "short", day: "numeric", month: "numeric" })}, `;
  return `${day}${at.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })} Uhr`;
};
const spanText = (ms) => {
  const [one, many, size] = [["Tag", "Tagen", DAY], ["Stunde", "Stunden", HOUR], ["Minute", "Minuten", MINUTE]].find(([, , n]) => ms >= n) || ["Minute", "Minuten", MINUTE];
  const n = Math.max(1, Math.floor(ms / size));
  return `${n} ${n === 1 ? one : many}`;
};

/* Wetterwarnungen aus der Integration „Deutscher Wetterdienst (DWD) Wetterwarnungen“. Farben wie auf der Warnkarte. */
const DWD_LEVELS = { 1: ["Wetterwarnung", "#ffeb3b"], 2: ["Markantes Wetter", "#fb8c00"], 3: ["Unwetterwarnung", "#e53935"], 4: ["Extremes Unwetter", "#880e4f"] };
const DWD_ICONS = [
  [/gewitter/i, "mdi:weather-lightning"], [/orkan|sturm|böe|wind/i, "mdi:weather-windy"], [/tauwetter/i, "mdi:snowflake-melt"], [/schnee/i, "mdi:weather-snowy-heavy"],
  [/glätte|glatteis/i, "mdi:snowflake-alert"], [/frost/i, "mdi:snowflake-thermometer"], [/regen/i, "mdi:weather-pouring"], [/nebel/i, "mdi:weather-fog"], [/hitze|uv/i, "mdi:weather-sunny-alert"],
];
const dwdSensors = (hass) =>
  Object.values(hass.states).filter((st) => st.entity_id.startsWith("sensor.") && st.attributes.region_id !== undefined && st.attributes.warning_count !== undefined && !((hass.entities || {})[st.entity_id] || {}).hidden);

/** „SCHWERES GEWITTER mit HAGEL“ → „Schweres Gewitter mit Hagel“ */
const calmText = (text) => String(text || "").replace(/[A-ZÄÖÜ]{2,}/g, (w) => (/^(UV|DWD)$/.test(w) ? w : ["UND", "MIT", "VOR", "ODER", "BIS"].includes(w) ? w.toLowerCase() : w[0] + w.slice(1).toLowerCase()));

/** Alle gültigen Warnungen, die schwersten zuerst. x = { region, level, advance } */
function dwdWarnings(hass, x, now) {
  const seen = new Set();
  return dwdSensors(hass)
    .filter((st) => !x.region || String(st.attributes.region_id) === String(x.region))
    .flatMap((st) => Array.from({ length: Number(st.attributes.warning_count) || 0 }, (_, i) => {
      const get = (key) => st.attributes[`warning_${i + 1}_${key}`];
      const time = (key) => (get(key) ? new Date(get(key)).getTime() : undefined);
      return { entity: st.entity_id, region: st.attributes.region_name, level: Math.min(4, Math.max(1, Number(get("level")) || 1)), name: calmText(get("name")) || "Wetterwarnung", text: get("description"), todo: get("instruction"), start: time("start"), end: time("end") };
    }))
    .filter((w) => {
      const key = [w.region, w.name, w.level, w.start, w.end].join();
      if ((w.end && w.end <= now) || w.level < (Number(x.level) || 1) || (x.advance === false && w.start > now) || seen.has(key)) return false;
      return seen.add(key);
    })
    .sort((a, b) => b.level - a.level || (a.start || 0) - (b.start || 0));
}
const dwdIcon = (w) => (DWD_ICONS.find(([test]) => test.test(w.name)) || [0, "mdi:alert"])[1];
const dwdTime = (w, now) => (w.start > now ? `ab ${clockText(w.start)}` : w.end ? `bis ${clockText(w.end)}` : "");

/** Sensor der Integration Batterien. Er kennt Name, Typ und Anzahl und weiß, was leer ist. */
const batterySensor = (hass) => {
  const id = Object.keys(hass.states).find((x) => x.startsWith("sensor.") && Array.isArray(hass.states[x].attributes.batteries) && ((hass.entities || {})[x] || {}).platform === "batterien");
  return id && hass.states[id];
};
/** Batterie mit eigenem Namen und Symbol. own = items der Meldung. */
const renamed = (b, own) => ({ ...b, original: b.name, name: (own[b.entity_id] || {}).name || b.name, icon: (own[b.entity_id] || {}).icon });

function emptyBatteries(hass, own = {}) {
  const st = batterySensor(hass);
  if (!st) return { rows: [], shopping: {} };
  const level = (b) => {
    const x = hass.states[b.entity_id];
    return x && isNumeric(x) ? Number(x.state) : 0;
  };
  // Zwei Geräte können gleich heißen. Dann ist das mit dem niedrigeren Stand gemeint.
  const pool = st.attributes.batteries.filter((b) => !b.hidden).sort((a, b) => level(a) - level(b));
  const rows = list(st.attributes.devices).map((name) => {
    const i = pool.findIndex((b) => b.name === name);
    return i < 0 ? { name } : renamed(pool.splice(i, 1)[0], own);
  });
  return { rows, shopping: st.attributes.shopping || {} };
}
const batteryText = (b) => (b.type ? `${b.quantity || 1}× ${b.type}` : "");

/** Geräte, deren Meldungen überwacht werden: alle mit Batterie, die in der Erweiterung ausgewählt sind. Handys schlafen oft und bleiben draußen. */
const watchedSensors = (hass) => {
  const st = batterySensor(hass);
  return (st ? st.attributes.batteries : []).filter((b) => !b.hidden && hass.states[b.entity_id] && ((hass.entities || {})[b.entity_id] || {}).platform !== "mobile_app");
};
// Diese Werte ändern sich ständig. Bleiben sie einen Tag stehen, ist der Sensor weg.
const LIVELY = ["temperature", "humidity", "illuminance", "atmospheric_pressure", "pressure", "carbon_dioxide", "moisture", "signal_strength", "power", "voltage"];
const heard = new Map();

/**
 * Seit wann schweigt ein Sensor? Nicht erreichbar zählt immer. Ist er erreichbar, zählt die letzte Meldung,
 * aber nur bei Geräten mit Messwerten: Ein Fensterkontakt ist auch dann still, wenn nur niemand das Fenster öffnet.
 */
function silentSince(hass, b) {
  const group = [...new Set([b.entity_id, ...siblings(hass, b.entity_id)])].map((id) => hass.states[id]).filter((st) => !["button", "event", "update", "scene"].includes(domainOf(st.entity_id)));
  const time = (st, key) => new Date(st[key] || st.last_changed).getTime();
  if (group.every((st) => OFFLINE.includes(st.state))) return Math.max(...group.map((st) => time(st, "last_changed")));
  const seen = group.find((st) => /last_seen|zuletzt_gesehen/.test(st.entity_id) && !Number.isNaN(new Date(st.state).getTime()));
  if (seen) return new Date(seen.state).getTime();
  if (!group.some((st) => domainOf(st.entity_id) === "sensor" && LIVELY.includes(st.attributes.device_class) && !OFFLINE.includes(st.state))) return undefined;
  return Math.max(...group.map((st) => Math.max(time(st, "last_updated"), heard.get(st.entity_id) || 0)));
}
/** Die Oberfläche erfährt nur Änderungen. Ob ein gleicher Wert erneut kam, steht in last_reported. */
async function askHeard(hass, b) {
  const ids = [b.entity_id, ...siblings(hass, b.entity_id)].filter((id) => domainOf(id) === "sensor" && LIVELY.includes(hass.states[id].attributes.device_class));
  await Promise.all(ids.slice(0, 4).map((id) => hass.callApi("GET", `states/${id}`).then((st) => heard.set(id, new Date(st.last_reported || st.last_updated).getTime()), () => {})));
}

const NOTICE_STYLE = `
  .all { display: grid; gap: 10px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .n { grid-column: 1 / -1; position: relative; display: grid; grid-template-columns: minmax(0, 1fr); gap: calc(8px * var(--s, 1)); align-content: start; }
  .n.half { grid-column: auto; }
  .card.n, :host([glass]) .card.n { padding: calc(10px * var(--s, 1)) 12px; }
  .n .main { width: 100%; gap: 11px; } .n .top { gap: 6px; }
  .n .main > ha-icon { width: calc(44px * var(--s, 1)); height: calc(44px * var(--s, 1)); border-radius: 50%; display: grid; place-items: center; --mdc-icon-size: calc(25px * var(--s, 1)); background: var(--chip); color: var(--chip-text); }
  .n .big { display: block; font-size: calc(17px * var(--s, 1)); font-weight: 700; line-height: 1.25; }
  .n .name { font-size: calc(17px * var(--s, 1)); font-weight: 700; white-space: normal; overflow-wrap: anywhere; } .n .sub { font-size: calc(14px * var(--s, 1)); white-space: normal; }
  .n.machine .name { font-size: calc(14px * var(--s, 1)); font-weight: 500; }
  .tick { flex: none; width: 44px; height: 44px; padding: 0; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, currentColor 14%, transparent); } .tick ha-icon { --mdc-icon-size: 24px; }
  .way { height: 7px; border-radius: 4px; overflow: hidden; background: color-mix(in srgb, currentColor 15%, transparent); } .way i { display: block; height: 100%; border-radius: 4px; background: var(--chip); transition: width .4s; }
  .low { display: flex; align-items: center; gap: 6px; } .foot { flex: 1; min-width: 0; font-size: calc(14px * var(--s, 1)); }
  .half .main { gap: 8px; } .half .main > ha-icon { width: calc(38px * var(--s, 1)); height: calc(38px * var(--s, 1)); --mdc-icon-size: calc(22px * var(--s, 1)); }
  .half .big { font-size: calc(16px * var(--s, 1)); letter-spacing: -.2px; }
  .calm { grid-column: 1 / -1; margin: 0; padding: 16px; text-align: center; border-radius: 18px; border: 2px dashed var(--divider-color, #ccc); color: var(--secondary-text-color, #555); }
  .go { flex: none; opacity: .7; }
`;

/** Geräte mit einer Restzeit, dazu gleich Status und Tür. */
function findMachines(hass) {
  const groups = {};
  Object.keys(hass.states).forEach((id) => {
    const device = ((hass.entities || {})[id] || {}).device_id;
    if (device) (groups[device] = groups[device] || []).push(id);
  });
  const label = (id) => `${id} ${entityName(hass, id)}`;
  const pick = (ids, tests) => {
    for (const test of tests) {
      const hit = ids.find((id) => test.test(label(id)));
      if (hit) return hit;
    }
    return undefined;
  };
  return Object.entries(groups).flatMap(([device, ids]) => {
    const sensors = ids.filter((id) => domainOf(id) === "sensor");
    const time = pick(sensors.filter((id) => !/percent|prozent|filter/i.test(label(id)) && hass.states[id].attributes.unit_of_measurement !== "%"), [/remaining|verbleibend|restzeit|restlaufzeit|remain/i, /completion|finish_time|end_time|end time|endzeit/i]);
    if (!time) return [];
    const status = pick(sensors.filter((id) => id !== time && !/door|tür|tuer|error|fehler|energ|dry_level/i.test(label(id))), [/machine_state|machine state|job_state/i, /current_state|current_status|aktueller[ _]status|run_state|operation_state|betriebs/i, /_mode$|_modus$|(^| )mode$/i, /status|state|zustand/i]);
    if (!status) return [];
    const doors = ids.filter((id) => domainOf(id) === "binary_sensor");
    const door = doors.find((id) => hass.states[id].attributes.device_class === "door") || pick(doors.filter((id) => !/lock|child/i.test(label(id))), [/door|tür|tuer/i]);
    const reg = (hass.devices || {})[device] || {};
    const name = reg.name_by_user || reg.name || entityName(hass, status);
    const icon = machineIcon(name);
    // Von selbst erscheinen nur Wasch- und Spülmaschinen und Trockner, nicht etwa Drucker oder Saugroboter.
    const home = /wasch|wash|sp(ü|ue)l|dish|trockn|dry/i.test(name) && !/filament/i.test(name) && !ids.some((id) => domainOf(id) === "vacuum");
    return [{ device: name, home, item: { type: "machine", name: { "mdi:dishwasher": "Geschirrspüler", "mdi:tumble-dryer": "Trockner" }[icon] || (/wasch|wash/i.test(name) ? "Waschmaschine" : name), icon, entity: status, time, ...(door ? { door } : {}) } }];
  });
}

// Durchsucht wird nur neu, wenn Geräte dazukommen oder verschwinden.
let machineMemo = {};
function homeMachines(hass) {
  const count = Object.keys(hass.states).length;
  if (machineMemo.entities !== hass.entities || machineMemo.devices !== hass.devices || machineMemo.count !== count)
    machineMemo = { entities: hass.entities, devices: hass.devices, count, found: findMachines(hass).filter((m) => m.home) };
  return machineMemo.found;
}
/** Gefundene Maschinen, die nicht schon selbst eingetragen sind. */
const autoMachines = (hass, items) => homeMachines(hass).filter((m) => !list(items).some((x) => x && x.type === "machine" && (x.entity === m.item.entity || (x.time && x.time === m.item.time))));

class TafelMeldungen extends HTMLElement {
  static getConfigElement() {
    return document.createElement("tafel-meldungen-editor");
  }

  static getStubConfig() {
    return { items: [{ type: "batteries" }, { type: "silent" }] };
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    // Home Assistant lässt die Karte damit auch dann mitlaufen, wenn sie gerade nicht zu sehen ist.
    this.connectedWhileHidden = true;
    this._past = {};
    this._done = {};
  }

  setConfig(config) {
    if (!config || (config.items && !Array.isArray(config.items))) throw new Error("items muss eine Liste sein");
    this._config = config;
    this._items = list(config.items).filter((x) => x && typeof x === "object");
    this._auto = new Set();
    this._autoKey = undefined;
    this.toggleAttribute("glass", config.style !== "solid");
    this.style.setProperty("--s", sizeOf(config.size));
    this._key = undefined;
    const style = document.createElement("style");
    style.textContent = STYLE + NOTICE_STYLE + NOTICE_BAR_STYLE;
    this._box = h("div", "all");
    this.shadowRoot.replaceChildren(style, this._box);
    if (this._hass) this._start();
  }

  getCardSize() {
    return 2;
  }

  getGridOptions() {
    return { columns: 12, min_columns: 6 };
  }

  set preview(v) {
    this._preview = !!v;
    if (this._hass && this._config) this._update();
  }

  get preview() {
    return this._preview;
  }

  get hass() {
    return this._hass;
  }

  set hass(hass) {
    const old = this._hass;
    this._hass = hass;
    if (!this._config) return;
    if (!old) return this._start();
    if (old.states === hass.states) return;
    this._collect();
    this._items.forEach((x) => this._watched(x).some((id) => old.states[id] !== hass.states[id]) && this._load(x));
    this._update();
    if (this._popup && !this._popup._closed) this._popup.update();
  }

  connectedCallback() {
    this._clock = setInterval(() => this._tick(), 15000);
    this._view = closestDeep(this, "hui-view");
    this._inside = !!closestDeep(this, ".cell");
    if (this._hass && this._config) this._start();
  }

  disconnectedCallback() {
    clearInterval(this._clock);
    Object.values(this._wait || {}).forEach(clearTimeout);
    if (this._unsub) this._unsub.then((off) => off && off(), () => {});
    this._unsub = undefined;
    if (this._popup) this._popup.close();
    this._popup = undefined;
    this._leave();
  }

  /** Fest am oberen Rand steht die Leiste nur in einer Ansicht, nicht in Pop-ups und nicht beim Bearbeiten. */
  get _fixed() {
    return !!this._view && this.isConnected && !this.preview && this._config.fixed !== false;
  }

  _leave() {
    const bar = this._bar;
    this._bar = undefined;
    if (bar) bar.remove(this);
  }

  /** Hat jemand in Home Assistant unter „Sichtbarkeit“ etwas eingestellt, gilt das auch für die feste Leiste. */
  _allowed() {
    const outer = closestDeep(this, "hui-card");
    const rules = outer && outer.config && outer.config.visibility;
    if (!list(rules).length) return true;
    this._show(true);
    const ok = !outer.hidden;
    this._show(false);
    return ok;
  }

  _show(on) {
    this.hidden = !on;
    this.style.display = on ? "" : "none";
    fire(this, "card-visibility-changed", { value: on });
  }

  /** Eigene Meldungen und dazu die gefundenen Maschinen. In Pop-ups steht nur, was eingetragen ist. */
  _collect() {
    const own = list(this._config.items).filter((x) => x && typeof x === "object");
    const found = this._inside || !this.isConnected || closestDeep(this, "tafel-popup") ? [] : autoMachines(this._hass, own).map((m) => m.item).filter((x) => !list(this._config.hide_machines).includes(x.entity));
    const key = JSON.stringify(found);
    if (key === this._autoKey) return;
    this._autoKey = key;
    this._auto = new Set(found);
    this._items = [...own, ...found];
    found.forEach((x) => this._load(x));
  }

  _start() {
    this._collect();
    if (!this.isConnected) return this._update();
    this._items.forEach((x) => this._load(x));
    if (!this._unsub && this._hass.connection) {
      // Weggetippte Meldungen liegen beim Benutzer in Home Assistant, damit sie auf allen seinen Geräten weg sind.
      this._unsub = this._hass.connection.subscribeMessage((msg) => {
        this._done = (msg && msg.value) || {};
        this._update();
      }, { type: "frontend/subscribe_user_data", key: "tafel_meldungen" });
      this._unsub.catch(() => {});
    }
    this._listen();
    this._update();
  }

  _tick() {
    if (!this._hass || !this._config) return;
    this._listen();
    this._update();
  }

  /* --- Verlauf: Was war zuletzt? So weiß jedes Handy Bescheid, auch wenn es gerade erst geöffnet wurde. --- */

  _watched(x) {
    return x.type === "machine" || x.type === "mail" ? [x.entity, x.door].filter((id) => id && this._hass.states[id]) : [];
  }

  _load(x) {
    const ids = this._watched(x);
    if (!x.entity || !ids.includes(x.entity) || !this.isConnected) return;
    // Ein Wechsel steht erst nach ein paar Sekunden im Verlauf. Bis dahin zählt der Stand von jetzt.
    this._wait = this._wait || {};
    clearTimeout(this._wait[x.entity]);
    const run = () => {
      const start = new Date(Date.now() - (x.type === "mail" ? 7 : 2) * DAY).toISOString();
      this._hass
        .callWS({ type: "history/history_during_period", start_time: start, entity_ids: ids, minimal_response: true, no_attributes: true, significant_changes_only: false })
        .then((all) => {
          this._past[x.entity] = Object.fromEntries(ids.map((id) => [id, list(all[id]).map((e) => [e.s, Math.floor(Math.round((e.lc || e.lu) * 1e6) / 1000)])]));
          this._update();
        }, () => {});
    };
    if (!this._past[x.entity]) run();
    this._wait[x.entity] = setTimeout(run, 7000);
  }

  /** Alle Zustände samt dem von jetzt, ohne Ausfälle dazwischen. */
  _trail(x, id) {
    const st = id && this._hass.states[id];
    if (!st) return [];
    this._live = this._live || {};
    const live = (this._live[id] = this._live[id] || []);
    const now = [st.state, new Date(st.last_changed).getTime()];
    if (!live.length || live[live.length - 1][0] !== now[0] || live[live.length - 1][1] !== now[1]) live.push(now);
    // Der Verlauf kennt auch, was hier nicht ankam: Tür auf und wieder zu, während das Handy schlief.
    const past = (this._past[x.entity] || {})[id] || [];
    return [...past, ...live]
      .sort((a, b) => a[1] - b[1])
      .filter(([state]) => !OFFLINE.includes(state) && state !== "")
      .filter(([state], i, all) => !i || all[i - 1][0] !== state);
  }

  /** Letzter Zeitpunkt, zu dem die Tür aufging. */
  _opened(x) {
    const hits = this._trail(x, x.door).filter(([state]) => ["on", "open", "opened"].includes(slug(state)));
    return hits.length ? hits[hits.length - 1][1] : 0;
  }

  /* --- Meldungen --- */

  /** Eigene Namen gelten für leere Batterien und stille Sensoren zusammen, es sind dieselben Geräte. */
  _own() {
    return Object.assign({}, ...this._items.filter((i) => ["batteries", "silent"].includes(i.type)).map((i) => i.items || {}));
  }

  /** Knopf „Bearbeiten“ über der Liste im Pop-up. */
  _namesCard(x, rows) {
    const ids = rows.filter((b) => b.entity_id).map((b) => b.entity_id);
    return ids.length && !this.preview && savePlan(this._hass, this._config, this._config) ? [{ type: "custom:tafel-namen", ids, item: this._config.items.indexOf(x) }] : [];
  }

  async _saveNames(item, names) {
    const c = this._config;
    const clear = new Map([...names.keys()].map((id) => [id, ""]));
    const items = c.items.map((x, i) => (i === item ? withNames(x, names) : x && ["batteries", "silent"].includes(x.type) ? withNames(x, clear) : x));
    const next = { ...c, items };
    await saveCard(this._hass, c, next);
    this.setConfig(next);
  }

  _notice(x) {
    const hass = this._hass;
    const now = Date.now();
    const base = { x, key: `${x.type}:${x.entity || ""}`, icon: x.icon || (NOTICE[x.type] || NOTICE.custom).icon, color: x.color || (NOTICE[x.type] || NOTICE.custom).color, name: noticeName(hass, x) };
    const st = x.entity && hass.states[x.entity];

    if (x.type === "machine") {
      if (!st) return undefined;
      const trail = this._trail(x, x.entity);
      if (!trail.length) return undefined;
      let i = trail.length - 1;
      const [state] = trail[i];
      base.icon = x.icon || machineIcon(base.name);
      if (isRunning(hass, x, state)) {
        while (i > 0 && isRunning(hass, x, trail[i - 1][0])) i -= 1;
        const start = trail[i][1];
        const end = endOf(hass.states[x.time]);
        const paused = isPaused(stateWord(hass, x.entity, state));
        const left = end && end - now;
        return {
          ...base, half: true, tap: x.entity, color: x.color || (paused ? GREY : BLUE),
          short: paused ? "Pause" : left > 0 ? shortTime(left) : "Läuft",
          big: paused ? "Pause" : left > 0 ? durationText(left) : left > -10 * MINUTE ? "Gleich fertig" : "Läuft",
          foot: left > 0 && !paused ? `Fertig um ${clockText(end)}` : left > 0 ? `Noch ${durationText(left)}` : `Seit ${clockText(start)}`,
          part: left > 0 && end > start ? Math.min(100, Math.max(3, ((now - start) / (end - start)) * 100)) : undefined,
        };
      }
      // Fertig ist nur, was vorher wirklich lief. „Beendet“ allein bleibt bei manchen Geräten ewig stehen.
      while (i > 0 && !isRunning(hass, x, trail[i - 1][0])) i -= 1;
      if (!i) return undefined;
      const at = trail[i][1];
      // Die Tür kann schon auf sein, bevor das Gerät „fertig“ meldet: Manche fragen nur alle paar Minuten nach.
      let from = i - 1;
      while (from > 0 && isRunning(hass, x, trail[from - 1][0])) from -= 1;
      const early = Math.max(at - 5 * MINUTE, trail[from][1]);
      const door = this._trail(x, x.door).pop();
      if (now - at > 2 * DAY || this._opened(x) > early || (door && ["on", "open", "opened"].includes(slug(door[0]))) || (this._done[base.key] || 0) >= at) return undefined;
      const wrong = /error|fault|fehler/.test(stateWord(hass, x.entity, state));
      return { ...base, half: true, tap: x.entity, color: wrong ? RED : GREEN, big: wrong ? "Fehler" : "Fertig", foot: `Seit ${spanText(now - at)}`, part: wrong ? undefined : 100, tick: at };
    }

    if (x.type === "mail") {
      if (!st) return undefined;
      const from = Math.max(this._opened(x), this._done[base.key] || 0);
      const hit = this._trail(x, x.entity).find(([state, t]) => ["on", "open", "opened"].includes(slug(state)) && t > from);
      return hit && { ...base, short: x.name || "Post", sub: `Seit ${clockText(hit[1])}`, tick: now };
    }

    if (x.type === "batteries") {
      const { rows, shopping } = emptyBatteries(hass, this._own());
      if (!rows.length) return undefined;
      const unknown = rows.filter((b) => !b.type).length;
      const buy = Object.entries(shopping).map(([type, n]) => `${n}× ${type}`).join(", ");
      const types = buy && unknown ? `${buy}, ${unknown} unbekannt` : buy || "Typ unbekannt";
      const one = rows.length === 1;
      return { ...base, count: rows.length, short: one ? "Leer" : `${rows.length} leer`, name: one ? rows[0].name : `${rows.length} Batterien leer`, sub: one ? `Batterie leer${batteryText(rows[0]) ? `: ${batteryText(rows[0])}` : ""}` : types, open: () => [
        ...this._namesCard(x, rows),
        ...rows.map((b) => ({ type: "custom:tafel-card", style: "glass", icon: b.icon || "mdi:battery-alert", color: base.color, name: b.name, secondary: { text: batteryText(b) || "Typ unbekannt" },
          ...(b.entity_id && !b.entity_id.startsWith("binary_sensor.") ? { value: { entity: b.entity_id } } : {}), tap_action: b.entity_id ? { action: "more-info", entity: b.entity_id } : { action: "none" } })),
        ...(buy ? [{ type: "custom:tafel-card", style: "glass", icon: "mdi:cart", name: "Einkaufen", secondary: { text: buy }, tap_action: { action: "none" } }] : []),
      ] };
    }

    if (x.type === "dwd") {
      const all = dwdWarnings(hass, x, now);
      if (!all.length) return undefined;
      const [w] = all;
      const line = (y) => [DWD_LEVELS[y.level][0], dwdTime(y, now)].filter(Boolean).join(", ");
      const places = new Set(all.map((y) => y.region)).size > 1;
      // Der Text kommt von außen. Als Vorlage soll Home Assistant ihn nicht lesen.
      const plain = (text) => String(text || "").replace(/[{}<>]/g, "").trim();
      return {
        ...base, icon: x.icon || dwdIcon(w), color: x.color || DWD_LEVELS[w.level][1], count: all.length, short: w.name, title: "Wetterwarnungen",
        name: x.name || w.name, sub: `${line(w)}${all.length > 1 ? `, ${all.length - 1} weitere` : ""}`,
        open: () => dwdWarnings(this._hass, x, Date.now()).flatMap((y) => [
          { type: "custom:tafel-card", style: "glass", icon: dwdIcon(y), color: DWD_LEVELS[y.level][1], name: y.name, secondary: { text: [places && y.region, line(y)].filter(Boolean).join(", ") }, tap_action: { action: "more-info", entity: y.entity } },
          ...(plain(y.text) || plain(y.todo) ? [{ type: "markdown", text_only: true, content: [[y.start && `Von ${clockText(y.start)}`, y.end && `bis ${clockText(y.end)}`].filter(Boolean).join(" "), plain(y.text), plain(y.todo)].filter(Boolean).join("\n\n") }] : []),
        ]),
      };
    }

    if (x.type === "silent") {
      const limit = (Number(x.hours) || 24) * HOUR;
      const rows = watchedSensors(hass).filter((b) => !list(x.exclude).includes(b.entity_id)).map((b) => ({ ...renamed(b, this._own()), since: silentSince(hass, b) })).filter((b) => b.since && now - b.since >= limit && (!this._asked || this._asked.has(b.entity_id) || !this._doubt(b)))
        .sort((a, b) => a.since - b.since);
      if (!rows.length) return undefined;
      const one = rows.length === 1;
      return { ...base, count: rows.length, short: one ? "Still" : `${rows.length} still`, name: one ? rows[0].name : `${rows.length} Sensoren melden sich nicht`, sub: one ? `Meldet sich seit ${spanText(now - rows[0].since)} nicht` : rows.map((b) => b.name).join(", "), open: () =>
        [...this._namesCard(x, rows), ...rows.map((b) => ({ type: "custom:tafel-card", style: "glass", icon: b.icon || "mdi:access-point-off", color: base.color, name: b.name, secondary: { text: `Letzte Meldung vor ${spanText(Date.now() - b.since)}` }, tap_action: { action: "more-info", entity: b.entity_id } }))] };
    }

    if (!st || OFFLINE.includes(st.state)) return undefined;
    const since = new Date(st.last_changed).getTime();
    const wanted = list(x.state).length ? list(x.state) : ["on"];
    if (!wanted.map(String).includes(st.state) || now - since < (Number(x.minutes) || 0) * MINUTE || (this._done[base.key] || 0) >= since) return undefined;
    return { ...base, tap: x.entity, sub: x.text || `${resolveText(hass, { entity: x.entity })} seit ${spanText(now - since)}`, tick: x.tick ? since : undefined };
  }

  /* --- Sensoren, die sich nicht melden --- */

  /** Erreichbar, aber ohne neuen Wert: erst nachfragen, bevor eine Meldung erscheint. */
  _doubt(b) {
    return [b.entity_id, ...siblings(this._hass, b.entity_id)].some((id) => !OFFLINE.includes(this._hass.states[id].state));
  }

  _listen() {
    const x = this._items.find((i) => i.type === "silent");
    if (!x || this._asking || Date.now() - (this._askedAt || 0) < 10 * MINUTE) return;
    this._asking = true;
    this._askedAt = Date.now();
    this._asked = this._asked || new Set();
    const limit = Math.min(...this._items.filter((i) => i.type === "silent").map((i) => Number(i.hours) || 24)) * HOUR;
    const late = watchedSensors(this._hass).filter((b) => {
      const since = silentSince(this._hass, b);
      return since && Date.now() - since >= limit && this._doubt(b);
    });
    Promise.all(late.map((b) => askHeard(this._hass, b).then(() => this._asked.add(b.entity_id)))).finally(() => {
      this._asking = false;
      this._update();
    });
  }

  /* --- Zeichnen --- */

  _dismiss(n) {
    this._done = { ...this._done, [n.key]: n.tick };
    this._update();
    // Liegt noch eine Meldeleiste auf der Seite, weiß sie es auch gleich.
    if (this._bar) this._bar.cards.forEach((c) => c !== this && ((c._done = this._done), c._update()));
    this._hass.callWS({ type: "frontend/set_user_data", key: "tafel_meldungen", value: this._done }).catch((e) => console.error("tafel-card:", e));
  }

  _tap(n, card) {
    if (this.preview) return;
    if (!n.open) return n.tap && fire(this, "hass-more-info", { entityId: n.tap });
    this._popup = TafelPopup.open(this, { config: { style: "glass", cards: n.open() }, source: card, title: n.title || n.name, icon: n.icon, color: () => n.color });
  }

  _update() {
    const hass = this._hass;
    if (!hass || !this._box) return;
    const found = this._items.map((x) => this._notice(x)).filter(Boolean);
    if (this._fixed) {
      // Die feste Leiste liegt über der Seite. An ihrem Platz im Dashboard bleibt nichts übrig.
      if (!this.hidden || this._shown === undefined) this._show(false);
      this._shown = false;
      this._found = found;
      if (!this._bar) this._bar = TafelMeldebar.of(this._view);
      return this._bar.add(this);
    }
    this._leave();
    if (this.preview && this._config.fixed !== false && !this._inside) this._sample(found);
    else this._cards(found);
    // Nichts los: Die Karte verschwindet samt Abstand. Beim Bearbeiten bleibt sie sichtbar.
    const show = !!found.length || !!this.preview;
    if (show === this.hidden || this._shown === undefined) this._show(show);
    this._shown = show;
  }

  /** Beim Bearbeiten: so sieht die Leiste auf großen und kleinen Bildschirmen aus. */
  _sample(found) {
    const real = found.length > 0;
    const shown = real ? found : SAMPLE;
    const key = `sample${noticeKey(shown)}`;
    if (key === this._key) return;
    this._key = key;
    const c = this._config;
    const note = (text) => {
      const el = h("p", "note");
      el.textContent = text;
      return el;
    };
    const bar = (phone) => {
      const el = noticeBar(shown, { config: c, phone, el: this });
      el.classList.add("still");
      return el;
    };
    this._box.replaceChildren(
      ...(real ? [] : [note(this._items.length ? "Beispiel, gerade ist nichts los" : "Beispiel, noch nichts ausgewählt")]),
      note("Tablet und Computer"), bar(false), note("Handy"), bar(true)
    );
  }

  /** Einzelne Karten, zum Beispiel in einem Pop-up. */
  _cards(found) {
    const key = noticeKey(found);
    if (key === this._key) return;
    this._key = key;
    const cards = noticeOrder(found).map((n) => this._card(n, this.hasAttribute("glass")));
    if (!cards.length) {
      const calm = h("p", "calm");
      calm.textContent = this._items.length ? "Meldeleiste: gerade ist nichts los" : "Meldeleiste: noch nichts ausgewählt";
      cards.push(calm);
    }
    this._box.replaceChildren(...cards);
  }

  _ticker(n) {
    const tick = h("button", "tick press", ico("mdi:check"));
    tick.setAttribute("aria-label", `${n.name}: erledigt`);
    tick.addEventListener("click", (e) => (e.stopPropagation(), !this.preview && this._dismiss(n)));
    return tick;
  }

  _card(n, glass) {
    const big = h("span", "big");
    const name = h("span", "name");
    const sub = h("span", "sub");
    setText(name, n.name);
    setText(big, n.big || "");
    setText(sub, n.sub || "");
    const main = h("button", "main press", ico(n.icon), h("span", "text", name, big, sub));
    const top = h("div", "top", main);
    const low = h("div", "low");
    if (n.open) top.append(h("span", "go", ico("mdi:chevron-right")));
    // Zu zweit ist oben kein Platz mehr, dann rückt der Haken nach unten.
    if (n.tick) (n.half ? low : top).append(this._ticker(n));
    const card = h("div", `card n ${n.half ? "half" : ""} ${n.x.type === "machine" ? "machine" : ""}`, top);
    if (n.part !== undefined) {
      const bar = h("i");
      bar.style.width = `${n.part}%`;
      card.append(h("div", "way", bar));
    }
    if (n.foot) {
      const foot = h("span", "foot");
      foot.textContent = n.foot;
      low.prepend(foot);
    }
    if (low.childElementCount) card.append(low);
    card.style.setProperty("--chip", glass ? cssColor(n.color) : "color-mix(in srgb, currentColor 22%, transparent)");
    card.style.setProperty("--chip-text", glass ? textOn(n.color, this) : "inherit");
    if (!glass) Object.assign(card.style, { backgroundColor: cssColor(n.color), color: textOn(n.color, this) });
    else card.style.color = "var(--primary-text-color, #15181c)";
    bindPress(main, () => this._tap(n, card), () => n.tap && !this.preview && fire(this, "hass-more-info", { entityId: n.tap }));
    return card;
  }
}

/** Umbenennen im Pop-up einer Meldung. Während des Bearbeitens treten die anderen Karten zurück. */
class TafelNamen extends HTMLElement {
  setConfig(config) {
    this._config = config;
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    this._show();
  }

  set hass(hass) {
    this._hass = hass;
  }

  getCardSize() {
    return 1;
  }

  _show(on) {
    const style = document.createElement("style");
    style.textContent = `:host { display: grid; gap: 10px; grid-template-columns: minmax(0, 1fr); } .start { display: flex; justify-content: flex-end; }${EDIT_STYLE}`;
    const popup = closestDeep(this, "tafel-popup");
    if (popup) popup._body.classList.toggle("naming", !!on);
    if (!on) return this.shadowRoot.replaceChildren(style, h("div", "start", editPill("Bearbeiten", () => this._show(true))));
    const { ids, item } = this._config;
    const host = popup._host;
    const own = host._own();
    const all = (batterySensor(this._hass) || { attributes: { batteries: [] } }).attributes.batteries;
    const rows = ids.map((id) => ({ id, original: (all.find((b) => b.entity_id === id) || { name: id }).name, name: (own[id] || {}).name }));
    const save = async (names) => {
      await host._saveNames(item, names);
      popup.close();
    };
    this.shadowRoot.replaceChildren(style, ...editList({ rows, leave: () => this._show(false), save }));
  }
}

/* ---------- Feste Leiste am oberen Rand ---------- */

const noticeKey = (found) => JSON.stringify(found.map((n) => [n.key, n.name, n.icon, n.color, n.big, n.sub, n.foot, n.short, n.part && Math.round(n.part), !!n.tick]));
/** Wetterwarnungen ganz vorne, dann Maschinen, zu zweit nebeneinander. Bleibt eine übrig, bekommt sie die ganze Breite. */
const noticeOrder = (found) => {
  const pairs = found.filter((n) => n.half);
  if (pairs.length % 2) pairs[pairs.length - 1].half = false;
  const first = (n) => n.x.type === "dwd";
  return [...found.filter(first), ...pairs, ...found.filter((n) => !pairs.includes(n) && !first(n))];
};
const SAMPLE = [
  { x: { type: "machine" }, key: "1", icon: "mdi:washing-machine", color: BLUE, name: "Waschmaschine", big: "1 Std. 25 Min.", short: "1:25 Std.", part: 40 },
  { x: { type: "machine" }, key: "2", icon: "mdi:tumble-dryer", color: GREEN, name: "Trockner", big: "Fertig", part: 100 },
  { x: { type: "mail" }, key: "3", icon: "mdi:mailbox-up", color: YELLOW, name: "Post ist da", short: "Post", sub: "Seit 10:42 Uhr" },
  { x: { type: "batteries" }, key: "4", icon: "mdi:battery-alert", color: RED, name: "2 Batterien leer", short: "2 leer", count: 2, sub: "2× AAA" },
];
const LOOKS = [[undefined, "Buttons"], ["color", "Farbig"], ["dark", "Dunkel"], ["blue", "Blau"]];
/** Einzelne längliche Buttons, wenn keine der durchgehenden Leisten gewählt ist. */
const barLook = (c) => (["color", "dark", "blue"].includes(c.look) ? c.look : undefined);

const NOTICE_BAR_STYLE = `
  .strip { display: flex; flex-wrap: wrap; overflow: hidden; border-radius: calc(22px * var(--s, 1)); box-shadow: 0 5px 16px rgba(0, 0, 0, .3); pointer-events: auto; }
  .strip .cell { flex: 1 1 calc(190px * var(--s, 1)); min-width: 0; display: flex; align-items: center; gap: 4px; position: relative; padding-right: 10px; }
  .strip .go1 { flex: 1; min-width: 0; min-height: calc(62px * var(--s, 1)); display: flex; align-items: center; gap: calc(11px * var(--s, 1)); text-align: left; padding: calc(8px * var(--s, 1)) 4px calc(8px * var(--s, 1)) 14px; }
  .strip .go1:focus-visible { outline-offset: -4px; border-radius: 20px; }
  .strip .dot { flex: none; width: calc(42px * var(--s, 1)); height: calc(42px * var(--s, 1)); border-radius: 50%; display: grid; place-items: center; background: var(--chip); color: var(--chip-text); }
  .strip .dot ha-icon { --mdc-icon-size: calc(25px * var(--s, 1)); display: block; }
  .strip .t { min-width: 0; flex: 1; } .strip .t span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: calc(14px * var(--s, 1)); line-height: 1.3; }
  .strip .t b { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: calc(17px * var(--s, 1)); font-weight: 700; line-height: 1.25; }
  .strip .way { position: absolute; left: 0; right: 0; bottom: 0; height: 5px; border-radius: 0; } .strip .way i { border-radius: 0; background: currentColor; opacity: .75; }
  .strip.color .dot { background: none; color: inherit; width: calc(34px * var(--s, 1)); } .strip.color .dot ha-icon { --mdc-icon-size: calc(32px * var(--s, 1)); }
  .strip.dark { background: #1d2a36; color: #fff; border: 1px solid #5b6b79; } .strip.blue { background: #cfe6fb; color: #15181c; border: 2px solid ${BLUE}; }
  .strip.dark .way i, .strip.blue .way i { background: var(--chip); opacity: 1; } .strip.dark .way { background: #ffffff33; }
  .strip .cell + .cell::before { content: ""; position: absolute; left: 0; top: 10px; bottom: 10px; width: 1px; background: currentColor; opacity: .3; } .strip.color .cell + .cell::before { top: 0; bottom: 0; }
  .strip.narrow .cell { flex: 1 1 calc(72px * var(--s, 1)); padding: 0; } .strip.narrow .go1 { flex-direction: column; justify-content: center; gap: 3px; text-align: center; padding: 8px 3px 9px; }
  .strip.narrow .t { flex: none; width: 100%; } .strip.narrow .t b { font-size: calc(14px * var(--s, 1)); font-weight: 500; } .strip.narrow .dot { height: calc(34px * var(--s, 1)); width: calc(34px * var(--s, 1)); } .strip.narrow:not(.color) .dot ha-icon { --mdc-icon-size: calc(21px * var(--s, 1)); }
  .pills { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; }
  .pill { flex: 1 1 calc(200px * var(--s, 1)); max-width: 460px; min-width: 0; container-type: inline-size; position: relative; overflow: hidden; display: flex; align-items: center; pointer-events: auto; border-radius: calc(29px * var(--s, 1));
    color: var(--primary-text-color, #15181c); background: color-mix(in srgb, var(--card-background-color, #fff) 82%, transparent); backdrop-filter: blur(14px) saturate(1.3); -webkit-backdrop-filter: blur(14px) saturate(1.3);
    border: 1px solid color-mix(in srgb, var(--primary-text-color, #15181c) 28%, transparent); box-shadow: 0 4px 14px rgba(0, 0, 0, .28); }
  .pill .go1 { flex: 1; min-width: 0; min-height: calc(56px * var(--s, 1)); display: flex; align-items: center; gap: calc(10px * var(--s, 1)); text-align: left; padding: 6px 12px 6px 7px; }
  .pill .go1:focus-visible { outline-offset: -4px; border-radius: 27px; }
  .pill .dot { flex: none; width: calc(42px * var(--s, 1)); height: calc(42px * var(--s, 1)); border-radius: 50%; display: grid; place-items: center; background: var(--chip); color: var(--chip-text); } .pill .dot ha-icon { --mdc-icon-size: calc(24px * var(--s, 1)); display: block; }
  .pill .t { flex: 1; min-width: 0; } .pill .t span, .pill .t b { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; line-height: 1.25; } .pill .t span { font-size: calc(14px * var(--s, 1)); } .pill .t b { font-size: calc(16px * var(--s, 1)); font-weight: 700; }
  .pill .side { display: none; flex: none; font-size: calc(14px * var(--s, 1)); } @container (min-width: 330px) { .pill .side { display: block; } }
  .pill .tick { margin-right: 6px; } .pill .way { position: absolute; left: 0; right: 0; bottom: 0; height: 4px; border-radius: 0; } .pill .way i { border-radius: 0; }
  .pills.narrow .pill { flex-basis: 150px; }
  .pills .pill:only-child { flex: 0 1 auto; max-width: 100%; container-type: normal; } .pill:only-child .side { display: none; }
  .icons { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px 14px; }
  .icons button { pointer-events: auto; position: relative; width: calc(48px * var(--s, 1)); height: calc(48px * var(--s, 1)); min-width: 44px; min-height: 44px; padding: 0; border-radius: 50%; display: grid; place-items: center; background: var(--chip); color: var(--chip-text); box-shadow: 0 0 0 2.5px var(--card-background-color, #fff), 0 4px 12px rgba(0, 0, 0, .5); }
  .icons ha-icon { --mdc-icon-size: calc(27px * var(--s, 1)); display: block; }
  .icons button.open { outline: 3px solid var(--primary-text-color, #15181c); outline-offset: 2.5px; }
  .icons em { position: absolute; top: -5px; right: -7px; min-width: 22px; height: 22px; padding: 0 5px; border-radius: 11px; font-style: normal; font-size: 13px; font-weight: 700; line-height: 22px; background: #fff; color: #15181c; box-shadow: 0 1px 4px rgba(0, 0, 0, .5); }
  .still { pointer-events: none; } .still button { pointer-events: none; } .strip.still, .pills.still, .icons.still, .note { grid-column: 1 / -1; } .icons.still { padding: 4px 0 8px; } .note { margin: 0; font-size: 14px; text-align: center; color: var(--secondary-text-color, #555); }
`;

/** Zeichnet die Meldungen als Leiste oder, auf dem Handy, als kleine Symbole. */
function noticeBar(found, { config, phone, el, onTap, tick, open }) {
  const paint = (node, n) => {
    node.style.setProperty("--chip", cssColor(n.color));
    node.style.setProperty("--chip-text", textOn(n.color, el));
  };
  const label = (button, n) => {
    button.setAttribute("aria-label", [n.name, n.big, n.sub].filter(Boolean).join(", "));
    button.setAttribute("aria-expanded", String(open === n.key || open === "*"));
    if (onTap) button.addEventListener("click", () => onTap(n));
    return button;
  };
  if (phone && config.mobile !== "bar") {
    return h("div", "icons", ...found.map((n) => {
      const count = n.count > 1 && h("em");
      if (count) count.textContent = n.count;
      const b = label(h("button", `press ${open === n.key ? "open" : ""}`, ico(n.icon), count), n);
      paint(b, n);
      return b;
    }));
  }
  const look = barLook(config);
  if (!look) {
    return h("div", `pills ${phone ? "narrow" : ""}`, ...found.map((n) => {
      const [top, bottom] = [h("span"), h("b")];
      setText(bottom, n.big || n.name);
      setText(top, n.big ? n.name : n.sub);
      const foot = n.foot && h("span", "side");
      if (foot) foot.textContent = n.foot;
      const main = h("button", "go1 press", h("span", "dot", ico(n.icon)), n.big ? h("span", "t", top, bottom) : h("span", "t", bottom, top), foot, n.open && h("span", "go", ico("mdi:chevron-right")));
      main.setAttribute("aria-label", [n.name, n.big, n.foot || n.sub].filter(Boolean).join(", "));
      const pill = h("div", "pill", main, n.tick && tick && tick(n));
      if (onTap) main.addEventListener("click", () => onTap(n, pill));
      if (n.part !== undefined && n.part < 100) {
        const bar = h("i");
        bar.style.width = `${n.part}%`;
        pill.append(h("div", "way", bar));
      }
      paint(pill, n);
      return pill;
    }));
  }
  return h("div", `strip ${look} ${phone ? "narrow" : ""}`, ...found.map((n) => {
    const small = h("span");
    const big = h("b");
    if (phone) setText(big, n.short || n.big || n.name);
    else {
      setText(big, n.big || n.name);
      setText(small, n.big ? n.name : n.sub);
    }
    const cell = h("div", "cell", label(h("button", "go1 press", h("span", "dot", ico(n.icon)), n.big ? h("span", "t", !phone && small, big) : h("span", "t", big, !phone && small)), n));
    if (!phone && found.length === 1 && n.foot) {
      const foot = h("span");
      foot.textContent = n.foot;
      cell.querySelector(".t").append(foot);
    }
    if (!phone && found.length === 1 && n.tick && tick) cell.append(tick(n));
    if (n.part !== undefined && n.part < 100) {
      const bar = h("i");
      bar.style.width = `${n.part}%`;
      cell.append(h("div", "way", bar));
    }
    paint(cell, n);
    if (look === "color") Object.assign(cell.style, { backgroundColor: cssColor(n.color), color: textOn(n.color, el) });
    return cell;
  }));
}

const noticeBars = new WeakMap();

/** Eine Leiste je Ansicht. Liegen mehrere Meldeleisten auf der Seite, zeigt sie alles zusammen und nichts doppelt. */
class TafelMeldebar {
  static of(view) {
    if (!noticeBars.has(view)) noticeBars.set(view, new TafelMeldebar(view));
    return noticeBars.get(view);
  }

  constructor(view) {
    this.view = view;
    this.cards = new Set();
    this._place = () => this.place();
    this._outside = (e) => {
      const path = e.composedPath();
      if (this.open && !path.includes(this.el) && !path.some((x) => x instanceof TafelPopup)) this.toggle();
    };
    this._keys = (e) => e.key === "Escape" && this.open && !(TafelPopup.current && !TafelPopup.current._closed) && this.toggle();
  }

  add(card) {
    this.cards.add(card);
    this.draw();
  }

  remove(card) {
    this.cards.delete(card);
    this.draw();
  }

  toggle(key) {
    this.open = this.open === key ? undefined : key;
    this.draw();
  }

  draw() {
    const cards = [...this.cards].filter((c) => c._found.length && c._allowed());
    const seen = new Set();
    // Ist eine Maschine in einer der Leisten ausgeblendet oder selbst eingetragen, soll sie nicht über eine andere wiederkommen.
    const gone = new Set([...this.cards].flatMap((c) => [...list(c._config.hide_machines), ...list(c._config.items).filter((x) => x && x.type === "machine").map((x) => x.entity)]));
    const found = noticeOrder(cards.flatMap((c) => c._found.filter((n) => !(c._auto.has(n.x) && gone.has(n.x.entity))).map((n) => ({ ...n, card: c }))).filter((n) => !seen.has(n.key) && seen.add(n.key)));
    if (!found.length) return this.clear();
    const { _config: config } = cards[0];
    const phone = window.innerWidth < 600;
    const icons = phone && config.mobile !== "bar";
    const pills = !icons && !barLook(config);
    if (this.open && (icons ? !found.some((n) => n.key === this.open) : pills || this.open !== "*")) this.open = undefined;
    if (!this.el) this.build();
    const key = [noticeKey(found), config.look, config.size, config.mobile, phone, this.open].join();
    if (key !== this.key) {
      this.key = key;
      this.el.style.setProperty("--s", sizeOf(config.size));
      this.top.replaceChildren(noticeBar(found, { config, phone, el: this.el, open: this.open, onTap: (n, node) => (pills ? n.card._tap(n, node) : this.toggle(icons ? n.key : "*")), tick: (n) => n.card._ticker(n) }));
      const shown = !this.open ? [] : icons ? found.filter((n) => n.key === this.open).map((n) => ({ ...n, half: false })) : found;
      this.el.toggleAttribute("glass", !icons);
      this.panel.className = `all panel ${icons ? "" : "sheet"}`;
      this.panel.hidden = !shown.length;
      this.panel.replaceChildren(...shown.map((n) => n.card._card(n, !icons)));
    }
    this.place();
  }

  build() {
    this.el = h("div");
    this.el.className = "tafel-meldebar";
    const style = document.createElement("style");
    style.textContent = STYLE + NOTICE_STYLE + NOTICE_BAR_STYLE + `
      :host { position: fixed; z-index: 4; pointer-events: none; font-family: var(--ha-font-family-body, Roboto, sans-serif); }
      .panel { pointer-events: auto; margin-top: 10px; overflow-y: auto; overscroll-behavior: contain; border-radius: 24px; }
      .panel .card { box-shadow: 0 6px 20px rgba(0, 0, 0, .35); } .panel.sheet .card { box-shadow: none; }
      .panel.sheet { max-width: 760px; margin-left: auto; margin-right: auto; padding: 12px; background: var(--card-background-color, #fff); box-shadow: 0 8px 28px rgba(0, 0, 0, .4); }`;
    this.top = h("div");
    this.panel = h("div", "all panel");
    this.el.attachShadow({ mode: "open" }).append(style, this.top, this.panel);
    const root = document.querySelector("home-assistant");
    ((root && root.shadowRoot) || document.body).appendChild(this.el);
    window.addEventListener("resize", this._place);
    window.addEventListener("pointerdown", this._outside, true);
    window.addEventListener("keydown", this._keys);
    this.watch = new ResizeObserver(this._place);
    this.watch.observe(this.view);
    this.watch.observe(this.top);
  }

  /** Unter der Kopfzeile, so breit wie die Ansicht. Die Karten darunter rücken nach. */
  place() {
    if (!this.el) return;
    const phone = window.innerWidth < 600;
    if (this.wasPhone !== undefined && this.wasPhone !== phone) {
      this.wasPhone = phone;
      return this.draw();
    }
    this.wasPhone = phone;
    const root = closestDeep(this.view, "hui-root");
    const head = root && root.shadowRoot && root.shadowRoot.querySelector(".header");
    const from = Math.max(0, head ? head.getBoundingClientRect().bottom : 0);
    const rect = this.view.getBoundingClientRect();
    Object.assign(this.el.style, { top: `${from + 8}px`, left: `${rect.left + 8}px`, right: `${Math.max(0, document.documentElement.clientWidth - rect.right) + 8}px` });
    const height = this.top.offsetHeight;
    this.panel.style.maxHeight = `${Math.max(160, window.innerHeight - from - height - 34)}px`;
    const space = `${height + 10}px`;
    if (this.view.style.paddingTop !== space) this.view.style.paddingTop = space;
  }

  clear() {
    if (!this.el) return;
    window.removeEventListener("resize", this._place);
    window.removeEventListener("pointerdown", this._outside, true);
    window.removeEventListener("keydown", this._keys);
    this.watch.disconnect();
    this.el.remove();
    this.view.style.paddingTop = "";
    this.el = this.key = this.open = this.wasPhone = undefined;
  }
}

/* ---------- Querstapel ---------- */

/** Mehrere Karten nebeneinander. Was nicht in die Zeile passt, rutscht in die nächste. */
class TafelQuerstapel extends HTMLElement {
  static getConfigElement() {
    return document.createElement("tafel-querstapel-editor");
  }

  static getStubConfig() {
    return { columns: 3, style: "glass", cards: [] };
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._cards = [];
  }

  setConfig(config) {
    if (!config || (config.cards && !Array.isArray(config.cards))) throw new Error("cards muss eine Liste sein");
    this._config = config;
    this._load();
  }

  async _load() {
    const config = this._config;
    const helpers = await window.loadCardHelpers();
    if (config !== this._config) return;
    const n = stackColumns(config);
    const style = document.createElement("style");
    style.textContent = `:host { display: block; } div { display: grid; gap: 10px; grid-template-columns: repeat(${n}, minmax(0, 1fr)); }
      div > * { min-width: 0; } p { grid-column: 1 / -1; margin: 0; padding: 18px; text-align: center; border-radius: 18px; border: 2px dashed var(--divider-color, #ccc); color: var(--secondary-text-color, #555); }`;
    const create = cardMaker(helpers, this, (card) => stackCard(card, n, this._preview));
    this._cards = list(config.cards).filter(Boolean).map((c) => create(stackConfig(config, c)));
    const box = h("div", "", ...this._cards);
    if (!this._cards.length) {
      const empty = h("p");
      empty.textContent = "Querstapel: noch keine Buttons";
      box.append(empty);
    }
    this.shadowRoot.replaceChildren(style, box);
  }

  set hass(hass) {
    this._hass = hass;
    this._cards.forEach((c) => (c.hass = hass));
  }

  get hass() {
    return this._hass;
  }

  set preview(v) {
    this._preview = !!v;
    this._cards.forEach((c) => (c.preview = !!v));
  }

  get preview() {
    return this._preview;
  }

  getCardSize() {
    return 2 * Math.max(1, Math.ceil(this._cards.length / stackColumns(this._config || {})));
  }

  getGridOptions() {
    return { columns: 12, min_columns: 3 };
  }
}

const stackColumns = (c) => Math.min(6, Math.max(1, Number(c.columns) || 3));
/** Die Größe des Stapels gilt für alle Buttons ohne eigene Größe. */
const stackConfig = (stack, c) => (stack.size && !c.size && ["custom:tafel-card", PERSON, CALENDAR].includes(c.type) ? { ...c, size: stack.size } : c);
function stackCard(card, n, preview) {
  card.setAttribute("fill", "");
  card.toggleAttribute("compact", n > 2);
  if (preview) card.preview = true;
}

/* ---------- Kalender ---------- */

const CALENDAR_COLORS = [BLUE, "#6a1b9a", GREEN, "#00796b", RED, "#455a64"];
/** Schnellauswahl beim Eintragen. items = zweite Auswahl, z. B. welcher Arzt. */
const QUICK = [
  { name: "Arzt", icon: "mdi:stethoscope", items: ["Hausarzt", "Zahnarzt", "Augenarzt", "Hautarzt", "Tierarzt", "Krankenhaus"] },
  { name: "Friseur", icon: "mdi:content-cut" },
  { name: "Geburtstag", icon: "mdi:cake-variant", all_day: true, repeat: "FREQ=YEARLY" },
  { name: "Einkaufen", icon: "mdi:cart" },
  { name: "Besuch", icon: "mdi:account-group" },
  { name: "Werkstatt", icon: "mdi:car-wrench" },
  { name: "Urlaub", icon: "mdi:beach", all_day: true },
];
const REPEATS = [["", "Nie"], ["FREQ=DAILY", "Jeden Tag"], ["FREQ=WEEKLY", "Jede Woche"], ["FREQ=WEEKLY;INTERVAL=2", "Alle 2 Wochen"], ["FREQ=MONTHLY", "Jeden Monat"], ["FREQ=YEARLY", "Jedes Jahr"]];
const CAN = { create: 1, remove: 2, update: 4 };
/** Meldet allen Kalenderkarten, dass gerade etwas eingetragen oder gelöscht wurde. */
const calendarBus = new EventTarget();

const calendarsOf = (hass, c = {}) =>
  Object.keys(hass.states).filter((id) => id.startsWith("calendar.") && !((hass.entities || {})[id] || {}).hidden && !list(c.exclude).includes(id)).sort();
const calendarColor = (hass, c, id) => (c.colors || {})[id] || CALENDAR_COLORS[Math.max(0, calendarsOf(hass).indexOf(id)) % CALENDAR_COLORS.length];
const PEOPLE_COLORS = [BLUE, "#6a1b9a", "#00796b", RED, "#455a64", GREEN];
/** Für wen ein Termin sein kann. Ohne Angabe die Personen aus Home Assistant, wenn es mehrere gibt. */
function peopleOf(hass, c) {
  let all = c.persons;
  if (!Array.isArray(all)) {
    all = Object.keys(hass.states).filter((id) => id.startsWith("person.") && !((hass.entities || {})[id] || {}).hidden).sort().map((id) => ({ name: entityName(hass, id).split(" ")[0] }));
    if (all.length < 2) all = [];
  }
  return all.filter((x, i) => x && x.name && all.findIndex((y) => y && y.name === x.name) === i).map((x, i) => ({ name: String(x.name), color: x.color || PEOPLE_COLORS[i % PEOPLE_COLORS.length] }));
}
/** Die Person steht vorne im Namen, „Lisa: Augenarzt“. So ist sie auch im normalen Kalender zu sehen. */
function splitTitle(hass, c, title) {
  const person = peopleOf(hass, c).find((x) => title.toLowerCase().startsWith(`${x.name.toLowerCase()}: `));
  return person ? { person, text: title.slice(person.name.length + 2).trim() } : { text: title };
}
const calendarCan = (hass, id, what) => !!(((hass.states[id] || { attributes: {} }).attributes.supported_features || 0) & CAN[what]);

const dayStart = (d, add = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + add);
const two = (n) => String(n).padStart(2, "0");
const dayKey = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const clockKey = (d) => `${two(d.getHours())}:${two(d.getMinutes())}`;
const fromDay = (s) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const langOf = (hass) => (hass.locale && hass.locale.language) || "de";
const formatDate = (hass, d, opt) => new Intl.DateTimeFormat(langOf(hass), opt).format(d);
const hourText = (hass, d) => formatDate(hass, d, { hour: "2-digit", minute: "2-digit" });
function dayName(hass, d, short) {
  const n = Math.round((dayStart(d) - dayStart(new Date())) / DAY);
  if (n === 0 || n === 1) return short ? ["heute", "morgen"][n] : ["Heute", "Morgen"][n];
  return formatDate(hass, d, short ? { weekday: "short", day: "numeric", month: "short" } : { weekday: "long", day: "numeric", month: "long" });
}

function readEvent(cal, x) {
  const allDay = !!x.start.date;
  const at = (v) => (allDay ? fromDay(v.date) : new Date(v.dateTime));
  return { cal, allDay, start: at(x.start), end: at(x.end), title: x.summary || "Ohne Namen", desc: x.description || "", loc: x.location || "", uid: x.uid, rid: x.recurrence_id || "", rrule: x.rrule || "" };
}

/** Termine aller Kalender, sortiert. Ein nicht erreichbarer Kalender hält die anderen nicht auf. */
async function loadEvents(hass, ids, from, to) {
  const failed = [];
  const query = `start=${encodeURIComponent(from.toISOString())}&end=${encodeURIComponent(to.toISOString())}`;
  const parts = await Promise.all(
    ids.map((id) =>
      hass.callApi("GET", `calendars/${id}?${query}`).then(
        (found) => found.map((x) => readEvent(id, x)),
        () => (failed.push(id), [])
      )
    )
  );
  return { failed, events: parts.flat().sort((a, b) => a.start - b.start || b.allDay - a.allDay || a.title.localeCompare(b.title)) };
}
const onDay = (events, d) => events.filter((e) => e.start < dayStart(d, 1) && (e.end > dayStart(d) || +e.start === +dayStart(d)));

function timeText(hass, e, d) {
  const last = new Date(e.end - 1);
  if (e.allDay) return dayKey(e.start) === dayKey(last) ? "Ganztägig" : `Bis ${dayName(hass, last, true)}`;
  const begins = e.start >= dayStart(d);
  const ends = e.end <= dayStart(d, 1);
  if (begins && ends) return +e.start === +e.end ? hourText(hass, e.start) : `${hourText(hass, e.start)} bis ${hourText(hass, e.end)}`;
  return begins ? `Ab ${hourText(hass, e.start)}` : ends ? `Bis ${hourText(hass, e.end)}` : "Ganztägig";
}

const CALENDAR_STYLE = `
  .card { position: relative; } .card.today { box-shadow: 0 0 calc(16px * var(--s, 1)) color-mix(in srgb, var(--bg) 65%, transparent) !important; border-color: transparent !important; }
  .face2 { position: relative; flex: none; display: grid; } .face2 > ha-icon { --mdc-icon-size: calc(30px * var(--s, 1)); }
  :host([glass]) .face2 > ha-icon { --mdc-icon-size: calc(26px * var(--s, 1)); width: calc(46px * var(--s, 1)); height: calc(46px * var(--s, 1)); border-radius: 50%; display: grid; place-items: center; background: var(--chip, color-mix(in srgb, currentColor 14%, transparent)); color: var(--chip-text, inherit); }
  :host([glass]) .card.today .face2 > ha-icon { background: color-mix(in srgb, currentColor 18%, transparent); color: inherit; }
  .n { position: absolute; top: -6px; right: -8px; min-width: 23px; height: 23px; padding: 0 5px; border-radius: 12px; display: grid; place-items: center; font-size: 14px; font-weight: 700; line-height: 1; background: #fff; color: #15181c; }
  .cal { container-type: inline-size; color: var(--primary-text-color, #15181c); font-family: var(--ha-font-family-body, Roboto, sans-serif); }
  .cal.framed { padding: 14px; border-radius: 24px; background: var(--card-background-color, #fff); border: 1px solid color-mix(in srgb, var(--primary-text-color, #15181c) 20%, transparent); }
  .bar2 { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 10px; }
  .bar2 h3 { flex: 1; margin: 0; font-size: 20px; font-weight: 700; text-align: center; white-space: nowrap; } .bar2 .gap { flex: 1; }
  .nav { display: flex; align-items: center; gap: 4px; flex: 1 1 250px; } .round { width: 44px; height: 44px; padding: 0; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, currentColor 10%, transparent); }
  .seg2 { display: flex; padding: 3px; border-radius: 16px; background: color-mix(in srgb, currentColor 10%, transparent); } .seg2 button { min-height: 40px; padding: 0 15px; border-radius: 13px; font-size: 15px; }
  .seg2 .on { background: ${BLUE}; color: #fff; font-weight: 500; }
  .month { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 3px; } .month > span { text-align: center; font-size: 13px; padding-bottom: 2px; color: var(--secondary-text-color, #555); }
  .day { min-height: 48px; padding: 4px 2px; border-radius: 13px; display: flex; flex-direction: column; align-items: center; gap: 3px; min-width: 0; font-size: 16px; overflow: hidden; }
  .day.out { opacity: .45; } .day.now .no { background: ${BLUE}; color: #fff; font-weight: 700; } .day.sel { background: color-mix(in srgb, ${BLUE} 20%, transparent); }
  .no { min-width: 26px; height: 26px; border-radius: 13px; display: grid; place-items: center; } .dots { display: flex; gap: 3px; height: 7px; } .dots i { width: 7px; height: 7px; border-radius: 50%; background: var(--c); }
  .names { display: none; }
  .side { margin-top: 12px; } .side h4, .list h4 { margin: 14px 4px 7px; font-size: 16px; font-weight: 700; } .side h4:first-child, .list h4:first-child { margin-top: 4px; }
  .ev { width: 100%; display: flex; align-items: center; gap: 11px; text-align: left; min-height: 54px; padding: 8px 12px; border-radius: 16px; margin-bottom: 6px; background: color-mix(in srgb, var(--card-background-color, #fff) 55%, color-mix(in srgb, currentColor 9%, transparent)); }
  .ev > i { flex: none; width: 6px; align-self: stretch; border-radius: 3px; background: var(--c); } .ev > span { flex: 1; min-width: 0; } .ev b { display: block; font-size: 16px; font-weight: 500; overflow-wrap: anywhere; } .ev small { font-size: 14px; color: var(--secondary-text-color, #555); }
  .ev.past b { font-weight: 400; color: var(--secondary-text-color, #555); } .ev > ha-icon { flex: none; --mdc-icon-size: 18px; color: var(--secondary-text-color, #555); }
  .none { margin: 4px; font-size: 15px; color: var(--secondary-text-color, #555); }
  .chips { display: flex; flex-wrap: wrap; gap: 7px; } .chip { display: flex; align-items: center; gap: 7px; min-height: 44px; padding: 0 14px; border-radius: 22px; font-size: 15px; --mdc-icon-size: 20px;
    background: color-mix(in srgb, var(--card-background-color, #fff) 55%, color-mix(in srgb, currentColor 9%, transparent)); border: 2px solid transparent; } .chip i { width: 13px; height: 13px; border-radius: 50%; background: var(--c); }
  .chip.on { border-color: ${BLUE}; background: color-mix(in srgb, ${BLUE} 20%, transparent); font-weight: 500; }
  .add { display: flex; align-items: center; justify-content: center; gap: 7px; min-height: 44px; padding: 0 18px; border-radius: 22px; font-size: 16px; font-weight: 500; background: ${BLUE}; color: #fff; }
  @container (min-width: 660px) {
    .split { display: grid; grid-template-columns: minmax(0, 1fr) 290px; gap: 18px; align-items: start; } .side { margin-top: 0; }
    .day { min-height: var(--cell, 84px); align-items: stretch; padding: 4px 5px; border: 1px solid color-mix(in srgb, currentColor 12%, transparent); } .day .no { align-self: flex-start; } .dots { display: none; }
    .names { display: grid; gap: 2px; } .names em { font-style: normal; font-size: 13px; line-height: 18px; padding: 0 6px; border-radius: 6px; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; background: var(--c); color: var(--t); } .names small { font-size: 12px; text-align: left; padding-left: 4px; }
  }
`;

/** view: ohne Angabe ein Button mit Pop-up, sonst list oder month. */
class TafelKalender extends TafelBase {
  static getConfigElement() {
    return document.createElement("tafel-kalender-editor");
  }

  static getStubConfig() {
    return {};
  }

  setConfig(config) {
    const before = this._config || {};
    this._config = config || {};
    this._entities = this._entities || new Set();
    this._areas = [];
    const c = this._config;
    this._button = !["list", "month"].includes(c.view);
    if (!this._view || before.view !== c.view) this._view = c.view;
    this._day = this._day || dayStart(new Date());
    this._month = this._month || new Date(this._day.getFullYear(), this._day.getMonth(), 1);
    this.toggleAttribute("glass", this._button && c.style !== "solid");
    this.style.setProperty("--s", sizeOf(c.size));
    const style = document.createElement("style");
    style.textContent = STYLE + CALENDAR_STYLE;
    if (this._button) {
      this._icon = document.createElement("ha-icon");
      this._name = h("span", "name");
      this._sub = h("span", "sub");
      this._count = h("span", "n");
      this._main = h("button", "main press", h("span", "face2", this._icon, this._count), h("span", "text", this._name, this._sub));
      bindPress(this._main, () => this._open(), () => this._open());
      this._card = h("div", "card", h("div", "top", this._main));
    } else this._card = h("div", `cal ${c.bare ? "" : "framed"}`);
    this.shadowRoot.replaceChildren(style, this._card);
    this._drawn = "";
    this._range = "";
    if (this._hass) this._update();
  }

  set hass(hass) {
    const fresh = this._hass && this._hass.entities !== hass.entities;
    super.hass = hass;
    if (fresh && this._config) this._update();
  }

  get hass() {
    return this._hass;
  }

  connectedCallback() {
    super.connectedCallback();
    this._onBus = () => this._load();
    calendarBus.addEventListener("change", this._onBus);
    // Termine, die jemand anderes einträgt, meldet Home Assistant nicht von selbst.
    this._clock = setInterval(() => this._config && this._hass && document.visibilityState === "visible" && this._load(), MINUTE);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    calendarBus.removeEventListener("change", this._onBus);
    clearInterval(this._clock);
  }

  getCardSize() {
    return this._button ? 1 : 6;
  }

  getGridOptions() {
    return { columns: this._button ? 6 : 12, min_columns: 3 };
  }

  _update() {
    this._entities = new Set(calendarsOf(this._hass, this._config));
    this._draw();
    this._load();
  }

  /** Erster Tag im Raster: der Montag (oder Sonntag) vor dem Monatsersten. */
  _grid() {
    const first = this._hass.locale && this._hass.locale.first_weekday === "sunday" ? 0 : 1;
    const from = dayStart(this._month, -((this._month.getDay() - first + 7) % 7));
    const days = new Date(this._month.getFullYear(), this._month.getMonth() + 1, 0).getDate();
    const weeks = Math.ceil((Math.round((this._month - from) / DAY) + days) / 7);
    return { from, weeks };
  }

  _span() {
    const today = dayStart(new Date());
    if (this._button) return [today, dayStart(today, 31)];
    if (this._view === "list") return [today, dayStart(today, Number(this._config.days) || 14)];
    const { from, weeks } = this._grid();
    return [from, dayStart(from, weeks * 7)];
  }

  async _load() {
    const [from, to] = this._span();
    const ids = [...this._entities];
    const range = JSON.stringify([ids, from, to]);
    const run = (this._run = (this._run || 0) + 1);
    const found = await loadEvents(this._hass, ids, from, to);
    if (run !== this._run) return;
    this._events = found.events;
    this._failed = found.failed;
    this._range = range;
    this._draw();
  }

  _draw() {
    if (this._button) return this._drawButton();
    // Nur neu zeichnen, wenn sich etwas geändert hat, sonst springt die Liste beim Scrollen.
    const c = this._config;
    const key = JSON.stringify([this._events, this._failed, this._view, this._day, this._month, dayKey(new Date()), [...this._entities].map((id) => [id, entityName(this._hass, id), this._hass.states[id].attributes.supported_features]), c.colors, c.quick, c.days, peopleOf(this._hass, c)]);
    if (key === this._drawn) return;
    this._drawn = key;
    const parts = this._view === "list" ? this._drawList() : this._drawMonth();
    const failed = list(this._failed).map((id) => entityName(this._hass, id));
    this._card.replaceChildren(...parts, ...(failed.length ? [txt("p", "none", `Gerade nicht erreichbar: ${failed.join(", ")}`)] : []));
  }

  _drawButton() {
    const hass = this._hass;
    const c = this._config;
    const now = new Date();
    const open = list(this._events).filter((e) => e.end > now || (+e.end === +e.start && e.end >= now));
    const today = onDay(open, now);
    // Ein Termin mit Uhrzeit ist wichtiger als „ganztägig“.
    const next = today.find((e) => !e.allDay) || open[0];
    let sub = this._events ? "Nichts eingetragen" : "";
    if (!this._entities.size) sub = "Noch kein Kalender";
    else if (next) {
      const day = next.start < dayStart(now, 1) ? "heute" : dayName(hass, next.start, true);
      sub = `${next.title}, ${!next.allDay && next.start <= now ? `bis ${dayKey(next.end) === dayKey(now) ? "" : `${dayName(hass, next.end, true)} `}${hourText(hass, next.end)}` : `${day}${next.allDay ? "" : ` ${hourText(hass, next.start)}`}`}`;
    } else if (list(this._failed).length) sub = "Gerade nicht erreichbar";
    const color = today.length ? c.today_color || ORANGE : c.color || (this.hasAttribute("glass") ? undefined : BLUE);
    this._color = color || BLUE;
    const fill = today.length || !this.hasAttribute("glass");
    const s = this._card.style;
    s.setProperty("--bg", cssColor(this._color));
    s.backgroundColor = fill ? cssColor(color) : "";
    s.color = fill ? textOn(color, this) : "var(--primary-text-color, #15181c)";
    s.setProperty("--chip", !fill && c.color ? cssColor(c.color) : "");
    s.setProperty("--chip-text", !fill && c.color ? textOn(c.color, this) : "");
    this._card.classList.toggle("today", today.length > 0);
    setIcon(this._icon, c.icon || (today.length ? "mdi:calendar-alert" : "mdi:calendar"));
    setText(this._name, c.name || "Kalender");
    setText(this._sub, sub);
    setText(this._count, today.length ? String(today.length) : "");
    this._main.setAttribute("aria-label", `${c.name || "Kalender"}, ${today.length ? `${today.length} heute, ` : ""}${sub}`);
  }

  _open() {
    if (this.preview) return;
    const { exclude, colors, quick, persons, days, start, name, icon, popup_size } = this._config;
    this._popup = TafelPopup.open(this, {
      config: { style: "glass", big: popup_size !== "normal", cards: [{ type: CALENDAR, view: start === "list" ? "list" : "month", bare: true, exclude, colors, quick, persons, days }] },
      source: this._card,
      title: name || "Kalender",
      icon: icon || "mdi:calendar",
      color: () => this._color,
    });
  }

  _go(change) {
    Object.assign(this, change);
    this._draw();
    const [from, to] = this._span();
    if (JSON.stringify([[...this._entities], from, to]) !== this._range) this._load();
  }

  _switch() {
    return h("div", "seg2", ...[["month", "Monat"], ["list", "Liste"]].map(([view, label]) => {
      const b = txt("button", `press ${this._view === view ? "on" : ""}`, label);
      b.type = "button";
      b.setAttribute("aria-pressed", String(this._view === view));
      b.addEventListener("click", () => this._go({ _view: view }));
      return b;
    }));
  }

  _writable() {
    return [...this._entities].some((id) => calendarCan(this._hass, id, "create"));
  }

  _addButton(day) {
    if (!this._writable()) return null;
    const b = h("button", "add press", ico("mdi:plus"), "Termin");
    b.addEventListener("click", () => this._form(b, { day }));
    return b;
  }

  _row(e, day) {
    const { person, text } = splitTitle(this._hass, this._config, e.title);
    const el = h("button", "ev press", h("i"), h("span", "", txt("b", "", text), txt("small", "", [timeText(this._hass, e, day), person ? person.name : this._entities.size > 1 && entityName(this._hass, e.cal), e.loc].filter(Boolean).join(", "))));
    if (!calendarCan(this._hass, e.cal, "update") && !calendarCan(this._hass, e.cal, "remove")) el.append(ico("mdi:lock-outline"));
    el.style.setProperty("--c", cssColor(person ? person.color : calendarColor(this._hass, this._config, e.cal)));
    el.classList.toggle("past", e.end < new Date());
    el.addEventListener("click", () => this._form(el, { event: e }));
    return el;
  }

  _drawList() {
    const today = dayStart(new Date());
    const days = Number(this._config.days) || 14;
    const box = h("div", "list");
    for (let i = 0; i < days; i++) {
      const d = dayStart(today, i);
      const found = onDay(list(this._events), d);
      if (found.length) box.append(txt("h4", "", dayName(this._hass, d)), ...found.map((e) => this._row(e, d)));
    }
    if (!box.childElementCount && this._events) box.append(txt("p", "none", this._entities.size ? `In den nächsten ${days} Tagen ist nichts eingetragen.` : "Es gibt noch keinen Kalender. Du kannst ihn beim Bearbeiten der Karte anlegen."));
    return [h("div", "bar2", this._switch(), h("span", "gap"), this._addButton(today)), box];
  }

  _drawMonth() {
    const hass = this._hass;
    const { from, weeks } = this._grid();
    const events = list(this._events);
    const step = (icon, by, label) => {
      const b = h("button", "round press", ico(icon));
      b.setAttribute("aria-label", label);
      b.addEventListener("click", () => {
        const month = new Date(this._month.getFullYear(), this._month.getMonth() + by, 1);
        const now = new Date();
        this._go({ _month: month, _day: month.getMonth() === now.getMonth() && month.getFullYear() === now.getFullYear() ? dayStart(now) : month });
      });
      return b;
    };
    // Im großen Fenster füllen die Wochen die Höhe.
    const cell = Math.max(74, Math.floor((window.innerHeight * 0.75 - 250) / weeks));
    const room = Math.max(1, Math.floor((cell - 38) / 20));
    const grid = h("div", "month");
    grid.style.setProperty("--cell", `${cell}px`);
    for (let i = 0; i < 7; i++) grid.append(txt("span", "", formatDate(hass, dayStart(from, i), { weekday: "short" })));
    for (let i = 0; i < weeks * 7; i++) {
      const d = dayStart(from, i);
      const found = onDay(events, d);
      const paint = (el, e) => {
        const { person } = splitTitle(hass, this._config, e.title);
        const color = person ? person.color : calendarColor(hass, this._config, e.cal);
        el.style.setProperty("--c", cssColor(color));
        el.style.setProperty("--t", textOn(color, this));
        return el;
      };
      const shown = found.length > room ? found.slice(0, Math.max(1, room - 1)) : found;
      const names = h("span", "names", ...shown.map((e) => paint(txt("em", "", splitTitle(hass, this._config, e.title).text), e)), shown.length < found.length && txt("small", "", `+${found.length - shown.length} mehr`));
      const el = h("button", "day press", txt("span", "no", String(d.getDate())), h("span", "dots", ...found.slice(0, 3).map((e) => paint(h("i"), e))), names);
      el.classList.toggle("out", d.getMonth() !== this._month.getMonth());
      el.classList.toggle("now", dayKey(d) === dayKey(new Date()));
      el.classList.toggle("sel", dayKey(d) === dayKey(this._day));
      el.setAttribute("aria-label", `${formatDate(hass, d, { day: "numeric", month: "long" })}, ${found.length} ${found.length === 1 ? "Termin" : "Termine"}`);
      el.setAttribute("aria-pressed", String(dayKey(d) === dayKey(this._day)));
      el.addEventListener("click", () => this._go({ _day: d, ...(d.getMonth() !== this._month.getMonth() ? { _month: new Date(d.getFullYear(), d.getMonth(), 1) } : {}) }));
      grid.append(el);
    }
    const found = onDay(events, this._day);
    const side = h("div", "side", txt("h4", "", dayName(hass, this._day)), ...found.map((e) => this._row(e, this._day)), !found.length && this._events && txt("p", "none", "Nichts eingetragen"));
    if (this._writable()) {
      const chip = (q, label, icon) => {
        const b = h("button", "chip press", ico(icon || "mdi:calendar"), label);
        b.addEventListener("click", () => this._form(b, { day: this._day, pick: q }));
        return b;
      };
      side.append(txt("h4", "", "Neuer Termin"), h("div", "chips", ...list(this._config.quick || QUICK).map((q) => chip(q.name, q.name, q.icon)), chip(undefined, "Anderes", "mdi:pencil")));
    } else if (!this._entities.size) side.append(txt("p", "none", "Es gibt noch keinen Kalender. Du kannst ihn beim Bearbeiten der Karte anlegen."));
    const title = txt("h3", "", formatDate(hass, this._month, { month: "long", year: "numeric" }));
    return [h("div", "bar2", h("div", "nav", step("mdi:chevron-left", -1, "Voriger Monat"), title, step("mdi:chevron-right", 1, "Nächster Monat")), this._switch()), h("div", "split", grid, side)];
  }

  _form(source, what) {
    if (this.preview) return;
    const { exclude, colors, quick, persons } = this._config;
    const own = what.event && (calendarCan(this._hass, what.event.cal, "update") || calendarCan(this._hass, what.event.cal, "remove"));
    this._popup = TafelPopup.open(this, {
      config: { style: "glass", width: 540, cards: [{ type: "custom:tafel-termin", exclude, colors, quick, persons, ...what }] },
      source,
      title: what.event ? (own ? "Termin ändern" : "Termin") : "Neuer Termin",
      icon: what.event && !own ? "mdi:calendar-lock" : "mdi:calendar-edit",
      color: () => BLUE,
    });
  }
}

const EVENT_STYLE = `
  .form { display: grid; gap: 9px; grid-template-columns: minmax(0, 1fr); color: var(--primary-text-color, #15181c); font-family: var(--ha-font-family-body, Roboto, sans-serif); }
  h4 { margin: 8px 4px 0; font-size: 16px; font-weight: 700; } h4:first-child { margin-top: 0; }
  label { display: block; min-width: 0; font-size: 14px; } label > input, label > select, label > textarea { display: block; width: 100%; margin-top: 4px; }
  input:not([type="checkbox"]), select, textarea { font: inherit; font-size: 17px; color: inherit; min-height: 50px; min-width: 0; padding: 8px 13px; border-radius: 16px; border: 1px solid color-mix(in srgb, currentColor 30%, transparent); background: color-mix(in srgb, var(--card-background-color, #fff) 70%, transparent); }
  option { color: #15181c; background: #fff; } input:focus-visible, select:focus-visible, textarea:focus-visible { outline: 3px solid ${BLUE}; }
  .two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 9px; } .tick { display: flex; align-items: center; align-self: end; gap: 10px; min-height: 50px; font-size: 16px; padding: 0 4px; } .tick input { width: 22px; height: 22px; accent-color: ${BLUE}; }
  details summary { cursor: pointer; padding: 10px 4px; font-size: 16px; font-weight: 500; } details > div { display: grid; gap: 9px; } .oops { margin: 0 4px; font-size: 15px; color: var(--error-color, ${RED}); }
  .end { display: flex; gap: 9px; margin-top: 6px; position: sticky; bottom: 0; z-index: 1; } .end button { flex: 1; min-height: 52px; border-radius: 26px; font-size: 17px; font-weight: 500; } .save { background: ${BLUE}; color: #fff; } .del { background: color-mix(in srgb, ${RED} 16%, var(--card-background-color, #fff)); color: var(--primary-text-color, #15181c); } .del.sure { background: ${RED}; color: #fff; } button:disabled { opacity: .5; }
  .show b { display: block; font-size: 20px; } .show p { margin: 6px 0 0; font-size: 16px; white-space: pre-wrap; overflow-wrap: anywhere; }
`;

/** Inhalt des Fensters zum Eintragen und Ändern. */
class TafelTermin extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
  }

  setConfig(config) {
    this._config = config;
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) this._build();
  }

  _build() {
    const { event, day, pick } = this._config;
    const style = document.createElement("style");
    style.textContent = STYLE + CALENDAR_STYLE + EVENT_STYLE;
    this._box = h("div", "form");
    this.shadowRoot.replaceChildren(style, this._box);
    if (event) {
      this._can = { update: calendarCan(this._hass, event.cal, "update") && !!event.uid, remove: calendarCan(this._hass, event.cal, "remove") && !!event.uid };
      const { person, text } = splitTitle(this._hass, this._config, event.title);
      this._s = { ...event, title: text, who: person ? person.name : "", scope: "one" };
      if (!this._can.update) return this._show();
    } else {
      this._can = { update: true, remove: false };
      const now = new Date();
      const start = new Date(day);
      start.setHours(dayKey(day) === dayKey(now) ? Math.min(22, now.getHours() + 1) : 9);
      this._s = { title: "", allDay: false, start, end: new Date(+start + HOUR), rrule: "", desc: "", loc: "", cal: this._calendars()[0], who: this._who() };
    }
    this._edit();
    const q = this._quick().find((x) => x.name === pick);
    if (q) this._take(q);
  }

  _quick() {
    return list(this._config.quick || QUICK);
  }

  _calendars() {
    return calendarsOf(this._hass, this._config).filter((id) => calendarCan(this._hass, id, "create"));
  }

  /** Vorschlag: wer zuletzt gewählt war, sonst wer gerade angemeldet ist. */
  _who() {
    const names = peopleOf(this._hass, this._config).map((x) => x.name);
    let last;
    try {
      last = localStorage.getItem("tafel-kalender-wer");
    } catch (e) {
      // Ohne Speicher gibt es eben keinen Vorschlag.
    }
    if (last === "" || names.includes(last)) return last;
    const me = String((this._hass.user || {}).name || "").toLowerCase().split(" ")[0];
    return names.find((x) => me && x.toLowerCase() === me) || "";
  }

  _chips(items, current, pick) {
    const box = h("div", "chips");
    items.forEach(({ value, label, icon, color }) => {
      const b = h("button", "chip press", color ? h("i") : icon && ico(icon), label);
      if (color) b.style.setProperty("--c", cssColor(color));
      b.addEventListener("click", () => {
        mark(value);
        pick(value);
      });
      b.value = value;
      box.append(b);
    });
    const mark = (value) => [...box.children].forEach((b) => {
      b.classList.toggle("on", b.value === value);
      b.setAttribute("aria-pressed", String(b.value === value));
    });
    mark(current);
    box.mark = mark;
    return box;
  }

  _field(label, type, value, change) {
    const el = h(type === "area" ? "textarea" : "input");
    if (type !== "area") el.type = type;
    el.value = value;
    el.addEventListener(type === "date" || type === "time" ? "change" : "input", () => change(el.value));
    const box = h("label", "", label);
    box.append(el);
    box.input = el;
    return box;
  }

  _edit() {
    const s = this._s;
    const hass = this._hass;
    const c = this._config;
    const isNew = !c.event;
    const repeats = !isNew && !!s.rrule;
    const parts = [];
    const people = peopleOf(hass, c);
    if (people.length)
      parts.push(txt("h4", "", "Für wen?"), this._chips([...people.map((x) => ({ value: x.name, label: x.name, color: x.color })), ...(people.length > 1 ? [{ value: "", label: people.length === 2 ? "Beide" : "Alle", icon: "mdi:account-group" }] : [])], s.who, (v) => (s.who = v)));
    // Nur wer mehrere Kalender zum Eintragen hat, muss einen auswählen.
    const ids = this._calendars();
    if (ids.length > 1 && (isNew || (!s.rid && !s.rrule && this._can.remove && ids.includes(s.cal))))
      parts.push(txt("h4", "", "In welchen Kalender?"), this._chips(ids.map((id) => ({ value: id, label: entityName(hass, id), color: calendarColor(hass, c, id) })), s.cal, (id) => (s.cal = id)));

    parts.push(txt("h4", "", "Was?"));
    this._subs = h("div");
    if (isNew) {
      this._cats = this._chips(this._quick().map((q) => ({ value: q.name, label: q.name, icon: q.icon || "mdi:calendar" })), "", (name) => this._take(this._quick().find((q) => q.name === name)));
      parts.push(this._cats, this._subs);
    }
    const title = this._field("", "text", s.title, (v) => (s.title = v));
    this._title = title.input;
    this._title.placeholder = isNew ? "Oder selbst schreiben" : "Name";
    this._title.setAttribute("aria-label", "Name des Termins");
    parts.push(title);

    parts.push(txt("h4", "", "Wann?"));
    const lastDay = () => (s.allDay ? dayStart(s.end, -1) : s.end);
    const date = this._field("Tag", "date", "", (v) => v && this._move(fromDay(v)));
    const until = this._field("Bis Tag", "date", "", (v) => {
      if (!v) return this._sync();
      const d = fromDay(v);
      if (s.allDay) s.end = dayStart(d, 1);
      else s.end = new Date(d.getFullYear(), d.getMonth(), d.getDate(), s.end.getHours(), s.end.getMinutes());
      this._sync();
    });
    const clock = (label, key) => this._field(label, "time", "", (v) => {
      if (!v) return this._sync();
      const [hh, mm] = v.split(":").map(Number);
      const span = s.end - s.start;
      s[key] = new Date(s[key].getFullYear(), s[key].getMonth(), s[key].getDate(), hh, mm);
      if (key === "start") s.end = new Date(+s.start + span);
      this._sync();
    });
    const begin = clock("Von", "start");
    const end = clock("Bis", "end");
    const all = h("input");
    all.type = "checkbox";
    all.addEventListener("change", () => this._setAllDay(all.checked));
    const tick = h("label", "tick", all);
    tick.append("Ganztägig");
    const times = h("div", "two", begin, end);
    this._sync = () => {
      date.input.value = dayKey(s.start);
      until.input.value = dayKey(lastDay());
      begin.input.value = clockKey(s.start);
      end.input.value = clockKey(s.end);
      all.checked = s.allDay;
      times.hidden = s.allDay;
      if (this._repeat) this._repeat.value = s.rrule;
    };
    parts.push(h("div", "two", date, tick), times);

    const select = h("select");
    const known = REPEATS.some(([v]) => v === s.rrule);
    [...REPEATS, ...(known ? [] : [[s.rrule, "Wie bisher"]])].forEach(([value, label]) => {
      const o = txt("option", "", label);
      o.value = value;
      select.append(o);
    });
    select.addEventListener("change", () => (s.rrule = select.value));
    this._repeat = select;
    const again = h("label", "", "Wiederholen");
    again.append(select);
    // Ein einzelner Termin aus einer Serie hat keine eigene Wiederholung.
    again.hidden = repeats || (!isNew && !!s.rid);
    const more = h("details", "", txt("summary", "", "Mehr: Wiederholen, mehrere Tage, Notiz"));
    more.append(h("div", "", h("div", "two", until, again), this._field("Ort", "text", s.loc, (v) => (s.loc = v)), this._field("Notiz", "area", s.desc, (v) => (s.desc = v))));
    more.open = !isNew && !!(s.desc || s.loc || dayKey(s.start) !== dayKey(lastDay()));
    parts.push(more);
    if (repeats)
      parts.push(txt("h4", "", "Der Termin wiederholt sich. Was ändern?"), this._chips([{ value: "one", label: "Nur diesen" }, { value: "future", label: "Diesen und alle folgenden" }], s.scope, (v) => {
        s.scope = v;
        again.hidden = v === "one";
      }));
    this._box.replaceChildren(...parts, ...this._foot());
    this._sync();
  }

  _show() {
    const e = this._s;
    const hass = this._hass;
    const day = e.start;
    const box = h("div", "show", txt("b", "", e.title), txt("p", "", `${dayName(hass, day)}, ${timeText(hass, e, day)}`), txt("p", "", [e.who, entityName(hass, e.cal)].filter(Boolean).join(", ")), e.loc && txt("p", "", e.loc), e.desc && txt("p", "", e.desc));
    const why = txt("p", "none", this._can.remove ? "Ändern geht nur dort, wo der Kalender herkommt. Löschen kannst du hier." : "Dieser Kalender lässt sich hier nur lesen.");
    const scope = this._can.remove && e.rrule ? this._chips([{ value: "one", label: "Nur diesen" }, { value: "future", label: "Diesen und alle folgenden" }], e.scope, (v) => (e.scope = v)) : null;
    this._box.replaceChildren(...[box, why, scope, ...(this._can.remove ? this._foot() : [])].filter(Boolean));
  }

  _foot() {
    this._oops = txt("p", "oops", "");
    this._oops.hidden = true;
    this._oops.setAttribute("role", "alert");
    const foot = h("div", "end");
    if (this._can.remove) {
      const del = txt("button", "del press", "Löschen");
      del.type = "button";
      del.addEventListener("click", () => {
        if (!del.classList.contains("sure")) {
          del.classList.add("sure");
          del.textContent = "Wirklich löschen?";
          setTimeout(() => {
            del.classList.remove("sure");
            del.textContent = "Löschen";
          }, CONFIRM_MS);
          return;
        }
        this._run(() => this._remove());
      });
      foot.append(del);
    }
    if (this._can.update) {
      const save = txt("button", "save press", "Speichern");
      save.type = "button";
      save.addEventListener("click", () => this._save());
      foot.append(save);
    }
    this._end = foot;
    return [this._oops, foot];
  }

  /** Schnellauswahl angetippt: Name übernehmen, bei „Arzt“ gleich fragen, welcher. */
  _take(q) {
    if (!q) return;
    const s = this._s;
    const put = (name) => {
      s.title = name;
      this._title.value = name;
    };
    this._cats.mark(q.name);
    put(q.name);
    if (!!q.all_day !== s.allDay) this._setAllDay(!!q.all_day);
    s.rrule = q.repeat || "";
    this._sync();
    const items = list(q.items);
    this._subs.replaceChildren(...(items.length ? [this._chips(items.map((x) => ({ value: x, label: x })), "", put)] : []));
  }

  _move(day) {
    const s = this._s;
    const span = s.allDay ? Math.round((s.end - s.start) / DAY) : s.end - s.start;
    s.start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), s.start.getHours(), s.start.getMinutes());
    s.end = s.allDay ? dayStart(s.start, span) : new Date(+s.start + span);
    this._sync();
  }

  _setAllDay(on) {
    const s = this._s;
    if (on !== s.allDay) {
      const last = s.allDay ? dayStart(s.end, -1) : dayStart(s.end);
      s.allDay = on;
      if (on) [s.start, s.end] = [dayStart(s.start), dayStart(last, 1)];
      else {
        s.start = new Date(s.start.getFullYear(), s.start.getMonth(), s.start.getDate(), 9);
        s.end = new Date(last.getFullYear(), last.getMonth(), last.getDate(), 10);
      }
    }
    this._sync();
  }

  _fail(text) {
    setText(this._oops, text);
  }

  _save() {
    const s = this._s;
    if (!s.title.trim()) return this._fail("Bitte noch sagen, was ansteht.");
    if (!s.cal) return this._fail("Es gibt noch keinen Kalender zum Eintragen.");
    if (s.end <= s.start) return this._fail("Das Ende muss nach dem Anfang liegen.");
    const event = this._config.event;
    const at = (d) => (s.allDay ? dayKey(d) : d.toISOString());
    const data = { summary: `${s.who ? `${s.who}: ` : ""}${s.title.trim()}`, dtstart: at(s.start), dtend: at(s.end), ...(s.desc.trim() ? { description: s.desc.trim() } : {}), ...(s.loc.trim() ? { location: s.loc.trim() } : {}) };
    if (s.rrule && (!event || !event.rrule || s.scope === "future")) data.rrule = s.rrule;
    const create = () => this._hass.callWS({ type: "calendar/event/create", entity_id: s.cal, event: data });
    this._run(async () => {
      if (!event) {
        await create();
        try {
          localStorage.setItem("tafel-kalender-wer", s.who);
        } catch (e) {
          // Der Vorschlag fürs nächste Mal ist nicht wichtig.
        }
      } else if (s.cal !== event.cal) {
        // In einen anderen Kalender: dort eintragen, dann hier löschen. So geht bei einem Fehler nichts verloren.
        await create();
        await this._remove();
      } else await this._hass.callWS({ type: "calendar/event/update", entity_id: event.cal, uid: event.uid, ...this._which(), event: data });
    });
  }

  _which() {
    const e = this._config.event;
    return { ...(e.rid ? { recurrence_id: e.rid } : {}), ...(e.rid && e.rrule && this._s.scope === "future" ? { recurrence_range: "THISANDFUTURE" } : {}) };
  }

  _remove() {
    const e = this._config.event;
    return this._hass.callWS({ type: "calendar/event/delete", entity_id: e.cal, uid: e.uid, ...this._which() });
  }

  async _run(work) {
    const buttons = [...this._end.children];
    buttons.forEach((b) => (b.disabled = true));
    this._fail("");
    try {
      await work();
      const popup = closestDeep(this, "tafel-popup");
      if (popup) popup.close();
    } catch (err) {
      console.error("tafel-card:", err);
      this._fail(`Das hat nicht geklappt${err && err.message ? `: ${err.message}` : "."}`);
      buttons.forEach((b) => (b.disabled = false));
    }
    calendarBus.dispatchEvent(new Event("change"));
  }

  getCardSize() {
    return 6;
  }
}

/* ---------- Raumleiste ---------- */

const BAR_STYLE = `
  .bar { display: flex; gap: 10px; overflow-x: auto; scrollbar-width: none; padding: 6px; overscroll-behavior-x: contain; }
  .bar .btn ha-icon { --mdc-icon-size: calc(24px * var(--s, 1)); }
  :host([icons]) .bar .btn { padding: 0 calc(10px * var(--s, 1)); }
  :host([icons]) .bar .btn ha-icon:not([hidden]) + span { display: none; }
  .bar { padding-top: 8px; }
  .bar::-webkit-scrollbar { display: none; }
  .bar .btn { flex: 1 0 auto; height: calc(56px * var(--s, 1)); min-width: calc(56px * var(--s, 1)); border-radius: calc(16px * var(--s, 1)); font-size: calc(16px * var(--s, 1)); padding: 0 calc(16px * var(--s, 1));
    backdrop-filter: blur(var(--tafel-blur, 5px)); -webkit-backdrop-filter: blur(var(--tafel-blur, 5px)); }
  .bar.wrap { flex-wrap: wrap; overflow: visible; } .bar.wrap .btn { flex: 0 1 auto; }
  .bar .btn.selected { outline-color: var(--primary-text-color); }
  :host([glass]) .bar .btn { color: var(--primary-text-color, #15181c); background: color-mix(in srgb, var(--card-background-color, #fff) 40%, transparent);
    box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--primary-text-color, #15181c) 45%, transparent); }
  :host(.fixed) .bar { position: fixed; z-index: 4; bottom: calc(8px + env(safe-area-inset-bottom, 0px)); left: 8px; right: 8px; }
  .fab, .dim { display: none; }
  :host(.menu) .fab { position: fixed; z-index: 6; right: 16px; bottom: calc(16px + env(safe-area-inset-bottom, 0px)); width: 62px; height: 62px; padding: 0; border-radius: 50%; display: grid; place-items: center;
    } .fab { box-shadow: 0 0 0 2.5px var(--card-background-color, #fff), 0 5px 16px rgba(0, 0, 0, .5); } .fab ha-icon { --mdc-icon-size: 31px; display: block; }
  :host(.menu.open) .dim { display: block; position: fixed; inset: 0; z-index: 5; background: rgba(0, 0, 0, .45); }
  :host(.menu) .bar { display: none; }
  :host(.menu.open) .bar { z-index: 6; bottom: calc(90px + env(safe-area-inset-bottom, 0px)); max-height: calc(100dvh - 190px); overflow-y: auto; overscroll-behavior: contain; }
  :host(.menu.open) .bar .btn, :host([glass].menu.open) .bar .btn { backdrop-filter: none; -webkit-backdrop-filter: none; }
  :host(.menu.open.tiles) .bar { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; padding: 14px; border-radius: 26px; background: var(--card-background-color, #fff); box-shadow: 0 8px 28px rgba(0, 0, 0, .45); }
  :host(.menu.open.tiles) .bar .btn { flex-direction: column; gap: 5px; height: auto; min-height: calc(82px * var(--s, 1)); min-width: 0; padding: 9px 4px; }
  :host(.menu.open.tiles) .bar .btn > span { max-width: 100%; font-size: calc(14px * var(--s, 1)); } :host(.menu.open.tiles) .bar .btn ha-icon { --mdc-icon-size: calc(29px * var(--s, 1)); }
  :host(.menu.open.rows) .bar { display: flex; flex-direction: column; align-items: flex-end; gap: 9px; padding: 4px 6px; }
  :host(.menu.open.rows) .bar .btn { flex: none; flex-direction: row-reverse; height: calc(50px * var(--s, 1)); border-radius: 25px; padding: 0 16px 0 20px; box-shadow: 0 3px 10px rgba(0, 0, 0, .35); }
  :host([glass].menu.open.rows) .bar .btn { background: var(--card-background-color, #fff); }
  :host([icons].menu) .bar .btn ha-icon:not([hidden]) + span { display: inline; }
`;

/** Nächstes Element im Baum, auch über Shadow-Roots hinweg. */
function closestDeep(el, selector) {
  let node = el;
  while (node) {
    if (node instanceof Element && node.matches(selector)) return node;
    node = node.assignedSlot || node.parentNode || node.host;
  }
  return null;
}

const FRESH_ROOMS = [{ name: "Wohnzimmer", icon: "mdi:sofa" }, { name: "Küche", icon: "mdi:fridge" }];
const isFreshBar = (c) => !list(c.rooms).length || JSON.stringify(c.rooms) === JSON.stringify(FRESH_ROOMS);

class TafelRaumleiste extends TafelBase {
  static getConfigElement() {
    return document.createElement("tafel-raumleiste-editor");
  }

  static getStubConfig() {
    return { rooms: FRESH_ROOMS.map((r) => ({ ...r })) };
  }

  constructor() {
    super();
    this._place = () => this._position();
  }

  setConfig(config) {
    if (!config || !Array.isArray(config.rooms)) throw new Error("rooms muss eine Liste sein");
    this._config = config;
    this._entities = collectEntities(config);
    this._areas = collectAreas(config);
    this._specs = allSpecs(config);
    this.toggleAttribute("glass", config.style === "glass");
    const opacity = Math.min(100, Math.max(10, Number(config.opacity ?? 74)));
    const edit = this.editing;
    this._buttons = config.rooms.filter(Boolean).map((room, i) => {
      const cfg = { ...room };
      // Ohne eigene Regeln: Licht an = gelb
      if (cfg.entity && !cfg.color_rules) cfg.color_rules = [{ state: "on", color: config.active_color || YELLOW }];
      return new TafelButton(this, cfg, { defaultColor: config.color || (config.style === "glass" ? undefined : BLUE), opacity, alwaysLabel: true, popupPosition: "button",
        onEdit: edit && (() => edit.onEdit("rooms", i)), selected: edit && edit.selected === i });
    });
    this._bar = h("div", "bar", ...this._buttons.map((b) => b.el));
    if (edit) {
      this._bar.classList.add("wrap");
      if (edit.plus) this._bar.append(plusButton("Raum hinzufügen", () => edit.onEdit("plus")));
      if (edit.onSort) sortable(this._buttons.map((b) => b.el), edit.onSort);
    }
    this._size();
    this._bar.style.setProperty("--tafel-blur", `${Number(config.blur ?? 5)}px`);
    const style = document.createElement("style");
    style.textContent = STYLE + BAR_STYLE;
    this._fab = h("button", "fab press", ico("mdi:floor-plan"));
    Object.assign(this._fab.style, { backgroundColor: cssColor(config.color || BLUE), color: textOn(config.color || BLUE, this) });
    this._fab.addEventListener("click", () => this._menu(!this.classList.contains("open")));
    const dim = h("div", "dim");
    dim.addEventListener("click", () => this._menu(false));
    // Nach der Wahl eines Raums klappt das Menü zu. Das Pop-up soll vorher noch wissen, wo der Button war.
    this._bar.addEventListener("click", (e) => e.target.closest(".btn") && setTimeout(() => this._menu(false)), true);
    this.shadowRoot.replaceChildren(style, dim, this._bar, this._fab);
    this._menu(false);
    if (this._hass) this._update();
    if (this.isConnected) this._position();
  }

  /** Knopf auf dem Handy: Räume auf- und zuklappen. */
  _menu(open) {
    this.classList.toggle("open", open);
    this._fab.firstChild.icon = open ? "mdi:close" : "mdi:floor-plan";
    this._fab.setAttribute("aria-label", open ? "Räume schließen" : "Räume");
    this._fab.setAttribute("aria-expanded", String(open));
  }

  // Home Assistant setzt preview im Bearbeitungsmodus und in der Editor-Vorschau.
  set preview(v) {
    this._preview = !!v;
    if (this.isConnected) this._position();
  }
  get preview() {
    return this._preview;
  }
  set editMode(v) {
    this.preview = v;
  }

  getCardSize() {
    return 1;
  }

  getGridOptions() {
    return { columns: "full" };
  }

  connectedCallback() {
    super.connectedCallback();
    this._view = closestDeep(this, "hui-view");
    window.addEventListener("resize", this._place);
    this._ro = new ResizeObserver(this._place);
    if (this._view) this._ro.observe(this._view);
    this._keys = (e) => e.key === "Escape" && this._menu(false);
    window.addEventListener("keydown", this._keys);
    this._position();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener("resize", this._place);
    window.removeEventListener("keydown", this._keys);
    if (this._ro) this._ro.disconnect();
    this._menu(false);
    this._releaseSpace();
  }

  _releaseSpace() {
    if (this._padded) this._padded.style.paddingBottom = "";
    this._padded = undefined;
  }

  /** Auf dem Handy gelten auf Wunsch eigene Größe und Beschriftung. */
  _size() {
    const c = this._config;
    const phone = window.innerWidth < 600;
    this._scale = sizeOf((phone && c.size_mobile) || c.size);
    this.style.setProperty("--s", this._scale);
    this.toggleAttribute("icons", c.labels === "none" || (phone && c.labels === "desktop"));
  }

  _position() {
    if (!this._bar) return;
    this._size();
    // Außerhalb einer Ansicht (Kartenauswahl, Fenster) nie fest, sonst verdeckt sie dort die Bedienung.
    const fixed = !!this._view && !this._preview && this._config.fixed !== false;
    this.classList.toggle("fixed", fixed);
    const menu = fixed && window.innerWidth < 600 && this._config.mobile !== "bar";
    this.classList.toggle("menu", menu);
    this.classList.toggle("rows", this._config.menu === "list");
    this.classList.toggle("tiles", this._config.menu !== "list");
    if (!menu) this._menu(false);
    this._releaseSpace();
    this._bar.style.left = this._bar.style.right = "";
    if (!fixed) return;
    // An der Ansicht ausrichten, damit die Seitenleiste frei bleibt.
    const rect = this._view.getBoundingClientRect();
    if (rect.width) {
      this._bar.style.left = `${rect.left + 8}px`;
      this._bar.style.right = `${Math.max(0, document.documentElement.clientWidth - rect.right) + 8}px`;
    }
    // Platz am Seitenende, damit die letzte Karte nicht verdeckt bleibt.
    this._view.style.paddingBottom = `${Math.round(56 * this._scale) + 28}px`;
    this._padded = this._view;
  }

  _update() {
    if (this._buttons) this._buttons.forEach((b) => b.update(this._hass));
  }
}

/* ---------- Vorschläge und Aktionen je Geräteart ---------- */

const domainOf = (entity) => String(entity || "").split(".")[0];
const callFor = (entity, service, data) => ({
  action: "perform-action",
  perform_action: service.includes(".") ? service : `${domainOf(entity)}.${service}`,
  target: { entity_id: entity },
  ...(data ? { data } : {}),
});

/** need = Bit in supported_features, ohne das Home Assistant die Aktion ablehnt. */
const act = (label, icon, service, more = {}) => ({ label, icon, service, ...more });
const TOGGLE = act("An / Aus", "mdi:power", "toggle", { rules: [{ state: "on", color: "#ffffff" }] });
const ACTIONS = {
  light: [
    TOGGLE,
    act("Heller", "mdi:brightness-7", "turn_on", { data: { brightness_step_pct: 20 } }),
    act("Dunkler", "mdi:brightness-5", "turn_on", { data: { brightness_step_pct: -20 } }),
  ],
  switch: [TOGGLE],
  input_boolean: [TOGGLE],
  fan: [TOGGLE],
  humidifier: [TOGGLE],
  siren: [TOGGLE],
  automation: [TOGGLE, act("Jetzt auslösen", "mdi:play", "trigger")],
  cover: [
    act("Öffnen", "mdi:arrow-up", "open_cover", { need: 1 }),
    act("Anhalten", "mdi:stop", "stop_cover", { need: 8 }),
    act("Schließen", "mdi:arrow-down", "close_cover", { need: 2 }),
  ],
  climate: [
    act("Kälter", "mdi:minus", "step", { step: -0.5 }),
    act("Wärmer", "mdi:plus", "step", { step: 0.5 }),
    act("Heizen", "mdi:fire", "set_hvac_mode", { data: { hvac_mode: "heat" }, rules: [{ state: "heat", color: "#ffffff" }] }),
    act("Ausschalten", "mdi:power", "set_hvac_mode", { data: { hvac_mode: "off" }, rules: [{ state: "off", color: "#ffffff" }] }),
  ],
  vacuum: [
    act("Starten und Pause", "mdi:play", "start", {
      need: 8192,
      rules: [{ state: "cleaning", color: YELLOW, icon: "mdi:pause", service: "pause" }],
    }),
    act("Zur Station", "mdi:home", "return_to_base", { need: 16, rules: [{ state: "docked", color: YELLOW }] }),
    act("Finden", "mdi:map-marker", "locate", { need: 512 }),
    act("Stoppen", "mdi:stop", "stop", { need: 8 }),
  ],
  alarm_control_panel: [
    act("Ausschalten", "mdi:shield-off", "alarm_disarm", { confirm: true, rules: [{ state: "disarmed", color: "#ffffff" }] }),
    act("Scharf: abwesend", "mdi:lock", "alarm_arm_away", { need: 2, rules: [{ state: "armed_away", color: "#ffffff" }] }),
    act("Scharf: zu Hause", "mdi:home-lock", "alarm_arm_home", { need: 1, rules: [{ state: "armed_home", color: "#ffffff" }] }),
    act("Scharf: Nacht", "mdi:weather-night", "alarm_arm_night", { need: 4, rules: [{ state: "armed_night", color: "#ffffff" }] }),
  ],
  lock: [
    act("Abschließen", "mdi:lock", "lock", { rules: [{ state: "locked", color: "#ffffff" }] }),
    act("Aufschließen", "mdi:lock-open-variant", "unlock", { confirm: true, rules: [{ state: "unlocked", color: "#ffffff" }] }),
  ],
  media_player: [
    act("Wiedergabe und Pause", "mdi:play", "media_play_pause", { need: 1, rules: [{ state: "playing", color: YELLOW, icon: "mdi:pause" }] }),
    act("Leiser", "mdi:volume-minus", "volume_down", { need: 1024 | 4 }),
    act("Lauter", "mdi:volume-plus", "volume_up", { need: 1024 | 4 }),
    act("Zurück", "mdi:skip-previous", "media_previous_track", { need: 16 }),
    act("Weiter", "mdi:skip-next", "media_next_track", { need: 32 }),
    act("An / Aus", "mdi:power", "toggle", { need: 128 }),
  ],
  button: [act("Drücken", "mdi:gesture-tap", "press")],
  input_button: [act("Drücken", "mdi:gesture-tap", "press")],
  script: [act("Starten", "mdi:play", "turn_on")],
  scene: [act("Aktivieren", "mdi:palette", "turn_on")],
};

/** Grundfarbe, Farbregeln und wie viele Sub-Buttons vorgeschlagen werden. */
const ON_YELLOW = { color: "#455a64", rules: [{ state: "on", color: YELLOW }], subs: 1 };
const PRESETS = {
  light: ON_YELLOW,
  switch: ON_YELLOW,
  input_boolean: ON_YELLOW,
  fan: ON_YELLOW,
  humidifier: ON_YELLOW,
  siren: ON_YELLOW,
  automation: ON_YELLOW,
  cover: { color: "#455a64", rules: [{ state: "open, opening", color: BLUE }], subs: 3 },
  climate: {
    color: "#455a64",
    rules: [{ attribute: "hvac_action", state: "heating", color: "#e65100" }],
    subs: 2,
    badge: { attribute: "current_temperature" },
  },
  vacuum: { color: BLUE, rules: [{ state: "cleaning", color: "#2e7d32" }, { state: "error", color: RED, blink: true }], subs: 2 },
  alarm_control_panel: {
    color: "#455a64",
    rules: [
      { state: "triggered", color: RED, blink: true },
      { state: "armed_away, armed_home, armed_night", color: "#e65100" },
    ],
    subs: 2,
  },
  lock: { color: BLUE, rules: [{ state: "unlocked, open", color: "#e65100" }, { state: "jammed", color: RED, blink: true }], subs: 2 },
  media_player: { color: "#455a64", rules: [{ state: "playing", color: "#2e7d32" }], subs: 3 },
  binary_sensor: { color: "#ffffff", rules: [{ state: "on", color: "#e65100" }], subs: 0 },
  sensor: { color: "#ffffff", rules: [], subs: 0 },
};

function actionsFor(hass, entity) {
  const st = hass.states[entity];
  const domain = domainOf(entity);
  if ((domain === "select" || domain === "input_select") && st)
    return list(st.attributes.options).map((option) =>
      act(option, "mdi:check", "select_option", { data: { option }, rules: [{ state: option, color: YELLOW }], showName: true })
    );
  const features = st && st.attributes.supported_features;
  return (ACTIONS[domain] || []).filter((a) => !a.need || typeof features !== "number" || (features & a.need) !== 0);
}

function subFor(entity, a) {
  const tap = a.step ? { action: "step", entity, step: a.step } : callFor(entity, a.service, a.data);
  const rules = list(a.rules).map(({ service, ...r }) => (service ? { ...r, tap_action: callFor(entity, service) } : { ...r }));
  return {
    ...(a.showName ? { name: a.label } : {}),
    icon: a.icon,
    tap_action: tap,
    ...(a.confirm ? { confirmation: true } : {}),
    ...(rules.length ? { color_rules: rules } : {}),
  };
}

/** Fertige Karte zu einem Gerät. simple = ohne Sub-Buttons, Antippen schaltet direkt. */
function suggestCard(hass, entity, simple = false) {
  const st = hass.states[entity];
  const domain = domainOf(entity);
  const p = PRESETS[domain] || { color: BLUE, rules: [], subs: 0 };
  const subs = simple ? [] : actionsFor(hass, entity).filter((a) => !a.showName).slice(0, p.subs).map((a) => subFor(entity, a));
  const direct = defaultAction(entity);
  const tap = direct.action !== "none" && !subs.length;
  return {
    type: "custom:tafel-card",
    entity,
    name: (st && st.attributes.friendly_name) || entity,
    color: p.color,
    ...(p.rules.length ? { color_rules: p.rules.map((r) => ({ ...r })) } : {}),
    ...(p.badge && !simple ? { badge: { ...p.badge } } : {}),
    ...(tap ? { tap_action: direct } : {}),
    ...(subs.length ? { sub_buttons: subs } : {}),
  };
}

const withWidth = (card, columns) => ({ ...card, grid_options: { ...(card.grid_options || {}), columns } });

/** Karte ins Glas-Aussehen bringen. Weiß wäre dort kaum zu sehen und wird gelb. */
function glassy(card) {
  const { color, ...rest } = card;
  const subs = list(card.sub_buttons).map((b) =>
    b.color_rules ? { ...b, color_rules: b.color_rules.map((x) => (x.color === "#ffffff" ? { ...x, color: YELLOW } : x)) } : b
  );
  return { ...rest, style: "glass", ...(subs.length ? { sub_buttons: subs } : {}) };
}
const STACK = "custom:tafel-querstapel";
const isList = (c) => [LIGHTS, WINDOWS, HEATING, PERSON, NOTICES, CALENDAR].includes(c.type);
const isOwnCard = (c) => ["custom:tafel-card", STACK].includes(c.type) || isList(c);
/** Aussehen setzen, bei Querstapeln samt Inhalt. */
function restyle(c, style) {
  if (!isOwnCard(c)) return c;
  const next = setAt(c, ["style"], style || (isList(c) ? "solid" : undefined));
  return c.type === STACK ? { ...next, cards: list(c.cards).map((x) => restyle(x, style)) } : next;
}

/** Startvorschlag für ein Raum-Pop-up: Kopfzeile mit Klima, darunter nach Art gruppiert. Alles frei änderbar. */
function suggestPopup(hass, area) {
  const ids = areaCards(hass, area).slice(0, 40).map((c) => c.entity);
  const attr = (id) => hass.states[id].attributes;
  const areaName = ((hass.areas && hass.areas[area]) || {}).name || "";
  // „Wohnzimmer Deckenlampe“ heißt im Wohnzimmer nur „Deckenlampe“.
  const short = (name) => (areaName && name.toLowerCase().startsWith(`${areaName.toLowerCase()} `) ? name.slice(areaName.length + 1) : name);
  const take = (fn) => ids.filter(fn);
  const is = (...domains) => (id) => domains.includes(domainOf(id));
  const cls = (domain, ...classes) => (id) => domainOf(id) === domain && classes.includes(attr(id).device_class);
  const make = (id, simple, more = {}) => {
    const c = glassy(suggestCard(hass, id, simple));
    const card = { ...c, name: short(c.name), ...more };
    Object.keys(card).forEach((k) => card[k] === undefined && delete card[k]);
    return card;
  };
  const head = (icon, name, subs) => ({ type: "custom:tafel-card", style: "glass", layout: "separator", ...(icon ? { icon, name } : {}), ...(subs && subs.length ? { sub_buttons: subs } : {}) });
  const all = (icon, targets, service, data) => ({ icon, tap_action: callFor(targets[0], service, data) && { ...callFor(targets[0], service, data), target: { entity_id: targets } } });

  const temp = take(cls("sensor", "temperature"));
  const hum = take(cls("sensor", "humidity"));
  const contacts = take(cls("binary_sensor", ...CONTACT_CLASSES));
  const lights = take(is("light"));
  const covers = take(is("cover"));
  const climate = take(is("climate"));
  const badges = [...temp.slice(0, 1).map((entity) => ({ entity, icon: "mdi:thermometer", show_state: true })), ...hum.slice(0, 1).map((entity) => ({ entity, icon: "mdi:water-percent", show_state: true }))];
  const used = new Set([...badges.map((b) => b.entity), ...contacts, ...lights, ...covers, ...climate]);
  const rest = ids.filter((id) => !used.has(id));
  const values = rest.filter(is("sensor", "binary_sensor"));
  const media = rest.filter(is("media_player"));
  const devices = rest.filter((id) => !values.includes(id) && !media.includes(id));

  const cards = [];
  if (contacts.length)
    cards.push(
      head("", "", contacts.slice(0, 6).map((entity) => {
        const [shut, open] = contactIcons(hass.states[entity]);
        return { entity, icon: shut, show_state: true, color_rules: [{ state: "on", color: "#e65100", icon: open }] };
      }))
    );
  if (lights.length)
    cards.push(
      head("mdi:floor-lamp", "Lampen", [all("mdi:lightbulb-on", lights, "turn_on"), all("mdi:lightbulb-off", lights, "turn_off")]),
      ...lights.map((id) => make(id, true, { secondary: "last_changed", ...(sliderOf(hass.states[id]) ? { slider: true } : {}) }))
    );
  if (covers.length)
    cards.push(
      head("mdi:roller-shade", "Rollos", covers.length > 1 ? [all("mdi:arrow-up-circle-outline", covers, "open_cover"), all("mdi:arrow-down-circle-outline", covers, "close_cover")] : []),
      ...covers.map((id) => make(id, false))
    );
  // Regelt die Raumheizung den Raum, reicht ihre Karte. Die Thermostate darin stellt sie selbst.
  const smart = climate.filter((id) => (hass.entities[id] || {}).platform === "raumheizung");
  if (smart.length) cards.push(head("mdi:radiator", "Heizung"), ...smart.map((entity) => ({ type: HEATING, style: "glass", entity, name: "Heizung", icon: "mdi:radiator" })));
  else if (climate.length) cards.push(head("mdi:radiator", "Heizung"), ...climate.map((id) => make(id, false, { badge: undefined, value: { attribute: "temperature" } })));
  if (media.length) cards.push(head("mdi:play-circle", "Medien"), ...media.map((id) => make(id, false)));
  if (devices.length) cards.push(head("mdi:devices", "Geräte"), ...devices.map((id) => (is("vacuum", "lock")(id) ? make(id, false) : withWidth(make(id, true), 6))));
  if (values.length) cards.push(head("mdi:gauge", "Messwerte"), ...values.map((id) => withWidth(make(id, true), 6)));
  return { style: "glass", ...(badges.length ? { sub_buttons: badges } : {}), cards };
}

const ROOM_ICONS = [
  [/küche|kitchen/i, "mdi:fridge"], [/wohn|living/i, "mdi:sofa"], [/schlaf|bed/i, "mdi:bed"], [/kind/i, "mdi:teddy-bear"],
  [/\bwc\b|toilet/i, "mdi:toilet"], [/bad|bath/i, "mdi:bathtub"], [/flur|diele|hall/i, "mdi:floor-plan"],
  [/keller|garage/i, "mdi:garage"], [/arbeit|büro|office/i, "mdi:briefcase"], [/garten|terrasse|balkon/i, "mdi:tree"],
];
const roomIcon = (area) => area.icon || (ROOM_ICONS.find(([re]) => re.test(area.name)) || [])[1] || "mdi:door";

const DOMAIN_STATES = {
  cover: ["open", "opening", "closing", "closed"],
  climate: ["heat", "cool", "heat_cool", "auto", "off"],
  vacuum: ["docked", "cleaning", "paused", "returning", "idle", "error"],
  alarm_control_panel: ["disarmed", "arming", "pending", "armed_home", "armed_away", "armed_night", "triggered"],
  lock: ["locked", "unlocked", "jammed"],
  media_player: ["playing", "paused", "idle", "on", "off"],
  person: ["home", "not_home"],
  device_tracker: ["home", "not_home"],
  sun: ["above_horizon", "below_horizon"],
};

function statesOf(hass, entity) {
  const st = hass.states[entity];
  if (!st) return [];
  const domain = domainOf(entity);
  const known = list(st.attributes.options).length
    ? st.attributes.options
    : DOMAIN_STATES[domain] || ([...TOGGLE_DOMAINS, "binary_sensor"].includes(domain) ? ["on", "off"] : []);
  return [...new Set([...known, ...(OFFLINE.includes(st.state) ? [] : [st.state]), "unavailable"])];
}
const stateText = (hass, entity, state) => {
  const st = hass.states[entity];
  return (st && hass.formatEntityState && hass.formatEntityState(st, state)) || state;
};
const isNumeric = (st) =>
  !!st && ["sensor", "number", "input_number", "counter"].includes(domainOf(st.entity_id)) &&
  (!!st.attributes.unit_of_measurement || (st.state !== "" && !isNaN(st.state)));

const entityName = (hass, entity) => (hass.states[entity] && hass.states[entity].attributes.friendly_name) || entity;

/** Eine Farbregel in normalen Worten. */
function describeRule(hass, rule, fallback) {
  const has = (v) => v !== undefined && v !== null && v !== "";
  const entity = rule.entity || fallback;
  const text = (v) =>
    list(v)
      .flatMap((x) => String(x).split(","))
      .map((x) => (rule.attribute || rule.area ? x.trim() : stateText(hass, entity, x.trim())))
      .join(" oder ");
  const parts = [];
  if (rule.area) {
    const area = hass.areas && hass.areas[rule.area];
    return `Wenn Licht an ist (${(area && area.name) || rule.area})`;
  }
  if (has(rule.state)) parts.push(rule.attribute === "hvac_action" && rule.state === "heating" ? "gerade heizt" : `„${text(rule.state)}“`);
  if (has(rule.state_not)) parts.push(`nicht „${text(rule.state_not)}“`);
  if (has(rule.above)) parts.push(`über ${rule.above}`);
  if (has(rule.below)) parts.push(`unter ${rule.below}`);
  const who = rule.entity && rule.entity !== fallback ? `${entityName(hass, rule.entity)}: ` : "";
  return `Wenn ${who}${parts.join(" und ") || "…"}`;
}

/* ---------- Visueller Editor: Formulare für „Mehr Optionen“ ---------- */

const LABELS = {
  entity: "Gerät (Entität)", name: "Name", icon: "Symbol", color: "Farbe", text_color: "Schriftfarbe",
  color_rules: "Farbregeln (die erste passende gilt)", secondary: "Statuszeile (leer = Zustand)", badge: "Kleines Feld rechts", value: "Großer Wert rechts",
  sub_buttons: "Sub-Buttons", expand_buttons: "Buttons zum Aufklappen", sub_button_layout: "Platz der Sub-Buttons",
  tap_action: "Antippen", hold_action: "Lange drücken", rooms: "Räume", active_color: "Farbe bei Licht an",
  opacity: "Deckkraft", blur: "Unschärfe dahinter", fixed: "Fest am unteren Rand",
  area: "Nur dieser Raum (leer = ganzes Haus)", count_area: "In welchem Raum zählen? (leer = ganzes Haus)", size: "Größe", sub_button_size: "Größe", min: "Kleinster Wert", max: "Größter Wert", address: "Sensor für die Adresse (leer = automatisch)", templates: "Vorlagen", hours: "Melden nach", minutes: "Erst nach", text: "Text (leer = automatisch)", confirmation: "Vorher nachfragen", show_state: "Zustand anzeigen", title: "Titel (leer = Name)", navigation_path: "Seite", width: "Breite (leer = automatisch)",
};
const field = (label, selector) => ({ label, selector });
const RULE_FIELDS = {
  state: field("Zustand ist (mehrere mit Komma)", { text: {} }),
  state_not: field("Zustand ist nicht", { text: {} }),
  above: field("Wert über", { number: { mode: "box", step: "any" } }),
  below: field("Wert unter", { number: { mode: "box", step: "any" } }),
  color: field("Farbe", { color_rgb: {} }),
  text_color: field("Schriftfarbe (leer = automatisch)", { color_rgb: {} }),
  blink: field("Blinken", { boolean: {} }),
  icon: field("Anderes Icon", { icon: {} }),
  text: field("Anderer Statustext", { text: {} }),
  entity: field("Andere Entität prüfen", { entity: {} }),
  attribute: field("Attribut prüfen", { text: {} }),
};
const objects = (label_field, description_field, fields) => ({
  object: { multiple: true, label_field, description_field, fields },
});
const { text: _unused, ...BUTTON_RULE } = RULE_FIELDS;
const BUTTON_RULE_FIELDS = {
  ...BUTTON_RULE,
  name: field("Anderer Name", { text: {} }),
  tap_action: field("Andere Aktion", { ui_action: {} }),
};
const BUTTON_FIELDS = {
  name: field("Name", { text: {} }),
  icon: field("Icon", { icon: {} }),
  entity: field("Entität", { entity: {} }),
  tap_action: field("Aktion beim Antippen", { ui_action: {} }),
  confirmation: field("Vorher nachfragen", { boolean: {} }),
  show_state: field("Zustand anzeigen", { boolean: {} }),
  color: field("Farbe", { color_rgb: {} }),
  color_rules: field("Farbregeln", objects("state", "name", BUTTON_RULE_FIELDS)),
};
const SOURCE_FIELDS = {
  text: field("Fester Text", { text: {} }),
  entity: field("oder Entität", { entity: {} }),
  attribute: field("Attribut", { text: {} }),
  suffix: field("Text dahinter", { text: {} }),
};
const single = (fields) => ({ object: { fields } });
const NAME_SCHEMA = [{ name: "name", selector: { text: {} } }, { name: "icon", selector: { icon: {} } }];

const CARD_SCHEMA = [
  {
    name: "sub_button_layout",
    selector: {
      select: { mode: "dropdown", options: [{ value: "inline", label: "Rechts in der Karte" }, { value: "row", label: "Eigene Reihe darunter" }] },
    },
  },
  { name: "badge", selector: single({ ...SOURCE_FIELDS, color: field("Farbe", { color_rgb: {} }) }) },
  { name: "value", selector: single(SOURCE_FIELDS) },
  { name: "secondary", selector: single(SOURCE_FIELDS) },
  { name: "tap_action", selector: { ui_action: {} } },
  { name: "hold_action", selector: { ui_action: {} } },
  { name: "expand_buttons", selector: objects("name", "icon", BUTTON_FIELDS) },
  { name: "color_rules", selector: objects("state", "text", RULE_FIELDS) },
];
const BUTTON_SCHEMA = [
  { name: "entity", selector: { entity: {} } },
  { name: "tap_action", selector: { ui_action: {} } },
  { name: "hold_action", selector: { ui_action: {} } },
  { name: "show_state", selector: { boolean: {} } },
  { name: "color_rules", selector: objects("state", "name", BUTTON_RULE_FIELDS) },
];
const BAR_SCHEMA = [
  { name: "blur", selector: { number: { min: 0, max: 20, step: 1, mode: "slider", unit_of_measurement: "px" } } },
  { name: "opacity", selector: { number: { min: 10, max: 100, step: 1, mode: "slider", unit_of_measurement: "%" } } },
  { name: "fixed", selector: { boolean: {} } },
];

/* ---------- Visueller Editor: geführte Oberfläche ---------- */

/** Angaben, die Home Assistant außen an jeder Karte auswertet. Sie bleiben beim Umwandeln außen. */
const OUTER = ["grid_options", "layout_options", "view_layout", "visibility"];
const outerOptions = (c) => Object.fromEntries(OUTER.filter((k) => c[k] !== undefined).map((k) => [k, c[k]]));

/** Kleine Bilder für die Auswahl: Titel, Erklärung, Zeichnung. */
const mini = (icon, text, color, cls = "") => {
  const dot = h("i", "", ico(icon));
  if (color) Object.assign(dot.style, { background: color, color: textOn(color) });
  return h("span", `mini ${cls}`, dot, text ? txt("em", "", text) : null);
};
const KINDS = {
  button: ["Button", "Ein Gerät mit Sub-Buttons", () => [mini("mdi:robot-vacuum", "Staubsauger", "#2e7d32", "wide")]],
  stack: ["Querstapel", "Mehrere Buttons nebeneinander", () => [mini("mdi:lightbulb", "Küche", YELLOW), mini("mdi:lightbulb-off", "Bad"), mini("mdi:lightbulb", "Flur", YELLOW)]],
  bar: ["Raumleiste", "Fester Balken unten mit Pop-ups", () => [mini("mdi:fridge", "", "", "flat"), mini("mdi:sofa", "", "", "flat"), mini("mdi:bed", "", "", "flat"), mini("mdi:toilet", "", "", "flat")]],
  lights: ["Lichterliste", "Alle Lichter, eingeschaltete oben", () => [h("span", "lines", ...[["Küche", YELLOW], ["Flur", "#e65100"], ["Bad", "#9aa4ab"]].map(([name, color]) => {
    const line = txt("em", "", name);
    line.style.setProperty("--c", color);
    return line;
  }))]],
  gauge: ["Rundanzeige", "Füllstand, Akku, Tinte", () => {
    const box = h("span", "mini");
    box.innerHTML = `<svg viewBox="0 0 110 60" width="58"><path pathLength="100" d="M8 56 A47 47 0 0 1 102 56"/><path pathLength="100" stroke-dasharray="70 200" d="M8 56 A47 47 0 0 1 102 56"/></svg><em>70 %</em>`;
    return [box];
  }],
  separator: ["Trennzeile", "Überschrift, auch mit Buttons", () => [h("span", "sep", ico("mdi:floor-lamp"), txt("em", "", "Lampen"), h("u"), mini("mdi:lightbulb"))]],
  heating: ["Heizung", "Temperatur, Zeitplan, Betriebsart", () => [mini("mdi:radiator", "", ORANGE), h("span", "deg", ico("mdi:minus"), txt("em", "", "21,0°"), ico("mdi:plus"))]],
  windows: ["Fenster und Türen", "Offene oben, einzeln anklickbar", () => [mini("mdi:window-open-variant", "Bad", BLUE), mini("mdi:door-open", "Balkon", BLUE), mini("mdi:window-closed-variant", "Küche")]],
  person: ["Person, Tier, Auto", "Wo ist wer? Mit Landkarte", () => [mini("mdi:face-man", "Zuhause", GREEN), mini("mdi:paw", "Unterwegs", BLUE)]],
  notices: ["Meldeleiste", "Nur da, wenn etwas los ist", () => [mini("mdi:washing-machine", "42 Min.", BLUE), mini("mdi:mailbox-up", "Post", YELLOW), mini("mdi:battery-alert", "Leer", RED)]],
  calendar: ["Kalender", "Termine sehen und eintragen", () => [mini("mdi:calendar-alert", "Heute", ORANGE), mini("mdi:stethoscope", "Arzt", BLUE)]],
  slider: ["Regler", "Lampe, Rollo, Lautstärke", () => [mini("mdi:lightbulb", "", YELLOW), h("span", "knob")]],
};

const PALETTE = [BLUE, "#2e7d32", YELLOW, "#e65100", RED, "#455a64", "#00796b", "#6a1b9a", "#ffffff"];
const COLOR_NAMES = {
  [BLUE]: "Blau", "#2e7d32": "Grün", [YELLOW]: "Gelb", "#e65100": "Orange", [RED]: "Rot",
  "#455a64": "Grau", "#00796b": "Türkis", "#6a1b9a": "Lila", "#ffffff": "Weiß",
};
const colorName = (c) => COLOR_NAMES[String(cssColor(c)).toLowerCase()] || "eigene Farbe";

const EDITOR_STYLE = `
  :host { display: block; font-family: var(--ha-font-family-body, Roboto, sans-serif); color: var(--primary-text-color); }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  button { font: inherit; color: inherit; border: 0; background: none; cursor: pointer; text-align: left; }
  button:focus-visible, input:focus-visible, .cell:focus-visible { outline: 3px solid var(--primary-color); outline-offset: 2px; }
  .head { display: flex; align-items: center; gap: 6px; min-height: 48px; margin-bottom: 8px; }
  .head h2 { margin: 0; font-size: 20px; font-weight: 700; flex: 1; min-width: 0; }
  .icon { width: 44px; height: 44px; display: grid; place-items: center; border-radius: 12px; padding: 0; flex: none; }
  .hint { margin: 10px 2px; font-size: 14px; color: var(--secondary-text-color); }
  .note { margin: 10px 0; padding: 12px 14px; border-radius: 12px; font-size: 14px; background: var(--secondary-background-color); }
  h3 { margin: 20px 2px 8px; font-size: 15px; font-weight: 500; }
  .row { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 60px; padding: 8px 10px; border-radius: 14px; margin-bottom: 2px; }
  .row:hover { background: var(--secondary-background-color); }
  .row .sym { width: 42px; height: 42px; border-radius: 12px; display: grid; place-items: center; flex: none; background: var(--secondary-background-color); }
  .row .txt { flex: 1; min-width: 0; }
  .row b, .row span { display: block; overflow: hidden; text-overflow: ellipsis; }
  .eye .sym { border-radius: 50%; } .eye .sym.on { background: #ffd54f; color: #15181c; } .eye .txt span[hidden] { display: none; } .eye b { white-space: normal; overflow-wrap: anywhere; }
  .eye .look { width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; flex: none; color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 14%, transparent); }
  .eye.gone .look { color: var(--error-color); background: color-mix(in srgb, var(--error-color) 14%, transparent); } .eye.gone .sym { opacity: .45; } .eye.gone .txt { opacity: .7; }
  .row b { font-weight: 500; } .row .txt span { font-size: 14px; color: var(--secondary-text-color); }
  .row.on { background: color-mix(in srgb, var(--primary-color) 14%, transparent); }
  .row.on .end { color: var(--primary-color); }
  .row.del, .row.del .sym { color: var(--error-color); }
  .search { width: 100%; font: inherit; color: inherit; padding: 13px 14px; border-radius: 12px; margin-bottom: 8px;
    border: 1px solid var(--divider-color); background: var(--secondary-background-color); }
  .dots { display: flex; flex-wrap: wrap; gap: 8px; }
  .dot { width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; padding: 0; position: relative; cursor: pointer;
    box-shadow: inset 0 0 0 1px rgba(127, 127, 127, .5); }
  .dot.on { box-shadow: 0 0 0 2px var(--card-background-color, #fff), 0 0 0 5px var(--primary-text-color); }
  .dot.wide { width: auto; padding: 0 12px; font-size: 14px; }
  .dot input { position: absolute; inset: 0; opacity: 0; width: 100%; height: 100%; cursor: pointer; }
  .rule { margin-top: 18px; } .rule > header { display: flex; align-items: center; min-height: 40px; font-weight: 500; }
  .rule > header span { flex: 1; } .rule label { display: flex; align-items: center; gap: 10px; min-height: 44px; font-size: 14px; }
  .rule label input, .check input { width: 20px; height: 20px; accent-color: var(--primary-color); }
  .check { display: flex; align-items: center; gap: 12px; min-height: 52px; padding: 0 10px; cursor: pointer; }
  .chips { display: flex; flex-wrap: wrap; gap: 8px; }
  .chip { padding: 0 14px; min-height: 42px; border-radius: 21px; border: 1px solid var(--divider-color); }
  .num { display: flex; gap: 8px; flex-wrap: wrap; } .num input { width: 110px; margin: 0; }
  .seg { display: flex; gap: 4px; padding: 4px; border-radius: 13px; background: var(--secondary-background-color); }
  .seg button { flex: 1; min-height: 42px; border-radius: 10px; text-align: center; padding: 0 6px; }
  .seg .on { background: var(--primary-color); color: var(--text-primary-color, #fff); font-weight: 500; }
  .main { width: 100%; min-height: 48px; border-radius: 14px; text-align: center; font-weight: 500; margin-top: 16px;
    background: var(--primary-color); color: var(--text-primary-color, #fff); }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .pair button { min-height: 46px; border-radius: 12px; text-align: center; background: var(--secondary-background-color); }
  button:disabled { opacity: .4; cursor: default; }
  details { margin-top: 12px; } summary { padding: 14px 10px; cursor: pointer; font-weight: 500; color: var(--secondary-text-color); }
  .design { border-radius: 18px; overflow: hidden; border: 1px solid var(--divider-color); background: var(--primary-background-color); }
  .design > button { display: flex; align-items: center; gap: 12px; width: 100%; padding: 12px 16px; font-size: 18px; font-weight: 700; }
  .design > button span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .design em { font-style: normal; font-size: 13px; font-weight: 500; display: flex; align-items: center; gap: 3px; padding: 5px 8px; border-radius: 10px; white-space: nowrap;
    background: color-mix(in srgb, currentColor 14%, transparent); --mdc-icon-size: 17px; }
  .design.glass { border-radius: 26px; background: linear-gradient(150deg, color-mix(in srgb, var(--primary-color) 28%, var(--card-background-color, #fff)), var(--card-background-color, #fff) 75%); }
  .design.glass > button { border-bottom: 1px solid var(--divider-color); }
  .grid { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 10px; padding: 12px; }
  .cell { min-width: 0; border-radius: 16px; cursor: pointer; touch-action: pan-y; user-select: none; -webkit-user-select: none; }
  .cell > * { pointer-events: none; }
  .cell.sel { box-shadow: 0 0 0 3px var(--primary-color); }
  .plus { grid-column: 1 / -1; min-height: 56px; border-radius: 14px; border: 2px dashed var(--primary-color); color: var(--primary-color);
    display: flex; align-items: center; justify-content: center; gap: 8px; font-weight: 500; }
  .drag { opacity: .5; }
  .kinds { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-bottom: 10px; }
  .kind { border: 1px solid var(--divider-color); border-radius: 18px; padding: 10px; min-width: 0; }
  .kind:hover { border-color: var(--primary-color); }
  .kind > b, .kind > span:last-child { display: block; padding: 0 2px; } .kind > b { font-weight: 500; font-size: 16px; margin-top: 8px; }
  .kind > span:last-child { font-size: 13px; line-height: 1.3; color: var(--secondary-text-color); }
  .pic { display: flex; align-items: center; justify-content: center; gap: 6px; height: 84px; padding: 8px; border-radius: 12px; overflow: hidden;
    background: color-mix(in srgb, var(--primary-color) 14%, var(--card-background-color, #fff)); }
  .pic em { font-style: normal; font-size: 11px; white-space: nowrap; }
  .mini { display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 6px; border-radius: 12px; background: var(--card-background-color, #fff); border: 1px solid var(--divider-color); }
  .mini i { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 50%; background: var(--secondary-background-color); --mdc-icon-size: 17px; }
  .mini.wide { flex-direction: row; gap: 8px; padding: 8px 12px; } .mini.wide em { font-size: 13px; } .mini.flat { padding: 3px; } .mini.flat i { background: none; }
  .mini path { fill: none; stroke-width: 12; stroke: var(--divider-color); } .mini path + path { stroke: ${BLUE}; }
  .lines { display: grid; gap: 4px; width: 100%; max-width: 170px; }
  .lines em { display: flex; align-items: center; height: 20px; padding: 0 8px; border-radius: 10px; background: var(--card-background-color, #fff); border: 1px solid var(--divider-color); }
  .lines em::after { content: ""; margin-left: auto; width: 45%; height: 9px; border-radius: 5px; background: var(--c); }
  .sep { display: flex; align-items: center; gap: 6px; width: 100%; --mdc-icon-size: 18px; } .sep em { font-size: 13px; font-weight: 500; }
  .sep u { flex: 1; height: 3px; border-radius: 2px; background: var(--secondary-text-color); opacity: .4; }
  .deg { display: flex; align-items: center; gap: 6px; padding: 8px 10px; border-radius: 18px; background: var(--card-background-color, #fff); border: 1px solid var(--divider-color); --mdc-icon-size: 16px; } .deg em { font-size: 14px; font-weight: 500; }
  .member { display: flex; align-items: center; } .member > .row { flex: 1; min-width: 0; } .member .check { flex: 1; min-width: 0; overflow-wrap: anywhere; } .member input { flex: none; } .who b { display: block; font-weight: 500; } .who small { display: block; font-size: 13px; color: var(--secondary-text-color, #555); }
  .knob { width: 74px; height: 28px; border-radius: 14px; background: linear-gradient(90deg, ${YELLOW} 65%, color-mix(in srgb, ${YELLOW} 35%, transparent) 65%); }
  .order { display: flex; align-items: center; gap: 4px; min-height: 60px; padding: 6px 4px 6px 10px; margin-bottom: 6px; border-radius: 14px; background: var(--secondary-background-color); user-select: none; -webkit-user-select: none; }
  .order span { flex: 1; min-width: 0; margin-left: 10px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; }
  .order .grip { width: 44px; height: 48px; display: grid; place-items: center; cursor: grab; touch-action: none; }
  .colname { margin: 12px 14px 0; font-size: 14px; font-weight: 700; color: var(--secondary-text-color); } .colname + .grid { padding-top: 6px; }
  .columns { display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); gap: 8px; margin-bottom: 8px; }
  .column { min-width: 0; min-height: 110px; padding: 8px; border-radius: 14px; background: var(--secondary-background-color); display: flex; flex-direction: column; gap: 6px; } .column > b { font-size: 14px; padding: 2px 4px; }
  .part { display: flex; align-items: center; gap: 7px; min-height: 46px; padding: 6px 8px; border-radius: 11px; background: var(--card-background-color, #fff); font-size: 14px; cursor: grab; user-select: none; -webkit-user-select: none; --mdc-icon-size: 20px; }
  .part span { min-width: 0; overflow-wrap: anywhere; line-height: 1.2; } .part ha-icon { flex: none; } .mark { height: 4px; border-radius: 2px; background: var(--primary-color); }
  .grid.stack { padding: 12px; }
  .grid.stack .cell { display: grid; }
`;

/** Der Stapel-Editor lädt Kartenauswahl und Karten-Editor von Home Assistant nach. */
async function loadCardEditors() {
  const helpers = await window.loadCardHelpers();
  helpers.createCardElement({ type: "vertical-stack", cards: [] });
  await customElements.whenDefined("hui-vertical-stack-card");
  await customElements.get("hui-vertical-stack-card").getConfigElement();
  return helpers;
}

/** Wert an einem Pfad lesen oder (als Kopie) setzen. undefined löscht. */
const getAt = (obj, path) => path.reduce((o, k) => (o === undefined || o === null ? undefined : o[k]), obj);
function setAt(obj, path, value) {
  if (!path.length) return value;
  const [key, ...rest] = path;
  const copy = Array.isArray(obj) ? [...obj] : typeof key === "number" ? [] : { ...(obj || {}) };
  const next = rest.length ? setAt(copy[key], rest, value) : value;
  if (next !== undefined) copy[key] = next;
  else if (Array.isArray(copy)) copy.splice(key, 1);
  else delete copy[key];
  return copy;
}

const ico = (icon) => {
  const el = document.createElement("ha-icon");
  el.icon = icon;
  return el;
};
const txt = (tag, cls, text) => {
  const el = h(tag, cls);
  el.textContent = text;
  return el;
};

/** Gedrückt halten und schieben, an einem Griff (.grip) sofort. done bekommt die neue Reihenfolge als Indizes. */
function sortable(items, done) {
  items.forEach((item, index) => {
    item._index = index;
    let timer;
    let active = false;
    let start;
    const end = () => {
      clearTimeout(timer);
      if (!active) return;
      active = false;
      item.classList.remove("drag");
      const order = [...item.parentNode.children].filter((x) => items.includes(x)).map((x) => x._index);
      // Der Klick nach dem Loslassen soll nichts öffnen.
      const stop = (e) => {
        e.stopPropagation();
        e.preventDefault();
      };
      window.addEventListener("click", stop, { capture: true, once: true });
      setTimeout(() => {
        window.removeEventListener("click", stop, { capture: true });
        if (order.some((x, i) => x !== i)) done(order);
      }, 50);
    };
    item.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      start = [e.clientX, e.clientY];
      const go = () => {
        active = true;
        item.classList.add("drag");
        item.setPointerCapture(e.pointerId);
      };
      if (e.target.closest(".grip")) go();
      else timer = setTimeout(go, 300);
    });
    item.addEventListener("pointermove", (e) => {
      if (!active) {
        if (start && Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 10) clearTimeout(timer);
        return;
      }
      const over = items.find((x) => {
        const r = x.getBoundingClientRect();
        return x !== item && e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom;
      });
      if (!over) return;
      // Die anderen rücken um das gezogene Teil herum. Würde es selbst umgehängt, verlöre es den Finger.
      const all = [...item.parentNode.children];
      const from = all.indexOf(item);
      const to = all.indexOf(over);
      if (to > from) item.before(...all.slice(from + 1, to + 1));
      else item.after(...all.slice(to, from));
    });
    item.addEventListener("touchmove", (e) => active && e.preventDefault(), { passive: false });
    item.addEventListener("pointerup", end);
    item.addEventListener("pointercancel", end);
    item.addEventListener("contextmenu", (e) => e.preventDefault());
  });
}

class TafelEditor extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._stack = [];
    this._live = [];
    this._refresh = [];
    this._colors = new Map();
    this._root = h("div");
    // Ereignisse der eingebetteten Editoren dürfen den Kartendialog nicht erreichen.
    ["config-changed", "GUImode-changed", "value-changed"].forEach((t) =>
      this._root.addEventListener(t, (e) => e.stopPropagation())
    );
    const style = document.createElement("style");
    style.textContent = EDITOR_STYLE;
    this.shadowRoot.append(style, this._root);
  }

  disconnectedCallback() {
    if (this._heatOff) this._heatOff();
    this._heatOff = undefined;
  }

  setConfig(config) {
    // Home Assistant schickt jede eigene Änderung zurück, dann bleibt die Seite stehen.
    const same = this._config && JSON.stringify(config) === JSON.stringify(this._config);
    this._config = config;
    if (same) return;
    this._stack = [];
    this._render();
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) this._render();
    else this._live.forEach((fn) => fn(hass));
  }

  set lovelace(lovelace) {
    this._lovelace = lovelace;
  }

  get lovelace() {
    return this._lovelace;
  }

  /* --- Daten und Seitenwechsel --- */

  _get(path) {
    return getAt(this._config, path);
  }

  /** draw = false, wenn die Eingabe selbst auf der Seite steht und nicht neu aufgebaut werden darf. */
  _set(path, value, draw = true) {
    this._config = setAt(this._config, path, value);
    fire(this, "config-changed", { config: this._config });
    if (draw) this._render();
    else this._refresh.forEach((fn) => fn());
  }

  _go(name, params = {}) {
    this._stack.push({ name, ...params });
    this._render(true);
  }

  _replace(name, params = {}) {
    this._stack.pop();
    this._go(name, params);
  }

  _back(steps = 1) {
    this._stack.splice(-steps, steps);
    this._render(true);
  }

  _render(top) {
    if (!this._config || !this._hass) return;
    this._live = [];
    this._refresh = [];
    const page = this._stack[this._stack.length - 1] || this._home();
    const { title, content, back: leave } = this[`_page_${page.name}`](page);
    const head = h("div", "head");
    if (this._stack.length || leave) {
      const back = h("button", "icon", ico("mdi:arrow-left"));
      back.setAttribute("aria-label", "Zurück");
      back.addEventListener("click", () => (this._stack.length ? this._back() : leave()));
      head.append(back);
    }
    head.append(txt("h2", "", title));
    this._root.replaceChildren(head, ...content.flat().filter(Boolean));
    if (top) this.scrollIntoView({ block: "start" });
  }

  /* --- Bausteine --- */

  _row(icon, title, sub, onClick, opts = {}) {
    const sym = h("span", "sym", ico(icon));
    const text = h("span", "txt", txt("b", "", title), sub ? txt("span", "", sub) : null);
    const end = opts.end === "" ? null : h("span", "end", ico(opts.end || "mdi:chevron-right"));
    const el = h("button", `row ${opts.cls || ""}`, sym, text, end);
    el.addEventListener("click", onClick);
    return el;
  }

  _form(schema, data, onChange) {
    const el = document.createElement("ha-form");
    el.hass = this._hass;
    this._live.push((hass) => (el.hass = hass));
    el.schema = schema;
    el.computeLabel = (s) => LABELS[s.name] || s.name;
    el.data = this._toForm(data);
    el.addEventListener("value-changed", (ev) => {
      el.data = ev.detail.value;
      onChange(this._fromForm(ev.detail.value));
    });
    return el;
  }

  _more(schema, path, defaults = {}) {
    const el = h("details", "", txt("summary", "", "Mehr Optionen"));
    el.open = !!this._moreOpen;
    const fill = () => {
      if (el.childElementCount > 1) return;
      el.append(this._form(schema, { ...defaults, ...this._get(path) }, (v) => this._set(path, v, false)));
    };
    if (el.open) fill();
    el.addEventListener("toggle", () => {
      this._moreOpen = el.open;
      if (el.open) fill();
    });
    return el;
  }

  _segment(options, current, onPick) {
    return h(
      "div",
      "seg",
      ...options.map(([value, label]) => {
        const b = txt("button", value === current ? "on" : "", label);
        b.setAttribute("aria-pressed", String(value === current));
        b.addEventListener("click", () => onPick(value));
        return b;
      })
    );
  }

  /** Farbfelder, dazu eine freie Farbe. none = Beschriftung für „keine eigene Farbe“. */
  _dots(current, onPick, none) {
    const now = current === undefined || current === "" ? undefined : String(cssColor(current)).toLowerCase();
    const box = h("div", "dots");
    if (none) {
      const b = txt("button", `dot wide ${now ? "" : "on"}`, none);
      b.addEventListener("click", () => onPick(undefined));
      box.append(b);
    }
    PALETTE.forEach((c) => {
      const b = h("button", `dot ${now === c ? "on" : ""}`, now === c ? ico("mdi:check") : null);
      b.style.background = c;
      b.style.color = textOn(c, this);
      b.setAttribute("aria-label", COLOR_NAMES[c]);
      b.setAttribute("aria-pressed", String(now === c));
      b.addEventListener("click", () => onPick(c));
      box.append(b);
    });
    const own = !!now && !PALETTE.includes(now);
    const input = h("input");
    input.type = "color";
    input.setAttribute("aria-label", "Eigene Farbe");
    const rgb = now && parseColor(current, this);
    if (rgb) input.value = toHex(rgb);
    input.addEventListener("change", () => onPick(input.value));
    const free = h("label", `dot ${own ? "on" : ""}`, ico("mdi:eyedropper"), input);
    if (own) {
      free.style.background = cssColor(current);
      free.style.color = textOn(current, this);
    }
    box.append(free);
    return box;
  }

  /** Klein, Mittel, Groß oder stufenlos. */
  _sizePick(label, path, key) {
    const now = this._get([...path, key]);
    const own = typeof now === "number";
    return [
      txt("h3", "", label),
      this._segment([["small", "Klein"], [undefined, "Mittel"], ["large", "Groß"], ["own", "Eigene"]], own ? "own" : now, (v) => this._set([...path, key], v === "own" ? 100 : v)),
      own &&
        this._form([{ name: key, selector: { number: { min: 50, max: 200, step: 5, mode: "slider", unit_of_measurement: "%" } } }], { [key]: now }, (v) =>
          this._set([...path, key], v[key], false)
        ),
    ].filter(Boolean);
  }

  _delete(label, onClick) {
    return this._row("mdi:delete-outline", label, "", onClick, { cls: "del", end: "" });
  }

  /** order = Positionen, zwischen denen getauscht wird, z. B. nur die einer Spalte. */
  _move(path, index, count, order = Array.from({ length: count }, (_, i) => i)) {
    const at = order.indexOf(index);
    const swap = (by) => {
      const items = [...this._get(path)];
      const to = order[at + by];
      [items[index], items[to]] = [items[to], items[index]];
      const page = this._stack[this._stack.length - 1];
      page.path = [...path, to];
      this._set(path, items);
    };
    const a = txt("button", "", "Weiter nach vorne");
    const b = txt("button", "", "Weiter nach hinten");
    a.disabled = at <= 0;
    b.disabled = at >= order.length - 1;
    a.addEventListener("click", () => swap(-1));
    b.addEventListener("click", () => swap(1));
    return [txt("h3", "", "Platz"), h("div", "pair", a, b)];
  }

  _reorder(path) {
    return (order) => {
      const items = this._get(path);
      this._set(path, order.map((i) => items[i]));
    };
  }

  /** Echte Karte als Vorschau, deren Teile sich antippen lassen. */
  _cardPreview(path, opts = {}) {
    const el = document.createElement("tafel-card");
    el.preview = true;
    el.editing = {
      selected: opts.selected,
      onEdit: opts.onEdit || (() => {}),
      onSort: opts.onEdit ? (key, order) => this._reorder([...path, key])(order) : undefined,
      plus: !!opts.plus,
    };
    // Auch die Kopfzeile eines Pop-ups lässt sich so zeigen.
    const apply = () => {
      const c = this._get(path);
      if (path[path.length - 1] !== "popup") return el.setConfig(c);
      const owner = this._get(path.slice(0, -1));
      return el.setConfig({ style: c.style, color: c.color, name: c.title || owner.name || "Pop-up", icon: c.icon || owner.icon, sub_buttons: c.sub_buttons });
    };
    apply();
    const push = (hass) => (el.hass = opts.state ? opts.state(hass) : hass);
    push(this._hass);
    this._live.push(push);
    this._refresh.push(apply);
    return el;
  }

  /* --- Seiten: Gerät wählen --- */

  _page_device({ title, hint, filter, pick, none }) {
    const hass = this._hass;
    const order = [
      "light", "switch", "cover", "climate", "vacuum", "alarm_control_panel", "lock", "media_player", "fan", "input_boolean",
      "button", "input_button", "script", "scene", "select", "input_select", "sensor", "binary_sensor", "camera",
    ];
    const rank = (e) => (order.indexOf(domainOf(e)) + 100) % 100 || (domainOf(e) === "light" ? 0 : 99);
    const items = Object.values(hass.states)
      .filter((st) => !filter || filter(st.entity_id, st))
      .map((st) => {
        const reg = (hass.entities && hass.entities[st.entity_id]) || {};
        const dev = (reg.device_id && hass.devices && hass.devices[reg.device_id]) || {};
        const area = hass.areas && hass.areas[reg.area_id || dev.area_id];
        const name = st.attributes.friendly_name || st.entity_id;
        return {
          id: st.entity_id,
          name,
          area: area ? area.name : "",
          minor: !!(reg.hidden || reg.entity_category),
          find: `${name} ${area ? area.name : ""} ${st.entity_id}`.toLowerCase(),
        };
      })
      .sort((a, b) => a.minor - b.minor || rank(a.id) - rank(b.id) || a.name.localeCompare(b.name));
    const box = h("div");
    const search = h("input", "search");
    search.type = "search";
    search.placeholder = "Suchen, z. B. Küche Licht";
    search.setAttribute("aria-label", "Gerät suchen");
    const draw = () => {
      const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
      const hits = items.filter((i) => (words.length ? words.every((w) => i.find.includes(w)) : !i.minor));
      const rows = hits.slice(0, 40).map((i) => {
        const icon = document.createElement("ha-state-icon");
        const row = this._row("mdi:circle-outline", i.name, i.area || i.id, () => pick(i.id));
        // Zeigt dasselbe Symbol wie Home Assistant, falls das Element geladen ist.
        if (customElements.get("ha-state-icon")) {
          icon.hass = hass;
          icon.stateObj = hass.states[i.id];
          row.querySelector(".sym").replaceChildren(icon);
        }
        return row;
      });
      if (!hits.length) rows.push(txt("p", "hint", "Nichts gefunden."));
      if (hits.length > 40) rows.push(txt("p", "hint", `${hits.length - 40} weitere. Tippe oben einen Namen ein.`));
      box.replaceChildren(...rows);
    };
    search.addEventListener("input", draw);
    draw();
    return {
      title: title || "Was möchtest du steuern?",
      content: [
        hint && txt("p", "hint", hint),
        search,
        none && this._row("mdi:gesture-tap", "Ohne Gerät", "Leerer Button zum Selbstbauen", none),
        box,
      ],
    };
  }

  /* --- Seite: Was soll es werden? --- */

  /** Auswahl mit kleinen Bildern. names = Schlüssel aus KINDS, pick bekommt den Schlüssel. */
  _kinds(names, pick) {
    return h(
      "div",
      "kinds",
      ...names.map((key) => {
        const [title, sub, art] = KINDS[key];
        const pic = h("span", "pic");
        pic.setAttribute("aria-hidden", "true");
        pic.append(...art());
        const el = h("button", "kind", pic, txt("b", "", title), txt("span", "", sub));
        el.addEventListener("click", () => pick(key));
        return el;
      })
    );
  }

  /** Andere Kartenart. Home Assistant tauscht danach selbst den Editor aus. */
  _retype(config) {
    this._stack = [];
    this._config = config;
    fire(this, "config-changed", { config });
  }

  /** Zurück zur Auswahl, solange in der Karte noch nichts steht. */
  _toKinds() {
    return () => this._retype({ ...outerOptions(this._config), type: "custom:tafel-card", ...FRESH_CARD });
  }

  _page_kind() {
    const outer = outerOptions(this._config);
    const device = (page) => {
      const leave = (fn) => fn && ((id) => ((this._stack = []), fn(id)));
      this._go("device", { ...page, pick: leave(page.pick), none: leave(page.none) });
    };
    return {
      title: "Was möchtest du anlegen?",
      content: [
        this._kinds(["button", "stack", "bar", "notices", "calendar", "person", "lights", "heating", "windows", "gauge", "separator"], (key) => {
          if (key === "button") return device(this._pickDevice([]));
          if (key === "gauge")
            return device({
              title: "Welcher Wert?",
              filter: (id, st) => isNumeric(st),
              pick: (entity) => this._set([], { ...outer, type: "custom:tafel-card", entity, name: entityName(this._hass, entity), layout: "gauge", color: BLUE }),
            });
          if (key === "separator") return this._set([], { ...outer, type: "custom:tafel-card", layout: "separator", icon: "mdi:shape", name: "Überschrift" });
          if (key === "stack") return this._retype({ ...outer, type: STACK, ...TafelQuerstapel.getStubConfig() });
          if (key === "bar") return this._retype({ type: "custom:tafel-raumleiste", ...TafelRaumleiste.getStubConfig() });
          if (key === "notices") return this._retype({ ...outer, type: NOTICES, ...TafelMeldungen.getStubConfig() });
          if (key === "calendar") return this._retype({ ...outer, type: CALENDAR });
          return this._retype({ ...outer, type: key === "person" ? PERSON : COUNTS[key].type });
        }),
      ],
    };
  }

  _check(label, on, change) {
    const box = h("input");
    box.type = "checkbox";
    box.checked = on;
    box.addEventListener("change", () => change(box.checked));
    const el = h("label", "check", box);
    el.append(label);
    return el;
  }

  /** Echte Karte als Vorschau, in Pop-ups mit den Teilen daneben. */
  _listPreview(path) {
    if (path[path.length - 3] === "popup") return this._designer(path.slice(0, -3), path[path.length - 1]);
    return null;
  }

  _untouched(path) {
    return !path.length && Object.keys(this._get(path)).every((k) => k === "type" || OUTER.includes(k)) ? this._toKinds() : undefined;
  }

  _listStyle(path) {
    const c = this._get(path);
    return [
      txt("h3", "", "Aussehen"),
      this._segment([[undefined, "Glas"], ["solid", "Farbig"]], c.style === "solid" ? "solid" : undefined, (v) => this._set([...path, "style"], v)),
    ];
  }

  /** Zeile, die zur Auswahl der einzelnen Geräte führt. */
  _membersRow(path, kind, icon, title) {
    const c = this._get(path);
    const all = membersOf(this._hass, kind, { area: c.area, include: c.include });
    const out = all.filter((id) => list(c.exclude).includes(id)).length;
    return this._row(icon, title, out ? `${all.length - out} von ${all.length}, ${out} ausgeblendet` : `Alle ${all.length}`, () => this._go("members", { path, kind, title }));
  }

  /** Zeile mit Auge: Ein Tipp blendet das Gerät aus oder wieder ein. */
  _eyeRow(id, label, shown, change) {
    const on = isActive("lights", this._hass.states[id]);
    const sub = txt("span", "", "Ausgeblendet");
    const eye = ico("mdi:eye");
    const el = h("button", "row eye", h("span", `sym ${on ? "on" : ""}`, ico(on ? "mdi:lightbulb" : "mdi:lightbulb-off-outline")), h("span", "txt", txt("b", "", label), sub), h("span", "look", eye));
    const draw = () => {
      el.classList.toggle("gone", !shown);
      el.setAttribute("aria-pressed", String(shown));
      sub.hidden = shown;
      eye.setAttribute("icon", shown ? "mdi:eye" : "mdi:eye-off");
      eye.icon = shown ? "mdi:eye" : "mdi:eye-off";
    };
    draw();
    el.addEventListener("click", () => {
      shown = !shown;
      draw();
      change(shown);
    });
    return el;
  }

  _page_members({ path, kind, title }) {
    const c = this._get(path);
    const hass = this._hass;
    const out = list(c.exclude);
    const save = (next) => this._set([...path, "exclude"], next.length ? next : undefined, false);
    const ids = membersOf(hass, kind, { area: c.area, include: c.include }).sort((a, b) => entityName(hass, a).localeCompare(entityName(hass, b)));
    return {
      title,
      content: [
        txt("p", "hint", kind === "lights" ? "Tippe auf ein Licht, um es auszublenden. Es steht dann nicht in der Liste und zählt nicht mit. Neue Lichter sind von selbst dabei." : "Häkchen weg: steht nicht in der Liste und zählt nicht mit. Neue Geräte sind von selbst dabei."),
        ...ids.map((id) => {
          const area = (hass.areas || {})[areaOf(hass, id)];
          const name = entityName(hass, id);
          const label = area && !name.toLowerCase().includes(area.name.toLowerCase()) ? `${name} (${area.name})` : name;
          const own = ((c.items || {})[id] || {}).name;
          const shown = own ? `${own} (${name})` : label;
          const change = (on) => {
            const now = list(this._get([...path, "exclude"]));
            save(on ? now.filter((x) => x !== id) : [...now, id]);
          };
          if (kind === "lights") return h("div", "member", this._eyeRow(id, shown, !out.includes(id), change), this._renameButton(path, id, name));
          const box = this._check(shown, !out.includes(id), change);
          if (kind !== "windows") return box;
          const more = h("button", "icon", ico("mdi:tune"));
          more.setAttribute("aria-label", `${name} einstellen`);
          more.addEventListener("click", () => this._go("item", { path: [...path, "items", id] }));
          return h("div", "member", box, more);
        }),
        !ids.length && txt("p", "note", kind === "windows" ? "Keine Fenster- oder Türsensoren gefunden." : "Nichts gefunden."),
        kind === "windows" &&
          this._row("mdi:plus", "Anderen Sensor hinzufügen", "Falls ein Fenster oder eine Tür fehlt", () =>
            this._go("device", {
              title: "Welcher Sensor?",
              filter: (id) => domainOf(id) === "binary_sensor" && !ids.includes(id),
              pick: (id) => {
                this._stack.pop();
                this._set([...path, "include"], [...list(c.include), id]);
              },
            }), { end: "" }),
      ],
    };
  }

  /** Stift neben einem Gerät der Liste: eigener Name und eigenes Symbol. */
  _renameButton(path, id, name) {
    const b = h("button", "icon", ico("mdi:pencil"));
    b.setAttribute("aria-label", `${name} umbenennen`);
    b.addEventListener("click", () => this._go("name", { path: [...path, "items", id] }));
    return b;
  }

  _page_lights({ path }) {
    const c = this._get(path);
    return {
      title: "Lichterliste",
      back: this._untouched(path),
      content: [
        this._membersRow(path, "lights", "mdi:lightbulb-group", "Welche Lichter?"),
        this._listPreview(path),
        txt("p", "hint", "Zeigt alle Lichter mit Regler, die eingeschalteten oben."),
        ...this._sizePick("Größe der Buttons", path, "size"),
        txt("h3", "", "Nebeneinander"),
        this._segment([[undefined, "1"], [2, "2"]], Number(c.columns) === 2 ? 2 : undefined, (v) => this._set([...path, "columns"], v)),
        ...this._listStyle(path),
        txt("h3", "", "Anzeigen"),
        this._check("Letzte Aktivität", showsSince(c), (on) => this._set([...path, "last_changed"], on)),
        this._check("Ausgeschaltete Lichter", c.show_off !== false, (on) => this._set([...path, "show_off"], on ? undefined : false)),
        this._form([{ name: "area", selector: { area: {} } }], c, (v) => this._set(path, v, false)),
        path.length > 0 && this._widthAndPlace(path),
      ],
    };
  }

  _page_windows({ path }) {
    const c = this._get(path);
    return {
      title: "Fenster und Türen",
      back: this._untouched(path),
      content: [
        this._listPreview(path),
        txt("p", "hint", "Zeigt alle Fenster und Türen mit Sensor, die offenen oben. Antippen zeigt, wann es auf und zu war."),
        this._membersRow(path, "windows", "mdi:window-open-variant", "Welche Fenster und Türen?"),
        txt("p", "hint", "Dort kannst du auch für jedes einzeln Name, Pop-up und Aktion festlegen."),
        ...this._sizePick("Größe der Buttons", path, "size"),
        txt("h3", "", "Nebeneinander"),
        this._segment([[undefined, "1"], [2, "2"]], Number(c.columns) === 2 ? 2 : undefined, (v) => this._set([...path, "columns"], v)),
        ...this._listStyle(path),
        this._check("Geschlossene zeigen", c.show_off !== false, (on) => this._set([...path, "show_off"], on ? undefined : false)),
        this._form([{ name: "area", selector: { area: {} } }], c, (v) => this._set(path, v, false)),
        path.length > 0 && this._widthAndPlace(path),
      ],
    };
  }

  /** Ein einzelnes Fenster. Gespeichert wird nur, was vom Üblichen abweicht. */
  _page_item({ path }) {
    const id = path[path.length - 1];
    const c = this._get(path) || {};
    const st = this._hass.states[id];
    const tap = c.tap_action ? "Eigene Aktion" : c.popup ? "Öffnet das Pop-up" : "Zeigt, wann es auf und zu war";
    return {
      title: c.name || entityName(this._hass, id),
      content: [
        st && txt("p", "hint", stateSinceText(this._hass, st)),
        this._row("mdi:format-text", "Name und Symbol", c.name || "Wie das Gerät", () => this._go("name", { path })),
        this._row("mdi:window-maximize", "Pop-up", this._popupInfo(c.popup), () => this._go("popup", { path })),
        txt("h3", "", `Antippen: ${tap}`),
        this._form([{ name: "tap_action", selector: { ui_action: {} } }], c, (v) => this._set(path, Object.keys(v).length ? v : undefined, false)),
        Object.keys(c).length > 0 && this._delete("Alles zurücksetzen", () => this._set(path, undefined)),
      ],
    };
  }

  _page_heating({ path }) {
    const c = this._get(path);
    if (!this._heatOff) {
      // Raumnamen und Betriebsart kommen aus der Raumheizung, falls sie installiert ist.
      this._heatOff = watchHeat(this._hass, () => {
        const page = this._stack[this._stack.length - 1] || this._home();
        const at = getAt(this._config, page.path || []);
        if (heat.data !== this._heatSeen && !!heat.data !== !!this._heatSeen && at && at.type === HEATING) this._render();
        this._heatSeen = heat.data;
      });
      this._heatSeen = heat.data;
    }
    const all = heatRooms(this._hass);
    const put = (key) => (v) => this._set([...path, key], v);
    const one = !!c.entity;
    return {
      title: "Heizung",
      back: this._untouched(path),
      content: [
        this._listPreview(path),
        heat.data && txt("p", "hint", "Bedient deine Raumheizung. Zeitpläne und Regeln stellst du weiter dort ein."),
        heat.data === null && txt("p", "hint", "Zeigt die Thermostate aus Home Assistant. Zeitplan und Betriebsart gibt es mit der Integration Raumheizung."),
        this._segment([["all", "Alle Räume"], ["one", "Ein Raum"]], one ? "one" : "all", (v) => {
          const { entity, name, icon, exclude, items, ...rest } = this._get(path);
          this._set(path, v === "one" && all.length ? { ...rest, entity: all[0].id } : rest);
        }),
        ...(one
          ? [txt("h3", "", "Welcher Raum?"), ...all.map((x) => this._row(x.icon, x.name, `${degrees(x.temp)}, ${x.text}`, () => put("entity")(x.id), { cls: x.id === c.entity ? "on" : "", end: x.id === c.entity ? "mdi:check-circle" : "mdi:circle-outline" })),
              this._form(NAME_SCHEMA, c, (v) => this._set(path, v, false))]
          : [txt("h3", "", "Welche Räume?"), ...all.map((x) => h("div", "member", this._check(((c.items || {})[x.id] || {}).name || x.name, !list(c.exclude).includes(x.id), (on) => {
              const next = on ? list(this._get([...path, "exclude"])).filter((id) => id !== x.id) : [...list(this._get([...path, "exclude"])), x.id];
              this._set([...path, "exclude"], next.length ? next : undefined, false);
            }), this._renameButton(path, x.id, x.name)))]),
        !all.length && heat.data !== undefined && txt("p", "note", "Keine Heizung gefunden."),
        ...(heat.data
          ? [txt("h3", "", "Anzeigen"),
              !one && this._check("Betriebsart (Zeitplan, Eco, Abwesend, Aus)", c.modes !== false, (on) => this._set([...path, "modes"], on ? undefined : false, false)),
              this._check("Zeitplan von heute", c.plan !== false, (on) => this._set([...path, "plan"], on ? undefined : false, false))]
          : []),
        ...this._sizePick("Größe", path, "size"),
        ...this._listStyle(path),
        path.length > 0 && this._widthAndPlace(path),
      ],
    };
  }

  /* --- Seiten: Meldeleiste --- */

  _page_notices({ path }) {
    const c = this._get(path);
    const at = [...path, "items"];
    const items = list(c.items);
    const inside = path.length > 0;
    const top = !inside && c.fixed !== false;
    return {
      title: "Meldeleiste",
      back: !path.length && JSON.stringify(items) === JSON.stringify(TafelMeldungen.getStubConfig().items) && Object.keys(c).every((k) => ["type", "items", ...OUTER].includes(k)) ? this._toKinds() : undefined,
      content: [
        this._listPreview(path),
        txt("p", "hint", inside ? "Ist nichts los, verschwindet die ganze Leiste." : c.fixed === false ? "Ist nichts los, verschwindet die Leiste. Sie steht dort, wo du sie im Dashboard hinziehst." : "Steht von selbst ganz oben, egal wo die Karte im Dashboard liegt. Ist nichts los, ist sie weg."),
        ...items.map((x, i) => this._row(x.type === "machine" ? x.icon || machineIcon(noticeName(this._hass, x)) : x.icon || (NOTICE[x.type] || NOTICE.custom).icon, noticeName(this._hass, x), x.type === "machine" ? this._doorInfo(x) : (NOTICE[x.type] || NOTICE.custom).sub, () => this._go("notice", { path: [...at, i] }))),
        ...(inside ? [] : this._autoRows(path)),
        this._row("mdi:plus", "Meldung hinzufügen", "Maschine, Wetter, Post, Batterie …", () => this._go("addnotice", { path: at }), { end: "" }),
        ...(top ? [
          txt("h3", "", "Aussehen der Leiste"),
          this._segment(LOOKS, barLook(c), (v) => this._set([...path, "look"], v)),
          txt("h3", "", "Auf dem Handy"),
          this._segment([[undefined, "Kleine Symbole"], ["bar", "Wie am Computer"]], c.mobile === "bar" ? "bar" : undefined, (v) => this._set([...path, "mobile"], v)),
        ] : []),
        ...this._sizePick("Größe", path, "size"),
        ...(top ? [] : this._listStyle(path)),
        !inside && this._check("Immer ganz oben stehen lassen", c.fixed !== false, (on) => this._set([...path, "fixed"], on ? undefined : false)),
        path.length > 0 && this._widthAndPlace(path),
      ],
    };
  }

  _doorInfo(x) {
    return x.door ? "Verschwindet, wenn die Tür aufgeht" : "Noch ohne Türkontakt";
  }

  /** Maschinen, die von selbst erscheinen: Häkchen weg blendet aus, der Regler macht eine eigene Meldung daraus. */
  _autoRows(path) {
    const c = this._get(path);
    const found = autoMachines(this._hass, c.items);
    if (!found.length) return [];
    return [
      txt("h3", "", "Von selbst gefunden"),
      ...found.map((m) => {
        const id = m.item.entity;
        const box = this._check(m.item.name === m.device ? m.device : `${m.item.name} (${m.device})`, !list(c.hide_machines).includes(id), (on) => this._hideMachine(path, id, !on));
        const more = h("button", "icon", ico("mdi:tune"));
        more.setAttribute("aria-label", `${m.item.name} einstellen`);
        more.addEventListener("click", () => {
          const items = list(this._get(path).items);
          this._hideMachine(path, id, false);
          this._stack.push({ name: "notice", path: [...path, "items", items.length] });
          this._set([...path, "items"], [...items, m.item]);
        });
        return h("div", "member", box, more);
      }),
      txt("p", "hint", "Sie erscheinen, wenn sie laufen oder fertig sind. Häkchen weg: Die Maschine wird nicht angezeigt."),
    ];
  }

  _hideMachine(path, id, hide) {
    const rest = list(this._get([...path, "hide_machines"])).filter((x) => x !== id);
    const next = hide ? [...rest, id] : rest;
    this._set([...path, "hide_machines"], next.length ? next : undefined, false);
  }

  _page_addnotice({ path }) {
    const have = list(this._get(path));
    const add = (item, open = true) => {
      this._stack.pop();
      if (open) this._stack.push({ name: "notice", path: [...path, have.length] });
      this._set(path, [...have, item]);
    };
    const machines = findMachines(this._hass).filter((m) => !have.some((x) => x.entity === m.item.entity) && !(m.home && path.length === 1));
    const device = (title, hint, filter, make) => () => this._go("device", { title, hint, filter, pick: (id) => (this._stack.pop(), add(make(id))) });
    const contact = (id) => domainOf(id) === "binary_sensor" || domainOf(id) === "input_boolean";
    return {
      title: "Was soll sich melden?",
      content: [
        machines.length && txt("h3", "", "Gefundene Maschinen"),
        ...machines.map((m) => this._row(m.item.icon, m.item.name, m.device, () => add(m.item))),
        txt("h3", "", "Andere"),
        !have.some((x) => x.type === "batteries") && this._row(NOTICE.batteries.icon, NOTICE.batteries.label, NOTICE.batteries.sub, () => add({ type: "batteries" })),
        !have.some((x) => x.type === "silent") && this._row(NOTICE.silent.icon, NOTICE.silent.label, NOTICE.silent.sub, () => add({ type: "silent" })),
        !have.some((x) => x.type === "dwd") && this._row("mdi:weather-lightning", NOTICE.dwd.label, NOTICE.dwd.sub, () => add({ type: "dwd" })),
        this._row(NOTICE.mail.icon, NOTICE.mail.label, NOTICE.mail.sub, device("Welcher Kontakt ist an der Klappe?", "Geht er auf, erscheint „Post ist da“.", contact, (entity) => ({ type: "mail", entity }))),
        this._row("mdi:washing-machine", "Andere Maschine", "Selbst einen Status auswählen", device("Woran erkennt man, dass sie läuft?", "Zum Beispiel ein Sensor „Status“ oder ein Schalter.", (id) => ["sensor", "binary_sensor", "switch", "input_boolean", "input_select", "select"].includes(domainOf(id)), (entity) => ({ type: "machine", entity, name: entityName(this._hass, entity) }))),
        this._row(NOTICE.custom.icon, NOTICE.custom.label, NOTICE.custom.sub, device("Welches Gerät?", "", undefined, (entity) => ({ type: "custom", entity, name: entityName(this._hass, entity), state: ["on"] }))),
      ],
    };
  }

  /** Zeile für ein Gerät, das sich austauschen und wieder entfernen lässt. */
  _pickRow(path, key, icon, title, empty, filter) {
    const id = (this._get(path) || {})[key];
    return this._row(icon, title, id ? entityName(this._hass, id) : empty, () =>
      this._go("device", { title, filter, none: undefined, pick: (entity) => (this._stack.pop(), this._set([...path, key], entity)) })
    );
  }

  _page_notice({ path }) {
    const x = this._get(path);
    const hass = this._hass;
    if (!x) return { title: "", content: [] };
    const kind = NOTICE[x.type] ? x.type : "custom";
    const st = x.entity && hass.states[x.entity];
    const contact = (id) => ["binary_sensor", "input_boolean", "cover"].includes(domainOf(id));
    const number = (key, label, fallback, max, unit) => this._form([{ name: key, selector: { number: { min: key === "minutes" ? 0 : 1, max, mode: "box", unit_of_measurement: unit } } }], { [key]: x[key] || fallback }, (v) => this._set([...path, key], v[key] === fallback ? undefined : v[key], false));
    const states = (key, now, extra = []) => {
      const all = [...new Set([...list(st && st.attributes.options), ...(st && ["binary_sensor", "switch", "input_boolean"].includes(domainOf(x.entity)) ? ["on", "off"] : []), ...extra, ...(st && !OFFLINE.includes(st.state) ? [st.state] : []), ...now])];
      return all.map((v) => this._check(st && hass.formatEntityState ? hass.formatEntityState(st, v) : v, now.includes(v), (on) => {
        const next = on ? [...now, v] : now.filter((y) => y !== v);
        this._set([...path, key], next.length ? next : undefined);
      }));
    };
    const nameForm = () => this._form(NAME_SCHEMA, x, (v) => this._set(path, v, false));
    const remove = (key, label) => x[key] && this._delete(label, () => this._set([...path, key], undefined));
    const more = (...rows) => {
      const el = h("details", "", ...rows);
      el.open = !!this._moreOpen;
      el.addEventListener("toggle", () => (this._moreOpen = el.open));
      return el;
    };
    const parts = {
      machine: () => {
        const now = list(x.running);
        const auto = [...new Set([...list(st && st.attributes.options)])].filter((v) => isRunning(this._hass, { entity: x.entity }, v));
        return [
          nameForm(),
          this._pickRow(path, "entity", "mdi:list-status", "Status", "Bitte auswählen", undefined),
          this._pickRow(path, "time", "mdi:timer-sand", "Restzeit", "Keine", (id) => ["sensor", "input_number", "input_datetime", "timer"].includes(domainOf(id))),
          txt("p", "hint", "Minuten, Stunden oder Endzeit: Alles wird in Stunden und Minuten umgerechnet."),
          this._pickRow(path, "door", "mdi:door-open", "Tür", "Noch kein Kontakt", contact),
          txt("p", "hint", "Geht die Tür auf, verschwindet „Fertig“ von selbst. Ohne Kontakt tippst du auf den Haken."),
          remove("door", "Tür entfernen"),
          more(txt("summary", "", "Wann läuft sie?"), txt("p", "hint", "Meist erkennt die Leiste das selbst. Stimmt es nicht, kreuze an, was „läuft“ bedeutet."), ...states("running", now.length ? now : auto)),
        ];
      },
      mail: () => [
        nameForm(),
        this._pickRow(path, "entity", "mdi:mailbox-open-outline", "Einwurfklappe", "Bitte auswählen", contact),
        this._pickRow(path, "door", "mdi:mailbox-outline", "Tür zum Rausnehmen", "Kein Kontakt", contact),
        txt("p", "hint", "Geht die Tür auf, verschwindet die Meldung von selbst. Ohne diesen Kontakt tippst du auf den Haken."),
        remove("door", "Tür entfernen"),
      ],
      batteries: () => [
        txt("p", "hint", batterySensor(hass) ? "Kommt aus deiner Erweiterung Batterien. Was als leer gilt und welche Geräte zählen, stellst du dort ein." : "Dafür brauchst du die Erweiterung Batterien. Sobald sie installiert ist, geht es von selbst."),
        batterySensor(hass) && txt("h3", "", "Namen ändern"),
        ...(batterySensor(hass) ? batterySensor(hass).attributes.batteries : []).filter((b) => !b.hidden && b.entity_id).map((b) => {
          const own = ((x.items || {})[b.entity_id] || {}).name;
          return this._row("mdi:battery", own || b.name, own ? `Eigentlich: ${b.name}` : "", () => this._go("name", { path: [...path, "items", b.entity_id] }), { end: "mdi:pencil" });
        }),
      ],
      dwd: () => {
        const regions = [...new Map(dwdSensors(hass).map((s) => [String(s.attributes.region_id), s.attributes.region_name])).entries()];
        if (!regions.length)
          return [
            txt("p", "note", "Dafür braucht Home Assistant die Integration „Deutscher Wetterdienst (DWD) Wetterwarnungen“. Trag dort deinen Ort oder Landkreis ein, danach geht es hier von selbst."),
            this._row("mdi:plus", "Integration einrichten", "Öffnet Home Assistant in einem neuen Tab", () => window.open("/config/integrations/dashboard/add?domain=dwd_weather_warnings", "_blank", "noopener")),
          ];
        return [
          txt("p", "hint", "Gibt es eine Warnung, steht sie ganz vorne in der Leiste. Ein Tipp zeigt den ganzen Text. Ist sie vorbei, verschwindet sie von selbst."),
          ...(regions.length > 1 ? [txt("h3", "", "Welche Gegend?"), this._segment([[undefined, "Alle"], ...regions], x.region === undefined ? undefined : String(x.region), (v) => this._set([...path, "region"], v))] : [txt("p", "hint", `Gilt für: ${regions[0][1]}`)]),
          txt("h3", "", "Ab welcher Stufe?"),
          this._segment([[undefined, "Alle"], [2, "Markant"], [3, "Unwetter"]], Number(x.level) > 1 ? Number(x.level) : undefined, (v) => this._set([...path, "level"], v)),
          this._check("Auch schon vorher ankündigen", x.advance !== false, (on) => this._set([...path, "advance"], on ? undefined : false, false)),
        ];
      },
      silent: () => [
        txt("p", "hint", batterySensor(hass) ? "Überwacht alle Geräte mit Batterie, die in deiner Erweiterung Batterien ausgewählt sind." : "Dafür brauchst du die Erweiterung Batterien. Sobald sie installiert ist, geht es von selbst."),
        number("hours", "", 24, 720, "Std."),
        txt("p", "hint", "Fenster- und Türkontakte sind auch dann still, wenn nur niemand sie öffnet. Bei ihnen kommt die Meldung, wenn Home Assistant sie nicht mehr erreicht."),
        txt("h3", "", "Welche Sensoren?"),
        ...watchedSensors(hass).map((b) => this._check(b.name, !list(x.exclude).includes(b.entity_id), (on) => {
          const out = list(this._get([...path, "exclude"]));
          const next = on ? out.filter((id) => id !== b.entity_id) : [...out, b.entity_id];
          this._set([...path, "exclude"], next.length ? next : undefined, false);
        })),
      ],
      custom: () => [
        nameForm(),
        this._pickRow(path, "entity", "mdi:devices", "Gerät", "Bitte auswählen", undefined),
        txt("h3", "", "Melden bei"),
        ...states("state", list(x.state).map(String)),
        number("minutes", "", 0, 10080, "Min."),
        this._form([{ name: "text", selector: { text: {} } }], x, (v) => this._set(path, v, false)),
        this._check("Haken zum Wegtippen", !!x.tick, (on) => this._set([...path, "tick"], on ? true : undefined, false)),
      ],
    };
    return {
      title: noticeName(hass, x),
      content: [
        ...parts[kind]().flat(),
        ...(kind === "machine" ? [] : [txt("h3", "", "Farbe"), this._dots(x.color, (v) => this._set([...path, "color"], v), "Automatisch")]),
        ...this._move(path.slice(0, -1), path[path.length - 1], list(this._get(path.slice(0, -1))).length),
        this._delete("Meldung entfernen", () => {
          this._stack.pop();
          // Eine gefundene Maschine käme sonst gleich von selbst wieder.
          if (kind === "machine" && path.length === 2 && homeMachines(hass).some((m) => m.item.entity === x.entity)) this._hideMachine([], x.entity, true);
          this._set(path, undefined);
        }),
      ],
    };
  }

  /* --- Seiten: Person, Tier, Gegenstand --- */

  /** Wem ist ein Tracker schon zugeordnet? Schaut in Home Assistant und in diesem Dashboard nach. */
  _ownerOf(id, path) {
    const hass = this._hass;
    const mine = this._get(path) || {};
    const names = new Set(Object.values(hass.states).filter((st) => domainOf(st.entity_id) === "person" && list(st.attributes.device_trackers).includes(id)).map((st) => st.attributes.friendly_name || st.entity_id));
    const look = (node) => {
      if (!node || typeof node !== "object") return;
      if (node.type === PERSON && node.entity && node.entity !== mine.entity && [node.entity, ...list(node.devices)].includes(id)) names.add(node.name || entityName(hass, node.entity));
      Object.values(node).forEach(look);
    };
    look(this._lovelace && (this._lovelace.config || this._lovelace));
    return names.size ? `Gehört zu ${[...names].join(", ")}` : "Noch nicht zugeordnet";
  }

  /** Tracker mit Standort. Reine WLAN-Geräte vom Router bleiben draußen, davon gibt es oft Hunderte. */
  _trackers() {
    return Object.values(this._hass.states)
      .filter((st) => domainOf(st.entity_id) === "device_tracker" && !((this._hass.entities || {})[st.entity_id] || {}).hidden && (hasPlace(st) || st.attributes.source_type === "gps"))
      .map((st) => st.entity_id)
      .sort((a, b) => entityName(this._hass, a).localeCompare(entityName(this._hass, b)));
  }

  _page_person({ path }) {
    const c = this._get(path);
    const hass = this._hass;
    const kind = Object.keys(WHO).find((k) => WHO[k] === whoOf(c));
    const isPerson = kind === "person";
    const persons = Object.keys(hass.states).filter((id) => domainOf(id) === "person");
    const all = isPerson ? persons : [...new Set([...this._trackers(), c.entity].filter(Boolean))];
    const other = (pick) => this._row("mdi:plus", "Anderes Gerät", "Falls es hier fehlt", () => this._go("device", { title: "Welches Gerät?", filter: (id) => domainOf(id) === "device_tracker", pick: (id) => (this._stack.pop(), pick(id)) }), { end: "" });
    const choose = (id) => {
      const { devices, device_names, address, ...rest } = this._get(path);
      this._set(path, { ...rest, entity: id });
    };
    const rowFor = (id) =>
      this._row(isPerson ? "mdi:account" : "mdi:crosshairs-gps", entityName(hass, id), isPerson ? placeText(hass, hass.states[id]) : this._ownerOf(id, path), () => choose(id), {
        cls: id === c.entity ? "on" : "",
        end: id === c.entity ? "mdi:check-circle" : "mdi:circle-outline",
      });
    const notes = c.entity && noteSensor(hass, { ...c, notes: undefined });
    const inPopup = path[path.length - 3] === "popup";
    return {
      title: c.name || (c.entity ? entityName(hass, c.entity) : "Wer oder was ist es?"),
      back: this._untouched(path),
      content: [
        inPopup ? this._listPreview(path) : path.length > 0 && c.entity && this._personPreview(path),
        this._segment(Object.entries(WHO).map(([k, w]) => [k, w.label]), kind, (k) => {
          const { entity, devices, device_names, address, name, icon, ...rest } = this._get(path);
          this._set(path, k === "person" ? (delete rest.kind, rest) : { ...rest, kind: k });
        }),
        txt("h3", "", isPerson ? "Welche Person?" : "Welcher Tracker?"),
        ...all.map(rowFor),
        !all.length && txt("p", "note", isPerson ? "In Home Assistant ist noch keine Person angelegt. Das geht unter Einstellungen, Personen." : "Kein Gerät mit Standort gefunden."),
        !isPerson && other(choose),
        ...(c.entity
          ? [
              this._row(c.icon || whoOf(c).icon, "Name und Symbol", c.name || "Wie in Home Assistant", () => this._go("name", { path, icons: whoOf(c).icons })),
              this._row("mdi:cellphone-marker", "Geräte auf der Landkarte", devicesOf(hass, c).map((id) => (c.device_names || {})[id] || entityName(hass, id)).join(", ") || "Keine", () => this._go("trackers", { path })),
              isPerson && this._row("mdi:note-edit-outline", "Notizen", notes ? (c.notes === false ? "Aus" : "Aus deinem Notizboard") : "Dafür fehlt das Notizboard", () => this._go("notes", { path })),
              txt("h3", "", "Weg der letzten Stunden"),
              this._segment([[undefined, "Aus"], [6, "6 Std."], [12, "12 Std."], [24, "24 Std."]], Number(c.hours) || undefined, (v) => this._set([...path, "hours"], v)),
              txt("h3", "", "Farbe zu Hause"),
              this._dots(c.home_color, (v) => this._set([...path, "home_color"], v), "Grün"),
              txt("h3", "", "Farbe unterwegs"),
              this._dots(c.away_color, (v) => this._set([...path, "away_color"], v), "Blau"),
              ...this._sizePick("Größe", path, "size"),
              ...this._listStyle(path),
              this._form([{ name: "address", selector: { entity: { filter: { domain: "sensor" } } } }], { address: c.address || undefined }, (v) => this._set([...path, "address"], v.address || undefined, false)),
            ]
          : []),
        path.length > 0 && this._widthAndPlace(path),
      ],
    };
  }

  /* --- Seiten: Kalender --- */

  _page_calendar({ path }) {
    const c = this._get(path);
    const hass = this._hass;
    const put = (key) => (v) => this._set([...path, key], v);
    const button = !["list", "month"].includes(c.view);
    const ids = calendarsOf(hass);
    return {
      title: "Kalender",
      back: this._untouched(path),
      content: [
        this._listPreview(path),
        this._segment([[undefined, "Button"], ["month", "Monat"], ["list", "Liste"]], button ? undefined : c.view, put("view")),
        button && txt("p", "hint", "Der Button leuchtet, wenn heute noch etwas ansteht. Antippen öffnet den Kalender."),
        txt("h3", "", "Kalender"),
        ...ids.map((id) => {
          const box = this._check(entityName(hass, id), !list(c.exclude).includes(id), (on) => {
            const now = list(this._get([...path, "exclude"]));
            const next = on ? now.filter((x) => x !== id) : [...now, id];
            this._set([...path, "exclude"], next.length ? next : undefined, false);
          });
          const more = h("button", "icon", ico("mdi:circle"));
          more.style.color = cssColor(calendarColor(hass, c, id));
          more.setAttribute("aria-label", `Farbe von ${entityName(hass, id)}`);
          more.addEventListener("click", () => this._go("calendarcolor", { path, id }));
          return h("div", "member", box, more);
        }),
        this._row("mdi:calendar-plus", "Kalender anlegen", "Einer reicht für alle", () => this._go("newcalendar", { path })),
        this._row("mdi:link-plus", "ICS-Link hinzufügen", "Müll, Ferien, Verein. Nur zum Lesen", () => this._go("newcalendar", { path, ics: true })),
        this._row("mdi:account-multiple", "Für wen?", peopleOf(hass, c).map((x) => x.name).join(", ") || "Noch niemand", () => this._go("people", { path })),
        this._row("mdi:stethoscope", "Schnellauswahl", list(c.quick || QUICK).map((q) => q.name).join(", "), () => this._go("quick", { path })),
        ...(button
          ? [
              txt("h3", "", "Farbe, wenn heute etwas ansteht"),
              this._dots(c.today_color, put("today_color"), "Orange"),
              txt("h3", "", "Farbe sonst"),
              this._dots(c.color, put("color"), c.style === "solid" ? "Blau" : "Glas"),
              txt("h3", "", "Der Kalender öffnet mit"),
              this._segment([[undefined, "Monat"], ["list", "Liste"]], c.start === "list" ? "list" : undefined, put("start")),
              txt("h3", "", "Größe des Fensters auf Computer und Tablet"),
              this._segment([[undefined, "Groß (3/4)"], ["normal", "Normal"]], c.popup_size === "normal" ? "normal" : undefined, put("popup_size")),
              ...this._sizePick("Größe des Buttons", path, "size"),
              ...this._listStyle(path),
              this._form(NAME_SCHEMA, c, (v) => this._set(path, v, false)),
            ]
          : []),
        txt("h3", "", "Die Liste zeigt"),
        this._segment([[7, "7 Tage"], [undefined, "14 Tage"], [30, "30 Tage"]], [7, 30].includes(c.days) ? c.days : undefined, put("days")),
        path.length > 0 && this._widthAndPlace(path),
      ],
    };
  }

  _page_calendarcolor({ path, id }) {
    const c = this._get(path);
    return {
      title: `Farbe: ${entityName(this._hass, id)}`,
      content: [
        this._dots(calendarColor(this._hass, c, id), (color) => {
          this._stack.pop();
          this._set([...path, "colors"], { ...c.colors, [id]: color });
        }),
      ],
    };
  }

  /** Legt den Kalender direkt in Home Assistant an, wie unter „Geräte & Dienste“. */
  _page_newcalendar({ path, ics }) {
    const field = (label, type, hint) => {
      const el = h("input", "search");
      el.type = type;
      el.placeholder = hint;
      el.setAttribute("aria-label", label);
      return el;
    };
    const name = field("Name", "text", ics ? "Name, z. B. Müll" : "Name, z. B. Familie");
    const url = field("Link", "url", "https://…");
    const oops = txt("p", "note", "");
    oops.hidden = true;
    oops.setAttribute("role", "alert");
    const go = txt("button", "main", ics ? "Hinzufügen" : "Anlegen");
    const say = (text) => setText(oops, text);
    go.addEventListener("click", async () => {
      const title = name.value.trim();
      const link = url.value.trim();
      if (!title) return say("Bitte einen Namen eingeben.");
      if (ics && !link) return say("Bitte den Link eingeben.");
      const before = calendarsOf(this._hass);
      go.disabled = true;
      say("");
      try {
        const base = "config/config_entries/flow";
        const flow = await this._hass.callApi("POST", base, { handler: ics ? "remote_calendar" : "local_calendar" });
        const res = await this._hass.callApi("POST", `${base}/${flow.flow_id}`, ics ? { calendar_name: title, url: link, verify_ssl: true } : { calendar_name: title, import: "create_empty" });
        if (res.type !== "create_entry") {
          if (res.type === "form") this._hass.callApi("DELETE", `${base}/${flow.flow_id}`).catch(() => {});
          const taken = res.reason === "already_configured";
          say(taken ? "Den gibt es schon." : res.step_id === "auth" ? "Der Link braucht Benutzername und Passwort. Lege ihn bitte unter Einstellungen, Geräte & Dienste an." : "Der Link ließ sich nicht laden. Stimmt die Adresse?");
          go.disabled = false;
          return;
        }
        // Kurz warten, bis der neue Kalender da ist.
        for (let i = 0; i < 25 && calendarsOf(this._hass).length === before.length; i++) await new Promise((r) => setTimeout(r, 200));
        // Bisherige Farben festhalten, damit der Neue sie nicht verschiebt.
        const c = this._get(path);
        const colors = { ...c.colors };
        before.forEach((id, i) => (colors[id] = colors[id] || CALENDAR_COLORS[i % CALENDAR_COLORS.length]));
        const free = CALENDAR_COLORS.filter((x) => !Object.values(colors).includes(x));
        calendarsOf(this._hass).filter((id) => !before.includes(id)).forEach((id) => (colors[id] = free.shift() || GREY));
        this._stack = this._stack.filter((p) => p.name !== "newcalendar");
        this._set([...path, "colors"], colors);
      } catch (err) {
        console.error("tafel-card:", err);
        say("Das hat nicht geklappt. Kalender kann nur ein Administrator anlegen.");
        go.disabled = false;
      }
    });
    return {
      title: ics ? "ICS-Link hinzufügen" : "Kalender anlegen",
      content: [
        txt("p", "hint", ics ? "Home Assistant lädt den Kalender einmal am Tag neu. Eintragen kannst du dort nichts." : "Der Kalender wird bei dir in Home Assistant gespeichert. Du kannst Termine eintragen, ändern und löschen."),
        name,
        ics && url,
        oops,
        go,
      ],
    };
  }

  _page_people({ path }) {
    const all = peopleOf(this._hass, this._get(path));
    return {
      title: "Für wen?",
      content: [
        txt("p", "hint", "Diese Namen stehen beim Eintragen zur Auswahl. Alle Termine kommen in denselben Kalender, jeder Name hat seine Farbe."),
        ...all.map((x, i) => {
          const row = this._row("mdi:account", x.name, "", () => this._go("human", { path, index: i }));
          row.querySelector(".sym").style.cssText = `background:${cssColor(x.color)};color:${textOn(x.color, this)}`;
          return row;
        }),
        this._row("mdi:plus", "Person hinzufügen", "", () => {
          this._stack.push({ name: "human", path, index: all.length });
          this._set([...path, "persons"], [...all, { name: "Name", color: PEOPLE_COLORS[all.length % PEOPLE_COLORS.length] }]);
        }, { end: "" }),
      ],
    };
  }

  _page_human({ path, index }) {
    const all = () => peopleOf(this._hass, this._get(path));
    const x = all()[index] || {};
    const save = (change, draw) => this._set([...path, "persons"], all().map((p, i) => (i === index ? { ...p, ...change } : p)), draw);
    const name = h("input", "search");
    name.value = x.name;
    name.setAttribute("aria-label", "Name");
    name.addEventListener("input", () => {
      const v = name.value.replace(/:/g, "").trim();
      if (v) save({ name: v }, false);
    });
    return {
      title: "Person",
      content: [
        name,
        txt("p", "hint", "Der Name steht vorne im Termin. Nach dem Umbenennen gehören alte Termine nicht mehr dazu."),
        txt("h3", "", "Farbe"),
        this._dots(x.color, (color) => save({ color })),
        this._delete("Person entfernen", () => {
          this._stack.pop();
          this._set([...path, "persons"], all().filter((_, i) => i !== index));
        }),
      ],
    };
  }

  _page_quick({ path }) {
    const all = list(this._get([...path, "quick"]) || QUICK);
    return {
      title: "Schnellauswahl",
      content: [
        txt("p", "hint", "Diese Buttons stehen beim Eintragen bereit."),
        ...all.map((q, i) => this._row(q.icon || "mdi:calendar", q.name, list(q.items).join(", "), () => this._go("quickitem", { path, index: i }))),
        this._row("mdi:plus", "Neuer Eintrag", "", () => {
          this._stack.push({ name: "quickitem", path, index: all.length });
          this._set([...path, "quick"], [...all, { name: "Neu", icon: "mdi:calendar" }]);
        }, { end: "" }),
        this._get([...path, "quick"]) && this._delete("Alles zurücksetzen", () => this._set([...path, "quick"], undefined)),
      ],
    };
  }

  _page_quickitem({ path, index }) {
    const all = () => list(this._get([...path, "quick"]) || QUICK);
    const q = all()[index] || {};
    const save = (change, draw) => this._set([...path, "quick"], all().map((x, i) => (i === index ? { ...x, ...change } : x)), draw);
    const items = h("input", "search");
    items.value = list(q.items).join(", ");
    items.placeholder = "Hausarzt, Zahnarzt";
    items.setAttribute("aria-label", "Zweite Auswahl");
    items.addEventListener("input", () => save({ items: items.value.split(",").map((x) => x.trim()).filter(Boolean) }, false));
    return {
      title: q.name || "Eintrag",
      content: [
        this._form(NAME_SCHEMA, { name: q.name, icon: q.icon }, (v) => save({ name: v.name || "Neu", icon: v.icon }, false)),
        txt("h3", "", "Zweite Auswahl, mit Komma getrennt"),
        items,
        this._check("Ganztägig", !!q.all_day, (on) => save({ all_day: on || undefined }, false)),
        this._check("Jedes Jahr", q.repeat === "FREQ=YEARLY", (on) => save({ repeat: on ? "FREQ=YEARLY" : undefined }, false)),
        this._delete("Eintrag löschen", () => {
          this._stack.pop();
          this._set([...path, "quick"], all().filter((_, i) => i !== index));
        }),
      ],
    };
  }

  _personPreview(path) {
    const el = document.createElement("tafel-person");
    el.preview = true;
    const apply = () => el.setConfig(this._get(path));
    apply();
    el.hass = this._hass;
    this._live.push((hass) => (el.hass = hass));
    this._refresh.push(apply);
    return el;
  }

  _page_trackers({ path }) {
    const c = this._get(path);
    const hass = this._hass;
    const now = devicesOf(hass, c);
    const ids = [...new Set([...now, ...this._trackers()])];
    const save = (next) => this._set([...path, "devices"], next);
    return {
      title: "Geräte auf der Landkarte",
      content: [
        txt("p", "hint", `Setze Häkchen bei allem, was zu ${c.name || entityName(hass, c.entity)} gehört.`),
        ...ids.map((id) => {
          const box = this._check("", now.includes(id), (on) => save(on ? [...now, id] : now.filter((x) => x !== id)));
          box.append(h("span", "who", txt("b", "", (c.device_names || {})[id] || entityName(hass, id)), txt("small", "", now.includes(id) ? `Gehört zu ${c.name || entityName(hass, c.entity)}` : this._ownerOf(id, path))));
          const edit = h("button", "icon", ico("mdi:pencil"));
          edit.setAttribute("aria-label", `${entityName(hass, id)} umbenennen`);
          edit.addEventListener("click", () => this._go("trackername", { path, id }));
          return h("div", "member", box, edit);
        }),
        !ids.length && txt("p", "note", "Kein Gerät mit Standort gefunden."),
        this._row("mdi:plus", "Anderes Gerät", "Falls es hier fehlt", () =>
          this._go("device", { title: "Welches Gerät?", filter: (id) => domainOf(id) === "device_tracker" && !ids.includes(id), pick: (id) => (this._stack.pop(), save([...now, id])) }), { end: "" }),
        domainOf(c.entity) === "person" && txt("p", "hint", "Ob jemand zu Hause ist, sagt die Person in Home Assistant. Ein GPS-Tracker, den du nur hier ankreuzt, ändert daran nichts."),
      ],
    };
  }

  _page_trackername({ path, id }) {
    const names = (this._get(path) || {}).device_names || {};
    return {
      title: entityName(this._hass, id),
      content: [
        this._form([{ name: "name", selector: { text: {} } }], { name: names[id] }, (v) => {
          const { [id]: old, ...rest } = (this._get(path) || {}).device_names || {};
          const next = v.name ? { ...rest, [id]: v.name } : rest;
          this._set([...path, "device_names"], Object.keys(next).length ? next : undefined, false);
        }),
        txt("p", "hint", "So heißt das Gerät im Pop-up und auf der Landkarte."),
      ],
    };
  }

  _page_notes({ path }) {
    const c = this._get(path);
    const found = noteSensor(this._hass, { ...c, notes: undefined });
    return {
      title: "Notizen",
      content: found
        ? [
            this._check("Notizen anzeigen", c.notes !== false, (on) => this._set([...path, "notes"], on ? undefined : false)),
            c.notes !== false && txt("h3", "", "Vorlagen zum Antippen"),
            c.notes !== false &&
              this._form([{ name: "templates", selector: objects("text", "icon", { text: field("Text", { text: {} }), icon: field("Symbol", { icon: {} }) }) }], { templates: c.templates || NOTE_TEMPLATES }, (v) =>
                this._set([...path, "templates"], JSON.stringify(v.templates) === JSON.stringify(NOTE_TEMPLATES) ? undefined : list(v.templates), false)
              ),
          ]
        : [txt("p", "note", "Notizen kommen aus der Integration Notizboard. Sobald sie installiert ist und die Person kennt, erscheinen sie hier von selbst.")],
    };
  }

  /* --- Seite: Anzahl --- */

  _countInfo(c) {
    const kinds = countKinds(c);
    if (!kinds.length) return "Aus";
    return kinds.map((k) => ({ lights: "Lichter", windows: "Fenster", heating: "Heizung", persons: "Personen" })[k]).join(", ") + (c.count === undefined ? " (automatisch)" : "");
  }

  _countRow(path) {
    return this._row("mdi:counter", "Anzahl anzeigen", this._countInfo(this._get(path)), () => this._go("count", { path }));
  }

  _page_count({ path }) {
    const c = this._get(path);
    const kinds = countKinds(c);
    const auto = autoCounts(c);
    const own = kinds.some((k) => !listsIn(c.popup).some((x) => x.kind === k));
    return {
      title: "Anzahl anzeigen",
      content: [
        path[0] === "rooms" ? this._barPreview({ selected: path[1] }) : this._cardPreview(path),
        txt("p", "hint", "Steht im Pop-up eine Liste, ist ihre Zahl von selbst da. Ist nichts an oder offen, verschwindet sie."),
        ...Object.keys(COUNTS).map((key) =>
          this._check(COUNTS[key].label, kinds.includes(key), (on) => {
            const next = Object.keys(COUNTS).filter((k) => (k === key ? on : kinds.includes(k)));
            const same = next.length === auto.length && next.every((k) => auto.includes(k));
            // Heißt der Button wie ein Bereich, zählt er von selbst nur dort.
            const area = on && !countArea(c) && this._areas().find((a) => a.name === c.name);
            this._set(path, setAt(setAt(c, ["count"], same ? undefined : next.length ? next : false), ["count_area"], area ? area.area_id : c.count_area));
          })
        ),
        own && this._form([{ name: "count_area", selector: { area: {} } }], { count_area: countArea(c) }, (v) => this._set([...path, "count_area"], v.count_area, false)),
      ],
    };
  }

  /* --- Seiten: Button --- */

  _pickDevice(path) {
    const old = this._get(path) || {};
    const keep = old.grid_options ? { grid_options: old.grid_options } : {};
    return {
      name: "device",
      hint: "Der Button wird passend zum Gerät fertig eingerichtet.",
      pick: (entity) => this._set(path, { ...suggestCard(this._hass, entity), ...keep }),
      none: () => this._set(path, { type: "custom:tafel-card", name: "Mein Button", icon: "mdi:star", color: BLUE, ...keep }),
    };
  }

  _page_card({ path }) {
    const c = this._get(path);
    if (isFreshCard(c)) return path.length ? this._page_device(this._pickDevice(path)) : this._page_kind();
    const inPopup = path.length > 0;
    const preview = this._cardPreview(path, {
      plus: true,
      onEdit: (key, index) => {
        if (key === "main") this._go("name", { path });
        else if (key === "plus") this._go("addsub", { path });
        else this._go("sub", { path: [...path, key, index] });
      },
    });
    const rules = list(c.color_rules).length;
    return {
      title: inPopup ? c.name || "Button" : c.layout === "gauge" ? "Deine Rundanzeige" : c.layout === "separator" ? "Deine Trennzeile" : "Dein Button",
      content: [
        preview,
        txt("p", "hint", "Tippe auf den Button, einen Sub-Button oder das Plus. Gedrückt halten verschiebt Sub-Buttons."),
        this._row("mdi:palette", "Farben", `${c.style === "glass" && !c.color ? "Keine" : colorName(c.color || BLUE)}${rules ? `, ${rules} ${rules > 1 ? "Zustände" : "Zustand"}` : ""}`, () =>
          this._go("colors", { path, kind: "card" })
        ),
        this._row("mdi:format-text", "Name und Symbol", c.name || "Name des Geräts", () => this._go("name", { path })),
        this._row("mdi:creation", "Aussehen", [c.style === "glass" ? "Glas" : "Farbig", { separator: "Trennzeile", gauge: "Rundanzeige", media: "Groß mit Bild" }[c.layout], c.slider && !c.layout && "mit Regler"].filter(Boolean).join(", "), () => this._go("look", { path })),
        this._row("mdi:window-maximize", "Pop-up", this._popupInfo(c.popup), () => this._go("popup", { path })),
        this._row("mdi:devices", "Gerät", c.entity ? entityName(this._hass, c.entity) : "Keins", () => this._go("change", { path })),
        c.layout !== "separator" &&
          (!inPopup || path[path.length - 3] === "popup") &&
          this._row("mdi:view-column", "Weitere Buttons daneben", "Macht daraus einen Querstapel", () => {
            // Ein Querstapel braucht Platz, die schmale Breite des Buttons fällt deshalb weg.
            const { grid_options, layout_options, ...outer } = outerOptions(c);
            const card = Object.fromEntries(Object.entries(c).filter(([k]) => !OUTER.includes(k)));
            const stack = { ...outer, type: STACK, columns: list(c.sub_buttons).length ? 2 : 3, ...(c.style ? { style: c.style } : {}), cards: [{ type: "custom:tafel-card", ...card }] };
            if (inPopup) this._set(path, withWidth(stack, 12));
            else this._retype(stack);
          }),
        c.layout !== "gauge" && c.layout !== "separator" && this._countRow(path),
        inPopup && this._widthAndPlace(path),
        this._more(CARD_SCHEMA, path, { sub_button_layout: "inline" }),
      ],
    };
  }

  _page_look({ path }) {
    const c = this._get(path);
    const st = this._hass.states[c.entity];
    const put = (key) => (v) => this._set([...path, key], v);
    const check = (label, on, change) => {
      const box = h("input");
      box.type = "checkbox";
      box.checked = on;
      box.addEventListener("change", () => change(box.checked));
      const el = h("label", "check", box);
      el.append(label);
      return el;
    };
    return {
      title: "Aussehen",
      content: [
        this._cardPreview(path),
        txt("h3", "", "Stil"),
        this._segment([[undefined, "Farbig"], ["glass", "Glas"]], c.style, put("style")),
        c.style === "glass" && txt("p", "hint", "Bei Glas färben sich Symbol und Regler, nicht die ganze Karte."),
        txt("h3", "", "Art"),
        this._segment([[undefined, "Button"], ["separator", "Trennzeile"], ["gauge", "Rundanzeige"], ...(domainOf(c.entity) === "media_player" ? [["media", "Groß mit Bild"]] : [])], c.layout, put("layout")),
        ...this._sizePick("Größe der Karte", path, "size"),
        ...(list(c.sub_buttons).length ? this._sizePick("Größe der Sub-Buttons", path, "sub_button_size") : []),
        !c.layout && sliderOf(st) && check("Schieberegler, z. B. für Helligkeit", !!c.slider, (v) => put("slider")(v || undefined)),
        !c.layout && groupLights(this._hass, c.entity).length > 0 && check("Lampen der Gruppe einzeln aufklappen", c.members === undefined ? !c.popup : !!c.members, (v) => put("members")(v === !c.popup ? undefined : v)),
        c.entity && check("Zeigen, seit wann der Zustand gilt", c.secondary === "last_changed", (v) => put("secondary")(v ? "last_changed" : undefined)),
        c.layout === "gauge" &&
          this._form(["min", "max"].map((name) => ({ name, selector: { number: { mode: "box", step: "any" } } })), { min: 0, max: 100, ...c }, (v) => this._set(path, v, false)),
      ],
    };
  }

  _page_change({ path }) {
    const apply = (entity, fresh) => {
      const c = this._get(path);
      const next = fresh ? { ...(c.style === "glass" ? glassy(suggestCard(this._hass, entity)) : suggestCard(this._hass, entity)), ...(c.grid_options ? { grid_options: c.grid_options } : {}), ...(c.popup ? { popup: c.popup } : {}) } : { ...c, entity };
      this._stack.pop();
      this._set(path, next);
    };
    return this._page_device({
      title: "Anderes Gerät",
      hint: "Farben und Sub-Buttons werden passend zum neuen Gerät neu eingerichtet. Ein Pop-up bleibt erhalten.",
      pick: (entity) => apply(entity, true),
      none: () => apply(undefined, false),
    });
  }

  _page_name({ path, icons }) {
    const c = this._get(path) || {};
    const suggested = icons || ["mdi:power", "mdi:lightbulb", "mdi:sofa", "mdi:fridge", "mdi:bed", "mdi:bathtub", "mdi:television", "mdi:coffee", "mdi:star"];
    const chips = h(
      "div",
      "dots",
      ...suggested.map((icon) => {
        const b = h("button", `dot ${c.icon === icon ? "on" : ""}`, ico(icon));
        b.setAttribute("aria-label", icon.slice(4));
        b.addEventListener("click", () => this._set([...path, "icon"], icon));
        return b;
      })
    );
    const isCard = String(c.type || "").includes("tafel-card");
    return {
      title: "Name und Symbol",
      content: [
        isCard && this._cardPreview(path),
        h("div", "", this._form(NAME_SCHEMA, c, (v) => this._set(path, v, false))),
        txt("h3", "", "Schnellauswahl"),
        chips,
        !isCard && !icons && path[path.length - 2] !== "items" && txt("p", "hint", "Ohne Namen wird nur das Symbol gezeigt."),
      ],
    };
  }

  /* --- Seite: Farben --- */

  _page_colors({ path, kind }) {
    const hass = this._hass;
    const c = this._get(path);
    const parent = kind === "sub" ? this._get(path.slice(0, -2)) : undefined;
    const entity = c.entity || (parent && parent.entity);
    // Räume mit Gerät färben sich auch ohne eigene Regel gelb, das wird hier sichtbar gemacht.
    const active = this._config.active_color || YELLOW;
    const rules = c.color_rules || (kind === "room" && c.entity ? [{ state: "on", color: active }] : []);
    const save = (next) => this._set([...path, "color_rules"], next.length || kind === "room" ? next : undefined);
    const edit = (i, patch) => {
      this._shown = { path: path.join(), rule: rules[i] };
      const rule = { ...rules[i], ...patch };
      Object.keys(rule).forEach((k) => rule[k] === undefined && delete rule[k]);
      this._shown.rule = rule;
      save(rules.map((r, n) => (n === i ? rule : r)));
    };

    // Die Vorschau zeigt den Zustand, der gerade eingestellt wird.
    const shown = this._shown && this._shown.path === path.join() && this._shown.rule;
    const fake = (h2) => {
      const id = shown && !shown.area && !shown.attribute && (shown.entity || entity);
      const st = id && h2.states[id];
      if (!st) return h2;
      const above = Number(shown.above);
      const below = Number(shown.below);
      const state = shown.state
        ? String(list(shown.state)[0]).split(",")[0].trim()
        : !isNaN(above) ? String(above + 1) : !isNaN(below) ? String(below - 1) : st.state;
      return { ...h2, states: { ...h2.states, [id]: { ...st, state } } };
    };
    const preview =
      kind === "room"
        ? this._barPreview({ selected: path[1], state: fake })
        : this._cardPreview(kind === "sub" ? path.slice(0, -2) : path, {
            state: fake,
            selected: kind === "sub" ? path.slice(-2).join() : undefined,
          });

    const blocks = rules.map((rule, i) => {
      const remove = h("button", "icon", ico("mdi:close"));
      remove.setAttribute("aria-label", "Farbe entfernen");
      const extra = rule.icon || rule.name || rule.text || rule.tap_action;
      remove.addEventListener("click", () => {
        this._shown = undefined;
        // Wechselt die Regel auch Symbol oder Aktion, verschwindet nur die Farbe.
        if (extra && rule.color) edit(i, { color: undefined, blink: undefined });
        else save(rules.filter((_, n) => n !== i));
      });
      const blink = h("input");
      blink.type = "checkbox";
      blink.checked = !!rule.blink;
      blink.addEventListener("change", () => edit(i, { blink: blink.checked || undefined }));
      const label = h("label", "", blink);
      label.append("Blinken");
      return h(
        "div",
        "rule",
        h("header", "", txt("span", "", describeRule(hass, rule, entity)), remove),
        this._dots(rule.color, (color) => edit(i, { color })),
        label
      );
    });

    const add = (rule) => {
      const next = { ...rule, color: rule.color || "#2e7d32" };
      this._shown = { path: path.join(), rule: next };
      save([...rules, next]);
    };
    const adder = [];
    if (entity && isNumeric(hass.states[entity])) {
      const input = h("input", "search");
      input.type = "number";
      input.step = "any";
      input.placeholder = "Zahl";
      input.setAttribute("aria-label", "Grenzwert");
      const btn = (label, key) => {
        const b = txt("button", "chip", label);
        b.addEventListener("click", () => input.value !== "" && add({ [key]: Number(input.value) }));
        return b;
      };
      adder.push(txt("h3", "", "Farbe ab einem Wert"), h("div", "num", input, btn("Wenn darüber", "above"), btn("Wenn darunter", "below")));
    } else if (entity) {
      const used = rules.filter((r) => !r.entity && !r.attribute).flatMap((r) => list(r.state).flatMap((s) => String(s).split(",").map((x) => x.trim())));
      const free = statesOf(hass, entity).filter((s) => !used.includes(s));
      if (free.length)
        adder.push(
          txt("h3", "", "Farbe für anderen Zustand"),
          h(
            "div",
            "chips",
            ...free.map((s) => {
              const b = txt("button", "chip", `+ ${stateText(hass, entity, s)}`);
              b.addEventListener("click", () => add({ state: s }));
              return b;
            })
          )
        );
    } else {
      adder.push(
        this._row("mdi:devices", "Gerät verbinden", "Damit die Farbe zu einem Zustand wechseln kann", () =>
          this._go("device", {
            title: "Farbe richtet sich nach …",
            pick: (id) => {
              this._stack.pop();
              this._set([...path, "entity"], id);
            },
          })
        )
      );
      if (kind === "room")
        adder.push(
          this._row("mdi:lightbulb-group", "Wenn Licht im Raum an ist", "Bereich aus Home Assistant wählen", () =>
            this._go("area", {
              pick: (area) => {
                this._stack.pop();
                add({ area, state: "on", color: active });
              },
            })
          )
        );
    }
    return {
      title: "Farben",
      content: [
        preview,
        h("div", "rule", h("header", "", txt("span", "", "Normal")), this._dots(c.color, (color) => {
          this._shown = undefined;
          this._set([...path, "color"], color);
        }, kind === "card" ? (c.style === "glass" ? "Keine" : undefined) : kind === "sub" ? "Wie die Karte" : "Wie die Leiste")),
        ...blocks,
        ...adder,
      ],
    };
  }

  /* --- Seiten: Sub-Button --- */

  _page_addsub({ path }) {
    const c = this._get(path);
    const hass = this._hass;
    const append = (sub, page = "sub", extra = {}) => {
      const n = list(this._get(path).sub_buttons).length;
      this._stack.pop();
      this._stack.push({ name: "sub", path: [...path, "sub_buttons", n] });
      if (page !== "sub") this._stack.push({ name: page, path: [...path, "sub_buttons", n], ...extra });
      this._set([...path, "sub_buttons"], [...list(this._get(path).sub_buttons), sub]);
    };
    const existing = list(c.sub_buttons).map((s) => JSON.stringify(s.tap_action));
    const rowsFor = (entity) =>
      actionsFor(hass, entity).map((a) => {
        const sub = subFor(entity, a);
        return this._row(a.icon, a.label, existing.includes(JSON.stringify(sub.tap_action)) ? "schon vorhanden" : "", () => append(sub), { end: "mdi:plus" });
      });
    const own = c.entity ? rowsFor(c.entity) : [];
    return {
      title: "Was soll der Sub-Button tun?",
      content: [
        own.length && txt("h3", "", `Für ${c.name || entityName(hass, c.entity)}`),
        ...own,
        own.length && txt("h3", "", "Etwas anderes"),
        this._row("mdi:power-plug-outline", "Anderes Gerät steuern", "Licht, Taster, Szene …", () =>
          this._go("device", {
            title: "Welches Gerät?",
            filter: (id) => !!actionsFor(hass, id).length,
            pick: (id) => {
              const actions = actionsFor(hass, id);
              this._stack.pop();
              if (actions.length > 1) return this._go("pickaction", { entity: id, add: (sub) => (this._stack.pop(), append(sub)) });
              return append({ ...subFor(id, actions[0]), entity: id });
            },
          })
        ),
        this._row("mdi:window-maximize", "Pop-up öffnen", "Eigenes Fenster gestalten", () =>
          append({ icon: "mdi:dots-horizontal", popup: { style: "glass", cards: [] } }, "popup")
        ),
        this._row("mdi:file-document-outline", "Zu einer Seite springen", "Dashboard oder Ansicht", () =>
          append({ icon: "mdi:arrow-right-bold", tap_action: { action: "navigate", navigation_path: "" } }, "navigate")
        ),
      ],
    };
  }

  _page_pickaction({ entity, add }) {
    return {
      title: entityName(this._hass, entity),
      content: actionsFor(this._hass, entity).map((a) =>
        this._row(a.icon, a.label, "", () => add({ ...subFor(entity, a), entity }), { end: "mdi:plus" })
      ),
    };
  }

  _page_navigate({ path }) {
    const tap = [...path, "tap_action"];
    return {
      title: "Wohin springen?",
      content: [
        this._form([{ name: "navigation_path", selector: { navigation: {} } }], this._get(tap) || {}, (v) =>
          this._set(tap, { action: "navigate", navigation_path: v.navigation_path || "" }, false)
        ),
      ],
    };
  }

  _page_sub({ path }) {
    const s = this._get(path);
    if (!s) return { title: "Sub-Button", content: [] };
    const cardPath = path.slice(0, -2);
    const [key, index] = path.slice(-2);
    const listPath = path.slice(0, -1);
    const confirm = h("input");
    confirm.type = "checkbox";
    confirm.checked = !!s.confirmation;
    confirm.addEventListener("change", () => this._set([...path, "confirmation"], confirm.checked || undefined));
    const check = h("label", "check", confirm);
    check.append("Vorher nachfragen (zweimal tippen)");
    const nav = s.tap_action && s.tap_action.action === "navigate";
    return {
      title: s.name || "Sub-Button",
      content: [
        this._cardPreview(cardPath, {
          selected: `${key},${index}`,
          onEdit: (k, i) => {
            if (k !== "main" && k !== "plus") this._replace("sub", { path: [...cardPath, k, i] });
          },
        }),
        this._row("mdi:format-text", "Symbol und Text", s.name || "Nur Symbol", () => this._go("name", { path })),
        this._row("mdi:palette", "Farben", list(s.color_rules).length ? "Wechselt mit dem Zustand" : s.color ? colorName(s.color) : "Wie die Karte", () =>
          this._go("colors", { path, kind: "sub" })
        ),
        nav && this._row("mdi:file-document-outline", "Ziel", s.tap_action.navigation_path || "Noch nicht gewählt", () => this._go("navigate", { path })),
        this._row("mdi:window-maximize", "Pop-up", this._popupInfo(s.popup), () => this._go("popup", { path })),
        check,
        this._move(listPath, index, this._get(listPath).length),
        this._more(BUTTON_SCHEMA, path),
        this._delete("Sub-Button löschen", () => {
          this._stack.pop();
          const rest = this._get(listPath).filter((_, i) => i !== index);
          this._set(listPath, rest.length ? rest : undefined);
        }),
      ],
    };
  }

  /* --- Seiten: Pop-up gestalten --- */

  _popupInfo(popup) {
    if (!popup) return "Keins";
    const n = list(popup.cards).length;
    return popup.area ? "Zeigt alle Geräte eines Raums" : n ? `${n} ${n === 1 ? "Teil" : "Teile"}` : "Noch leer";
  }

  /** Alle anderen Pop-ups dieser Karte, zum Kopieren. */
  _otherPopups(path) {
    const found = [];
    const walk = (node, at, label) => {
      if (!node || typeof node !== "object") return;
      if (node.popup && list(node.popup.cards).length && at.join() !== path.join()) found.push({ label: node.name || label, popup: node.popup });
      ["rooms", "sub_buttons", "expand_buttons", "cards"].forEach((k) => list(node[k]).forEach((n, i) => walk(n, [...at, k, i], `Button ${i + 1}`)));
    };
    walk(this._config, [], "Karte");
    return found;
  }

  _createPopup(path, popup) {
    const next = { ...this._get(path) };
    const tap = next.tap_action;
    // Ein bisheriger Sprung zu einem #Pop-up würde das neue Fenster sonst verdecken.
    if (!next.popup && tap && tap.action === "navigate" && String(tap.navigation_path).startsWith("#")) delete next.tap_action;
    next.popup = popup;
    this._set(path, next);
  }

  _popupStart(path) {
    const others = this._otherPopups(path);
    return [
      txt("p", "hint", "Noch kein Pop-up. Womit möchtest du anfangen? Du kannst danach alles ändern."),
      this._row("mdi:auto-fix", "Mit den Geräten eines Raums", "Vorschlag zum Umbauen", () =>
        this._go("area", {
          pick: (area) => {
            this._stack.pop();
            this._createPopup(path, { ...((this._get(path) || {}).popup || {}), ...suggestPopup(this._hass, area) });
          },
        })
      ),
      this._row("mdi:plus-box-outline", "Leer", "Alles selbst zusammenstellen", () => this._createPopup(path, { style: "glass", cards: [] })),
      others.length &&
        this._row("mdi:content-copy", "Kopie eines anderen Pop-ups", others.map((o) => o.label).join(", "), () => this._go("copy", { path })),
    ];
  }

  _page_copy({ path }) {
    return {
      title: "Welches Pop-up kopieren?",
      content: [
        list(((this._get(path) || {}).popup || {}).cards).length && txt("p", "note", "Der bisherige Inhalt dieses Pop-ups wird ersetzt."),
        ...this._otherPopups(path).map((o) =>
          this._row("mdi:window-maximize", o.label, this._popupInfo(o.popup), () => {
            const { title: _t, icon: _i, ...copy } = JSON.parse(JSON.stringify(o.popup));
            this._stack.pop();
            this._createPopup(path, copy);
          })
        ),
      ],
    };
  }

  _page_popup({ path }) {
    const owner = this._get(path) || {};
    return {
      title: `Pop-up${owner.name ? `: ${owner.name}` : ""}`,
      content: owner.popup ? [...this._columnRows(path), this._designer(path), ...this._popupRows(path)] : this._popupStart(path),
    };
  }

  _popupRows(path) {
    const owner = this._get(path);
    const p = owner.popup;
    const isRoom = path[path.length - 2] === "rooms";
    const position = p.position || (isRoom ? "button" : "center");
    const busy = owner.tap_action && !["popup", "none"].includes(owner.tap_action.action);
    return [
      busy &&
        h("div", "note", txt("span", "", "Antippen hat hier schon eine Aufgabe, das Pop-up öffnet sich deshalb bei langem Drücken. "), (() => {
          const b = txt("button", "chip", "Lieber beim Antippen öffnen");
          b.addEventListener("click", () => this._set([...path, "tap_action"], undefined));
          return b;
        })()),
      txt("h3", "", "Aussehen"),
      this._segment([["glass", "Glas"], [undefined, "Farbig"]], p.style, (v) =>
        // Die eigenen Karten im Pop-up ziehen mit um.
        this._set([...path, "popup"], setAt({ ...p, cards: list(p.cards).map((c) => restyle(c, v)) }, ["style"], v))
      ),
      txt("h3", "", "Einstellungen"),
      this._row("mdi:pencil", "Kopfzeile", "Titel, Farbe und Messwerte", () => this._go("popuphead", { path })),
      this._row("mdi:arrow-expand-all", "Größe und Position", popupColumns(p) > 1 ? "Richtet sich nach den Spalten" : position === "button" ? "Direkt am Button" : "In der Mitte", () => this._go("popupsize", { path })),
      this._otherPopups(path).length > 0 && this._row("mdi:content-copy", "Aus anderem Pop-up kopieren", "", () => this._go("copy", { path })),
      this._delete("Pop-up entfernen", () => this._set([...path, "popup"], undefined)),
    ];
  }

  /* --- Spalten im Pop-up --- */

  _columnRows(path) {
    const at = [...path, "popup"];
    const p = this._get(at);
    const n = popupColumns(p);
    const cards = list(p.cards);
    return [
      txt("h3", "", "Spalten auf Computer und Tablet"),
      this._segment([[1, "1"], [2, "2"], [3, "3"]], n, (v) => {
        const now = list(this._get(at).cards);
        // Beim ersten Mal, oder wenn sonst rechts nichts stünde, verteilt die Karte alles selbst.
        const spread = v > 1 && now.length > 1 && !now.some((c) => ownColumn(c) === v);
        this._set(at, { ...this._get(at), columns: v > 1 ? v : undefined, ...(spread ? { cards: spreadColumns(now, v) } : {}) });
      }),
      txt("p", "hint", n > 1 ? "Ziehe die Abschnitte dorthin, wo sie stehen sollen, oder tippe sie an. Auf dem Handy steht alles untereinander." : "Mit 3 Spalten nimmt das Pop-up drei Viertel des Bildschirms ein. Auf dem Handy steht immer alles untereinander."),
      n > 1 && cards.length > 0 && this._columnPanel(at, n),
    ];
  }

  _sectionName(cards, group) {
    const c = cards[group[0]];
    const kind = { [LIGHTS]: ["Lichterliste", "mdi:lightbulb-group"], [WINDOWS]: ["Fenster und Türen", "mdi:window-closed-variant"], [HEATING]: ["Heizung", "mdi:radiator"], [CALENDAR]: ["Kalender", "mdi:calendar"], [PERSON]: ["Person", "mdi:account"], [STACK]: ["Querstapel", "mdi:view-column"] }[c.type] || [];
    const sub = list(c.sub_buttons)[0];
    const st = this._hass.states[c.entity];
    return { icon: c.icon || kind[1] || (sub && sub.icon) || (st && st.attributes.icon) || (isHeader(c) ? "mdi:minus" : "mdi:gesture-tap-button"), name: c.name || c.title || c.heading || (c.entity && entityName(this._hass, c.entity)) || kind[0] || (sub && (sub.name || entityName(this._hass, sub.entity))) || "Karte" };
  }

  /** Die Abschnitte nebeneinander, zum Umsortieren. */
  _columnPanel(at, n) {
    const cards = list(this._get(at).cards);
    const layout = COLUMN_NAMES[n].map((_, i) => sectionsOf(cards, cards.map((_c, k) => k).filter((k) => columnOf(cards[k], n) === i + 1)));
    const save = (next) => this._set([...at, "cards"], next.flatMap((groups, i) => groups.flat().map((k) => withColumn(cards[k], i + 1))));
    const panel = h("div", "columns");
    const mark = h("div", "mark");
    const boxes = layout.map((groups, c) => {
      const box = h("div", "column", txt("b", "", COLUMN_NAMES[n][c]));
      groups.forEach((group) => {
        const { icon, name } = this._sectionName(cards, group);
        const row = h("button", "part", ico(icon), txt("span", "", name));
        row.group = group;
        row.addEventListener("click", () => this._go("section", { at, index: group[0] }));
        this._dragPart(row, panel, mark, (column, before) => {
          const next = layout.map((g) => g.filter((x) => x !== group));
          const to = before ? next[column].indexOf(before) : next[column].length;
          next[column].splice(to < 0 ? next[column].length : to, 0, group);
          save(next);
        });
        box.append(row);
      });
      return box;
    });
    panel.style.setProperty("--n", n);
    panel.append(...boxes);
    return panel;
  }

  /** Ziehen über Spalten hinweg. Eine Linie zeigt, wo das Teil landet. */
  _dragPart(row, panel, mark, drop) {
    row.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      const start = [e.clientX, e.clientY];
      let active = false;
      let target;
      const begin = () => {
        active = true;
        row.classList.add("drag");
        row.setPointerCapture(e.pointerId);
      };
      // Mit der Maus sofort, mit dem Finger erst nach kurzem Halten, sonst ließe sich nicht scrollen.
      const mouse = e.pointerType === "mouse";
      const timer = mouse ? undefined : setTimeout(begin, 300);
      const move = (ev) => {
        const far = Math.hypot(ev.clientX - start[0], ev.clientY - start[1]) > 8;
        if (!active) {
          if (far && mouse) begin();
          else if (far) clearTimeout(timer);
          if (!active) return;
        }
        const boxes = [...panel.children];
        const column = boxes.findIndex((b) => {
          const r = b.getBoundingClientRect();
          return ev.clientX >= r.left - 5 && ev.clientX <= r.right + 5;
        });
        if (column < 0) return;
        const before = [...boxes[column].querySelectorAll(".part")].find((x) => {
          const r = x.getBoundingClientRect();
          return x !== row && ev.clientY < r.top + r.height / 2;
        });
        target = [column, before && before.group];
        if (before) before.before(mark);
        else boxes[column].append(mark);
      };
      const hold = (ev) => active && ev.preventDefault();
      const end = (ev) => {
        clearTimeout(timer);
        row.removeEventListener("pointermove", move);
        row.removeEventListener("pointerup", end);
        row.removeEventListener("pointercancel", end);
        row.removeEventListener("touchmove", hold);
        mark.remove();
        row.classList.remove("drag");
        if (!active) return;
        const stop = (x) => {
          x.stopPropagation();
          x.preventDefault();
        };
        window.addEventListener("click", stop, { capture: true, once: true });
        setTimeout(() => {
          window.removeEventListener("click", stop, { capture: true });
          if (target && ev.type === "pointerup") drop(...target);
        }, 50);
      };
      row.addEventListener("pointermove", move);
      row.addEventListener("pointerup", end);
      row.addEventListener("pointercancel", end);
      row.addEventListener("touchmove", hold, { passive: false });
    });
    row.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  /** Ein Abschnitt, angetippt: Spalte und Platz ohne Ziehen wählen. */
  _page_section({ at, index }) {
    const n = popupColumns(this._get(at));
    const cards = list(this._get([...at, "cards"]));
    const column = columnOf(cards[index], n);
    const groups = sectionsOf(cards, cards.map((_, k) => k).filter((k) => columnOf(cards[k], n) === column));
    const pos = groups.findIndex((g) => g[0] === index);
    const group = groups[pos] || [index];
    // Neue Reihenfolge schreiben und den Abschnitt danach wiederfinden.
    const save = (order, move) => {
      const next = order.map((k) => (move && group.includes(k) ? withColumn(cards[k], move) : cards[k]));
      this._stack[this._stack.length - 1].index = order.indexOf(index);
      this._set([...at, "cards"], next);
    };
    const others = cards.map((_, k) => k).filter((k) => !group.includes(k));
    const step = (label, by) => {
      const b = txt("button", "", label);
      const other = groups[pos + by];
      b.disabled = !other;
      b.addEventListener("click", () => {
        const to = by < 0 ? others.indexOf(other[0]) : others.indexOf(other[other.length - 1]) + 1;
        save([...others.slice(0, to), ...group, ...others.slice(to)]);
      });
      return b;
    };
    return {
      title: this._sectionName(cards, group).name,
      content: [
        txt("h3", "", "Spalte"),
        this._segment(COLUMN_NAMES[n].map((name, i) => [i + 1, name]), column, (v) => v !== column && save([...others, ...group], v)),
        txt("h3", "", "Platz in der Spalte"),
        h("div", "pair", step("Weiter nach oben", -1), step("Weiter nach unten", 1)),
        group.length > 1 && txt("p", "hint", `Gilt für die Überschrift und alles darunter, zusammen ${group.length} Teile.`),
      ],
    };
  }

  /** Das Pop-up so, wie es später aussieht. Jedes Teil lässt sich antippen und verschieben. */
  _designer(path, selected) {
    const owner = this._get(path);
    const p = owner.popup;
    const cardsPath = [...path, "popup", "cards"];
    const st = owner.entity && this._hass.states[owner.entity];
    const isRoom = path[path.length - 2] === "rooms";
    const head = h("button", "", ico(p.icon || owner.icon || (st && st.attributes.icon) || "mdi:window-maximize"),
      txt("span", "", p.title || owner.name || (st && st.attributes.friendly_name) || "Pop-up"), ico("mdi:pencil"));
    const color = p.color || owner.color || (isRoom && this._config.color) || BLUE;
    head.style.background = cssColor(color);
    head.style.color = textOn(color, this);
    head.addEventListener("click", () => this._go("popuphead", { path }));
    const grid = h("div", "grid");
    if (p.style === "glass" && !p.color) head.style.background = head.style.color = "";
    list(p.sub_buttons).forEach((b) => {
      const chip = h("em", "", ico(b.icon || "mdi:circle-small"));
      chip.append(b.show_state && b.entity ? resolveText(this._hass, { entity: b.entity }) : b.name || "");
      head.lastChild.before(chip);
    });
    const box = h("div", `design ${p.style === "glass" ? "glass" : ""}`, head, grid);
    if (p.area) {
      const area = this._hass.areas && this._hass.areas[p.area];
      const b = txt("button", "chip", "Selbst gestalten");
      b.addEventListener("click", () => {
        const { area: id, ...rest } = this._get([...path, "popup"]);
        const made = suggestPopup(this._hass, id);
        this._set([...path, "popup"], { ...rest, ...made, cards: [...made.cards, ...list(rest.cards)] });
      });
      const note = h("div", "note", txt("span", "", `Zeigt automatisch alle Geräte aus ${area ? area.name : p.area}. `), b);
      note.style.gridColumn = "1 / -1";
      grid.append(note);
    }
    const n = popupColumns(p);
    let cells;
    if (n > 1) {
      // Die Spalten stehen im Editor untereinander, dort ist es für drei zu schmal.
      const cards = list(p.cards);
      const only = selected === undefined ? undefined : columnOf(cards[selected], n);
      cells = COLUMN_NAMES[n].flatMap((name, i) => {
        if (only && only !== i + 1) return [];
        const part = h("div", "grid");
        box.append(txt("h4", "colname", name), part);
        return this._fillGrid(part, cardsPath, selected, undefined, { column: i + 1, indexes: cards.map((_, k) => k).filter((k) => columnOf(cards[k], n) === i + 1) });
      });
      if (!grid.childElementCount) grid.remove();
    } else cells = this._fillGrid(grid, cardsPath, selected);
    return h("div", "", box, selected === undefined && cells.length ? txt("p", "hint", "Antippen zum Ändern, gedrückt halten zum Verschieben.") : null);
  }

  /** Echte, aber nicht bedienbare Karten zum Antippen und Verschieben. n = Spalten eines Querstapels. */
  _fillGrid(grid, cardsPath, selected, n, part) {
    const span = (cfg) => (n ? "" : `span ${columnsOf(cfg)}`);
    const indexes = part ? part.indexes : list(this._get(cardsPath)).map((_, i) => i);
    const cells = indexes.map((i) => {
      const cfg = this._get([...cardsPath, i]);
      const cell = h("div", `cell ${selected === i ? "sel" : ""}`);
      cell.style.gridColumn = span(cfg);
      cell.tabIndex = 0;
      cell.setAttribute("role", "button");
      cell.setAttribute("aria-label", `${cfg.name || cfg.heading || cfg.type} bearbeiten`);
      const open = () => this[selected === undefined ? "_go" : "_replace"]("part", { path: [...cardsPath, i] });
      cell.addEventListener("click", open);
      cell.addEventListener("keydown", (e) => e.key === "Enter" && open());
      return cell;
    });
    const plus = h("button", "plus", ico("mdi:plus"));
    if (n) plus.style.gridColumn = "auto";
    else plus.append("Hinzufügen");
    plus.setAttribute("aria-label", "Hinzufügen");
    plus.addEventListener("click", () => this._go("addpart", { path: cardsPath, ...(part ? { column: part.column } : {}) }));
    grid.append(...cells, ...(selected === undefined ? [plus] : []));
    sortable(cells, (order) => {
      const items = this._get(cardsPath);
      const next = [...items];
      order.forEach((from, to) => (next[indexes[to]] = items[indexes[from]]));
      this._set(cardsPath, next);
    });

    window.loadCardHelpers().then((helpers) => {
      cells.forEach((cell, at) => {
        const i = indexes[at];
        const mount = () => {
          const cfg = this._get([...cardsPath, i]);
          if (!cfg) return;
          const card = helpers.createCardElement(n ? stackConfig(this._get(cardsPath.slice(0, -1)), cfg) : cfg);
          if (n) stackCard(card, n);
          else card.toggleAttribute("compact", columnsOf(cfg) <= 3);
          card.setAttribute("inert", "");
          card.hass = this._hass;
          card.addEventListener("ll-rebuild", (e) => (e.stopPropagation(), mount()), { once: true });
          cell.style.gridColumn = span(cfg);
          cell.replaceChildren(card);
        };
        mount();
        this._live.push((hass) => cell.firstChild && (cell.firstChild.hass = hass));
        if (selected === i || n) this._refresh.push(mount);
      });
    });
    return cells;
  }

  /* --- Seiten: Querstapel --- */

  _stackGrid(path, selected) {
    const c = this._get(path);
    const n = stackColumns(c);
    const grid = h("div", "grid stack");
    grid.style.gridTemplateColumns = `repeat(${n}, minmax(0, 1fr))`;
    this._fillGrid(grid, [...path, "cards"], selected, n);
    return h("div", `design ${c.style === "glass" ? "glass" : ""}`, grid);
  }

  _page_stack({ path }) {
    const c = this._get(path);
    return {
      title: path.length ? "Querstapel" : "Dein Querstapel",
      back: !path.length && !list(c.cards).length ? this._toKinds() : undefined,
      content: [
        this._stackGrid(path),
        txt("p", "hint", list(c.cards).length ? "Antippen zum Ändern, gedrückt halten zum Verschieben." : "Tippe auf das Plus und wähle ein Gerät."),
        txt("h3", "", "Nebeneinander"),
        this._segment([2, 3, 4, 5].map((n) => [n, String(n)]), stackColumns(c), (n) => this._set([...path, "columns"], n)),
        txt("h3", "", "Aussehen"),
        this._segment([["glass", "Glas"], [undefined, "Farbig"]], c.style, (v) => this._set(path, restyle({ ...c, type: STACK }, v))),
        ...this._sizePick("Größe der Buttons", path, "size"),
        path.length > 0 && this._widthAndPlace(path),
      ],
    };
  }

  _page_popuphead({ path }) {
    const at = [...path, "popup"];
    const p = this._get(at);
    return {
      title: "Kopfzeile",
      content: [
        this._form([{ name: "title", selector: { text: {} } }, { name: "icon", selector: { icon: {} } }], p, (v) => this._set(at, v, false)),
        txt("h3", "", "Farbe"),
        this._dots(p.color, (color) => this._set([...at, "color"], color), p.style === "glass" ? "Glas" : "Wie der Button"),
        txt("h3", "", "Felder rechts, z. B. Temperatur"),
        ...list(p.sub_buttons).map((b, i) =>
          this._row(b.icon || "mdi:gesture-tap", b.name || entityName(this._hass, b.entity) || "Feld", "", () => this._go("sub", { path: [...at, "sub_buttons", i] }))
        ),
        this._row("mdi:plus", "Feld hinzufügen", "Messwert oder Gerät", () =>
          this._go("device", {
            title: "Was soll oben stehen?",
            pick: (entity) => {
              const icon = { temperature: "mdi:thermometer", humidity: "mdi:water-percent" }[(this._hass.states[entity].attributes || {}).device_class];
              this._stack.pop();
              const action = defaultAction(entity).action === "none" ? { tap_action: { action: "more-info" } } : {};
              this._set([...at, "sub_buttons"], [...list(p.sub_buttons), { entity, icon: icon || "mdi:information-outline", show_state: true, ...action }]);
            },
          })
        , { end: "" }),
      ],
    };
  }

  _page_popupsize({ path }) {
    const at = [...path, "popup"];
    const p = this._get(at);
    const isRoom = path[path.length - 2] === "rooms";
    return {
      title: "Größe und Position",
      content: [
        popupColumns(p) > 1 && txt("p", "note", "Mit mehreren Spalten öffnet sich das Pop-up immer groß in der Mitte. Das hier gilt nur bei einer Spalte."),
        txt("h3", "", "Wo soll es aufgehen?"),
        this._segment([["button", "Direkt am Button"], ["center", "In der Mitte"]], p.position || (isRoom ? "button" : "center"), (v) =>
          this._set([...at, "position"], v)
        ),
        txt("p", "hint", "Auf dem Handy öffnet es sich immer in der Mitte."),
        txt("h3", "", "Breite"),
        this._segment([[360, "Klein"], [undefined, "Mittel"], [720, "Groß"], [1000, "Sehr groß"]], p.width, (v) => this._set([...at, "width"], v)),
      ],
    };
  }

  _page_addpart({ path, column }) {
    const hass = this._hass;
    const glass = this._get([...path.slice(0, -1), "style"]) === "glass";
    const inStack = path[path.length - 2] !== "popup";
    const append = (raw, page = "part") => {
      const styled = glass && isOwnCard(raw) ? glassy(raw) : raw;
      const card = column ? withColumn(styled, column) : styled;
      if (inStack) {
        // Zurück zum Stapel, damit gleich der nächste Button folgen kann.
        delete card.grid_options;
        this._stack.pop();
        this._set(path, [...list(this._get(path)), card]);
        return;
      }
      const n = list(this._get(path)).length;
      this._stack.pop();
      this._stack.push({ name: page, path: [...path, n] });
      this._set(path, [...list(this._get(path)), card]);
    };
    const device = (title, filter, make) => () =>
      this._go("device", {
        title,
        filter,
        pick: (id) => {
          this._stack.pop();
          append(make(id));
        },
      });
    const switchable = (id) => defaultAction(id).action !== "none";
    const other = this._row("mdi:view-dashboard-outline", "Andere Karte", "Alle Karten aus Home Assistant", () => this._go("picker", { add: (card) => (this._stack.pop(), append({ ...card })) }));
    const add = {
      button: device("Button für welches Gerät?", undefined, (id) =>
        inStack ? { ...suggestCard(hass, id, true), ...(switchable(id) ? {} : { tap_action: { action: "more-info" } }) } : withWidth(suggestCard(hass, id), 12)
      ),
      stack: () => append({ type: STACK, columns: 4, cards: [] }),
      lights: () => append({ type: LIGHTS }),
      calendar: () => append(inStack ? { type: CALENDAR } : { type: CALENDAR, view: "month" }),
      windows: () => append({ type: WINDOWS }),
      person: () => {
        if (!inStack) return append({ type: PERSON, grid_options: { columns: 6 } });
        const n = list(this._get(path)).length;
        append({ type: PERSON });
        this._go("part", { path: [...path, n] });
      },
      heating: () => {
        // Im Pop-up eines Raums gleich dessen Heizung vorschlagen.
        const owner = this._get(path.slice(0, -2)) || {};
        const area = countArea(owner) || (Object.values(hass.areas || {}).find((a) => a.name === owner.name) || {}).area_id;
        const entity = area && membersOf(hass, "heating", { area })[0];
        append({ type: HEATING, ...(entity ? { entity } : {}) });
      },
      slider: device("Was möchtest du regeln?", (id, st) => !!sliderOf(st), (id) => ({ ...suggestCard(hass, id, true), slider: true, ...(domainOf(id) === "light" ? { secondary: "last_changed" } : {}) })),
      gauge: device("Welcher Wert?", (id, st) => isNumeric(st), (id) => withWidth({ type: "custom:tafel-card", entity: id, name: entityName(hass, id), layout: "gauge", ...(glass ? {} : { color: BLUE }) }, 3)),
      separator: () => append({ type: "custom:tafel-card", layout: "separator", icon: "mdi:shape", name: "Überschrift" }),
    };
    const pick = (key) => add[key]();
    const blank = this._row("mdi:gesture-tap", "Leerer Button", "Ohne Gerät, zum Selbstbauen", () => append({ type: "custom:tafel-card", name: "Mein Button", icon: "mdi:star", color: BLUE }));
    return {
      title: "Was möchtest du hinzufügen?",
      content: inStack
        ? [this._kinds(["button", "gauge", "person", "calendar"], pick), blank, other]
        : [
            this._kinds(["button", "stack", "slider", "person", "calendar", "lights", "heating", "windows", "gauge", "separator"], pick),
            this._row("mdi:lightbulb", "Schalter", "Klein, Antippen schaltet direkt", device("Welches Gerät schalten?", switchable, (id) => withWidth(suggestCard(hass, id, true), 6))),
            this._row("mdi:thermometer", "Messwert", "Temperatur, Fenster, Strom …", device("Welcher Messwert?", (id) => ["sensor", "binary_sensor"].includes(domainOf(id)), (id) => withWidth(suggestCard(hass, id, true), 6))),
            this._row("mdi:cctv", "Kamera", "Livebild", device("Welche Kamera?", (id) => domainOf(id) === "camera", (id) => ({ type: "picture-entity", entity: id, camera_view: "live", show_name: false, show_state: false }))),
            this._row("mdi:chart-line", "Verlauf", "Die letzten 24 Stunden als Diagramm", device("Verlauf von welchem Gerät?", undefined, (id) => ({ type: "history-graph", entities: [{ entity: id }], hours_to_show: 24 }))),
            blank,
            other,
          ],
    };
  }

  _page_picker({ add }) {
    const slot = h("div");
    loadCardEditors().then(() => {
      const el = document.createElement("hui-card-picker");
      el.hass = this._hass;
      el.lovelace = this._lovelace;
      el.addEventListener("config-changed", (ev) => {
        ev.stopPropagation();
        add(ev.detail.config);
      });
      slot.append(el);
    });
    return { title: "Andere Karte", content: [slot] };
  }

  _widthAndPlace(path) {
    const index = path[path.length - 1];
    const listPath = path.slice(0, -1);
    const c = this._get(path);
    const inPopup = path[path.length - 3] === "popup";
    const all = this._get(listPath);
    const n = inPopup ? popupColumns(this._get(path.slice(0, -2))) : 1;
    return [
      ...(inPopup
        ? [txt("h3", "", "Breite im Pop-up"), this._segment([[3, "Viertel"], [6, "Halb"], [12, "Ganz"]], columnsOf(c), (v) => this._set(path, withWidth(c, v)))]
        : []),
      ...(n > 1 ? [txt("h3", "", "Spalte auf Computer und Tablet"), this._segment(COLUMN_NAMES[n].map((name, i) => [i + 1, name]), columnOf(c, n), (v) => this._set(path, withColumn(c, v)))] : []),
      ...this._move(listPath, index, all.length, all.map((_, i) => i).filter((i) => columnOf(all[i], n) === columnOf(c, n))),
      this._delete(inPopup ? "Aus dem Pop-up entfernen" : "Aus dem Querstapel entfernen", () => {
        this._stack.pop();
        this._set(path, undefined);
      }),
    ];
  }

  _page_part({ path }) {
    const c = this._get(path);
    if (!c) return { title: "", content: [] };
    if (c.type === "custom:tafel-card") return this._page_card({ path });
    if (c.type === STACK) return this._page_stack({ path });
    if (c.type === LIGHTS) return this._page_lights({ path });
    if (c.type === WINDOWS) return this._page_windows({ path });
    if (c.type === HEATING) return this._page_heating({ path });
    if (c.type === PERSON) return this._page_person({ path });
    if (c.type === NOTICES) return this._page_notices({ path });
    if (c.type === CALENDAR) return this._page_calendar({ path });
    const slot = h("div");
    loadCardEditors().then(() => {
      const el = document.createElement("hui-card-element-editor");
      el.hass = this._hass;
      el.lovelace = this._lovelace;
      el.value = c;
      this._live.push((hass) => (el.hass = hass));
      el.addEventListener("config-changed", (ev) => {
        ev.stopPropagation();
        const next = ev.detail.config;
        // Während des Tippens im Code-Editor kann der Inhalt kurz ungültig sein.
        if (!next || ev.detail.error) return;
        el.value = next;
        this._set(path, next, false);
      });
      slot.append(el);
    });
    return {
      title: "Karte anpassen",
      content: [
        path[path.length - 3] === "popup" ? this._designer(path.slice(0, -3), path[path.length - 1]) : this._stackGrid(path.slice(0, -2), path[path.length - 1]),
        ...this._widthAndPlace(path), txt("h3", "", "Inhalt"), slot],
    };
  }

  /* --- Seiten: Räume --- */

  _areas() {
    return Object.values(this._hass.areas || {}).sort((a, b) => a.name.localeCompare(b.name));
  }

  _page_area({ pick }) {
    const areas = this._areas();
    return {
      title: "Welcher Raum?",
      content: areas.length
        ? areas.map((a) => {
            const n = areaCards(this._hass, a.area_id).length;
            return this._row(roomIcon(a), a.name, `${n} ${n === 1 ? "Gerät" : "Geräte"}`, () => pick(a.area_id));
          })
        : [txt("p", "note", "In Home Assistant sind noch keine Bereiche angelegt. Das geht unter Einstellungen, Bereiche.")],
    };
  }

  _page_areas({ first }) {
    this._picked = this._picked || new Set();
    const names = first ? [] : list(this._config.rooms).map((r) => r && r.name);
    const areas = this._areas().filter((a) => !names.includes(a.name));
    const fill = this._fill !== false;
    const make = (a, fill) => ({
      name: a.name,
      icon: roomIcon(a),
      color_rules: [{ area: a.area_id, state: "on", color: this._config.active_color || YELLOW }],
      popup: fill ? suggestPopup(this._hass, a.area_id) : { style: "glass", cards: [] },
    });
    const finish = (rooms) => {
      this._picked = undefined;
      this._stack = [];
      this._set(["rooms"], [...(first ? [] : list(this._config.rooms)), ...rooms]);
    };
    const check = h("input");
    check.type = "checkbox";
    check.checked = fill;
    check.addEventListener("change", () => (this._fill = check.checked));
    const label = h("label", "check", check);
    label.append("Pop-ups mit den Geräten des Raums vorfüllen");
    const go = txt("button", "main", this._picked.size ? `${this._picked.size} ${this._picked.size === 1 ? "Raum" : "Räume"} hinzufügen` : "Räume auswählen");
    go.disabled = !this._picked.size;
    go.addEventListener("click", () => {
      finish(areas.filter((a) => this._picked.has(a.area_id)).map((a) => make(a, check.checked)));
    });
    return {
      title: "Welche Räume?",
      back: first ? this._toKinds() : undefined,
      content: [
        ...areas.map((a) => {
          const on = this._picked.has(a.area_id);
          const n = areaCards(this._hass, a.area_id).length;
          const row = this._row(roomIcon(a), a.name, `${n} ${n === 1 ? "Gerät" : "Geräte"}`, () => {
            this._picked[on ? "delete" : "add"](a.area_id);
            this._render();
          }, { cls: on ? "on" : "", end: on ? "mdi:check-circle" : "mdi:circle-outline" });
          row.setAttribute("aria-pressed", String(on));
          return row;
        }),
        areas.length ? label : txt("p", "note", "Keine weiteren Bereiche in Home Assistant gefunden."),
        areas.length > 0 && go,
        this._row("mdi:pencil-plus", "Raum von Hand anlegen", "Ohne Bereich aus Home Assistant", () => {
          const n = first ? 0 : list(this._config.rooms).length;
          finish([{ name: "Neuer Raum", icon: "mdi:door", popup: { style: "glass", cards: [] } }]);
          this._go("room", { path: ["rooms", n] });
        }),
      ],
    };
  }

  _barPreview(opts = {}) {
    const el = document.createElement("tafel-raumleiste");
    el.preview = true;
    el.editing = { selected: opts.selected, onEdit: opts.onEdit || (() => {}), onSort: opts.onEdit && this._reorder(["rooms"]), plus: !!opts.plus };
    const apply = () => el.setConfig(this._config);
    apply();
    const push = (hass) => (el.hass = opts.state ? opts.state(hass) : hass);
    push(this._hass);
    this._live.push(push);
    this._refresh.push(apply);
    return el;
  }

  _page_bar() {
    const c = this._config;
    if (isFreshBar(c)) return this._page_areas({ first: true });
    const opacity = Number(c.opacity ?? 74);
    return {
      title: "Deine Raumleiste",
      content: [
        this._barPreview({
          plus: true,
          onEdit: (key, i) => (key === "plus" ? this._go("areas") : this._go("room", { path: ["rooms", i] })),
        }),
        txt("p", "hint", "Tippe auf einen Raum, um sein Pop-up zu gestalten. Gedrückt halten verschiebt ihn."),
        this._row("mdi:swap-vertical", "Reihenfolge", "Räume sortieren", () => this._go("order")),
        this._row("mdi:arrow-expand-vertical", "Größe", "Höhe und Beschriftung, auch nur fürs Handy", () => this._go("barsize")),
        c.fixed !== false && txt("h3", "", "Auf dem Handy"),
        c.fixed !== false && this._segment([[undefined, "Knopf unten rechts"], ["bar", "Leiste"]], c.mobile === "bar" ? "bar" : undefined, (v) => this._set(["mobile"], v)),
        c.fixed !== false && c.mobile !== "bar" && txt("h3", "", "Räume aufgeklappt als"),
        c.fixed !== false && c.mobile !== "bar" && this._segment([[undefined, "Kacheln"], ["list", "Liste"]], c.menu === "list" ? "list" : undefined, (v) => this._set(["menu"], v)),
        this._row("mdi:palette", "Farben der Leiste", `${c.style === "glass" && !c.color ? "Glas" : colorName(c.color || BLUE)}, bei Licht an ${colorName(c.active_color || YELLOW)}`, () => this._go("barcolors")),
        txt("h3", "", "Aussehen"),
        this._segment([[undefined, "Farbig"], ["glass", "Glas"]], c.style, (v) => this._set([], setAt(setAt(c, ["style"], v), ["color"], v ? undefined : c.color))),
        c.style !== "glass" && txt("h3", "", "Durchsichtigkeit"),
        c.style !== "glass" && this._segment([[100, "Keine"], [88, "Wenig"], [74, "Mittel"], [50, "Stark"]], opacity, (v) => this._set(["opacity"], v)),
        this._more(BAR_SCHEMA, [], { opacity: 74, blur: 5, fixed: true }),
      ],
    };
  }

  _page_order() {
    const rooms = this._config.rooms;
    const swap = (i, by) => {
      const next = [...rooms];
      [next[i], next[i + by]] = [next[i + by], next[i]];
      this._set(["rooms"], next);
    };
    const rows = rooms.map((r, i) => {
      const arrow = (icon, label, by, off) => {
        const b = h("button", "icon", ico(icon));
        b.setAttribute("aria-label", `${r.name || "Raum"} ${label}`);
        b.disabled = off;
        b.addEventListener("click", () => swap(i, by));
        return b;
      };
      return h("div", "order", ico(r.icon || "mdi:door"), txt("span", "", r.name || r.entity || "Raum"), arrow("mdi:arrow-up", "nach vorne", -1, i === 0),
        arrow("mdi:arrow-down", "nach hinten", 1, i === rooms.length - 1), h("div", "grip", ico("mdi:drag")));
    });
    const box = h("div", "", ...rows);
    sortable(rows, this._reorder(["rooms"]));
    return { title: "Reihenfolge", content: [this._barPreview(), txt("p", "hint", "Pfeile antippen oder am Griff rechts ziehen. Oben in der Liste ist links in der Leiste."), box] };
  }

  _page_barsize() {
    const c = this._config;
    return {
      title: "Größe",
      content: [
        this._barPreview(),
        ...this._sizePick("Größe der Buttons", [], "size"),
        txt("h3", "", "Auf dem Handy"),
        this._segment([[undefined, "Gleich"], ["small", "Klein"], ["medium", "Mittel"], ["large", "Groß"]], c.size_mobile, (v) => this._set(["size_mobile"], v)),
        txt("h3", "", "Beschriftung"),
        this._segment([[undefined, "Immer"], ["desktop", "Nicht am Handy"], ["none", "Nur Symbole"]], c.labels, (v) => this._set(["labels"], v)),
        txt("p", "hint", "Nur mit Symbolen passen auf dem Handy mehr Räume nebeneinander."),
      ],
    };
  }

  _page_barcolors() {
    const c = this._config;
    return {
      title: "Farben der Leiste",
      content: [
        this._barPreview(),
        txt("h3", "", "Normal"),
        this._dots(c.color || BLUE, (v) => this._set(["color"], v)),
        txt("h3", "", "Wenn Licht an ist"),
        this._dots(c.active_color || YELLOW, (v) => {
          // Räume mit eigener Regel „Licht im Raum an“ ziehen mit.
          const old = String(cssColor(c.active_color || YELLOW));
          const rooms = list(c.rooms).map((r) =>
            r && r.color_rules ? { ...r, color_rules: r.color_rules.map((x) => (x.area && String(cssColor(x.color)) === old ? { ...x, color: v } : x)) } : r
          );
          this._set([], { ...this._config, active_color: v, rooms });
        }),
      ],
    };
  }

  _page_room({ path }) {
    const r = this._get(path);
    if (!r) return { title: "Raum", content: [] };
    const tap = r.tap_action && r.tap_action.action === "navigate" ? r.tap_action.navigation_path : undefined;
    return {
      title: r.name || "Raum",
      content: [
        ...(r.popup ? [...this._columnRows(path), this._designer(path), ...this._popupRows(path)] : [tap && txt("p", "note", `Springt beim Antippen bisher zu ${tap}.`), ...this._popupStart(path)]),
        txt("h3", "", "Button in der Leiste"),
        this._row("mdi:format-text", "Name und Symbol", r.name || "", () => this._go("name", { path })),
        this._row("mdi:palette", "Farben", r.color ? colorName(r.color) : "Wie die Leiste", () => this._go("colors", { path, kind: "room" })),
        this._countRow(path),
        ...this._move(["rooms"], path[1], this._config.rooms.length),
        this._more(BUTTON_SCHEMA, path),
        this._delete("Raum löschen", () => {
          this._stack.pop();
          this._set(["rooms"], this._config.rooms.filter((_, i) => i !== path[1]));
        }),
      ],
    };
  }

  /* --- Umwandlung für ha-form --- */

  // Der Farbwähler braucht [r, g, b], im YAML soll aber die ursprüngliche Schreibweise stehen.
  // Aktionen und fremde Karten bleiben unberührt (dort heißt "color" etwas anderes).
  _toForm(node, key) {
    if (key === "popup" || /_action$/.test(key || "")) return node;
    if (/(^|_)color$/.test(key || "") && typeof node === "string") {
      const rgb = parseColor(node, this);
      if (!rgb) return node;
      this._colors.set(rgb.join(), node);
      return rgb;
    }
    if (Array.isArray(node)) return node.map((n) => this._toForm(n));
    if (node && typeof node === "object")
      return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, this._toForm(v, k)]));
    return node;
  }

  _fromForm(node, key) {
    if (key === "popup" || /_action$/.test(key || "")) return node;
    if (/(^|_)color$/.test(key || "") && isRgb(node)) return this._colors.get(node.join()) || toHex(node);
    if (Array.isArray(node)) return node.map((n) => this._fromForm(n));
    if (node && typeof node === "object")
      return Object.fromEntries(
        Object.entries(node)
          .filter(([, v]) => v !== undefined && v !== "" && v !== null)
          .map(([k, v]) => [k, this._fromForm(v, k)])
      );
    return node;
  }
}
class TafelCardEditor extends TafelEditor {
  _home() {
    return { name: "card", path: [] };
  }
}
class TafelRaumleisteEditor extends TafelEditor {
  _home() {
    return { name: "bar" };
  }
}

class TafelLichterEditor extends TafelEditor {
  _home() {
    return { name: "lights", path: [] };
  }
}
class TafelFensterEditor extends TafelEditor {
  _home() {
    return { name: "windows", path: [] };
  }
}
class TafelHeizungEditor extends TafelEditor {
  _home() {
    return { name: "heating", path: [] };
  }
}
class TafelMeldungenEditor extends TafelEditor {
  _home() {
    return { name: "notices", path: [] };
  }
}
class TafelKalenderEditor extends TafelEditor {
  _home() {
    return { name: "calendar", path: [] };
  }
}
class TafelPersonEditor extends TafelEditor {
  _home() {
    return { name: "person", path: [] };
  }
}
class TafelQuerstapelEditor extends TafelEditor {
  _home() {
    return { name: "stack", path: [] };
  }
}

/* ---------- Wischen ---------- */

/**
 * Wischen auf Raumleiste und Schieberegler soll nicht die Ansicht wechseln. Wisch-Erweiterungen hören schon
 * auf dem Weg nach unten mit, deshalb wird die Berührung ganz oben angehalten. Scrollen und Tippen laufen über
 * den Browser und Pointer-Ereignisse und bleiben erhalten. Im Editor bleibt alles, wie es ist.
 */
const keepsTouch = (e) =>
  e.composedPath().some((el) => {
    if (!(el instanceof Element) || !(el.matches(".bar") || el.matches(".slider"))) return false;
    const host = el.getRootNode().host;
    return !!host && /^tafel-(raumleiste|card)$/i.test(host.localName) && !host.editing;
  });
if (!customElements.get("tafel-card"))
  ["touchstart", "touchmove", "touchend", "touchcancel"].forEach((t) =>
    window.addEventListener(t, (e) => keepsTouch(e) && e.stopImmediatePropagation(), { capture: true, passive: true })
  );

/* ---------- Anmeldung ---------- */

const define = (tag, cls) => customElements.get(tag) || customElements.define(tag, cls);
define("tafel-popup", TafelPopup);
define("tafel-card", TafelCard);
define("tafel-raumleiste", TafelRaumleiste);
define("tafel-lichter", TafelLichter);
define("tafel-querstapel", TafelQuerstapel);
define("tafel-querstapel-editor", TafelQuerstapelEditor);
define("tafel-lichter-editor", TafelLichterEditor);
define("tafel-fenster", TafelFenster);
define("tafel-fenster-editor", TafelFensterEditor);
define("tafel-heizung", TafelHeizung);
define("tafel-heizung-editor", TafelHeizungEditor);
define("tafel-meldungen", TafelMeldungen);
define("tafel-meldungen-editor", TafelMeldungenEditor);
define("tafel-namen", TafelNamen);
define("tafel-person", TafelPerson);
define("tafel-kalender", TafelKalender);
define("tafel-termin", TafelTermin);
define("tafel-kalender-editor", TafelKalenderEditor);
define("tafel-standort", TafelStandort);
define("tafel-person-editor", TafelPersonEditor);
define("tafel-card-editor", TafelCardEditor);
define("tafel-raumleiste-editor", TafelRaumleisteEditor);

window.customCards = window.customCards || [];
// Home Assistant sucht den Namen im Fenstertitel mit find() in dieser Liste. Die Arten ohne eigenen Eintrag
// bekommen ihn hier, sonst stünde dort nur „-Karte anpassen“. In der Auswahl selbst erscheinen sie nicht.
const TITLES = { "tafel-raumleiste": "Tafel Raumleiste", "tafel-querstapel": "Tafel Querstapel", "tafel-lichter": "Tafel Lichter", "tafel-fenster": "Tafel Fenster", "tafel-heizung": "Tafel Heizung", "tafel-person": "Tafel Person", "tafel-meldungen": "Tafel Meldeleiste", "tafel-kalender": "Tafel Kalender" };
Object.defineProperty(window.customCards, "find", {
  configurable: true,
  writable: true,
  value(test, self) {
    return Array.prototype.find.call(this, test, self) || Object.entries(TITLES).map(([type, name]) => ({ type, name })).find((entry) => test.call(self, entry));
  },
});
// Nur ein Eintrag in der Kartenauswahl. Was daraus wird, fragt der Editor.
window.customCards.push({
  type: "tafel-card",
  name: "Tafel Card",
  preview: true,
  description: "Button, Querstapel, Raumleiste, Meldeleiste, Kalender, Personen, Lichterliste, Heizung, Fenster, Rundanzeige oder Trennzeile",
});
console.info(`%c TAFEL-CARD %c ${VERSION} `, `background:${BLUE};color:#fff;font-weight:700`, `background:${YELLOW};color:#15181c`);
