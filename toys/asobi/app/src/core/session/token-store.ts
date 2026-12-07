// コントローラの sessionToken と名前の保存先。
// 普段は localStorage（スリープ・再読み込み・タブを開き直しても同じプレイヤーで戻れる）。
// 開発用のタブ分割モード（?t=bc）では、タブごとに別人にしたいので sessionStorage を使う。

export interface TokenStore {
  token: string | null;
  name: string;
  clear(): void;
}

export function createTokenStore(kind: "local" | "session", room = "default"): TokenStore {
  const storage = (() => {
    try {
      return kind === "local" ? localStorage : sessionStorage;
    } catch {
      return null;
    }
  })();
  const tk = `asobi.token.${room}`;
  const nk = "asobi.name";
  const get = (k: string) => storage?.getItem(k) ?? null;
  const set = (k: string, v: string | null) => {
    try {
      if (v == null) storage?.removeItem(k);
      else storage?.setItem(k, v);
    } catch {
      /* 保存できない環境 */
    }
  };
  return {
    get token() {
      return get(tk);
    },
    set token(v) {
      set(tk, v);
    },
    get name() {
      return get(nk) ?? "";
    },
    set name(v) {
      set(nk, v);
    },
    clear() {
      set(tk, null);
    },
  };
}

export function randomToken(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
