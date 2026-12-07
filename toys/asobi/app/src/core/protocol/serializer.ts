// 封筒 ⇔ 送信データ の変換。今は JSON。バイナリにするときはこのインターフェースの実装を足して差し替える。

export type Wire = string | ArrayBuffer;

export interface RawEnvelope {
  v: number;
  t: string;
  seq: number;
  ts: number;
  p: unknown;
}

export interface Serializer {
  readonly name: string;
  encode(e: RawEnvelope): Wire;
  /** 形が壊れていたら例外を投げる */
  decode(w: Wire): RawEnvelope;
}

export class ProtocolError extends Error {}

export const jsonSerializer: Serializer = {
  name: "json",
  encode(e) {
    return JSON.stringify(e);
  },
  decode(w) {
    const text = typeof w === "string" ? w : new TextDecoder().decode(w);
    let o: unknown;
    try {
      o = JSON.parse(text);
    } catch {
      throw new ProtocolError("JSON として読めない");
    }
    if (!o || typeof o !== "object") throw new ProtocolError("封筒がオブジェクトでない");
    const e = o as Record<string, unknown>;
    if (typeof e.v !== "number" || typeof e.t !== "string" || typeof e.seq !== "number" || typeof e.ts !== "number" || !("p" in e)) {
      throw new ProtocolError("封筒の項目が足りない");
    }
    return e as unknown as RawEnvelope;
  },
};
