// プレイヤーの状態遷移（純粋関数。テストしやすいよう Session から分けている）
//
//   (hello) → connecting ──synced──→ connected
//                 │  ↑                   │
//                lost resume            lost
//                 ↓  │                   ↓
//              disconnected ←────────────┘
//                 │ expire（保持時間切れ）
//                 ↓
//                left ←── leave / kick（どの状態からでも）
import type { PlayerStatus } from "../protocol/messages";

export type PlayerEvent = "synced" | "lost" | "resume" | "expire" | "leave" | "kick";

const TABLE: Record<PlayerStatus, Partial<Record<PlayerEvent, PlayerStatus>>> = {
  connecting: { synced: "connected", lost: "disconnected", resume: "connecting", leave: "left", kick: "left" },
  connected: { lost: "disconnected", resume: "connecting", leave: "left", kick: "left" },
  disconnected: { resume: "connecting", expire: "left", leave: "left", kick: "left" },
  left: {},
};

/** 遷移先。その状態で起きない出来事なら null */
export function transition(from: PlayerStatus, ev: PlayerEvent): PlayerStatus | null {
  return TABLE[from][ev] ?? null;
}

/** 枠を使っている（満員判定に数える）状態か */
export function occupiesSlot(s: PlayerStatus): boolean {
  return s !== "left";
}
