// 小さなイベント発行器。on は解除関数を返す
export type Unsubscribe = () => void;

export class Emitter<A extends unknown[]> {
  private handlers = new Set<(...args: A) => void>();
  on(h: (...args: A) => void): Unsubscribe {
    this.handlers.add(h);
    return () => this.handlers.delete(h);
  }
  emit(...args: A): void {
    for (const h of [...this.handlers]) {
      try {
        h(...args);
      } catch (e) {
        console.error(e);
      }
    }
  }
  clear(): void {
    this.handlers.clear();
  }
  get size(): number {
    return this.handlers.size;
  }
}
