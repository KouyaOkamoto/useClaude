// IDE のタブの番号。Java の作業フォルダー（js/java.js）と、Tomcat への要求の宛先（js/web.js）を、タブごとに分ける。
const LOCK = 'java-ide-tab-';

/** このタブの番号。読み込み直しても同じ。「タブを複製」では sessionStorage ごと写るので、使用中なら新しくする */
export const TAB = await (async () => {
  const KEY = 'java-ide-tab';
  const hold = (id) => new Promise((resolve) => {
    navigator.locks.request(LOCK + id, { ifAvailable: true }, (l) => { resolve(Boolean(l)); return l ? new Promise(() => {}) : undefined; }).catch(() => resolve(false));
  });
  const old = sessionStorage.getItem(KEY);
  // 読み込み直した直後は、前のページがまだ放していないことがある
  if (old) for (let i = 0; i < 5; i++) { if (await hold(old)) return old; await new Promise((r) => { setTimeout(r, 100); }); }
  const id = crypto.randomUUID().slice(0, 8);
  await hold(id);
  sessionStorage.setItem(KEY, id);
  return id;
})();

/** 番号のタブが開いていなければ、job を動かす。動かしている間は、その番号を使わせない */
export const whenClosed = (id, job) => navigator.locks.request(LOCK + id, { ifAvailable: true }, (l) => (l ? job() : undefined));
