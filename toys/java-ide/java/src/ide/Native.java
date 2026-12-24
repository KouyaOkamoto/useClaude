package ide;

/** JavaScript 側（js/java.js の natives）で実装するメソッド。★ は Promise を返し、Java からは待つ呼び出しに見える */
final class Native {
    private Native() { }

    /** 標準出力・標準エラー。console は RunGroup の番号 */
    static native void out(int console, boolean err, byte[] data);
    /** ★ 標準入力の1行（改行つき UTF-8）。長さ 0 なら入力の終わり */
    static native byte[] stdin(int console);
    /** ★ ブラウザに制御を返す */
    static native void pause();
    /** 出来事の通知（プログラムの終了など） */
    static native void event(String json);
    /** ★ ブレークポイントで止まり、次の指示を待つ */
    static native String suspend(String json);
    /** HTTP の応答 */
    static native void response(int id, int status, String headers, byte[] body);

    /** ★ MySQL への接続。0 なら拒否 */
    static native int dbOpen(int console);
    static native void dbSend(int id, byte[] data);
    /** ★ 届いたデータ。長さ 0 なら切断、null なら時間切れ */
    static native byte[] dbReceive(int id, int timeoutMs);
    static native void dbClose(int id);

    /** ★ PBKDF2（Crypto）。できなければ null */
    static native byte[] pbkdf2(String hash, byte[] password, byte[] salt, int iterations, int bits);
}
