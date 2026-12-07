// Transport 実装の共通部分（状態遷移とイベント）
import type { Channel } from "../protocol/messages";
import type { Wire } from "../protocol/serializer";
import { Emitter } from "../util/emitter";
import type { Transport, TransportState, TransportStats } from "./types";

let counter = 0;
export function newId(prefix: string): string {
  const rnd = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${++counter}-${rnd}`;
}

export abstract class BaseTransport implements Transport {
  abstract readonly kind: string;
  readonly id: string;
  private _state: TransportState = "new";
  private readonly msg = new Emitter<[Channel, Wire]>();
  private readonly stateEv = new Emitter<[TransportState]>();
  private readonly closeEv = new Emitter<[string]>();
  private openWaiters: { resolve: () => void; reject: (e: Error) => void }[] = [];
  protected bytesSent = 0;
  protected bytesReceived = 0;

  constructor(idPrefix: string) {
    this.id = newId(idPrefix);
  }

  get state(): TransportState {
    return this._state;
  }

  protected setState(s: TransportState, reason: string = s): void {
    if (this._state === s) return;
    if (this._state === "closed" || this._state === "failed") return; // 終わった通信路は戻らない
    this._state = s;
    this.stateEv.emit(s);
    if (s === "open") {
      for (const w of this.openWaiters.splice(0)) w.resolve();
    }
    if (s === "closed" || s === "failed") {
      for (const w of this.openWaiters.splice(0)) w.reject(new Error(`transport ${s}: ${reason}`));
      this.closeEv.emit(reason);
      this.msg.clear();
      this.stateEv.clear();
      this.closeEv.clear();
    }
  }

  protected deliver(ch: Channel, data: Wire): void {
    this.bytesReceived += typeof data === "string" ? data.length : data.byteLength;
    this.msg.emit(ch, data);
  }

  connect(): Promise<void> {
    if (this._state === "open") return Promise.resolve();
    if (this._state === "closed" || this._state === "failed") return Promise.reject(new Error(`transport ${this._state}`));
    return new Promise((resolve, reject) => this.openWaiters.push({ resolve, reject }));
  }

  send(ch: Channel, data: Wire): void {
    if (this._state !== "open") return;
    this.bytesSent += typeof data === "string" ? data.length : data.byteLength;
    this.rawSend(ch, data);
  }

  protected abstract rawSend(ch: Channel, data: Wire): void;

  onMessage(cb: (ch: Channel, data: Wire) => void) {
    return this.msg.on(cb);
  }
  onStateChange(cb: (s: TransportState) => void) {
    return this.stateEv.on(cb);
  }
  onClose(cb: (reason: string) => void) {
    if (this._state === "closed" || this._state === "failed") {
      queueMicrotask(() => cb(this._state));
      return () => {};
    }
    return this.closeEv.on(cb);
  }

  close(reason = "closed"): void {
    this.setState("closed", reason);
  }

  abstract stats(): Promise<TransportStats>;
}
