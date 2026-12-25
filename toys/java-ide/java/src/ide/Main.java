package ide;

import java.io.File;
import java.io.IOException;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** JavaScript から呼ぶ入口。どれもすぐに戻る。プログラムは別のスレッドで動かし、終わったら Native.event で知らせる */
public final class Main {
    private Main() { }

    private static final Map<Integer, RunGroup> GROUPS = new HashMap<>();

    /** 起動時に1回。javac とドライバを先に読み込んでおく */
    public static String init(String classPath) {
        try {
            java.util.Locale.setDefault(java.util.Locale.JAPAN);
            MySocket.install();
            RunGroup.installStreams();
            Crypto.install();
        try {
            Pools.install();
        } catch (Throwable e) { // JDK の中身が変わっていたら、よけずに動かす
            System.err.println("スレッドプールの不具合をよけられません: " + e);
        }
            Build.Result r = Build.compileForRun(classPath, List.of(new Build.Source("Warm.java", "class Warm { int f() { int s = 0; for (int i = 0; i < 3; i++) s += i; return s; } }")), Build.Mode.RUN);
            if (!r.ok) return "javac: " + r.diagnostics;
            return "";
        } catch (Throwable e) {
            return trace(e);
        }
    }

    static String trace(Throwable e) {
        java.io.StringWriter w = new java.io.StringWriter();
        e.printStackTrace(new java.io.PrintWriter(w));
        return w.toString();
    }

    /** "パス\0内容\0…" */
    static List<Build.Source> sources(String files) {
        List<Build.Source> list = new ArrayList<>();
        String[] p = files.split("\0", -1);
        for (int i = 0; i + 1 < p.length; i += 2) list.add(new Build.Source(p[i], p[i + 1]));
        return list;
    }

    /** ビルド（エラーと警告を調べる） */
    public static String check(String classPath, String files) {
        try {
            Build.Result r = Build.compile(classPath, sources(files));
            return Json.of(Json.map("ok", r.ok, "diagnostics", Build.diagnostics(r.diagnostics)));
        } catch (Throwable e) {
            return Json.of(Json.map("ok", false, "error", trace(e), "diagnostics", List.of()));
        }
    }

    public static String complete(String classPath, String files, String file, int offset) {
        try {
            return Json.of(Assist.complete(classPath, sources(files), file, offset));
        } catch (Throwable e) {
            return Json.of(Json.map("error", trace(e)));
        }
    }

    public static String types(String classPath) {
        try {
            return Json.of(Assist.types(classPath));
        } catch (Throwable e) {
            return Json.of(Json.map("error", trace(e)));
        }
    }

    /** 実行する。args は 1 つずつ終わりに NUL を付けたもの。runPath は実行時だけのクラスパス（src の中の properties など）。breakpoints が null でなければデバッグ実行 */
    public static String run(int id, String classPath, String runPath, String files, String mainClass, String args, String breakpoints) {
        try {
            List<Build.Source> units = sources(files);
            Build.Result r = Build.compileForRun(classPath, units, Build.mode(breakpoints));
            if (breakpoints != null) Dbg.begin(breakpoints);
            RunGroup g = new RunGroup(id);
            GROUPS.put(id, g);
            ClassLoader loader = new Loader(r.classes, onDisk(r.classes, runPath), Main.class.getClassLoader());
            Thread t = new Thread(g, () -> main(g, loader, mainClass, args.isEmpty() ? new String[0] : args.substring(0, args.length() - 1).split("\0", -1)), "main", 1 << 26);
            t.setContextClassLoader(loader);
            t.start();
            return "";
        } catch (Throwable e) {
            return trace(e);
        }
    }

    private static void main(RunGroup g, ClassLoader loader, String mainClass, String[] args) {
        try {
            Class<?> c = Class.forName(mainClass, true, loader);
            Method m = c.getMethod("main", String[].class);
            m.setAccessible(true);
            m.invoke(null, (Object) args);
        } catch (InvocationTargetException e) {
            g.status = e.getCause() instanceof Rt.Stopped ? g.status : 1;
            g.uncaughtException(Thread.currentThread(), e.getCause());
        } catch (ClassNotFoundException e) {
            g.status = 1;
            System.err.println("エラー: メイン・クラス" + mainClass + "を検出およびロードできませんでした\n原因: java.lang.ClassNotFoundException: " + mainClass);
        } catch (NoSuchMethodException e) {
            g.status = 1;
            System.err.println("エラー: メイン・メソッドがクラス" + mainClass + "で見つかりません。次のようにメイン・メソッドを定義してください:\n   public static void main(String[] args)");
        } catch (Throwable e) {
            g.status = 1;
            g.uncaughtException(Thread.currentThread(), e);
        }
        finish(g);
    }

    /** main が終わっても、ほかの（デーモンでない）スレッドが残っていれば待ってから、終わりを知らせる */
    private static void finish(RunGroup g) {
        try {
            for (;;) {
                Thread[] ts = new Thread[g.activeCount() + 8];
                int n = g.enumerate(ts, true);
                Thread other = null;
                for (int i = 0; i < n; i++) if (ts[i] != Thread.currentThread() && !ts[i].isDaemon() && ts[i].isAlive()) other = ts[i];
                if (other == null) break;
                other.join(200);
            }
        } catch (InterruptedException e) {
            // 停止された
        }
        System.out.flush();
        g.stopped = true;
        GROUPS.remove(g.id);
        Native.event(Json.of(Json.map("type", "exit", "console", g.id, "status", g.status)));
    }

    /** JUnit 5 のテストを実行する。selection は ide.junit.Tests を参照。経過は type が test のイベントで知らせる */
    public static String test(int id, String classPath, String runPath, String junitPath, String files, String selection, String breakpoints) {
        try {
            List<Build.Source> units = sources(files);
            Build.Result r = Build.compileForRun(classPath, units, Build.mode(breakpoints));
            if (breakpoints != null) Dbg.begin(breakpoints);
            if (junit == null) junit = new JUnitLoader(junitPath);
            RunGroup g = new RunGroup(id);
            GROUPS.put(id, g);
            ClassLoader loader = new Loader(r.classes, onDisk(r.classes, runPath), junit);
            java.util.function.Consumer<Map<String, Object>> events = m -> {
                m.put("type", "test");
                m.put("console", id);
                Native.event(Json.of(m));
            };
            java.util.function.BooleanSupplier stopped = () -> g.stopped;
            Thread t = new Thread(g, () -> {
                try {
                    Method m = junit.loadClass("ide.junit.Tests").getMethod("run", ClassLoader.class, java.util.Collection.class, String.class, java.util.function.Consumer.class, java.util.function.BooleanSupplier.class);
                    int bad = (Integer) m.invoke(null, loader, r.classes.keySet(), selection, events, stopped);
                    if (!g.stopped) g.status = bad == 0 ? 0 : 1;
                } catch (Throwable e) {
                    if (!g.stopped) g.status = 1;
                    g.uncaughtException(Thread.currentThread(), e instanceof InvocationTargetException x ? x.getCause() : e);
                }
                finish(g);
            }, "main", 1 << 26);
            t.setContextClassLoader(loader);
            t.start();
            return "";
        } catch (Throwable e) {
            return trace(e);
        }
    }

    private static JUnitLoader junit;

    /** JUnit の jar と、ide.jar の中の ide.junit・差し替えたクラスを読む。使うときに初めて作り、次からは使い回す（起動を遅くしないため、本体のクラスパスには入れない） */
    private static final class JUnitLoader extends java.net.URLClassLoader {
        JUnitLoader(String classPath) throws IOException { super(Loader.urls(classPath), Main.class.getClassLoader()); }

        @Override protected Class<?> loadClass(String name, boolean resolve) throws ClassNotFoundException {
            if (!name.startsWith("ide.junit.") && !name.equals("org.junit.jupiter.params.provider.ValueArgumentsProvider")) return super.loadClass(name, resolve);
            synchronized (getClassLoadingLock(name)) {
                Class<?> c = findLoadedClass(name);
                if (c != null) return c;
                try (java.io.InputStream in = getParent().getResourceAsStream(name.replace('.', '/') + ".class")) {
                    if (in == null) throw new ClassNotFoundException(name);
                    byte[] b = in.readAllBytes();
                    return defineClass(name, b, 0, b.length);
                } catch (IOException e) {
                    throw new ClassNotFoundException(name, e);
                }
            }
        }
    }

    /** 停止ボタン。ループと待ち（sleep・入力・DB）のどこにいても、次の確認で巻き戻る */
    public static void stop(int id) {
        RunGroup g = GROUPS.get(id);
        if (g != null) g.exit(143);
    }

    /** サーバーの中の日付を、ms だけずらす（空なら変えない）。日付を使っているのに、ずらせないファイルを、改行で区切って返す */
    public static String today(String ms) {
        if (!ms.isEmpty()) Today.set(Long.parseLong(ms));
        return Today.missed();
    }
    /** カバレッジの記録を始める（start）か、いまの記録を返す */
    public static String coverage(String what) {
        if (!what.equals("start")) return Cov.report();
        Cov.start();
        return "";
    }
    public static void breakpoints(String points) { Dbg.setBreakpoints(points); }
    /** 止めずに記録する（Dbg.record）。limit が 0 なら終わる。戻り値は、多すぎて省いた数 */
    public static int record(String places, int limit) { return Dbg.record(places, limit); }
    public static void skipBreakpoints(boolean skip) { Dbg.skipAll(skip); }

    // ------------------------------------------------------------------ ファイル（作業フォルダー）

    /** ファイルを書く（親フォルダーも作る）。中身が同じなら書かない */
    public static String write(String path, byte[] data) {
        try {
            Path p = Path.of(path);
            if (Files.isRegularFile(p) && Files.size(p) == data.length && java.util.Arrays.equals(Files.readAllBytes(p), data)) return "";
            Files.createDirectories(p.getParent());
            // Files.write は 8 KB ずつ書く。CheerpJ はそのたびにファイル全体を写すので、大きい jar では何 GB も使ってタブが落ちる
            try (java.io.FileOutputStream out = new java.io.FileOutputStream(p.toFile())) { out.write(data); }
            return "";
        } catch (Throwable e) {
            return trace(e);
        }
    }

    public static byte[] read(String path) throws IOException { return Files.readAllBytes(Path.of(path)); }

    public static void remove(String path) { delete(new File(path), true); }

    /** フォルダーの下を消す */
    public static void clear(String path) { delete(new File(path), false); }

    static void delete(File f, boolean self) {
        File[] list = f.listFiles();
        if (list != null) for (File c : list) delete(c, true);
        if (self) f.delete();
    }

    /** すぐ下のフォルダーの名前。改行で区切る */
    public static String folders(String path) {
        File[] list = new File(path).listFiles(File::isDirectory);
        return list == null ? "" : java.util.Arrays.stream(list).map(File::getName).collect(java.util.stream.Collectors.joining("\n"));
    }

    /** フォルダーの下のファイル一覧 {相対パス: [サイズ, 更新日時]} */
    public static String list(String path) {
        Map<String, Object> m = new LinkedHashMap<>();
        walk(new File(path), "", m);
        return Json.of(m);
    }

    private static void walk(File dir, String prefix, Map<String, Object> out) {
        File[] list = dir.listFiles();
        if (list == null) return;
        for (File f : list) {
            if (f.isDirectory()) walk(f, prefix + f.getName() + "/", out);
            else out.put(prefix + f.getName(), List.of(f.length(), f.lastModified()));
        }
    }

    // ------------------------------------------------------------------ サーバー

    /** JSP などのファイルだけを置き直したとき。次のアクセスで JSP をコンパイルし直す */
    public static void refreshPages() { JspCompiler.FRESH.clear(); }

    public static String serverStart(int id, String home) {
        RunGroup g = new RunGroup(id);
        g.server = true;
        GROUPS.put(id, g);
        return background(g, "start", () -> Web.start(home));
    }

    /** WEB-INF/classes に置いたクラスの名前。フォルダーを毎回調べると、300 クラスで 0.5 秒かかるので、覚えておく */
    private static final Map<String, Set<String>> PLACED = new HashMap<>();

    /**
     * コンパイルしたクラスを置く。消したクラスや名前を変えたクラスが動き続けないように、今回ないものは消す。
     * 同じフォルダーには js/java.js の publish が置いた application.properties などもあるので、消すのは自分で置いたものだけ
     */
    private static synchronized void place(File dir, Map<String, byte[]> classes) throws IOException {
        Set<String> placed = PLACED.computeIfAbsent(dir.getPath(), k -> new HashSet<>());
        for (String name : List.copyOf(placed)) {
            if (classes.containsKey(name)) continue;
            // CheerpJ は、あるファイルを「ない」と答えることがある。消し残すと二度と消せないので、確かめ直す
            Path file = classFile(dir, name);
            for (int i = 0; i < 3 && !Files.deleteIfExists(file); i++) { }
            placed.remove(name);
        }
        for (Map.Entry<String, byte[]> e : classes.entrySet()) {
            placed.add(e.getKey()); // 途中で失敗しても、次の配備で消せるように、書く前に覚える
            String error = write(classFile(dir, e.getKey()).toString(), e.getValue());
            if (!error.isEmpty()) throw new IOException(error);
        }
    }

    private static Path classFile(File dir, String name) { return new File(dir, name.replace('.', '/') + ".class").toPath(); }

    /** 配備（コンパイルしたクラスを WEB-INF/classes へ置いて、Web アプリケーションを読み込み直す） */
    public static String deploy(int id, String context, String folder, String classPath, String files, String breakpoints) {
        RunGroup g = GROUPS.get(id);
        if (g == null) return "サーバーが起動していません";
        return background(g, "deploy", () -> {
            List<Build.Source> units = sources(files);
            Build.Result r = Build.compileForRun(classPath, units, Build.mode(breakpoints));
            if (breakpoints != null) Dbg.begin(breakpoints);
            place(new File(folder, "WEB-INF/classes"), r.classes);
            Build.deploys++;
            Web.deploy(context, folder, classPath);
        });
    }

    public static void request(int id, int request, String method, String uri, String query, String headers, byte[] body) {
        RunGroup g = GROUPS.get(id);
        if (g == null) {
            Native.response(request, 0, "", new byte[0]);
            return;
        }
        Thread t = new Thread(g, () -> Web.request(request, method, uri, query, headers, body), "http-nio-8080-exec-" + Web.nextWorker(), 1 << 24);
        t.setDaemon(true);
        t.start();
    }

    public static String serverStop(int id) {
        RunGroup g = GROUPS.remove(id);
        if (g == null) return "";
        return background(g, "stop", () -> {
            Web.stop();
            g.stopped = true;
            g.interrupt();
        });
    }

    private interface Job { void run() throws Exception; }

    private static String background(RunGroup g, String name, Job job) {
        Thread t = new Thread(g, () -> {
            String error = "";
            long t0 = System.currentTimeMillis();
            try {
                job.run();
            } catch (Throwable e) {
                error = trace(e);
            }
            Native.event(Json.of(Json.map("type", "server", "job", name, "console", g.id, "error", error, "ms", System.currentTimeMillis() - t0)));
        }, "main", 1 << 24);
        t.setContextClassLoader(Main.class.getClassLoader());
        t.start();
        return "";
    }

    /** コンパイルしたクラスと、クラスパスの上のファイル（src の中の properties など）を読むクラスローダー */
    /** Spring は、フォルダーの中の .class を探して部品を見つける。使うときだけ、コンパイルしたものをフォルダーにも置いて、クラスパスの先頭に足す */
    private static String onDisk(Map<String, byte[]> classes, String runPath) throws IOException {
        if (!runPath.contains("spring-core-")) return runPath;
        java.nio.file.Path top = java.nio.file.Path.of(System.getProperty("user.dir")).resolveSibling("classes");
        clear(top.toString());
        for (Map.Entry<String, byte[]> e : classes.entrySet()) {
            java.nio.file.Path f = top.resolve(e.getKey().replace('.', '/') + ".class");
            java.nio.file.Files.createDirectories(f.getParent());
            java.nio.file.Files.write(f, e.getValue());
        }
        return top + "/" + File.pathSeparator + runPath;
    }

    static final class Loader extends JarLoader {
        private final Map<String, byte[]> classes;

        Loader(Map<String, byte[]> classes, String classPath, ClassLoader parent) throws IOException {
            super("app", java.util.Arrays.stream(classPath.split(File.pathSeparator)).filter(p -> !p.isEmpty()).map(File::new).toList(), parent);
            this.classes = classes;
        }

        byte[] code(String name) { return classes.get(name); }

        /** Mockito の動かし方。ふつうは自分の JVM にエージェントを付けるが、CheerpJ ではそこで止まってしまうので、付けない方式にする（final なクラスと static メソッドはモックにできない） */
        private static final Map<String, String> MOCKITO = Map.of("mockito-extensions/org.mockito.plugins.MockMaker", "mock-maker-subclass", "mockito-extensions/org.mockito.plugins.MemberAccessor", "member-accessor-reflection");

        @Override public java.util.Enumeration<URL> findResources(String name) throws IOException {
            String text = MOCKITO.get(name);
            if (text == null) return super.findResources(name);
            return java.util.Collections.enumeration(List.of(URL.of(java.net.URI.create("ide:/" + name), new java.net.URLStreamHandler() {
                @Override protected java.net.URLConnection openConnection(URL u) {
                    return new java.net.URLConnection(u) {
                        @Override public void connect() { }
                        @Override public java.io.InputStream getInputStream() { return new java.io.ByteArrayInputStream(text.getBytes(StandardCharsets.UTF_8)); }
                    };
                }
            })));
        }

        private static URL[] urls(String classPath) throws IOException {
            List<URL> l = new ArrayList<>();
            for (String p : classPath.split(File.pathSeparator)) if (!p.isEmpty()) l.add(new File(p).toURI().toURL());
            return l.toArray(new URL[0]);
        }

        @Override protected Class<?> findClass(String name) throws ClassNotFoundException {
            byte[] b = classes.get(name);
            if (b == null) return super.findClass(name);
            int dot = name.lastIndexOf('.');
            if (dot > 0 && getDefinedPackage(name.substring(0, dot)) == null) definePackage(name.substring(0, dot), null, null, null, null, null, null, null);
            return defineClass(name, b, 0, b.length);
        }
    }

    static String utf8(byte[] b) { return new String(b, StandardCharsets.UTF_8); }
}
