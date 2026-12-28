/**
 * Tafel Card – Karten im Stil einer Abfahrtstafel für Home Assistant.
 *   custom:tafel-card         Karte mit Farbregeln und Sub-Buttons
 *   custom:tafel-raumleiste   feste, durchsichtige Leiste am unteren Rand
 */
const VERSION = "0.2.0";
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

function ruleMatches(hass, rule, defaultEntity) {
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
      return hass.callService(domain, service, action.data || action.service_data || {}, action.target);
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
  .card { border-radius: var(--tafel-radius, 18px); padding: 14px 16px; font-family: var(--ha-font-family-body, Roboto, sans-serif);
    transition: background-color .35s, color .35s; }
  .top { display: flex; align-items: center; gap: 10px; min-height: 46px; }
  .main { flex: 1; min-width: 0; display: flex; align-items: center; gap: 14px; text-align: left; padding: 0; border-radius: 10px; }
  .main.idle { cursor: default; }
  .main > ha-icon { --mdc-icon-size: 30px; flex: none; }
  .text { flex: 1; min-width: 0; }
  .name, .sub { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .name { font-size: 18px; font-weight: 700; line-height: 1.25; }
  .sub { font-size: 15px; line-height: 1.35; }
  .badge { font-size: 14px; font-weight: 500; padding: 5px 9px; border-radius: 8px; white-space: nowrap; }
  .value { font-size: 30px; font-weight: 700; white-space: nowrap; line-height: 1; }
  .subs { display: flex; gap: 10px; flex: none; }
  .row { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 10px; margin-top: 12px; }
  .btn { display: flex; align-items: center; justify-content: center; gap: 8px; height: 44px; min-width: 44px; padding: 0 10px;
    border-radius: 13px; font-size: 15px; font-weight: 500; white-space: nowrap; overflow: hidden;
    background: color-mix(in srgb, currentColor 18%, transparent); transition: background-color .35s, color .35s, transform .1s; }
  .btn span { overflow: hidden; text-overflow: ellipsis; }
  .btn ha-icon { --mdc-icon-size: 22px; flex: none; }
  .btn:active { transform: scale(.95); }
  .chev { padding: 8px 0 8px 4px; }
  .chev ha-icon { display: block; transition: transform .2s; }
  .chev.open ha-icon { transform: rotate(180deg); }
  .off { opacity: .7; }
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
  .title { flex: 1; min-width: 0; margin: 0; font-size: 20px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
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
  .body > * { min-width: 0; }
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
    this._head = h("div", "head", ico, heading, close);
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
    style.textContent = POPUP_STYLE;
    this.attachShadow({ mode: "open" }).append(style, this._back, this._win);
    this._loadCards();
    this.update();
  }

  async _loadCards() {
    const hass = this._host._hass;
    const { config } = this._opts;
    const configs = [...(config.area ? areaCards(hass, config.area) : []), ...list(config.cards).filter(Boolean)];
    if (!configs.length) {
      const empty = h("div", "empty");
      empty.textContent = config.area ? "In diesem Bereich wurden keine Geräte gefunden." : "Noch keine Karten in diesem Fenster.";
      this._body.append(empty);
      return;
    }
    const helpers = await window.loadCardHelpers();
    if (this._closed) return;
    const create = (cfg) => {
      const card = helpers.createCardElement(cfg);
      const cols = Number(cfg.grid_options && cfg.grid_options.columns);
      card.style.gridColumn = `span ${cols ? Math.min(12, Math.max(1, cols)) : 12}`;
      card.hass = this._host._hass;
      // Nachgeladene Karten (z. B. aus HACS) bitten so um einen Neuaufbau.
      card.addEventListener(
        "ll-rebuild",
        (ev) => {
          ev.stopPropagation();
          const i = this._cards.indexOf(card);
          if (i < 0) return;
          this._cards[i] = create(cfg);
          card.replaceWith(this._cards[i]);
        },
        { once: true }
      );
      return card;
    };
    this._cards = configs.map(create);
    this._body.append(...this._cards);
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
    const anchored = wanted === "button" && vw >= 600 && space >= 240 && rect.width > 0;
    this.classList.toggle("anchored", anchored);
    const width = Math.min(Number(config.width) || (anchored ? 460 : 560), vw - 16);
    if (!anchored) {
      s.width = s.left = s.top = s.bottom = s.maxHeight = "";
      s.maxWidth = `${width}px`;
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
    this._head.style.backgroundColor = cssColor(color);
    this._head.style.color = textOn(color, this);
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

/* ---------- Button (Sub-Button und Raum) ---------- */

class TafelButton {
  /** opts: { fallbackEntity, defaultColor, opacity, onHint } */
  constructor(host, config, opts = {}) {
    this.host = host;
    this.config = config;
    this.opts = opts;
    this.icon = document.createElement("ha-icon");
    this.label = h("span");
    this.el = h("button", "btn press", this.icon, this.label);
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
    this.el.setAttribute("aria-label", name || c.entity || icon);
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
    const hass = this.host._hass;
    if (!hass) return;
    // Die Aktion wird beim Tippen frisch bestimmt, damit sie zum aktuellen Zustand passt.
    const rule = findRule(hass, this.config.color_rules, this.ruleEntity);
    const action =
      rule.tap_action || this.config.tap_action || (this.config.popup ? { action: "popup" } : defaultAction(this.config.entity));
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
    const changed =
      !old ||
      old.locale !== hass.locale ||
      old.formatEntityState !== hass.formatEntityState ||
      [...this._entities].some((e) => old.states[e] !== hass.states[e]);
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

class TafelCard extends TafelBase {
  static getConfigElement() {
    return document.createElement("tafel-card-editor");
  }

  static getStubConfig(hass, entities) {
    const all = entities && entities.length ? entities : Object.keys((hass && hass.states) || {});
    const entity = all.find((e) => /^(light|switch|vacuum)\./.test(e)) || all[0] || "sun.sun";
    return { entity, color: BLUE, sub_buttons: [] };
  }

  setConfig(config) {
    if (!config) throw new Error("Keine Konfiguration");
    ["color_rules", "sub_buttons", "expand_buttons"].forEach((k) => {
      if (config[k] && !Array.isArray(config[k])) throw new Error(`${k} muss eine Liste sein`);
    });
    this._config = config;
    this._entities = collectEntities(config);
    this._build();
    if (this._hass) this._update();
  }

  getCardSize() {
    return this._config && this._config.sub_button_layout === "row" ? 3 : 2;
  }

  getGridOptions() {
    return { columns: 12, min_columns: 6 };
  }

  _build() {
    const c = this._config;
    this._icon = document.createElement("ha-icon");
    this._name = h("span", "name");
    this._sub = h("span", "sub");
    this._badge = h("span", "badge");
    this._value = h("span", "value");
    this._main = h("button", "main press", this._icon, h("span", "text", this._name, this._sub), this._badge, this._value);
    this._main.classList.toggle("idle", this._tapAction().action === "none");
    bindPress(this._main, () => this._tap(), () => this._hold());

    const make = (cfg) =>
      new TafelButton(this, cfg, {
        fallbackEntity: c.entity,
        opacity: 100,
        onHint: (text) => {
          this._hint = text;
          this._update();
        },
      });
    const subs = list(c.sub_buttons).filter(Boolean).map(make);
    const extra = list(c.expand_buttons).filter(Boolean).map(make);
    this._buttons = [...subs, ...extra];

    const top = h("div", "top", this._main);
    this._card = h("div", "card", top);
    if (subs.length) {
      const inRow = c.sub_button_layout === "row";
      const box = h("div", inRow ? "row" : "subs", ...subs.map((b) => b.el));
      (inRow ? this._card : top).append(box);
    }
    if (extra.length) {
      const icon = document.createElement("ha-icon");
      icon.icon = "mdi:chevron-down";
      this._chev = h("button", "chev press", icon);
      this._chev.setAttribute("aria-label", "Mehr anzeigen");
      this._extra = h("div", "row", ...extra.map((b) => b.el));
      this._chev.addEventListener("click", () => this._toggleExpand());
      top.append(this._chev);
      this._card.append(this._extra);
      this._setExpand(!!this._open);
    } else {
      this._chev = this._extra = undefined;
    }
    const style = document.createElement("style");
    style.textContent = STYLE;
    this.shadowRoot.replaceChildren(style, this._card);
  }

  _setExpand(open) {
    this._open = open;
    this._extra.hidden = !open;
    this._chev.classList.toggle("open", open);
    this._chev.setAttribute("aria-expanded", String(open));
  }

  _toggleExpand() {
    if (this._extra) this._setExpand(!this._open);
  }

  _tapAction() {
    const c = this._config;
    return c.tap_action || (c.popup ? { action: "popup" } : list(c.expand_buttons).length ? { action: "expand" } : { action: "none" });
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
    const color = rule.color || (offline ? GREY : c.color || BLUE);

    this._color = color;
    this._card.style.setProperty("--bg", cssColor(color));
    this._card.style.backgroundColor = cssColor(color);
    const fg = rule.text_color || c.text_color;
    this._card.style.color = fg ? cssColor(fg) : textOn(color, this);
    this._card.classList.toggle("blink", !!rule.blink);

    setIcon(this._icon, rule.icon || c.icon || (st && st.attributes.icon) || "mdi:information-outline");
    setText(this._name, c.name || (st && st.attributes.friendly_name) || c.entity || "");
    let sub;
    if (this._hint) sub = this._hint;
    else if (c.entity && !st) sub = "Entität nicht gefunden";
    else if (rule.text) sub = String(rule.text);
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
  }
}

/* ---------- Raumleiste ---------- */

const BAR_STYLE = `
  .bar { display: flex; gap: 10px; overflow-x: auto; scrollbar-width: none; padding: 6px; }
  .bar::-webkit-scrollbar { display: none; }
  .bar .btn { flex: 1 0 auto; height: 56px; border-radius: 16px; font-size: 16px; padding: 0 16px;
    backdrop-filter: blur(var(--tafel-blur, 5px)); -webkit-backdrop-filter: blur(var(--tafel-blur, 5px)); }
  :host(.fixed) .bar { position: fixed; z-index: 4; bottom: calc(8px + env(safe-area-inset-bottom, 0px)); left: 8px; right: 8px; }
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

class TafelRaumleiste extends TafelBase {
  static getConfigElement() {
    return document.createElement("tafel-raumleiste-editor");
  }

  static getStubConfig() {
    return {
      rooms: [
        { name: "Wohnzimmer", icon: "mdi:sofa", tap_action: { action: "navigate", navigation_path: "#wohnzimmer" } },
        { name: "Küche", icon: "mdi:fridge", tap_action: { action: "navigate", navigation_path: "#kueche" } },
      ],
    };
  }

  constructor() {
    super();
    this._place = () => this._position();
  }

  setConfig(config) {
    if (!config || !Array.isArray(config.rooms)) throw new Error("rooms muss eine Liste sein");
    this._config = config;
    this._entities = collectEntities(config);
    const opacity = Math.min(100, Math.max(10, Number(config.opacity ?? 74)));
    this._buttons = config.rooms.filter(Boolean).map((room) => {
      const cfg = { ...room };
      // Ohne eigene Regeln: Licht an = gelb
      if (cfg.entity && !cfg.color_rules) cfg.color_rules = [{ state: "on", color: config.active_color || YELLOW }];
      return new TafelButton(this, cfg, { defaultColor: config.color || BLUE, opacity, alwaysLabel: true, popupPosition: "button" });
    });
    this._bar = h("div", "bar", ...this._buttons.map((b) => b.el));
    this._bar.style.setProperty("--tafel-blur", `${Number(config.blur ?? 5)}px`);
    const style = document.createElement("style");
    style.textContent = STYLE + BAR_STYLE;
    this.shadowRoot.replaceChildren(style, this._bar);
    if (this._hass) this._update();
    if (this.isConnected) this._position();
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
    this._position();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener("resize", this._place);
    if (this._ro) this._ro.disconnect();
    this._releaseSpace();
  }

  _releaseSpace() {
    if (this._padded) this._padded.style.paddingBottom = "";
    this._padded = undefined;
  }

  _position() {
    if (!this._bar) return;
    // Außerhalb einer Ansicht (Kartenauswahl, Fenster) nie fest, sonst verdeckt sie dort die Bedienung.
    const fixed = !!this._view && !this._preview && this._config.fixed !== false;
    this.classList.toggle("fixed", fixed);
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
    this._view.style.paddingBottom = "84px";
    this._padded = this._view;
  }

  _update() {
    if (this._buttons) this._buttons.forEach((b) => b.update(this._hass));
  }
}

/* ---------- Visueller Editor ---------- */

const LABELS = {
  entity: "Entität", name: "Name", icon: "Icon", color: "Farbe", text_color: "Schriftfarbe",
  color_rules: "Farbregeln (die erste passende gilt)", secondary: "Statuszeile (leer = Zustand)", badge: "Badge", value: "Großer Wert rechts",
  sub_buttons: "Sub-Buttons", expand_buttons: "Buttons zum Aufklappen", sub_button_layout: "Platz der Sub-Buttons",
  tap_action: "Antippen", hold_action: "Lange drücken", rooms: "Räume", active_color: "Farbe bei Licht an",
  opacity: "Deckkraft", blur: "Unschärfe dahinter", fixed: "Fest am unteren Rand",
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

const CARD_SCHEMA = [
  { name: "entity", selector: { entity: {} } },
  { type: "grid", name: "", schema: [{ name: "name", selector: { text: {} } }, { name: "icon", selector: { icon: {} } }] },
  { name: "color", selector: { color_rgb: {} } },
  { name: "color_rules", selector: objects("state", "text", RULE_FIELDS) },
  { name: "sub_buttons", selector: objects("name", "icon", BUTTON_FIELDS) },
  {
    name: "sub_button_layout",
    selector: {
      select: { mode: "dropdown", options: [{ value: "inline", label: "Rechts in der Karte" }, { value: "row", label: "Eigene Reihe darunter" }] },
    },
  },
  { name: "expand_buttons", selector: objects("name", "icon", BUTTON_FIELDS) },
  { name: "badge", selector: single({ ...SOURCE_FIELDS, color: field("Farbe", { color_rgb: {} }) }) },
  { name: "value", selector: single(SOURCE_FIELDS) },
  { name: "secondary", selector: single(SOURCE_FIELDS) },
  { name: "tap_action", selector: { ui_action: {} } },
  { name: "hold_action", selector: { ui_action: {} } },
];
const BAR_SCHEMA = [
  { name: "rooms", selector: objects("name", "icon", BUTTON_FIELDS) },
  { type: "grid", name: "", schema: [{ name: "color", selector: { color_rgb: {} } }, { name: "active_color", selector: { color_rgb: {} } }] },
  { name: "opacity", selector: { number: { min: 10, max: 100, step: 1, mode: "slider", unit_of_measurement: "%" } } },
  { name: "blur", selector: { number: { min: 0, max: 20, step: 1, mode: "slider", unit_of_measurement: "px" } } },
  { name: "fixed", selector: { boolean: {} } },
];

const POPUP_SCHEMA = [
  { name: "area", selector: { area: {} } },
  { type: "grid", name: "", schema: [{ name: "title", selector: { text: {} } }, { name: "icon", selector: { icon: {} } }] },
  {
    name: "position",
    selector: {
      select: { mode: "dropdown", options: [{ value: "button", label: "Direkt am Button (Handy: Mitte)" }, { value: "center", label: "In der Mitte" }] },
    },
  },
  { name: "width", selector: { number: { min: 280, max: 1600, step: 10, mode: "box", unit_of_measurement: "px" } } },
  { name: "own_color", selector: { boolean: {} } },
];
const POPUP_LABELS = {
  area: "Bereich (zeigt automatisch alle Geräte darin)", position: "Position", title: "Titel (leer = Name)", own_color: "Eigene Farbe für die Kopfzeile",
  icon: "Icon", color: "Farbe der Kopfzeile", width: "Breite (leer = automatisch)",
};
const EDITOR_STYLE = `
  .tafel-popups { margin-top: 24px; }
  .tafel-popups h3 { margin: 0 0 4px; font-size: 16px; font-weight: 500; }
  .tafel-popups p { margin: 0 0 12px; color: var(--secondary-text-color); }
  .tafel-popups details { border: 1px solid var(--divider-color); border-radius: 12px; margin-bottom: 8px; }
  .tafel-popups summary { padding: 14px 16px; cursor: pointer; font-weight: 500; }
  .tafel-popups summary small { float: right; font-size: 13px; font-weight: 400; color: var(--secondary-text-color); }
  .tafel-popups .inner { padding: 4px 16px 16px; }
  .tafel-popups h4 { margin: 20px 0 8px; font-weight: 500; }
  .tafel-popups button { font: inherit; font-weight: 500; border: 0; border-radius: 20px; padding: 10px 18px; cursor: pointer;
    background: var(--primary-color); color: var(--text-primary-color, #fff); }
  .tafel-popups button.del { margin-top: 16px; background: none; color: var(--error-color); border: 1px solid currentColor; }
`;

/** Der Stapel-Editor von Home Assistant bringt Kartenauswahl, Bearbeiten, Sortieren und Löschen mit. */
async function createCardsEditor() {
  const helpers = await window.loadCardHelpers();
  helpers.createCardElement({ type: "vertical-stack", cards: [] });
  await customElements.whenDefined("hui-vertical-stack-card");
  return customElements.get("hui-vertical-stack-card").getConfigElement();
}

class TafelEditor extends HTMLElement {
  set lovelace(lovelace) {
    this._lovelace = lovelace;
    (this._panels || []).forEach((p) => p.push());
  }

  get lovelace() {
    return this._lovelace;
  }

  _commit(config) {
    this._config = config;
    fire(this, "config-changed", { config });
  }

  _targetAt(path) {
    return path.length ? this._config[path[0]][path[1]] : this._config;
  }

  _setPopup(path, popup) {
    const next = { ...this._targetAt(path) };
    if (popup) {
      // Ein bisheriger Sprung zu einem #Pop-up würde das neue Fenster sonst verdecken.
      const tap = next.tap_action;
      if (!next.popup && tap && tap.action === "navigate" && String(tap.navigation_path).startsWith("#")) delete next.tap_action;
      next.popup = popup;
    } else {
      delete next.popup;
    }
    if (!path.length) return this._commit(next);
    const items = [...this._config[path[0]]];
    items[path[1]] = next;
    this._commit({ ...this._config, [path[0]]: items });
  }

  _targets() {
    return this.constructor.popupKeys.flatMap(([key, prefix]) => {
      if (!key) return [{ path: [], label: prefix }];
      return list(this._config[key]).map((b, i) => ({
        path: [key, i],
        label: `${prefix}: ${(b && (b.name || b.entity || b.icon)) || i + 1}`,
      }));
    });
  }

  _renderPopups() {
    if (!this._popupBox) {
      const style = document.createElement("style");
      style.textContent = EDITOR_STYLE;
      this._popupBox = h("div", "tafel-popups");
      // Ereignisse der inneren Editoren dürfen den Kartendialog nicht erreichen.
      ["config-changed", "GUImode-changed", "value-changed"].forEach((t) =>
        this._popupBox.addEventListener(t, (e) => e.stopPropagation())
      );
      this.append(style, this._popupBox);
      this._openPanels = new Set();
    }
    const targets = this._targets();
    const sig = JSON.stringify(targets.map((t) => [t.path, t.label, !!(this._targetAt(t.path) || {}).popup]));
    if (sig !== this._popupSig) {
      this._popupSig = sig;
      this._panels = targets.map((t) => this._panel(t));
      const title = h("h3");
      title.textContent = "Fenster";
      const hint = h("p");
      hint.textContent = "Öffnet sich beim Antippen. Ist dort schon eine Aktion eingestellt, öffnet langes Drücken das Fenster.";
      this._popupBox.replaceChildren(title, hint, ...this._panels.map((p) => p.el));
    }
    this._panels.forEach((p) => p.push());
  }

  _panel({ path, label }) {
    const key = path.join();
    const has = !!this._targetAt(path).popup;
    const state = document.createElement("small");
    state.textContent = has ? "Fenster vorhanden" : "";
    const summary = h("summary", "", state);
    summary.append(label);
    const inner = h("div", "inner");
    const el = h("details", "", summary, inner);
    const change = (popup) => this._setPopup(path, popup);
    const current = () => this._targetAt(path).popup || {};
    let form;
    let cards;
    let shown;

    const push = () => {
      if (form) {
        form.hass = this._hass;
        if (shown !== current()) {
          const { cards: _c, ...rest } = current();
          form.schema = rest.color ? [...POPUP_SCHEMA, { name: "color", selector: { color_rgb: {} } }] : POPUP_SCHEMA;
          form.data = { own_color: !!rest.color, position: path[0] === "rooms" ? "button" : "center", ...this._toForm(rest) };
        }
      }
      if (cards) {
        cards.hass = this._hass;
        cards.lovelace = this._lovelace;
        if (shown !== current()) cards.setConfig({ type: "vertical-stack", cards: list(current().cards) });
      }
      if (form && cards) shown = current();
    };

    const fill = async () => {
      if (inner.childElementCount) return;
      if (!has) {
        const add = h("button");
        add.textContent = "Fenster anlegen";
        add.addEventListener("click", () => change({ cards: [] }));
        inner.append(add);
        return;
      }
      form = document.createElement("ha-form");
      form.computeLabel = (s) => POPUP_LABELS[s.name] || s.name;
      form.addEventListener("value-changed", (ev) => {
        const { own_color, ...next } = this._fromForm(ev.detail.value);
        if (!own_color) delete next.color;
        else if (!next.color) next.color = BLUE;
        change({ ...next, cards: list(current().cards) });
      });
      const head = h("h4");
      head.textContent = "Eigene Karten im Fenster";
      const slot = h("div");
      const del = h("button", "del");
      del.textContent = "Fenster entfernen";
      del.addEventListener("click", () => change(undefined));
      inner.append(form, head, slot, del);
      push();
      const ed = await createCardsEditor();
      ed.hass = this._hass;
      ed.lovelace = this._lovelace;
      ed.setConfig({ type: "vertical-stack", cards: list(current().cards) });
      ed.addEventListener("config-changed", (ev) => {
        ev.stopPropagation();
        change({ ...current(), cards: ev.detail.config.cards });
      });
      slot.append(ed);
      // Das Titelfeld des Stapels hat hier keine Wirkung, der Titel steht schon oben.
      if (ed.updateComplete) await ed.updateComplete;
      if (ed.shadowRoot) {
        const hide = document.createElement("style");
        hide.textContent = "ha-form { display: none; }";
        ed.shadowRoot.append(hide);
      }
      cards = ed;
      push();
    };

    el.addEventListener("toggle", () => {
      this._openPanels[el.open ? "add" : "delete"](key);
      if (el.open) fill();
    });
    if (this._openPanels.has(key)) el.open = true;
    return { el, push };
  }

  setConfig(config) {
    this._config = config;
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
  }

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

  _render() {
    if (!this._config || !this._hass) return;
    if (!this._form) {
      this._colors = new Map();
      this._form = document.createElement("ha-form");
      this._form.computeLabel = (s) => LABELS[s.name] || s.name;
      this._form.schema = this.constructor.schema;
      this._form.addEventListener("value-changed", (ev) => {
        ev.stopPropagation();
        this._commit(this._fromForm(ev.detail.value));
      });
      this.append(this._form);
    }
    this._form.hass = this._hass;
    if (this._shown !== this._config) {
      this._shown = this._config;
      this._form.data = { ...this.constructor.defaults, ...this._toForm(this._config) };
    }
    this._renderPopups();
  }
}
class TafelCardEditor extends TafelEditor {}
TafelCardEditor.schema = CARD_SCHEMA;
TafelCardEditor.defaults = {};
TafelCardEditor.popupKeys = [["", "Karte"], ["sub_buttons", "Sub-Button"], ["expand_buttons", "Aufklapp-Button"]];
class TafelRaumleisteEditor extends TafelEditor {}
TafelRaumleisteEditor.schema = BAR_SCHEMA;
TafelRaumleisteEditor.popupKeys = [["rooms", "Raum"]];
TafelRaumleisteEditor.defaults = { opacity: 74, blur: 5, fixed: true };

/* ---------- Anmeldung ---------- */

const define = (tag, cls) => customElements.get(tag) || customElements.define(tag, cls);
define("tafel-popup", TafelPopup);
define("tafel-card", TafelCard);
define("tafel-raumleiste", TafelRaumleiste);
define("tafel-card-editor", TafelCardEditor);
define("tafel-raumleiste-editor", TafelRaumleisteEditor);

window.customCards = window.customCards || [];
window.customCards.push(
  { type: "tafel-card", name: "Tafel Card", preview: true, description: "Karte im Stil einer Abfahrtstafel mit Farbregeln und Sub-Buttons" },
  { type: "tafel-raumleiste", name: "Tafel Raumleiste", preview: true, description: "Feste, durchsichtige Raumleiste am unteren Rand" }
);
console.info(`%c TAFEL-CARD %c ${VERSION} `, `background:${BLUE};color:#fff;font-weight:700`, `background:${YELLOW};color:#15181c`);
