// 基盤の設定値。URL パラメータで一部を上書きできる（開発・実機検証用）

export interface AsobiConfig {
  /** 同時に参加できるコントローラの最大数 */
  maxPlayers: number;
  /** 切断後に枠を保持する時間（ms）。過ぎると left になる */
  holdMs: number;
  /** ping を送る間隔（ms） */
  heartbeatMs: number;
  /** この時間 pong / ping が来なければ切断とみなす（ms） */
  heartbeatTimeoutMs: number;
  /** ICE 収集を待つ上限（ms） */
  iceTimeoutMs: number;
  /** 通信路: rtc（WebRTC + QR）/ bc（開発用・同じブラウザのタブ間） */
  transport: "rtc" | "bc";
  /** bc のときのルーム名 */
  room: string;
}

export const DEFAULT_CONFIG: AsobiConfig = {
  maxPlayers: 8,
  holdMs: 5 * 60_000,
  heartbeatMs: 1000,
  heartbeatTimeoutMs: 5000,
  iceTimeoutMs: 3000,
  transport: "rtc",
  room: "dev",
};

export function readConfig(search: string = location.search): AsobiConfig {
  const q = new URLSearchParams(search);
  const num = (k: string, d: number) => {
    const v = Number(q.get(k));
    return q.has(k) && Number.isFinite(v) && v > 0 ? v : d;
  };
  return {
    maxPlayers: num("max", DEFAULT_CONFIG.maxPlayers),
    holdMs: num("hold", DEFAULT_CONFIG.holdMs / 1000) * 1000,
    heartbeatMs: DEFAULT_CONFIG.heartbeatMs,
    heartbeatTimeoutMs: num("hbto", DEFAULT_CONFIG.heartbeatTimeoutMs / 1000) * 1000,
    iceTimeoutMs: num("ice", DEFAULT_CONFIG.iceTimeoutMs),
    transport: q.get("t") === "bc" ? "bc" : "rtc",
    room: q.get("room") || DEFAULT_CONFIG.room,
  };
}

export const BUILD_ID: string = typeof __BUILD_ID__ === "string" ? __BUILD_ID__ : "dev";
