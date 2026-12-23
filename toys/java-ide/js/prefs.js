// 設定と画面の配置。localStorage に置く。
const KEY = 'java-ide-prefs';
const DEFAULTS = {
  theme: 'light', fontSize: 14, autoBuild: true, formatOnSave: false, organizeOnSave: false, autoActivate: true,
  layouts: {}, perspective: 'java', open: [], active: null, editorSplit: null, shotBar: true, breakpoints: {}, launches: {}, lastLaunch: null,
  dbUser: 'root', dbPassword: null, autoStartMySQL: true, deployed: [], welcomed: false, expanded: null,
};

class Prefs extends EventTarget {
  values = { ...DEFAULTS };
  constructor() {
    super();
    try { Object.assign(this.values, JSON.parse(localStorage.getItem(KEY))); } catch { /* 初回 */ }
  }

  get(name) { return this.values[name]; }
  set(name, value) {
    this.values[name] = value;
    try { localStorage.setItem(KEY, JSON.stringify(this.values)); } catch { /* 容量切れでも続ける */ }
    this.dispatchEvent(Object.assign(new Event('change'), { name, value }));
  }
}
export const prefs = new Prefs();
