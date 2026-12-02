package wasmlab;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.InputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.net.URL;
import java.net.URLClassLoader;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/**
 * ブラウザ内 Java（CheerpJ）の補助。JS から static メソッドとして呼ぶ（cheerpjRunLibrary）。
 * javac と javap は tools.jar（OpenJDK 8）のものをそのまま使う。
 */
public class Lab {

    /** コンパイル。戻り値の1行目は OK か FAIL、2行目以降は javac のメッセージ */
    public static String compile(String sourceFile, String outDir) {
        Locale.setDefault(Locale.JAPAN);
        new File(outDir).mkdirs();
        StringWriter sw = new StringWriter();
        PrintWriter pw = new PrintWriter(sw);
        long t = System.currentTimeMillis();
        int rc;
        try {
            rc = com.sun.tools.javac.Main.compile(
                    new String[] {"-encoding", "UTF-8", "-Xlint:unchecked", "-g", "-d", outDir, sourceFile}, pw);
        } catch (Throwable e) {
            e.printStackTrace(pw);
            rc = -1;
        }
        pw.flush();
        return (rc == 0 ? "OK " : "FAIL ") + (System.currentTimeMillis() - t) + "\n" + sw;
    }

    /** 前回のビルド結果を消す（/files/ はブラウザに残り続けるため） */
    public static void clean(String dir) {
        delete(new File(dir));
    }

    private static void delete(File f) {
        File[] children = f.listFiles();
        if (children != null) for (File c : children) delete(c);
        f.delete();
    }

    /** できた .class の一覧（パッケージなしのクラス名、内部クラスを含む） */
    public static String classes(String outDir) {
        List<String> names = new ArrayList<String>();
        collect(new File(outDir), "", names);
        Collections.sort(names);
        StringBuilder sb = new StringBuilder();
        for (String n : names) sb.append(n).append('\n');
        return sb.toString();
    }

    private static void collect(File dir, String pkg, List<String> out) {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            if (f.isDirectory()) collect(f, pkg + f.getName() + ".", out);
            else if (f.getName().endsWith(".class"))
                out.add(pkg + f.getName().substring(0, f.getName().length() - 6) + " " + f.length());
        }
    }

    /** javap -c -p（バイトコードの逆アセンブル）。mode が "verbose" なら -v（定数プールも） */
    public static String javap(String outDir, String className, String mode) {
        boolean verbose = "verbose".equals(mode);
        Locale.setDefault(Locale.JAPAN);
        StringWriter sw = new StringWriter();
        PrintWriter pw = new PrintWriter(sw);
        try {
            String[] args = verbose
                    ? new String[] {"-v", "-p", "-classpath", outDir, className}
                    : new String[] {"-c", "-p", "-classpath", outDir, className};
            com.sun.tools.javap.Main.run(args, pw);
        } catch (Throwable e) {
            e.printStackTrace(pw);
        }
        pw.flush();
        return sw.toString();
    }

    /** System.exit を実行環境ごと止めないように、例外に変える */
    static class ExitTrap extends SecurityException {
        final int status;
        ExitTrap(int status) { super("System.exit(" + status + ")"); this.status = status; }
    }

    /**
     * main を実行する。出力（System.out / err）はそのまま CheerpJ のコンソールへ流れる。
     * 戻り値は "終了コード 経過ms"。
     */
    public static String run(String outDir, String mainClass, String stdin) {
        InputStream oldIn = System.in;
        SecurityManager oldSm = System.getSecurityManager();
        long t = System.currentTimeMillis();
        int code = 0;
        try {
            System.setIn(new ByteArrayInputStream(stdin.getBytes("UTF-8")));
            try {
                System.setSecurityManager(new SecurityManager() {
                    @Override public void checkExit(int status) { throw new ExitTrap(status); }
                    @Override public void checkPermission(java.security.Permission p) { }
                    @Override public void checkPermission(java.security.Permission p, Object ctx) { }
                });
            } catch (Throwable ignore) {
                // SecurityManager が使えない環境では、System.exit をそのまま通す
            }
            // 毎回新しいクラスローダーで読む（前回の static 変数を持ち越さない）
            URLClassLoader loader = new URLClassLoader(
                    new URL[] {new File(outDir).toURI().toURL()}, Lab.class.getClassLoader());
            Class<?> c = loader.loadClass(mainClass);
            Method m = c.getMethod("main", String[].class);
            if (!Modifier.isStatic(m.getModifiers())) throw new NoSuchMethodException("main が static ではありません");
            m.invoke(null, (Object) new String[0]);
        } catch (InvocationTargetException e) {
            Throwable cause = e.getCause();
            if (cause instanceof ExitTrap) {
                code = ((ExitTrap) cause).status;
            } else {
                System.out.flush();
                System.err.print("Exception in thread \"main\" ");
                trimTrace(cause);
                cause.printStackTrace();
                code = 1;
            }
        } catch (ClassNotFoundException e) {
            System.err.println("クラス " + mainClass + " が見つかりません");
            code = 1;
        } catch (NoSuchMethodException e) {
            System.err.println(mainClass + " に public static void main(String[] args) がありません");
            code = 1;
        } catch (Throwable e) {
            e.printStackTrace();
            code = 1;
        } finally {
            System.out.flush();
            System.err.flush();
            System.setIn(oldIn);
            try { System.setSecurityManager(oldSm); } catch (Throwable ignore) { }
        }
        return code + " " + (System.currentTimeMillis() - t);
    }

    /** スタックトレースから、呼び出しの仕組み（リフレクションとこのクラス）の行を除く */
    private static void trimTrace(Throwable t) {
        List<StackTraceElement> kept = new ArrayList<StackTraceElement>();
        for (StackTraceElement e : t.getStackTrace()) {
            String c = e.getClassName();
            if (c.startsWith("sun.reflect.") || c.startsWith("java.lang.reflect.") || c.startsWith("wasmlab.")) break;
            kept.add(e);
        }
        if (!kept.isEmpty()) t.setStackTrace(kept.toArray(new StackTraceElement[0]));
    }

    /** ローカル（普通の JDK）での確認用 */
    public static void main(String[] args) throws Exception {
        String out = args.length > 2 ? args[2] : "/tmp/wasmlab-out";
        System.out.println(compile(args[0], out));
        System.out.println(classes(out));
        System.out.println(javap(out, args[1], "c"));
        System.out.println("=> " + run(out, args[1], "Taro\n3 4\n"));
        System.out.println("=> " + run(out, args[1], "Hanako\n10 20\n"));
    }
}
