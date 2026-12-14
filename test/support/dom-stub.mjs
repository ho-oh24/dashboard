// 最小限の DOM スタブ（依存なし）。app ブロックを Node で実際に実行して
// 画面遷移・要素参照・イベント配線のスモークテストを行うためのもの。
export function makeEl(tag = 'div') {
  const el = {
    tagName: String(tag).toUpperCase(),
    children: [],
    style: {},
    className: '',
    textContent: '',
    id: '',
    value: '',
    hidden: false,
    disabled: false,
    title: '',
    type: '',
    href: '',
    target: '',
    rel: '',
    placeholder: '',
    selected: false,
    onclick: null,
    onchange: null,
    _attrs: {},
    _listeners: {},
    _html: '',
  };
  el.classList = {
    _set: new Set(),
    add(...cs) { for (const c of cs) this._set.add(c); },
    remove(...cs) { for (const c of cs) this._set.delete(c); },
    contains(c) { return this._set.has(c); },
    toggle(c, force) {
      const want = force === undefined ? !this._set.has(c) : !!force;
      if (want) this._set.add(c); else this._set.delete(c);
      return want;
    },
  };
  el.setAttribute = (k, v) => { el._attrs[k] = String(v); };
  el.getAttribute = (k) => (k in el._attrs ? el._attrs[k] : null);
  el.append = (...nodes) => { for (const n of nodes) el.children.push(n); };
  el.appendChild = (n) => { el.children.push(n); return n; };
  el.addEventListener = (t, fn) => { (el._listeners[t] = el._listeners[t] || []).push(fn); };
  el.scrollIntoView = () => {};
  Object.defineProperty(el, 'innerHTML', {
    get() { return el._html; },
    set(v) { el._html = String(v); el.children.length = 0; },
  });
  return el;
}

export function makeDocument() {
  const byId = new Map();
  return {
    title: '',
    getElementById(id) {
      if (!byId.has(id)) {
        const e = makeEl();
        e.id = id;
        byId.set(id, e);
      }
      return byId.get(id);
    },
    createElement(tag) { return makeEl(tag); },
    createTextNode(text) { return { textContent: String(text), children: [] }; },
    _byId: byId,
  };
}

export function makeLocalStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(String(k), String(v)); },
    removeItem: (k) => { m.delete(k); },
    _map: m,
  };
}

export function textOf(node) {
  let s = node.textContent || '';
  for (const c of node.children || []) s += textOf(c);
  return s;
}

export function findAll(root, pred, out = []) {
  for (const c of root.children || []) {
    if (pred(c)) out.push(c);
    findAll(c, pred, out);
  }
  return out;
}
