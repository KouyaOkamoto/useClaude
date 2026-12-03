package dojo;

import com.sun.source.tree.BlockTree;
import com.sun.source.tree.CompilationUnitTree;
import com.sun.source.tree.DoWhileLoopTree;
import com.sun.source.tree.EnhancedForLoopTree;
import com.sun.source.tree.ForLoopTree;
import com.sun.source.tree.MethodTree;
import com.sun.source.tree.StatementTree;
import com.sun.source.tree.WhileLoopTree;
import com.sun.source.util.JavacTask;
import com.sun.source.util.SourcePositions;
import com.sun.source.util.TreeScanner;
import com.sun.source.util.Trees;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.OutputStream;
import java.io.PrintStream;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;

import javax.tools.Diagnostic;
import javax.tools.DiagnosticCollector;
import javax.tools.FileObject;
import javax.tools.ForwardingJavaFileManager;
import javax.tools.JavaCompiler;
import javax.tools.JavaFileObject;
import javax.tools.SimpleJavaFileObject;
import javax.tools.StandardJavaFileManager;
import javax.tools.StandardLocation;
import javax.tools.ToolProvider;

/**
 * ブラウザ内 Java（CheerpJ）でのコンパイルと実行。JS から static メソッドとして呼ぶ（cheerpjRunLibrary）。
 *
 * <ol>
 *   <li>ソースをそのままコンパイルする（エラーの行・列がユーザーの書いたとおりになる）</li>
 *   <li>通ったら、ユーザーのファイルのループ本体とメソッドの先頭に時間切れの確認（G.t()）を差し込んで、もう一度コンパイルする。
 *       差し込みで改行は増やさないので、実行時のスタックトレースの行番号はずれない</li>
 *   <li>メモリ上のクラスを読み込んで main を実行する。標準出力は上限つきで受け取る</li>
 * </ol>
 *
 * ファイルはディスクに書かず、すべてメモリの中で扱う。名前が "__" で始まるファイル（隠しテスト）には差し込まない。
 */
public final class Runner {
    private Runner() { }

    private static final int OUT_LIMIT = 64 * 1024;
    private static final int MAX_DIAGNOSTICS = 40;
    private static JavaCompiler compiler;

    /** 初回のコンパイルは javac 自体の読み込みで時間がかかるので、先に1度済ませておく */
    public static String warmup(String classPath) {
        return judge(classPath, "Warm.java\u0000class Warm { int f() { int s = 0; for (int i = 0; i < 3; i++) s += i; return s; } }",
                "", 1000, 1000);
    }

    /**
     * コンパイルして、mainClass があればその main を実行する。結果は JSON の文字列。
     *
     * @param classPath  javac に渡すクラスパス（この jar。隠しテストが dojo.T を使うため）
     * @param files      "ファイル名\0ソース\0ファイル名\0ソース…"
     * @param mainClass  実行するクラス。空ならコンパイルだけ
     * @param perTestMs  テスト1件の制限時間
     * @param totalMs    実行全体の制限時間
     */
    public static String judge(String classPath, String files, String mainClass, int perTestMs, int totalMs) {
        Json j = new Json();
        try {
            Map<String, String> sources = parseFiles(files);
            long t0 = System.currentTimeMillis();
            Compiled first = compile(classPath, sources);
            j.num("compileMs", System.currentTimeMillis() - t0);
            j.diagnostics(first.diagnostics);
            if (!first.ok) {
                j.str("phase", "compile").bool("ok", false);
                return j.end();
            }
            if (mainClass.isEmpty()) {
                j.str("phase", "compile").bool("ok", true);
                return j.end();
            }
            Map<String, String> guarded = new HashMap<>();
            for (Map.Entry<String, String> e : sources.entrySet()) {
                guarded.put(e.getKey(), e.getKey().startsWith("__") ? e.getValue() : instrument(e.getKey(), e.getValue()));
            }
            Compiled second = compile(classPath, guarded);
            if (!second.ok) {
                // 差し込みのせいで通らなくなった（想定外）。差し込みなしで動かす
                second = first;
                j.str("warning", "時間切れの確認を差し込めなかったため、無限ループを止められません");
            }
            run(second.classes, mainClass, perTestMs, totalMs, j);
            return j.end();
        } catch (Throwable e) {
            Json err = new Json();
            err.str("phase", "internal").bool("ok", false).str("error", trace(e));
            return err.end();
        }
    }

    // ------------------------------------------------------------------ コンパイル

    static final class Compiled {
        boolean ok;
        final List<Diagnostic<? extends JavaFileObject>> diagnostics = new ArrayList<>();
        Map<String, byte[]> classes;
    }

    static Map<String, String> parseFiles(String files) {
        String[] parts = files.split("\u0000", -1);
        Map<String, String> m = new java.util.LinkedHashMap<>();
        for (int i = 0; i + 1 < parts.length; i += 2) m.put(parts[i], parts[i + 1]);
        return m;
    }

    static final class Source extends SimpleJavaFileObject {
        final String code;

        Source(String name, String code) {
            super(URI.create("string:///" + name), Kind.SOURCE);
            this.code = code;
        }

        @Override public CharSequence getCharContent(boolean ignoreEncodingErrors) { return code; }
    }

    static final class MemoryFiles extends ForwardingJavaFileManager<StandardJavaFileManager> {
        final Map<String, byte[]> classes = new HashMap<>();

        MemoryFiles(StandardJavaFileManager m) { super(m); }

        @Override
        public JavaFileObject getJavaFileForOutput(Location loc, String name, JavaFileObject.Kind kind, FileObject sibling) {
            return new SimpleJavaFileObject(URI.create("mem:///" + name.replace('.', '/') + kind.extension), kind) {
                @Override public OutputStream openOutputStream() {
                    return new ByteArrayOutputStream() {
                        @Override public void close() { classes.put(name, toByteArray()); }
                    };
                }
            };
        }
    }

    private static JavaCompiler compiler() {
        if (compiler == null) compiler = ToolProvider.getSystemJavaCompiler();
        if (compiler == null) throw new IllegalStateException("javac が見つかりません（JDK ではなく JRE で動いています）");
        return compiler;
    }

    static Compiled compile(String classPath, Map<String, String> sources) throws Exception {
        Locale.setDefault(Locale.JAPAN);
        JavaCompiler c = compiler();
        DiagnosticCollector<JavaFileObject> dc = new DiagnosticCollector<>();
        StandardJavaFileManager std = c.getStandardFileManager(dc, Locale.JAPAN, StandardCharsets.UTF_8);
        if (!classPath.isEmpty()) std.setLocation(StandardLocation.CLASS_PATH, List.of(new File(classPath)));
        MemoryFiles fm = new MemoryFiles(std);
        List<JavaFileObject> units = new ArrayList<>();
        for (Map.Entry<String, String> e : sources.entrySet()) units.add(new Source(e.getKey(), e.getValue()));
        Compiled r = new Compiled();
        r.ok = c.getTask(null, fm, dc, List.of("-proc:none", "-g", "-Xlint:-options"), null, units).call();
        r.classes = fm.classes;
        r.diagnostics.addAll(dc.getDiagnostics());
        return r;
    }

    /** ループ本体とメソッドの先頭に dojo.G.t(); を差し込む（改行は増やさない） */
    static String instrument(String name, String src) throws Exception {
        JavacTask task = (JavacTask) compiler().getTask(null, null, null, List.of("-proc:none"), null,
                List.of(new Source(name, src)));
        CompilationUnitTree cu = task.parse().iterator().next();
        SourcePositions pos = Trees.instance(task).getSourcePositions();
        TreeMap<Long, StringBuilder> open = new TreeMap<>();
        TreeMap<Long, StringBuilder> close = new TreeMap<>();
        final String check = "dojo.G.t();";
        new TreeScanner<Void, Void>() {
            void body(StatementTree b) {
                long s = pos.getStartPosition(cu, b);
                long e = pos.getEndPosition(cu, b);
                if (s < 0 || e < 0) return;
                if (b instanceof BlockTree) {
                    open.computeIfAbsent(s + 1, k -> new StringBuilder()).append(check);
                } else {
                    open.computeIfAbsent(s, k -> new StringBuilder()).append("{").append(check);
                    close.computeIfAbsent(e, k -> new StringBuilder()).append("}");
                }
            }

            @Override public Void visitWhileLoop(WhileLoopTree n, Void v) { body(n.getStatement()); return super.visitWhileLoop(n, v); }
            @Override public Void visitDoWhileLoop(DoWhileLoopTree n, Void v) { body(n.getStatement()); return super.visitDoWhileLoop(n, v); }
            @Override public Void visitForLoop(ForLoopTree n, Void v) { body(n.getStatement()); return super.visitForLoop(n, v); }
            @Override public Void visitEnhancedForLoop(EnhancedForLoopTree n, Void v) { body(n.getStatement()); return super.visitEnhancedForLoop(n, v); }

            @Override public Void visitMethod(MethodTree n, Void v) {
                // コンストラクタは super(...) / this(...) を先頭に置く決まりがあるので除く（再帰の見張りはメソッドで足りる）
                if (n.getBody() != null && !n.getName().contentEquals("<init>")) body(n.getBody());
                return super.visitMethod(n, v);
            }
        }.scan(cu, null);
        // 後ろから差し込む。同じ位置では「閉じる」を先に置く
        StringBuilder sb = new StringBuilder(src);
        TreeMap<Long, String> all = new TreeMap<>();
        for (Map.Entry<Long, StringBuilder> e : open.entrySet()) all.put(e.getKey(), e.getValue().toString());
        for (Map.Entry<Long, StringBuilder> e : close.entrySet()) all.merge(e.getKey(), e.getValue().toString(), (o, c) -> c + o);
        for (Map.Entry<Long, String> e : all.descendingMap().entrySet()) sb.insert((int) (long) e.getKey(), e.getValue());
        return sb.toString();
    }

    // ------------------------------------------------------------------ 実行

    /** 上限つきの出力の受け皿。上限を超えた分は捨てる */
    static final class Capture extends ByteArrayOutputStream {
        final int limit;
        boolean truncated;

        Capture(int limit) { this.limit = limit; }

        @Override public synchronized void write(int b) {
            if (count < limit) super.write(b); else truncated = true;
        }

        @Override public synchronized void write(byte[] b, int off, int len) {
            int room = Math.max(0, limit - count);
            if (len > room) truncated = true;
            super.write(b, off, Math.min(len, room));
        }
    }

    static final class MemoryLoader extends ClassLoader {
        final Map<String, byte[]> classes;

        MemoryLoader(Map<String, byte[]> classes, ClassLoader parent) {
            super(parent);
            this.classes = classes;
        }

        @Override protected Class<?> findClass(String name) throws ClassNotFoundException {
            byte[] b = classes.get(name);
            if (b == null) throw new ClassNotFoundException(name);
            return defineClass(name, b, 0, b.length);
        }
    }

    static void run(Map<String, byte[]> classes, String mainClass, int perTestMs, int totalMs, Json j) {
        PrintStream oldOut = System.out;
        PrintStream oldErr = System.err;
        Capture cap = new Capture(OUT_LIMIT);
        PrintStream ps = new PrintStream(cap, true, StandardCharsets.UTF_8);
        T.reset(perTestMs);
        String status = "ok";
        String error = "";
        long start = System.currentTimeMillis();
        G.total = start + totalMs;
        G.deadline = G.total;
        try {
            System.setOut(ps);
            System.setErr(ps);
            Class<?> c = new MemoryLoader(classes, Runner.class.getClassLoader()).loadClass(mainClass);
            Method m = c.getMethod("main", String[].class);
            if (!Modifier.isStatic(m.getModifiers())) throw new NoSuchMethodException("main が static ではありません");
            m.invoke(null, (Object) new String[0]);
        } catch (InvocationTargetException e) {
            Throwable cause = e.getCause();
            if (cause instanceof G.Timeout) {
                status = "timeout";
                error = totalMs + "ms 以内に終わりませんでした。無限ループになっていませんか？";
            } else {
                status = "exception";
                error = "Exception in thread \"main\" " + trace(cause);
            }
        } catch (ClassNotFoundException e) {
            status = "error";
            error = "クラス " + mainClass + " が見つかりません";
        } catch (NoSuchMethodException e) {
            status = "error";
            error = mainClass + " に public static void main(String[] args) がありません";
        } catch (Throwable e) {
            status = "error";
            error = trace(e);
        } finally {
            ps.flush();
            System.setOut(oldOut);
            System.setErr(oldErr);
            G.deadline = Long.MAX_VALUE;
            G.total = Long.MAX_VALUE;
        }
        j.str("phase", "run").bool("ok", true).str("status", status).str("error", error)
                .num("runMs", System.currentTimeMillis() - start)
                .str("stdout", cap.toString(StandardCharsets.UTF_8)).bool("stdoutTruncated", cap.truncated);
        j.tests(T.results);
    }

    /** スタックトレースから、呼び出しの仕組み（リフレクション・この jar）の行を除いて文字列にする */
    static String trace(Throwable t) {
        trim(t);
        java.io.StringWriter sw = new java.io.StringWriter();
        t.printStackTrace(new java.io.PrintWriter(sw));
        return sw.toString();
    }

    private static void trim(Throwable t) {
        for (Throwable c = t; c != null; c = c.getCause()) {
            List<StackTraceElement> kept = new ArrayList<>();
            for (StackTraceElement e : c.getStackTrace()) {
                String cls = e.getClassName();
                if (cls.startsWith("jdk.internal.reflect.") || cls.startsWith("java.lang.reflect.") || cls.startsWith("dojo.")) break;
                if (cls.startsWith("__")) break;
                kept.add(e);
            }
            c.setStackTrace(kept.toArray(new StackTraceElement[0]));
            if (c.getCause() == c) break;
        }
    }

    /** 例外が起きたユーザーのコードの場所（例: Solution.java:12）。見つからなければ空 */
    static String userFrame(Throwable t) {
        for (StackTraceElement e : t.getStackTrace()) {
            String cls = e.getClassName();
            if (cls.startsWith("java.") || cls.startsWith("jdk.") || cls.startsWith("sun.") || cls.startsWith("dojo.") || cls.startsWith("__")) continue;
            if (e.getFileName() != null && e.getLineNumber() > 0) return e.getFileName() + ":" + e.getLineNumber();
        }
        return "";
    }

    // ------------------------------------------------------------------ JSON（依存を増やさないための最小限）

    static final class Json {
        private final StringBuilder sb = new StringBuilder("{");

        private Json key(String k) {
            if (sb.length() > 1) sb.append(',');
            quote(sb, k);
            sb.append(':');
            return this;
        }

        Json str(String k, String v) { key(k); quote(sb, v == null ? "" : v); return this; }
        Json num(String k, long v) { key(k); sb.append(v); return this; }
        Json bool(String k, boolean v) { key(k); sb.append(v); return this; }

        void diagnostics(List<Diagnostic<? extends JavaFileObject>> ds) {
            key("diagnostics");
            sb.append('[');
            int n = 0;
            for (Diagnostic<? extends JavaFileObject> d : ds) {
                if (n++ >= MAX_DIAGNOSTICS) break;
                if (n > 1) sb.append(',');
                String file = d.getSource() == null ? "" : d.getSource().getName().replaceFirst("^/", "");
                sb.append("{\"kind\":");
                quote(sb, d.getKind().name());
                sb.append(",\"file\":");
                quote(sb, file);
                sb.append(",\"line\":").append(d.getLineNumber()).append(",\"col\":").append(d.getColumnNumber()).append(",\"message\":");
                quote(sb, d.getMessage(Locale.JAPAN));
                sb.append('}');
            }
            sb.append(']');
        }

        void tests(List<String[]> rs) {
            key("tests");
            sb.append('[');
            for (int i = 0; i < rs.size(); i++) {
                String[] r = rs.get(i);
                if (i > 0) sb.append(',');
                sb.append("{\"name\":");
                quote(sb, r[0]);
                sb.append(",\"pass\":").append(r[1]).append(",\"expected\":");
                quote(sb, r[2]);
                sb.append(",\"actual\":");
                quote(sb, r[3]);
                sb.append(",\"detail\":");
                quote(sb, r[4]);
                sb.append(",\"kind\":");
                quote(sb, r[5]);
                sb.append('}');
            }
            sb.append(']');
        }

        String end() { return sb.append('}').toString(); }

        static void quote(StringBuilder sb, String s) {
            sb.append('"');
            for (int i = 0; i < s.length(); i++) {
                char c = s.charAt(i);
                switch (c) {
                    case '"' -> sb.append("\\\"");
                    case '\\' -> sb.append("\\\\");
                    case '\n' -> sb.append("\\n");
                    case '\r' -> sb.append("\\r");
                    case '\t' -> sb.append("\\t");
                    default -> {
                        if (c < 0x20 || c == 0x2028 || c == 0x2029) sb.append(String.format("\\u%04x", (int) c));
                        else sb.append(c);
                    }
                }
            }
            sb.append('"');
        }
    }

    // ------------------------------------------------------------------ 手元の JDK での確認用

    /**
     * java -cp dojo.jar dojo.Runner &lt;files.bin&gt; &lt;mainClass&gt;
     * files.bin は judge() の files と同じ形式（UTF-8）。tools/check-problems.mjs が使う。
     */
    public static void main(String[] args) throws Exception {
        String files = Files.readString(Path.of(args[0]), StandardCharsets.UTF_8);
        String jar = new File(Runner.class.getProtectionDomain().getCodeSource().getLocation().toURI()).getPath();
        PrintStream out = new PrintStream(new java.io.FileOutputStream(java.io.FileDescriptor.out), true, StandardCharsets.UTF_8);
        out.println(judge(jar, files, args.length > 1 ? args[1] : "", 2000, 5000));
    }
}
