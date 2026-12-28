/**
 * Tafel Card – Karten im Stil einer Abfahrtstafel für Home Assistant.
 *   custom:tafel-card         Karte mit Farbregeln und Sub-Buttons
 *   custom:tafel-raumleiste   feste, durchsichtige Leiste am unteren Rand
 */
const VERSION = "0.1.0";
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
      else if (!k.endsWith("_action")) collectEntities(v, out);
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
    const action = rule.tap_action || this.config.tap_action || defaultAction(this.config.entity);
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

  hold() {
    const action = this.config.hold_action || { action: "more-info" };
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
  }

  get hass() {
    return this._hass;
  }

  connectedCallback() {
    if (this._config && this._hass) this._update();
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
    return c.tap_action || (list(c.expand_buttons).length ? { action: "expand" } : { action: "none" });
  }

  _tap() {
    const action = this._tapAction();
    if (action.action === "expand") return this._toggleExpand();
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

  _hold() {
    const action = this._config.hold_action || { action: "more-info" };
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
      return new TafelButton(this, cfg, { defaultColor: config.color || BLUE, opacity, alwaysLabel: true });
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
    const fixed = !this._preview && this._config.fixed !== false;
    this.classList.toggle("fixed", fixed);
    this._releaseSpace();
    this._bar.style.left = this._bar.style.right = "";
    if (!fixed || !this._view) return;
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

class TafelEditor extends HTMLElement {
  setConfig(config) {
    this._config = config;
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
  }

  // Der Farbwähler braucht [r, g, b], im YAML soll aber die ursprüngliche Schreibweise stehen.
  _toForm(node, key) {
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
        this._config = this._fromForm(ev.detail.value);
        fire(this, "config-changed", { config: this._config });
      });
      this.append(this._form);
    }
    this._form.hass = this._hass;
    if (this._shown !== this._config) {
      this._shown = this._config;
      this._form.data = { ...this.constructor.defaults, ...this._toForm(this._config) };
    }
  }
}
class TafelCardEditor extends TafelEditor {}
TafelCardEditor.schema = CARD_SCHEMA;
TafelCardEditor.defaults = {};
class TafelRaumleisteEditor extends TafelEditor {}
TafelRaumleisteEditor.schema = BAR_SCHEMA;
TafelRaumleisteEditor.defaults = { opacity: 74, blur: 5, fixed: true };

/* ---------- Anmeldung ---------- */

const define = (tag, cls) => customElements.get(tag) || customElements.define(tag, cls);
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
