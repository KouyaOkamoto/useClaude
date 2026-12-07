// 診断用の集計（親機とコントローラで共有）
import type { CandidateInfo } from "./transport/types";
import { BUILD_ID } from "./config";
import { PROTOCOL_VERSION } from "./protocol/messages";
import { wakeLock } from "./util/wakelock";
import { canFullscreen, canVibrate } from "./util/device";
import { sound } from "./util/sound";

const KIND_LABEL = { ipv4: "IPv4", ipv6: "IPv6", mdns: "mDNS", unknown: "非公開" } as const;

/** 候補の一覧を「host/IPv4 ×2, host/mDNS ×1」のように数える */
export function summarizeCandidates(list: CandidateInfo[]): string {
  if (!list.length) return "なし";
  const m = new Map<string, number>();
  for (const c of list) {
    const k = `${c.type}/${KIND_LABEL[c.addressKind]}${c.protocol === "tcp" ? "/tcp" : ""}`;
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m].map(([k, n]) => `${k}${n > 1 ? ` ×${n}` : ""}`).join(", ");
}

export function describeCandidate(c: CandidateInfo | null): string {
  if (!c) return "—";
  if (!c.address) return `${c.type}（アドレス非公開）`;
  return `${c.type} ${KIND_LABEL[c.addressKind]} ${c.address}:${c.port}`;
}

/** 候補が mDNS だけかどうか（テザリングでつながりにくい目安） */
export function onlyMdns(list: CandidateInfo[]): boolean {
  return list.length > 0 && list.every((c) => c.addressKind === "mdns");
}

export async function environmentRows(extra: [string, string][] = []): Promise<[string, string][]> {
  const bd = (window as unknown as { BarcodeDetector?: { getSupportedFormats(): Promise<string[]> } }).BarcodeDetector;
  let barcode = "なし（jsQR を使う）";
  if (bd) {
    try {
      barcode = (await bd.getSupportedFormats()).includes("qr_code") ? "あり（QR 対応）" : "あるが QR 非対応（jsQR を使う）";
    } catch {
      barcode = "エラー（jsQR を使う）";
    }
  }
  let camera = "不明";
  try {
    camera = (await navigator.permissions.query({ name: "camera" as PermissionName })).state;
  } catch {
    camera = typeof navigator.mediaDevices?.getUserMedia === "function" ? "問い合わせ不可" : "カメラ API なし";
  }
  return [
    ["ビルド / プロトコル", `${BUILD_ID} / v${PROTOCOL_VERSION}`],
    ["カメラの許可", `${camera}${camera === "granted" ? "（実 IP の候補が出るはず）" : ""}`],
    ["BarcodeDetector", barcode],
    ["CompressionStream", typeof CompressionStream === "function" ? "あり" : "なし（D 形式を使えない）"],
    ["Wake Lock", wakeLock.status],
    ["振動", canVibrate() ? "あり" : "なし"],
    ["フルスクリーン", canFullscreen() ? "あり" : "なし"],
    ["効果音", sound.unlocked ? "解除済み" : "未解除（どこかをタップすると解除）"],
    ["Service Worker", navigator.serviceWorker?.controller ? "有効（オフラインでも開ける）" : "未登録"],
    ["画面", `${innerWidth}×${innerHeight} @${devicePixelRatio}`],
    ["User-Agent", navigator.userAgent],
    ...extra,
  ];
}
