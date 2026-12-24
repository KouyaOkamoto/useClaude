package ide;

/** 実行中のメソッド1つ分。どの行にいるかを、差し込んだコードが文ごとに書き込む */
public final class Frame {
    /** いまの行 */
    public int l;
    /** "パッケージ.外側のクラス\0表示用のクラス名\0メソッド名\0引数の型\0ファイル名" */
    String info = "";
    /** 何回目の呼び出しか（Frame は使い回すので、記録で呼び出しを見分けるため） */
    int call;
    /** 直前の文を記録したので、次の文で変わった変数も記録する */
    boolean after;
    /** デバッガ用 */
    int file = -1;
    String names = "";
    Object[] values = NONE;

    static final Object[] NONE = {};

    String part(int n) {
        int from = 0;
        for (int i = 0; i < n; i++) from = info.indexOf('\0', from) + 1;
        int to = info.indexOf('\0', from);
        return info.substring(from, to < 0 ? info.length() : to);
    }
}
