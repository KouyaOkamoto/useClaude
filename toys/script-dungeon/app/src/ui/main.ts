// UI：準備フェーズ（スクリプト・装備・転生・道具屋）と、潜行の再生・精算画面。
import "./style.css";
import { basicSetup, EditorView } from "codemirror";
import { javascript } from "@codemirror/lang-javascript";
import { Compartment, EditorState } from "@codemirror/state";
import { isolateHistory } from "@codemirror/commands";
import { oneDark } from "@codemirror/theme-one-dark";
import * as D from "../sim/data";
import type { DiveEvent, DiveResult, EquipId, ItemKind } from "../sim/types";
import { prepare } from "../script/instrument";
import { EXAMPLES } from "../samples";
import {
  buy, canRebirth, canSpend, loadoutOf, loadProfile, rebirth, saveProfile, settle, spend,
  type Profile, type Settlement, type SpendKind,
} from "../profile";
import { createGame, type HudState, type ReplayScene } from "../render/scene";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

let profile: Profile = loadProfile();
let diving = false;
let lastRun: { result: DiveResult; settlement: Settlement; seed: number; practice: boolean; ms: number; maxSteps: number } | null = null;
let scene: ReplayScene;

// ---------- エディタ ----------
const readOnly = new Compartment();
let saveTimer = 0;
const editor = new EditorView({
  parent: $("editor"),
  state: EditorState.create({
    doc: profile.script,
    extensions: [
      basicSetup, javascript(), oneDark, readOnly.of(EditorState.readOnly.of(false)),
      EditorView.updateListener.of((u) => {
        if (!u.docChanged) return;
        clearTimeout(saveTimer);
        saveTimer = window.setTimeout(() => { profile.script = editor.state.doc.toString(); saveProfile(profile); checkScript(); }, 300);
      }),
    ],
  }),
});

function checkScript(): boolean {
  const el = $("check");
  try {
    const { nodes } = prepare(editor.state.doc.toString());
    el.textContent = `AST ${nodes} / ${D.AST_NODE_LIMIT}`;
    el.className = "check";
    return true;
  } catch (e) {
    el.textContent = (e as Error).message;
    el.className = "check err";
    return false;
  }
}

const exSel = $<HTMLSelectElement>("examples");
EXAMPLES.forEach((ex, i) => exSel.add(new Option(ex.name, String(i))));
exSel.onchange = () => {
  const ex = EXAMPLES[Number(exSel.value)];
  exSel.value = "";
  if (!ex || diving) return;
  if (!confirm(`「${ex.name}」で今のスクリプトを置き換えますか？`)) return;
  editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: ex.code } });
};

// ---------- コピー / ペースト（いつもコード全体） ----------
// クリップボードが使えない環境（権限の拒否・非 HTTPS など）に備え、コピーボタンで写したものを手元にも持っておく
let copied: string | null = null;
let clipTimer = 0;
function clipMessage(text: string, error = false) {
  const el = $("clip-msg");
  el.textContent = text;
  el.className = error ? "clip-msg err" : "clip-msg";
  clearTimeout(clipTimer);
  clipTimer = window.setTimeout(() => { el.textContent = ""; }, 4000);
}

function copyByTextarea(text: string): boolean {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  ta.remove();
  return ok;
}

$("copy").onclick = async () => {
  const code = editor.state.doc.toString();
  copied = code;
  let ok = false;
  try { await navigator.clipboard.writeText(code); ok = true; } catch { ok = copyByTextarea(code); }
  clipMessage(ok ? `コードをすべてコピーした（${code.split("\n").length} 行）` : "クリップボードに書き込めなかった（このページのペーストボタンでは使える）", !ok);
};

$("paste").onclick = async () => {
  if (diving) return;
  let text: string | null = null;
  try { text = await navigator.clipboard.readText(); } catch { text = copied; }
  if (text === null) { clipMessage("クリップボードを読めなかった。先にコピーボタンを押すか、ブラウザの許可を確かめて", true); return; }
  if (!text.trim()) { clipMessage("クリップボードが空なので置き換えなかった", true); return; }
  // 直前の入力とまとめず、ペーストだけを1回の Ctrl+Z で戻せるようにする
  editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: text }, annotations: isolateHistory.of("full") });
  editor.focus(); // すぐ Ctrl+Z で戻せるように
  clipMessage(`エディタのコードをすべて置き換えた（${text.split("\n").length} 行）。元に戻すには Ctrl+Z`);
};

// ---------- タブ ----------
document.querySelectorAll<HTMLButtonElement>(".tabs button").forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll<HTMLButtonElement>(".tabs button").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
    document.querySelectorAll<HTMLElement>(".panel").forEach((p) => { p.hidden = p.id !== "panel-" + b.dataset.tab; });
  };
});

// ---------- 描画 ----------
function renderProfile() {
  const need = D.xpToNext(profile.level);
  $("profile").innerHTML = `
    <span>Lv <b>${profile.level}</b> <span class="xpbar" title="${profile.xp} / ${need}"><i style="width:${Math.min(100, (profile.xp / need) * 100)}%"></i></span></span>
    <span>金貨 <b>${profile.gold}</b></span>
    <span>転生 <b>${profile.rebirth.count}</b> 回 / 残りポイント <b>${profile.rebirth.points}</b></span>
    <span>最深 <b>${profile.bestFloor}</b> 階</span>`;
}

function renderApi() {
  const unlocked = D.unlockedApis(profile.level, profile.rebirth.early);
  const slots = D.memorySlotsFor(profile.level, profile.rebirth.memory * D.MEMORY_PER_POINT);
  const rows = D.API_GROUPS.map((g) => {
    const ok = g.apis.every((a) => unlocked.has(a));
    const early = profile.rebirth.early.includes(g.id);
    return `<tr class="${ok ? "" : "locked"}">
      <td>${ok ? `<span class="ok">✓ Lv${g.level}${early ? "（先読み）" : ""}</span>` : `<span class="lock">🔒 Lv${g.level}</span>`}</td>
      <td>${g.apis.map((a) => `<code>${esc(apiSig(a))}</code>`).join(" ")}</td>
      <td>${g.perceived ? "◎" : ""}</td>
      <td>${esc(g.desc)}</td></tr>`;
  }).join("");
  const memRows = D.MEMORY_SLOTS.map(([lv, n]) => `Lv${lv}: ${n}枠`).join(" / ");
  $("panel-api").innerHTML = `
    <p><code>function onTurn(me, world)</code> が1手番に1回呼ばれ、行動を1つ <code>return</code> する。取得系（<code>me.*</code> <code>world.*</code> 敵の <code>.hp()</code> など）は何回呼んでもよい。
    手番をまたいで残せるのは <code>memory</code> だけ（今は <b>${slots}</b> 枠。${memRows}）。1手番 ${D.STEP_LIMIT.toLocaleString()} ステップ、AST ${D.AST_NODE_LIMIT} ノードまで。</p>
    <p>◎は精度判定の対象：レベル差（相手のLv − 自分のLv ＋ 隠蔽 − 鑑定）が 0 以下なら <code>{ value, band }</code>、+1〜+4 なら <code>{ value: null, band }</code>、+5 以上なら <code>null</code>。
    <code>band</code> は <code>"low" | "mid" | "high"</code>。未解放の API は <code>undefined</code>。</p>
    <table><thead><tr><th>解放</th><th>API</th><th>◎</th><th>説明</th></tr></thead><tbody>${rows}</tbody></table>
    <p>座標は <code>{ x, y }</code>、方向は <code>"N" "E" "S" "W"</code>、距離はマンハッタン距離。敵は <code>world.nearestEnemy()</code> などが返すオブジェクトで、<code>enemy.hp()</code> のように <code>target.*</code> を呼ぶ。</p>`;
}

function apiSig(a: string): string {
  const sig: Record<string, string> = {
    "me.distanceTo": "me.distanceTo(t)", "world.isUnknown": "world.isUnknown(pos)", "world.path": "world.path(to)", "world.tileAt": "world.tileAt(pos)",
    "act.move": "act.move(dir)", "act.moveToward": "act.moveToward(t)", "act.attack": "act.attack(t)", "act.useItem": "act.useItem(item, t?)",
    "act.moveTo": "act.moveTo(tile)", log: "log(...)",
  };
  return sig[a] ?? a + "()";
}

function renderEquip() {
  const opts = (cur: EquipId | undefined) => `<option value="">（空き）</option>` + profile.owned.map((e) =>
    `<option value="${e}" ${e === cur ? "selected" : ""} ${profile.equipped.includes(e) && e !== cur ? "disabled" : ""}>${esc(D.EQUIPS[e].name)}</option>`).join("");
  const slots = Array.from({ length: D.EQUIP_SLOTS }, (_, i) => `<label>スロット${i + 1} <select data-slot="${i}" ${diving ? "disabled" : ""}>${opts(profile.equipped[i])}</select></label>`).join("");
  const all = (Object.keys(D.EQUIPS) as EquipId[]).map((e) => {
    const d = D.EQUIPS[e], own = profile.owned.includes(e);
    return `<tr class="${own ? "" : "locked"}"><td>${own ? esc(d.name) : "？？？"}</td><td>${own ? esc(d.desc) : "宝箱やボスから見つかる"}</td></tr>`;
  }).join("");
  $("panel-equip").innerHTML = `
    <p>装備は3スロット。変更は準備フェーズだけ。装備していないスロットの API は <code>undefined</code> なので、<code>equip.ring?.blink(tile)</code> のように書けば入れ替えても壊れない。残り回数は <code>equip.ring.charges</code>。</p>
    <div class="slots">${slots}</div>
    <table><thead><tr><th>装備</th><th>API・効果</th></tr></thead><tbody>${all}</tbody></table>`;
  $("panel-equip").querySelectorAll<HTMLSelectElement>("select").forEach((s) => {
    s.onchange = () => {
      const i = Number(s.dataset.slot);
      const next = [...profile.equipped];
      next[i] = s.value as EquipId;
      profile.equipped = next.filter((x, j) => x && next.indexOf(x) === j) as EquipId[];
      saveProfile(profile);
      renderEquip();
    };
  });
}

function renderShop() {
  const kinds: ItemKind[] = ["potion", "antidote", "firebomb"];
  const stash = profile.stash.map((k) => D.ITEMS[k].name).join("、") || "なし";
  $("panel-shop").innerHTML = `
    <p>消耗品を買って持ち込める（最大 ${D.INVENTORY_MAX} 個）。使うには <code>me.inventory()</code> と <code>act.useItem()</code>（Lv5）が要る。使わなかった分は持ち帰る。全滅すると失う。</p>
    ${kinds.map((k) => `<div class="row"><button data-buy="${k}" ${diving || profile.gold < D.ITEMS[k].price || profile.stash.length >= D.INVENTORY_MAX ? "disabled" : ""}>${esc(D.ITEMS[k].name)}（${D.ITEMS[k].price}金貨）</button>
      <span>${k === "potion" ? `最大HPの${D.POTION_HEAL * 100}%回復` : k === "antidote" ? "毒を治す" : `4マス以内の敵に ${D.FIREBOMB_DMG} ダメージ（<code>act.useItem(item, enemy)</code>）`}</span></div>`).join("")}
    <p>持ち込み：${esc(stash)}</p>`;
  $("panel-shop").querySelectorAll<HTMLButtonElement>("[data-buy]").forEach((b) => {
    b.onclick = () => { if (buy(profile, b.dataset.buy as ItemKind)) { saveProfile(profile); renderAll(); } };
  });
}

function renderRebirth() {
  const r = profile.rebirth;
  const gain = D.rebirthPointsFor(profile.level, profile.everCleared);
  const groups = D.API_GROUPS.filter((g) => g.level > 1 && !r.early.includes(g.id) && g.level > profile.level);
  const btn = (k: SpendKind, label: string, extra = "") => `<button data-spend="${k}" ${diving || !canSpend(profile, k, k === "early" ? groups[0]?.id : undefined) ? "disabled" : ""}>${label}</button>${extra}`;
  $("panel-rebirth").innerHTML = `
    <h3>転生</h3>
    <p>Lv${D.REBIRTH_MIN_LEVEL} 以上で転生できる。レベルは 1 に戻り、転生ポイントを得る（今転生すると <b>${canRebirth(profile) ? gain : 0}</b> ポイント）。装備・金貨・スクリプトは残る。</p>
    <div class="row"><button id="do-rebirth" ${diving || !canRebirth(profile) ? "disabled" : ""}>転生する（Lv${profile.level} → Lv1）</button></div>
    <h3>ポイントを振る（残り ${r.points}）</h3>
    <table><tbody>
      <tr><td>鑑定</td><td>精度判定のレベル差を −1（${r.appraise} / ${D.APPRAISE_MAX}）</td><td>${btn("appraise", "+1")}</td></tr>
      <tr><td>記憶</td><td><code>memory</code> の枠 +${D.MEMORY_PER_POINT}（今 +${r.memory * D.MEMORY_PER_POINT}）</td><td>${btn("memory", "+1")}</td></tr>
      <tr><td>先読み</td><td>API を1つ選んで、本来のレベルより早く解放${r.early.length ? `（解放済み：${r.early.map((id) => D.API_GROUPS.find((g) => g.id === id)!.apis.join(", ")).join(" / ")}）` : ""}</td>
        <td><select id="early" ${diving || !groups.length ? "disabled" : ""}>${groups.map((g) => `<option value="${g.id}">Lv${g.level} ${esc(g.apis.join(", "))}</option>`).join("")}</select> ${btn("early", "解放")}</td></tr>
      <tr><td>HP</td><td>最大HP +5（今 +${r.hp * 5}）</td><td>${btn("hp", "+1")}</td></tr>
      <tr><td>攻撃</td><td>攻撃力 +1（今 +${r.atk}）</td><td>${btn("atk", "+1")}</td></tr>
      <tr><td>素早さ</td><td>素早さ +1（今 +${r.spd}）。手番が多く回る</td><td>${btn("spd", "+1")}</td></tr>
    </tbody></table>`;
  $("do-rebirth").onclick = () => {
    if (!confirm(`Lv${profile.level} から Lv1 に戻り、転生ポイントを ${gain} 得ます。よろしいですか？`)) return;
    rebirth(profile); saveProfile(profile); renderAll();
  };
  $("panel-rebirth").querySelectorAll<HTMLButtonElement>("[data-spend]").forEach((b) => {
    b.onclick = () => {
      const k = b.dataset.spend as SpendKind;
      const g = k === "early" ? ($("early") as HTMLSelectElement).value : undefined;
      if (spend(profile, k, g)) { saveProfile(profile); renderAll(); }
    };
  });
}

function floorTable(r: DiveResult) {
  return `<table><thead><tr><th>階</th><th>手番</th><th>到達時の探索率</th><th>被ダメージ</th><th>再訪・失敗した移動</th></tr></thead><tbody>
    ${r.floors.map((f) => `<tr><td>${f.floor}</td><td>${f.turns}</td><td>${Math.round(f.exploredAtLeave * 100)}%${f.fullyExplored ? " ★" : ""}</td><td>${f.damageTaken}</td><td>${f.wastedMoves}</td></tr>`).join("")}
  </tbody></table>`;
}

function renderRecord() {
  const best = profile.practiceBest === null ? "未達成" : `${profile.practiceBest} 手番`;
  $("panel-record").innerHTML = `
    <p>潜行 ${profile.dives} 回 / 最深 ${profile.bestFloor} 階 / 攻略 ${profile.everCleared ? "あり" : "まだ"} / 練習フロア 100% の最短：<b>${best}</b></p>
    ${lastRun ? `<h3>直前の潜行（シード ${lastRun.seed}${lastRun.practice ? "・練習" : ""}、計算 ${lastRun.ms}ms、最大 ${lastRun.maxSteps} ステップ/手番）</h3>${floorTable(lastRun.result)}` : "<p>まだ潜っていない。</p>"}
    <div class="row"><button id="reset" ${diving ? "disabled" : ""}>進行状況をリセット</button></div>`;
  $("reset").onclick = () => {
    if (!confirm("レベル・装備・転生・金貨をすべて初期化します（スクリプトは残します）。")) return;
    const script = profile.script;
    localStorage.removeItem("script-dungeon/profile");
    profile = loadProfile();
    profile.script = script;
    saveProfile(profile); renderAll();
  };
}

function renderAll() { renderProfile(); renderApi(); renderEquip(); renderShop(); renderRebirth(); renderRecord(); }

// ---------- 潜行 ----------
const worker = new Worker(new URL("../worker.ts", import.meta.url), { type: "module" });
const logEl = $("log");
function addLog(text: string, kind: string) {
  const li = document.createElement("li");
  li.className = kind;
  li.textContent = text;
  logEl.append(li);
  while (logEl.childElementCount > 600) logEl.firstElementChild!.remove();
  logEl.scrollTop = logEl.scrollHeight;
}

function renderHud(h: HudState) {
  const low = h.hp < h.maxHp * 0.3;
  $("hud").innerHTML = `<span>${h.floor}階</span><span class="${low ? "warn" : "hp"}">HP ${h.hp} / ${h.maxHp}</span>
    <span>探索率 ${Math.round(h.explored * 100)}%</span><span>手番 ${h.turn}</span>
    ${h.casting !== null ? `<span class="warn">帰還詠唱 残り${h.casting}</span>` : ""}
    ${h.statuses.length ? `<span class="warn">${h.statuses.map((s) => (s === "poison" ? "毒" : "スタン")).join(" ")}</span>` : ""}`;
}

function setDiving(on: boolean) {
  diving = on;
  ($("dive") as HTMLButtonElement).disabled = on;
  ($("practice") as HTMLButtonElement).disabled = on;
  exSel.disabled = on;
  ($("paste") as HTMLButtonElement).disabled = on;
  ($("skip") as HTMLButtonElement).disabled = !on;
  editor.dispatch({ effects: readOnly.reconfigure(EditorState.readOnly.of(on)) });
  $("editor").classList.toggle("locked", on);
  renderAll();
}

function startDive(practice: boolean) {
  if (diving || !checkScript()) return;
  const seed = practice ? D.PRACTICE_SEED : (Math.random() * 2 ** 31) >>> 0;
  const loadout = loadoutOf(profile);
  setDiving(true);
  logEl.innerHTML = "";
  addLog(practice ? "練習フロアに入った（固定シード・モンスターなし）" : `潜行開始（シード ${seed}）`, "info");
  worker.onmessage = (ev: MessageEvent<{ ok: true; events: DiveEvent[]; ms: number; maxSteps: number } | { ok: false; message: string }>) => {
    const m = ev.data;
    if (!m.ok) { addLog(m.message, "error"); setDiving(false); return; }
    const end = m.events[m.events.length - 1];
    if (end.t !== "end") { setDiving(false); return; }
    // 再読み込みでやり直せないよう、精算はシミュレーションが終わった時点で反映する
    const settlement = settle(profile, end.result);
    saveProfile(profile);
    lastRun = { result: end.result, settlement, seed, practice, ms: m.ms, maxSteps: m.maxSteps };
    scene.start(m.events, {
      onLog: addLog,
      onHud: renderHud,
      onEnd: () => { setDiving(false); showResult(); },
    });
  };
  worker.postMessage({ code: editor.state.doc.toString(), loadout, seed, practice });
}

const OUTCOME: Record<DiveResult["outcome"], string> = {
  cleared: "ダンジョン攻略！", retreated: "帰還した", dead: "全滅…", timeout: "時間切れで強制帰還", practiceDone: "練習フロア踏破！",
};

function showResult() {
  if (!lastRun) return;
  const { result: r, settlement: s, practice } = lastRun;
  const lv = s.levelAfter > s.levelBefore ? `<p class="big">レベルアップ！ Lv${s.levelBefore} → <b>Lv${s.levelAfter}</b></p>` : "";
  const unlockedNow = D.API_GROUPS.filter((g) => g.level > s.levelBefore && g.level <= s.levelAfter);
  $("result-body").innerHTML = `
    <h2>${OUTCOME[r.outcome]}</h2>
    ${practice ? `<p class="big">${r.floors[0]?.turns ?? 0} 手番（最短 ${profile.practiceBest ?? "—"}）／探索率 ${Math.round((r.floors[0]?.exploredAtLeave ?? 0) * 100)}%</p>` : `
    <p class="big">到達 ${r.floorsReached} 階 ／ 撃破 ${r.kills} ／ 経験値 +${s.xp}</p>
    <p>金貨 ${r.gold}${r.outcome === "dead" ? ` → 半減して <b>${s.gold}</b>` : r.bonusRate > 1 ? ` × 探索ボーナス ${r.bonusRate.toFixed(2)} = <b>${s.gold}</b>` : ` = <b>${s.gold}</b>`}</p>`}
    ${lv}
    ${unlockedNow.length ? `<p>新しく解放：${unlockedNow.map((g) => g.apis.map((a) => `<code>${a}</code>`).join(" ")).join(" ")}</p>` : ""}
    ${s.newEquip.length ? `<p>新しい装備：${s.newEquip.map((e) => D.EQUIPS[e].name).join("、")}</p>` : ""}
    ${s.lostEquip.length ? `<p>失った装備：${s.lostEquip.map((e) => D.EQUIPS[e].name).join("、")}</p>` : ""}
    ${floorTable(r)}
    <p>★ = 探索率 100%（隠し宝箱と報酬倍率 +${D.BONUS_PER_FULL_FLOOR}）</p>`;
  ($("result") as HTMLDialogElement).showModal();
}

$("dive").onclick = () => startDive(false);
$("practice").onclick = () => startDive(true);
$("skip").onclick = () => scene?.skip();
document.querySelectorAll<HTMLButtonElement>("[data-speed]").forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll("[data-speed]").forEach((x) => x.classList.toggle("on", x === b));
    if (scene) scene.speed = Number(b.dataset.speed);
  };
});

createGame($("game")).then((s) => { scene = s; });
renderAll();
checkScript();
