package dojo;

import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.lang.reflect.Array;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.StringJoiner;

/**
 * 自作の小さいテストランナー（JUnit の代わり）。隠しテストの Main（__DojoTest）から呼ばれる。
 * 期待値は show() の書式の文字列で比べる（例: 6 / "abc" / [1, 2] / {"a"=1} / throws IllegalArgumentException）。
 */
public final class T {
    private T() { }

    public interface Expr { Object get() throws Throwable; }
    public interface Block { void run() throws Throwable; }

    /** 1件の結果: 名前, 合否, 期待値, 実際の値, 補足, 種類（value / out） */
    static final List<String[]> results = new ArrayList<>();
    static int perTestMs = 2000;

    static void reset(int ms) {
        results.clear();
        perTestMs = ms;
    }

    /** 式の値を比べる */
    public static void eq(String name, Expr expr, String expected) {
        Object[] r = call(() -> expr.get());
        String actual;
        String detail = "";
        if (r[2] != null) {
            actual = "(止まらない)";
            detail = stuck();
        } else if (r[1] != null) {
            String[] d = describe((Throwable) r[1]);
            actual = d[0];
            detail = d[1];
        } else {
            actual = clip(show(r[0]));
        }
        results.add(new String[] {name, String.valueOf(expected.equals(actual)), expected, actual, detail, "value"});
    }

    /** HTTP の結果の要約（__Web.check の戻り値）を比べる（行末の空白と最後の改行は無視） */
    public static void http(String name, Expr expr, String expected) {
        Object[] r = call(() -> expr.get());
        String actual;
        String detail = "";
        if (r[2] != null) {
            actual = "(止まらない)";
            detail = stuck();
        } else if (r[1] != null) {
            String[] d = describe((Throwable) r[1]);
            actual = d[0];
            detail = d[1];
        } else {
            actual = clip(String.valueOf(r[0]));
        }
        boolean pass = detail.isEmpty() && normalize(expected).equals(normalize(actual));
        results.add(new String[] {name, String.valueOf(pass), expected, actual, detail, "out"});
    }

    /**
     * DB コース: 式の値（expectedValue が null なら見ない）と、実行後の DB の中身（sqls の結果）をまとめて比べる。
     * 書式は js/judge-core.js の expectedDb と同じ:
     *   戻り値: 3
     *   -- SELECT id, name FROM users ORDER BY id
     *   id | name
     *   1 | "Alice"
     * DB の中身は、コミットされていない変更を捨ててから調べる（コミットし忘れは「変わっていない」に見える）。
     */
    public static void db(String name, Expr expr, String expectedValue, String[] sqls, String expected) {
        Object[] r = call(() -> expr.get());
        StringBuilder actual = new StringBuilder();
        String detail = "";
        if (r[2] != null) {
            results.add(new String[] {name, "false", expected, "(止まらない)", stuck(), "out"});
            return;
        }
        if (r[1] != null) {
            String[] d = describe((Throwable) r[1]);
            if (expectedValue == null || !expectedValue.equals(d[0])) detail = d[1];
            if (expectedValue != null) actual.append("戻り値: ").append(d[0]).append('\n');
        } else if (expectedValue != null) {
            actual.append("戻り値: ").append(clip(show(r[0]))).append('\n');
        }
        for (String sql : sqls) {
            actual.append("-- ").append(sql).append('\n');
            try {
                actual.append(Db.table(sql)).append('\n');
            } catch (RuntimeException e) {
                actual.append("(調べられません: ").append(e.getMessage()).append(")\n");
            }
        }
        String a = clip(actual.toString());
        boolean pass = detail.isEmpty() && normalize(expected).equals(normalize(a));
        results.add(new String[] {name, String.valueOf(pass), expected, a, detail, "out"});
    }

    /** 標準出力を比べる（行末の空白と最後の改行は無視） */
    public static void out(String name, Block block, String expected) {
        PrintStream old = System.out;
        ByteArrayOutputStream buf = new Runner.Capture(32 * 1024);
        System.setOut(new PrintStream(buf, true, StandardCharsets.UTF_8));
        Object[] r;
        try {
            r = call(() -> { block.run(); return null; });
        } finally {
            System.out.flush();
            System.setOut(old);
        }
        String detail = "";
        if (r[2] != null) detail = stuck();
        else if (r[1] != null) {
            String[] d = describe((Throwable) r[1]);
            detail = d[1].isEmpty() ? d[0] : d[0] + ": " + d[1];
        }
        String actual = clip(buf.toString(StandardCharsets.UTF_8));
        boolean pass = detail.isEmpty() && normalize(expected).equals(normalize(actual));
        results.add(new String[] {name, String.valueOf(pass), expected, actual, detail, "out"});
    }

    /**
     * テスト1件を別のスレッドで動かし、制限時間まで待つ。戻り値は {値, 例外, 止まらなかったら TRUE}。
     * CheerpJ のスレッドは協調型（1つが計算し続けると他は動かない）なので、
     * 計算し続けるループは差し込んだ G.t() が例外で止め、デッドロックや待ちっぱなしは join の時間切れで見切る。
     * 見切ったスレッドは止められないので、デーモンにして置き去りにする。
     */
    private static Object[] call(Expr body) {
        Object[] box = new Object[3];
        Thread t = new Thread(null, () -> {
            try {
                box[0] = body.get();
            } catch (Throwable e) {
                box[1] = e;
            }
        }, "dojo-test", 64L * 1024 * 1024);
        t.setDaemon(true);
        begin();
        t.start();
        try {
            t.join(perTestMs + 500L);
        } catch (InterruptedException ignore) {
            Thread.currentThread().interrupt();
        }
        end();
        if (t.isAlive()) box[2] = Boolean.TRUE;
        return box;
    }

    private static String stuck() {
        return perTestMs + "ms 以内に終わりませんでした。デッドロックや終わらない待ち（join / get / take など）、または待ち時間が積み重なっていて並行に動いていない、などが考えられます。";
    }

    private static void begin() {
        G.deadline = Math.min(G.total, System.currentTimeMillis() + perTestMs);
    }

    private static void end() {
        G.deadline = G.total;
    }

    /** 例外を「実際の値」と「補足」に分ける */
    private static String[] describe(Throwable e) {
        if (e instanceof G.Timeout) {
            return new String[] {"(時間切れ)", perTestMs + "ms 以内に終わりませんでした。無限ループになっていませんか？"};
        }
        if (e instanceof StackOverflowError || Runner.looksLikeStackOverflow(e)) {
            return new String[] {"throws StackOverflowError", "再帰が深すぎます。終わらない再帰になっていませんか？"};
        }
        String where = Runner.userFrame(e);
        return new String[] {"throws " + e.getClass().getSimpleName(), e + (where.isEmpty() ? "" : "（" + where + "）")};
    }

    static String normalize(String s) {
        String[] lines = s.replace("\r", "").split("\n", -1);
        StringBuilder sb = new StringBuilder();
        for (String l : lines) sb.append(l.stripTrailing()).append('\n');
        return sb.toString().stripTrailing();
    }

    private static String clip(String s) {
        return s.length() > 4000 ? s.substring(0, 4000) + "…（省略）" : s;
    }

    /** 値を見やすい文字列にする。文字列は "…"、文字は '…'、配列・コレクションは中身まで */
    public static String show(Object o) {
        if (o == null) return "null";
        if (o instanceof String s) return quote(s, '"');
        if (o instanceof Character c) return quote(String.valueOf(c), '\'');
        if (o.getClass().isArray()) {
            StringJoiner j = new StringJoiner(", ", "[", "]");
            int n = Array.getLength(o);
            for (int i = 0; i < n; i++) j.add(show(Array.get(o, i)));
            return j.toString();
        }
        if (o instanceof Map<?, ?> m) {
            StringJoiner j = new StringJoiner(", ", "{", "}");
            for (Map.Entry<?, ?> e : m.entrySet()) j.add(show(e.getKey()) + "=" + show(e.getValue()));
            return j.toString();
        }
        if (o instanceof Collection<?> c) {
            StringJoiner j = new StringJoiner(", ", "[", "]");
            for (Object e : c) j.add(show(e));
            return j.toString();
        }
        if (o instanceof Optional<?> op) return op.map(v -> "Optional[" + show(v) + "]").orElse("Optional.empty");
        return String.valueOf(o);
    }

    private static String quote(String s, char q) {
        StringBuilder sb = new StringBuilder().append(q);
        for (char c : s.toCharArray()) {
            switch (c) {
                case '\n' -> sb.append("\\n");
                case '\t' -> sb.append("\\t");
                case '\r' -> sb.append("\\r");
                case '\\' -> sb.append("\\\\");
                default -> {
                    if (c == q) sb.append('\\');
                    sb.append(c);
                }
            }
        }
        return sb.append(q).toString();
    }
}
