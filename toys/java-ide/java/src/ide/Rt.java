package ide;

import java.util.ArrayList;
import java.util.List;

/**
 * 利用者のコードに差し込む呼び出し（Build.Inserter）。
 *
 * <ul>
 *   <li>t … ループのたびに制御をブラウザへ返し、停止ボタンを効かせる</li>
 *   <li>in / out / at … CheerpJ のスタックトレースには行番号が無いので、いまの行を自分で覚えておき、例外を捕まえたところで書き込む</li>
 *   <li>ix … CheerpJ の配列の範囲外の例外にはメッセージが無いので、本物と同じメッセージを付ける</li>
 * </ul>
 */
public final class Rt {
    private Rt() { }

    private static int count;
    private static long last;

    /** 停止ボタン・System.exit で、スレッドを巻き戻すための例外。catch (Exception e) では捕まらない */
    static final class Stopped extends ThreadDeath {
        private static final long serialVersionUID = 1L;
    }

    /** ループ本体とメソッドの先頭 */
    public static void t() {
        if ((++count & 255) == 0) slow();
    }

    static void slow() {
        long now = System.currentTimeMillis();
        if (now - last > 30) {
            Native.pause();
            last = System.currentTimeMillis();
        }
        check();
    }

    static void check() {
        RunGroup g = RunGroup.current();
        if (g != null && g.stopped) throw new Stopped();
    }

    /** System.exit の代わり（本物は JVM ごと、つまり IDE ごと終わってしまう） */
    public static void exit(int status) {
        RunGroup g = RunGroup.current();
        if (g == null) throw new Stopped();
        g.exit(status);
        throw new Stopped();
    }

    // ------------------------------------------------------------------ いまの行

    private static final int MAX_DEPTH = 6000;

    static final class Stack {
        Frame[] frames = new Frame[64];
        int size;
        Throwable seen;
    }

    private static final ThreadLocal<Stack> STACKS = ThreadLocal.withInitial(Stack::new);
    private static Thread lastThread;
    private static Stack lastStack;

    static Stack stack() {
        Thread t = Thread.currentThread();
        if (t != lastThread) {
            lastStack = STACKS.get();
            lastThread = t;
        }
        return lastStack;
    }

    private static int calls;

    public static Frame in(String info) {
        t();
        Stack s = stack();
        // CheerpJ は再帰が深すぎると別の例外（ArithmeticException）になるので、その前に本物と同じ例外にする
        if (s.size >= MAX_DEPTH) throw new StackOverflowError();
        if (s.size == s.frames.length) s.frames = java.util.Arrays.copyOf(s.frames, s.size * 2);
        Frame f = s.frames[s.size];
        if (f == null) s.frames[s.size] = f = new Frame();
        s.size++;
        f.info = info;
        f.l = 0;
        f.call = ++calls;
        f.after = false;
        return f;
    }

    public static void out() {
        Stack s = stack();
        s.size--;
        s.frames[s.size].values = Frame.NONE;
    }

    /** 例外を捕まえたところ（利用者の catch の先頭と、メソッドの出口）で呼ぶ。最初の1回だけ、行番号を書き込む */
    public static void at(Throwable e) {
        // catch (Throwable t) や catch (InterruptedException e) で握りつぶされても、停止は続ける
        if (e instanceof Stopped x) throw x;
        check();
        Stack s = stack();
        if (s.seen == e) return;
        s.seen = e;
        try {
            StackTraceElement[] a = e.getStackTrace();
            if (a.length > 0 && !written(a)) e.setStackTrace(rewrite(a, s));
            if (e.getMessage() == null) message(e, a);
        } catch (RuntimeException x) {
            // 表示を整えられなかっただけなので、元のまま使う
        }
        if (Dbg.recording) Dbg.thrown(e, s);
    }

    private static boolean written(StackTraceElement[] a) {
        for (StackTraceElement x : a) if (x.getLineNumber() > 0) return true;
        return false;
    }

    static StackTraceElement[] rewrite(StackTraceElement[] a, Stack s) {
        List<StackTraceElement> out = new ArrayList<>();
        int j = 0;
        boolean bottom = true; // スレッドの入口側にある、この IDE のしくみの部分
        for (int i = a.length - 1; i >= 0; i--) {
            StackTraceElement x = a[i];
            String c = x.getClassName();
            if (c.startsWith("ide.")) {
                // ここから下（入口側）はこの IDE の中。ただし Thread.run だけの下は残す
                if (c.startsWith("ide.Main") || c.startsWith("ide.Web") || c.startsWith("ide.RunGroup")) out.clear();
                continue;
            }
            if (c.contains("$$Lambda") || c.startsWith("java.lang.invoke.") || c.startsWith("jdk.internal.reflect.") || c.startsWith("java.lang.reflect.") && bottom
                || c.equals("java.lang.Thread") && x.getMethodName().equals("runWith")) continue;
            Frame f = null;
            for (int k = j; k < s.size && k < j + 4 && f == null; k++) {
                if (matches(s.frames[k], c, x.getMethodName())) {
                    f = s.frames[k];
                    j = k;
                }
            }
            if (f != null) {
                out.add(new StackTraceElement(c, x.getMethodName(), f.part(4), f.l > 0 ? f.l : -1));
                j++;
                bottom = false;
            } else if (c.startsWith("java.") || c.startsWith("javax.") || c.startsWith("jdk.") || c.startsWith("sun.")) {
                out.add(new StackTraceElement(null, c.startsWith("java.sql") || c.startsWith("javax.sql") ? "java.sql" : "java.base", null, c, x.getMethodName(), null, x.isNativeMethod() ? -2 : -1));
            } else {
                String file = SOURCES.get(outer(c));
                out.add(file == null ? x : new StackTraceElement(c, x.getMethodName(), file, -1));
                if (file != null) bottom = false;
            }
        }
        java.util.Collections.reverse(out);
        return out.toArray(new StackTraceElement[0]);
    }

    private static boolean matches(Frame f, String className, String method) {
        if (!className.startsWith(f.part(0))) return false;
        String m = f.part(2);
        return method.equals(m) || m.startsWith("lambda$") && method.startsWith("lambda$");
    }

    /** 利用者のクラス → ファイル名（1行のラムダ式など、行を覚えていないところの表示用） */
    static final java.util.Map<String, String> SOURCES = new java.util.concurrent.ConcurrentHashMap<>();

    private static String outer(String c) {
        int d = c.indexOf('$');
        return d < 0 ? c : c.substring(0, d);
    }

    private static void message(Throwable e, StackTraceElement[] a) {
        if (e.getClass() == ArithmeticException.class && a.length > 0 && SOURCES.containsKey(outer(a[0].getClassName()))) {
            // ネイティブの例外はメッセージだけが空。整数の 0 除算しかない
            setMessage(e, "/ by zero");
        }
    }

    private static sun.misc.Unsafe unsafe;
    private static long offset;

    private static void setMessage(Throwable e, String text) {
        try {
            if (unsafe == null) {
                java.lang.reflect.Field f = sun.misc.Unsafe.class.getDeclaredField("theUnsafe");
                f.setAccessible(true);
                unsafe = (sun.misc.Unsafe) f.get(null);
                offset = unsafe.objectFieldOffset(Throwable.class.getDeclaredField("detailMessage"));
            }
            unsafe.putObject(e, offset, text);
        } catch (ReflectiveOperationException | RuntimeException x) {
            // メッセージなしのまま
        }
    }

    // ------------------------------------------------------------------ キャスト

    public static Object cast(Class<?> type, Object v) {
        if (v != null && !type.isInstance(v) && !type.isPrimitive()) {
            throw new ClassCastException("class " + v.getClass().getName() + " cannot be cast to class " + type.getName() + " (" + where(v.getClass(), type) + ")");
        }
        return v;
    }

    private static String where(Class<?> a, Class<?> b) {
        String x = module(a);
        String y = module(b);
        if (x.equals(y)) return a.getName() + " and " + b.getName() + " are in " + x;
        return a.getName() + " is in " + x + "; " + b.getName() + " is in " + y;
    }

    private static String module(Class<?> c) {
        return c.getName().startsWith("java.") ? "module java.base of loader 'bootstrap'" : "unnamed module of loader 'app'";
    }

    // ------------------------------------------------------------------ 配列の添字

    private static int bad(int i, int n) { throw new ArrayIndexOutOfBoundsException("Index " + i + " out of bounds for length " + n); }

    public static int ix(int[] a, int i) { return a == null || i >= 0 && i < a.length ? i : bad(i, a.length); }
    public static int ix(long[] a, int i) { return a == null || i >= 0 && i < a.length ? i : bad(i, a.length); }
    public static int ix(double[] a, int i) { return a == null || i >= 0 && i < a.length ? i : bad(i, a.length); }
    public static int ix(float[] a, int i) { return a == null || i >= 0 && i < a.length ? i : bad(i, a.length); }
    public static int ix(char[] a, int i) { return a == null || i >= 0 && i < a.length ? i : bad(i, a.length); }
    public static int ix(byte[] a, int i) { return a == null || i >= 0 && i < a.length ? i : bad(i, a.length); }
    public static int ix(short[] a, int i) { return a == null || i >= 0 && i < a.length ? i : bad(i, a.length); }
    public static int ix(boolean[] a, int i) { return a == null || i >= 0 && i < a.length ? i : bad(i, a.length); }
    public static int ix(Object[] a, int i) { return a == null || i >= 0 && i < a.length ? i : bad(i, a.length); }
}
