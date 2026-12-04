package dojo;

/**
 * 時間切れの見張り。ユーザーのコードのループ本体とメソッドの先頭に {@code dojo.G.t();} を差し込む。
 * CheerpJ の JVM はブラウザのメインスレッドで動き、別スレッドからは止められないため、
 * ユーザーのコード自身に「時間切れなら例外を投げる」確認をさせる。
 */
public final class G {
    private G() { }

    /** この時刻（ミリ秒）を過ぎたら t() が Timeout を投げる */
    public static volatile long deadline = Long.MAX_VALUE;
    /** 実行全体の締め切り（テスト1件ごとの締め切りはこれを超えない） */
    static volatile long total = Long.MAX_VALUE;

    private static int calls;

    /** 時計を見るのは 256 回に 1 回（毎回だとループが遅くなる） */
    public static void t() {
        if ((++calls & 255) == 0 && System.currentTimeMillis() > deadline) throw new Timeout();
    }

    /** 時間切れ。Exception ではなく Error にして、ふつうの catch (Exception e) で握りつぶされにくくする */
    public static final class Timeout extends Error {
        public Timeout() { super("時間切れ（無限ループの可能性）", null, false, false); }
    }
}
