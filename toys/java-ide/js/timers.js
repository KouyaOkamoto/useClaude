// 裏に回ったタブの setTimeout は 1 秒、5 分たつと 1 分に 1 回まで遅らされる。
// VS Code などを前に出しているあいだも Java が普段どおり動くように、隠れているときだけ Worker の時計を使う。
const url = URL.createObjectURL(new Blob(['const t=new Map();onmessage=({data:[i,ms]})=>{if(ms<0){clearTimeout(t.get(i));t.delete(i)}else t.set(i,setTimeout(()=>{t.delete(i);postMessage(i)},ms))}'], { type: 'text/javascript' }));
const worker = new Worker(url);
URL.revokeObjectURL(url);

const set = window.setTimeout.bind(window);
const clear = window.clearTimeout.bind(window);
const waiting = new Map();
let next = 1e9;

worker.onmessage = ({ data }) => {
  const f = waiting.get(data);
  waiting.delete(data);
  f?.();
};
window.setTimeout = (f, ms = 0, ...args) => {
  if (!document.hidden || typeof f !== 'function') return set(f, ms, ...args);
  const id = next++;
  waiting.set(id, () => f(...args));
  worker.postMessage([id, Math.max(0, Number(ms) || 0)]);
  return id;
};
window.clearTimeout = (id) => {
  if (waiting.delete(id)) worker.postMessage([id, -1]); else clear(id);
};
