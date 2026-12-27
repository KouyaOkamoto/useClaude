package ide;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.OutputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

import javax.lang.model.element.Modifier;
import javax.tools.Diagnostic;
import javax.tools.DiagnosticCollector;
import javax.tools.FileObject;
import javax.tools.ForwardingJavaFileManager;
import javax.tools.JavaFileObject;
import javax.tools.SimpleJavaFileObject;
import javax.tools.StandardJavaFileManager;
import javax.tools.StandardLocation;
import javax.tools.ToolProvider;

import com.sun.source.tree.*;
import com.sun.source.util.JavacTask;
import com.sun.source.util.SourcePositions;
import com.sun.source.util.TreeScanner;
import com.sun.source.util.Trees;
import com.sun.tools.javac.api.JavacTaskImpl;
import com.sun.tools.javac.api.JavacTaskPool;
import com.sun.tools.javac.code.Symbol;
import com.sun.tools.javac.code.Symtab;
import com.sun.tools.javac.util.Context;

/** javac の呼び出しと、停止・デバッグ用の差し込み。ソースもクラスもメモリの中で扱う */
final class Build {
    private Build() { }

    static final class Source extends SimpleJavaFileObject {
        final String path;
        final String code;

        Source(String path, String code) {
            super(uri(path), Kind.SOURCE);
            this.path = path;
            this.code = code;
        }

        private static URI uri(String path) {
            try {
                return new URI("string", null, "/" + path, null);
            } catch (java.net.URISyntaxException e) {
                return URI.create("string:///Invalid.java");
            }
        }

        @Override public CharSequence getCharContent(boolean ignoreEncodingErrors) { return code; }
    }

    static final class MemoryFiles extends ForwardingJavaFileManager<StandardJavaFileManager> {
        Map<String, byte[]> classes = new LinkedHashMap<>();
        MemoryFiles(StandardJavaFileManager m) { super(m); }

        @Override public JavaFileObject getJavaFileForOutput(Location loc, String name, JavaFileObject.Kind kind, FileObject sibling) {
            return new SimpleJavaFileObject(URI.create("mem:///" + name.replace('.', '/') + kind.extension), kind) {
                @Override public OutputStream openOutputStream() {
                    return new ByteArrayOutputStream() {
                        @Override public void close() { classes.put(name, Reflect.adapt(toByteArray())); }
                    };
                }
            };
        }
    }

    /**
     * クラスパスごとの javac の作業場。CheerpJ では作業場を何十回も作り直すと壊れるので（toys/java-dojo の README）、
     * JShell と同じ JavacTaskPool で使い回す。前のコンパイルのクラスは、そのつど忘れさせる
     */
    static final class Workshop {
        /**
         * 配備は裏のスレッドで、「問題」の検査や JSP のコンパイルは別のスレッドで動く。javac の中身と jar の表を使い回しているので、
         * 重なると、できたクラスが相手のほうに入ったり、表が壊れて止まらなくなったりする。必ず 1 つずつ動かす
         */
        static final Object LOCK = new Object();
        final JavacTaskPool pool = new JavacTaskPool(1);
        final MemoryFiles files;
        /** クラスパスに、配備のたびに中身が変わる WEB-INF/classes があるか（JSP のコンパイル） */
        final boolean deployed;
        private int seen;

        Workshop(String classPath) throws java.io.IOException {
            StandardJavaFileManager std = ToolProvider.getSystemJavaCompiler().getStandardFileManager(null, Locale.JAPAN, StandardCharsets.UTF_8);
            List<File> cp = new ArrayList<>();
            for (String p : classPath.split(File.pathSeparator)) if (!p.isEmpty()) cp.add(new File(p));
            std.setLocation(StandardLocation.CLASS_PATH, cp);
            deployed = cp.stream().anyMatch(f -> f.getPath().endsWith("WEB-INF/classes"));
            seen = deploys;
            files = new MemoryFiles(std);
        }

        <Z> Z run(List<String> options, DiagnosticCollector<JavaFileObject> dc, List<Source> units, JavacTaskPool.Worker<Z> worker) {
            synchronized (LOCK) { return pool.getTask(new java.io.StringWriter(), files, dc, options, null, units, task -> {
                Context context = ((JavacTaskImpl) task).getContext(); // call() の後は取れなくなる
                int now = deploys;
                if (deployed && seen != now) {
                    forget(context);
                    seen = now;
                }
                try {
                    return worker.withTask(task);
                } finally {
                    Symtab syms = Symtab.instance(context);
                    List<Symbol.ClassSymbol> mine = new ArrayList<>();
                    for (Symbol.ClassSymbol c : syms.getAllClasses()) {
                        if (c.sourcefile != null && "string".equals(c.sourcefile.toUri().getScheme())) mine.add(c);
                    }
                    for (Symbol.ClassSymbol c : mine) syms.removeClass(c.packge().modle, c.flatname);
                }
            }); }
        }
    }

    /** 配備した回数。変わったら、WEB-INF/classes から読んだクラスを読み直す */
    static volatile int deploys;

    /** WEB-INF/classes から読んだクラスと、そのパッケージの一覧を忘れる。jar と JDK のクラスは残す */
    private static void forget(Context context) {
        Symtab syms = Symtab.instance(context);
        Set<Symbol.PackageSymbol> packages = new HashSet<>();
        List<Symbol.ClassSymbol> old = new ArrayList<>();
        for (Symbol.ClassSymbol c : syms.getAllClasses()) {
            if (c.classfile != null && "file".equals(c.classfile.toUri().getScheme())) old.add(c);
        }
        for (Symbol.ClassSymbol c : old) {
            packages.add(c.packge());
            syms.removeClass(c.packge().modle, c.flatname);
        }
        // 前はなかったパッケージが、できていることもある
        for (Symbol.ModuleSymbol m : new Symbol.ModuleSymbol[] { syms.unnamedModule, syms.noModule }) {
            for (Symbol s : m.enclosedPackages) if (s instanceof Symbol.PackageSymbol p && (p.members_field == null || p.members_field.isEmpty())) packages.add(p);
        }
        Symbol.Completer completer = com.sun.tools.javac.code.ClassFinder.instance(context).getCompleter();
        for (Symbol.PackageSymbol p : packages) {
            p.members_field = null;
            p.completer = completer;
        }
    }

    private static final Map<String, Workshop> WORKSHOPS = new HashMap<>();

    /** purpose ごとに分ける（オプションの違う使い方を混ぜない） */
    static Workshop workshop(String purpose, String classPath) throws java.io.IOException {
        String key = purpose + "\n" + classPath;
        synchronized (Workshop.LOCK) {
            Workshop w = WORKSHOPS.get(key);
            if (w == null) WORKSHOPS.put(key, w = new Workshop(classPath));
            return w;
        }
    }

    static final class Result {
        boolean ok;
        List<Diagnostic<? extends JavaFileObject>> diagnostics;
        Map<String, byte[]> classes;
    }

    private static final List<String> OPTIONS = List.of("-proc:none", "-XDshould-stop.ifError=FLOW", "-g", "-parameters", "-Xlint:rawtypes,unchecked,deprecation", "-Xmaxerrs", "500", "-Xmaxwarns", "200");

    static Result compile(String classPath, List<Source> units) throws java.io.IOException {
        Workshop w = workshop("build", classPath);
        DiagnosticCollector<JavaFileObject> dc = new DiagnosticCollector<>();
        Result r = new Result();
        synchronized (Workshop.LOCK) {
            w.files.classes = r.classes = new LinkedHashMap<>();
            r.ok = units.isEmpty() || w.run(OPTIONS, dc, units, JavacTask::call);
        }
        r.diagnostics = dc.getDiagnostics();
        return r;
    }

    enum Mode { PLAIN, RUN, DEBUG, COVER }

    /** 画面からの指定。null: ふつう、"+": カバレッジ、そのほか: デバッグ（Dbg.begin） */
    static Mode mode(String points) { return points == null ? Mode.RUN : points.equals("+") ? Mode.COVER : Mode.DEBUG; }

    /**
     * 実行用のクラスを作る。Eclipse と同じく、エラーのあるファイルを除いて残りを動かせるようにする。
     * 差し込みで通らなくなったら（メソッドが大きすぎるなど）、差し込みを減らしてやり直す
     */
    static Result compileForRun(String classPath, List<Source> units, Mode mode) throws java.io.IOException {
        List<Source> rest = new ArrayList<>(units);
        for (Source s : units) Today.done(s.path, true);
        Result r = compile(classPath, mode == Mode.PLAIN ? rest : instrument(rest, mode, Set.of()));
        if (r.ok) return r;
        for (int i = 0; i < 20; i++) {
            Result plain = compile(classPath, rest);
            if (plain.ok) {
                for (Mode m : mode == Mode.DEBUG ? List.of(Mode.DEBUG, Mode.RUN) : mode == Mode.COVER ? List.of(Mode.COVER, Mode.RUN) : List.of(Mode.RUN)) {
                    if (mode == Mode.COVER && m == Mode.RUN) for (Source s : rest) Cov.drop(s.path);
                    Set<String> skip = Set.of();
                    r = compile(classPath, instrument(rest, m, skip));
                    if (r.ok) return r;
                    // 日付の置き換えで型が合わなくなったのなら、そのファイルだけは置き換えない
                    skip = errors(r);
                    r = compile(classPath, instrument(rest, m, skip));
                    if (r.ok) {
                        undated(rest, skip);
                        return r;
                    }
                }
                undated(rest, null);
                return plain;
            }
            Set<String> bad = errors(plain);
            int before = rest.size();
            if (mode == Mode.COVER) bad.forEach(Cov::drop);
            rest.removeIf(s -> bad.contains(s.path));
            if (rest.size() == before) return plain;
        }
        return r;
    }

    private static Set<String> errors(Result r) {
        Set<String> bad = new HashSet<>();
        for (Diagnostic<? extends JavaFileObject> d : r.diagnostics) {
            if (d.getKind() == Diagnostic.Kind.ERROR && d.getSource() instanceof JavaFileObject f) bad.add(pathOf(f));
        }
        return bad;
    }

    /** 日付をずらせないファイルを覚える。only が null なら全部 */
    private static void undated(List<Source> units, Set<String> only) {
        for (Source s : units) if ((only == null || only.contains(s.path)) && Dates.USED.matcher(s.code).find()) Today.done(s.path, false);
    }

    /** JSP から作られたソース。差し込むのは、日付の置き換えだけ。エラーを画面に出すので、compileForRun（エラーのあるファイルを除く）は使わない */
    static Result compilePage(String classPath, Source s) throws java.io.IOException {
        Today.done(s.path, true);
        if (!Dates.USED.matcher(s.code).find()) return compile(classPath, List.of(s));
        Result r = compile(classPath, instrument(List.of(s), Mode.PLAIN, Set.of()));
        if (r.ok) return r;
        r = compile(classPath, List.of(s));
        if (r.ok) Today.done(s.path, false);
        return r;
    }

    static String pathOf(JavaFileObject f) {
        if (f instanceof Source s) return s.path;
        String p = f.toUri().getPath();
        return p == null ? "" : p.substring(1);
    }

    static List<Object> diagnostics(List<Diagnostic<? extends JavaFileObject>> list) {
        List<Object> out = new ArrayList<>();
        for (Diagnostic<? extends JavaFileObject> d : list) {
            if (d.getSource() == null) continue;
            boolean error = d.getKind() == Diagnostic.Kind.ERROR;
            if (!error && d.getPosition() == Diagnostic.NOPOS) continue;
            out.add(Json.map("file", pathOf(d.getSource()), "error", error, "line", d.getLineNumber(), "start", d.getStartPosition(), "end", d.getEndPosition(),
                "code", d.getCode(), "message", d.getMessage(Locale.JAPAN)));
        }
        return out;
    }

    // ------------------------------------------------------------------ 差し込み

    /** undated のファイルでは、日付の置き換えをしない。mode が PLAIN なら、日付の置き換えだけをする */
    static List<Source> instrument(List<Source> units, Mode mode, Set<String> undated) throws java.io.IOException {
        if (units.isEmpty()) return units;
        return workshop("parse", "").run(List.of("-proc:none"), new DiagnosticCollector<>(), units, task -> {
            try {
                SourcePositions positions = Trees.instance(task).getSourcePositions();
                List<CompilationUnitTree> trees = new ArrayList<>();
                /** パッケージ → その中のクラスの名前 */
                Map<String, Set<String>> packages = new HashMap<>();
                for (CompilationUnitTree cu : task.parse()) {
                    trees.add(cu);
                    for (Tree t : cu.getTypeDecls()) if (t instanceof ClassTree c) packages.computeIfAbsent(String.valueOf(cu.getPackageName()), k -> new HashSet<>()).add(c.getSimpleName().toString());
                }
                List<Source> out = new ArrayList<>();
                for (int i = 0; i < trees.size(); i++) {
                    CompilationUnitTree cu = trees.get(i);
                    Source s = units.get(i);
                    Set<String> near = undated.contains(s.path) ? null : packages.getOrDefault(String.valueOf(cu.getPackageName()), Set.of());
                    Dates d = mode == Mode.PLAIN ? new Dates(cu, positions, s.code, near)
                        : new Inserter(cu, positions, s.code, near, Dbg.fileId(s.path), mode, mode == Mode.COVER ? Cov.unit(s.path, s.code) : null);
                    out.add(new Source(s.path, d.run()));
                }
                return out;
            } catch (java.io.IOException e) {
                throw new java.io.UncheckedIOException(e);
            }
        });
    }

    /** ソースへの差し込みの土台と、いまの日時を調べる呼び出しの置き換え（Today）。型は分からないので、名前と import で決める */
    private static class Dates extends TreeScanner<Void, Void> {
        record Edit(int from, int to, String text, boolean close, int order) { }

        /** 置き換えるものがありそうか */
        static final java.util.regex.Pattern USED = java.util.regex.Pattern.compile("\\bnow\\b|currentTimeMillis|\\bClock\\b|\\b(Gregorian)?Calendar\\b|\\bnew\\s+(java\\s*\\.\\s*util\\s*\\.\\s*)?Date\\b|\\bDate\\s*::");
        private static final Map<String, String> PACKAGES = new HashMap<>();
        static {
            for (String n : List.of("LocalDate", "LocalTime", "LocalDateTime", "ZonedDateTime", "OffsetDateTime", "OffsetTime", "Instant", "Year", "YearMonth", "MonthDay", "Clock")) PACKAGES.put(n, "java.time");
            for (String n : List.of("Date", "Calendar", "GregorianCalendar")) PACKAGES.put(n, "java.util");
            PACKAGES.put("System", "java.lang");
        }

        final CompilationUnitTree cu;
        final SourcePositions positions;
        final String code;
        final List<Edit> edits = new ArrayList<>();
        /** 同じパッケージのクラス。null なら、日付は置き換えない */
        private final Set<String> near;
        /** このファイルの中で宣言されたクラスと型変数 */
        private final Set<String> own = new HashSet<>();

        Dates(CompilationUnitTree cu, SourcePositions positions, String code, Set<String> near) {
            this.cu = cu;
            this.positions = positions;
            this.code = code;
            this.near = near;
            if (near != null) new TreeScanner<Void, Void>() {
                @Override public Void visitClass(ClassTree n, Void p) {
                    own.add(n.getSimpleName().toString());
                    return super.visitClass(n, p);
                }
                @Override public Void visitTypeParameter(TypeParameterTree n, Void p) {
                    own.add(n.getName().toString());
                    return super.visitTypeParameter(n, p);
                }
            }.scan(cu, null);
        }

        String run() {
            scan(cu, null);
            // 同じ位置では、閉じるほうを先に、開くほうを後に
            edits.sort((a, b) -> a.from != b.from ? Integer.compare(a.from, b.from)
                : a.close != b.close ? (a.close ? -1 : 1)
                : Integer.compare(a.order, b.order)); // 閉じるほうは内側から順に登録している
            StringBuilder sb = new StringBuilder(code.length() * 2);
            int at = 0;
            for (Edit e : edits) {
                if (e.from < at) continue;
                sb.append(code, at, e.from).append(e.text);
                at = e.to;
            }
            return sb.append(code, at, code.length()).toString();
        }

        int start(Tree t) { return (int) positions.getStartPosition(cu, t); }
        int end(Tree t) { return (int) positions.getEndPosition(cu, t); }
        void open(int at, String text) { edits.add(new Edit(at, at, text, false, edits.size())); }
        void close(int at, String text) { edits.add(new Edit(at, at, text, true, edits.size())); }
        void replace(Tree t, String text) { edits.add(new Edit(start(t), end(t), text, false, edits.size())); }

        /** JDK のどのクラスを指しているか。PACKAGES にあるものの名前か、そうでなければ null */
        private String known(Tree t) {
            if (near == null || t == null) return null;
            String text = t.toString();
            String name = text.substring(text.lastIndexOf('.') + 1);
            String home = PACKAGES.get(name);
            if (home == null) return null;
            if (!text.equals(name)) return text.equals(home + "." + name) ? name : null;
            if (own.contains(name)) return null;
            boolean wild = home.equals("java.lang");
            for (ImportTree i : cu.getImports()) {
                String q = i.getQualifiedIdentifier().toString();
                if (!i.isStatic() && q.endsWith("." + name)) return q.equals(home + "." + name) ? name : null;
                if (!i.isStatic() && q.equals(home + ".*")) wild = true;
            }
            return wild && !near.contains(name) ? name : null;
        }

        /** Today の中の、同じ働きのメソッド。なければ null */
        private static String twin(String type, String method) {
            if (type == null) return null;
            return switch (type) {
                case "System" -> method.equals("currentTimeMillis") ? method : null;
                case "Clock" -> method.startsWith("system") || method.startsWith("tick") && !method.equals("tick") ? method : null;
                case "Calendar", "GregorianCalendar" -> method.equals("getInstance") ? method : null;
                case "Date" -> null;
                default -> method.equals("now") ? "now" + type : null;
            };
        }

        @Override public Void visitMethodInvocation(MethodInvocationTree n, Void p) {
            String to = null;
            if (n.getMethodSelect() instanceof MemberSelectTree m) to = twin(known(m.getExpression()), m.getIdentifier().toString());
            else if (near != null && n.getMethodSelect() instanceof IdentifierTree i) {
                // import static java.time.LocalDate.now;
                for (ImportTree x : cu.getImports()) {
                    if (to != null || !x.isStatic() || !(x.getQualifiedIdentifier() instanceof MemberSelectTree q)) continue;
                    String type = q.getExpression().toString();
                    String name = type.substring(type.lastIndexOf('.') + 1);
                    if (q.getIdentifier().contentEquals(i.getName()) && type.equals(PACKAGES.get(name) + "." + name)) to = twin(name, i.getName().toString());
                }
            }
            if (to == null || start(n.getMethodSelect()) < 0) return super.visitMethodInvocation(n, p);
            replace(n.getMethodSelect(), "ide.Today." + to);
            return scan(n.getArguments(), p);
        }

        @Override public Void visitNewClass(NewClassTree n, Void p) {
            String type = n.getClassBody() == null && n.getEnclosingExpression() == null ? known(n.getIdentifier()) : null;
            int count = n.getArguments().size();
            if (start(n) < 0 || !("Date".equals(type) && count == 0 || "GregorianCalendar".equals(type) && count < 3)) return super.visitNewClass(n, p);
            edits.add(new Edit(start(n), end(n.getIdentifier()), "ide.Today.new" + type, false, edits.size()));
            return scan(n.getArguments(), p);
        }

        @Override public Void visitMemberReference(MemberReferenceTree n, Void p) {
            String type = known(n.getQualifierExpression());
            String to = n.getMode() == MemberReferenceTree.ReferenceMode.NEW ? "Date".equals(type) || "GregorianCalendar".equals(type) ? "new" + type : null : twin(type, n.getName().toString());
            if (to == null || start(n) < 0) return super.visitMemberReference(n, p);
            replace(n, "ide.Today::" + to);
            return null;
        }
    }

    /** 改行を増やさずに差し込むので、スタックトレースの行番号は元のソースと同じになる */
    private static final class Inserter extends Dates {
        final int file;
        final boolean debug;
        /** カバレッジを記録するとき */
        final Cov.Unit cover;
        /** いま使える変数（値が入っていることが分かっているもの）。ラムダ式とクラスの境目で空にする */
        List<String> vars = new ArrayList<>();
        /** 表示用のクラス名（Outer.Inner）と、いちばん外側のクラスの完全な名前 */
        String className = "";
        String outer = "";
        final String fileName;
        /** いまのメソッドの Frame を入れた変数。初期化子の中では null */
        String frame;
        int frames;

        Inserter(CompilationUnitTree cu, SourcePositions positions, String code, Set<String> near, int file, Mode mode, Cov.Unit cover) {
            super(cu, positions, code, near);
            this.cover = cover;
            this.file = file;
            this.debug = mode == Mode.DEBUG;
            this.fileName = cu.getSourceFile().getName().replaceFirst(".*/", "");
        }

        /** 文の前に、いまの行を覚えるコード（デバッグ実行ではデバッガの確認）を入れる */
        void hook(StatementTree s) {
            if (s instanceof EmptyStatementTree || s instanceof ClassTree || s instanceof BlockTree || isConstructorCall(s)) return;
            boolean empty = s instanceof TryTree t && t.getResources().isEmpty();
            if (!debug && (frame == null && cover == null || empty)) return;
            Tree at = s;
            while (at instanceof LabeledStatementTree l) at = l.getStatement();
            int p = start(s);
            if (p < 0 || start(at) < 0) return;
            long line = cu.getLineMap().getLineNumber(start(at));
            if (!debug) {
                // 値のない宣言（int x;）は、動くものがないので数えない
                boolean counts = cover != null && !(s instanceof VariableTree v && v.getInitializer() == null);
                open(p, (counts ? cover.point(line, "s") : "") + (frame == null ? "" : frame + ".l=" + line + ";"));
                return;
            }
            open(p, "ide.Dbg.l(" + frame + "," + file + "," + line + ",\"" + String.join(",", vars) + "\""
                + (vars.isEmpty() ? "" : ",new Object[]{" + String.join(",", vars) + "}") + ");");
        }

        static boolean isConstructorCall(StatementTree s) {
            if (!(s instanceof ExpressionStatementTree e) || !(e.getExpression() instanceof MethodInvocationTree m)) return false;
            Tree t = m.getMethodSelect();
            String n = t instanceof IdentifierTree i ? i.getName().toString() : t instanceof MemberSelectTree x ? x.getIdentifier().toString() : "";
            return n.equals("super") || n.equals("this");
        }

        void statements(List<? extends StatementTree> list) {
            for (StatementTree s : list) {
                hook(s);
                scan(s, null);
                if (s instanceof VariableTree v && v.getInitializer() != null) add(v);
                if (s instanceof ExpressionStatementTree e && e.getExpression() instanceof AssignmentTree a && a.getVariable() instanceof IdentifierTree i
                    && declared.contains(i.getName().toString()) && !vars.contains(i.getName().toString())) vars.add(i.getName().toString());
                if (s instanceof VariableTree v && v.getInitializer() == null) declared.add(v.getName().toString());
            }
        }

        /** 初期値なしで宣言した変数。同じ並びの中で代入されたら vars に入れる */
        Set<String> declared = new HashSet<>();

        void add(VariableTree v) {
            String n = v.getName().toString();
            if (!n.isEmpty() && !n.equals("_") && !vars.contains(n)) vars.add(n);
        }

        void scoped(Runnable r) {
            List<String> v = vars;
            Set<String> d = declared;
            vars = new ArrayList<>(v);
            declared = new HashSet<>(d);
            r.run();
            vars = v;
            declared = d;
        }

        @Override public Void visitBlock(BlockTree b, Void p) {
            scoped(() -> statements(b.getStatements()));
            return null;
        }

        @Override public Void visitCase(CaseTree c, Void p) {
            if (c.getStatements() == null) {
                if (cover == null || !(c.getBody() instanceof ExpressionStatementTree || c.getBody() instanceof ThrowTree || c.getBody() instanceof ExpressionTree)) return super.visitCase(c, p);
                scan(c.getLabels(), p);
                scan(c.getGuard(), p);
                if (c.getBody() instanceof StatementTree s) {
                    body(s, false);
                    return null;
                }
                // 値を返す switch の、case A -> 値;
                int from = start(c.getBody());
                int to = code.indexOf(';', end(c.getBody()));
                open(from, "{" + cover.point(cu.getLineMap().getLineNumber(from), "s") + "yield ");
                scan(c.getBody(), p);
                close(to + 1, "}");
                return null;
            }
            scan(c.getLabels(), p);
            scoped(() -> statements(c.getStatements()));
            return null;
        }

        /** ブロックでもブロックでなくてもよい場所の文（if の中・ループの本体） */
        void body(StatementTree s, boolean loop) { body(s, loop, ""); }

        /** head は、本体の最初に入れるコード */
        void body(StatementTree s, boolean loop, String head) {
            if (s == null) return;
            String tick = (loop ? "ide.Rt.t();" : "") + head;
            if (s instanceof BlockTree) {
                if (!tick.isEmpty()) open(start(s) + 1, tick);
                scan(s, null);
            } else {
                open(start(s), "{" + tick);
                scoped(() -> {
                    hook(s);
                    scan(s, null);
                });
                close(end(s), "}");
            }
        }

        @Override public Void visitIf(IfTree n, Void p) {
            scan(n.getCondition(), p);
            // 条件の途中で例外が出ると、成り立っても成り立たなくてもいない。両方に印を付けて見分ける
            boolean pair = cover != null && n.getElseStatement() == null;
            int of = pair ? cover.now() : 0;
            long line = pair ? cu.getLineMap().getLineNumber(start(n)) : 0;
            body(n.getThenStatement(), false, pair ? cover.point(line, "t") : "");
            body(n.getElseStatement(), false);
            if (pair) close(end(n), "else{" + cover.point(line, "e", of) + "}");
            return null;
        }

        @Override public Void visitWhileLoop(WhileLoopTree n, Void p) {
            scan(n.getCondition(), p);
            body(n.getStatement(), true);
            return null;
        }

        @Override public Void visitDoWhileLoop(DoWhileLoopTree n, Void p) {
            body(n.getStatement(), true);
            scan(n.getCondition(), p);
            return null;
        }

        @Override public Void visitForLoop(ForLoopTree n, Void p) {
            scoped(() -> {
                for (StatementTree s : n.getInitializer()) {
                    scan(s, null);
                    if (s instanceof VariableTree v && v.getInitializer() != null) add(v);
                }
                scan(n.getCondition(), null);
                scan(n.getUpdate(), null);
                body(n.getStatement(), true);
            });
            return null;
        }

        @Override public Void visitEnhancedForLoop(EnhancedForLoopTree n, Void p) {
            scoped(() -> {
                scan(n.getExpression(), null);
                add(n.getVariable());
                body(n.getStatement(), true);
            });
            return null;
        }

        @Override public Void visitTry(TryTree n, Void p) {
            scoped(() -> {
                for (Tree r : n.getResources()) {
                    scan(r, null);
                    if (r instanceof VariableTree v) add(v);
                }
                scan(n.getBlock(), null);
            });
            scan(n.getCatches(), p);
            scan(n.getFinallyBlock(), p);
            return null;
        }

        @Override public Void visitCatch(CatchTree n, Void p) {
            scoped(() -> {
                add(n.getParameter());
                if (start(n.getBlock()) >= 0) open(start(n.getBlock()) + 1, "ide.Rt.at(" + n.getParameter().getName() + ");");
                scan(n.getBlock(), null);
            });
            return null;
        }

        @Override public Void visitLambdaExpression(LambdaExpressionTree n, Void p) {
            List<String> v = vars;
            Set<String> d = declared;
            vars = new ArrayList<>();
            declared = new HashSet<>();
            for (VariableTree x : n.getParameters()) add(x);
            String f = frame;
            if (n.getBody() instanceof BlockTree b) {
                String method = f == null ? "static" : methodName.equals("<init>") ? "new" : methodName;
                wrap(start(b) + 1, end(b) - 1, "lambda$" + method + "$" + lambdas++, "", () -> scan(b, null));
            } else {
                scan(n.getBody(), p);
            }
            frame = f;
            vars = v;
            declared = d;
            return null;
        }

        String methodName = "";
        int lambdas;

        /** メソッド（とブロックのラムダ式）の中身を、行を覚えるしくみで包む */
        void wrap(int from, int to, String method, String parameters, Runnable inner) {
            String f = "$f" + frames++;
            open(from, "final ide.Frame " + f + "=ide.Rt.in(\"" + String.join("\\0", outer, className, method, parameters, fileName) + "\");try{");
            String saved = frame;
            frame = f;
            inner.run();
            frame = saved;
            close(to, "}catch(Throwable $e" + f.substring(2) + "){ide.Rt.at($e" + f.substring(2) + ");throw $e" + f.substring(2) + ";}finally{ide.Rt.out();}");
        }

        @Override public Void visitClass(ClassTree n, Void p) {
            List<String> v = vars;
            Set<String> d = declared;
            String c = className;
            String o = outer;
            String f = frame;
            String method = methodName;
            vars = new ArrayList<>();
            declared = new HashSet<>();
            frame = null;
            className = n.getSimpleName().isEmpty() ? c + "$" : c.isEmpty() ? n.getSimpleName().toString() : c + "$" + n.getSimpleName();
            if (outer.isEmpty()) {
                outer = (cu.getPackageName() == null ? "" : cu.getPackageName() + ".") + n.getSimpleName();
                Rt.SOURCES.put(outer, fileName);
            }
            for (TypeParameterTree x : n.getTypeParameters()) typeVariables.push(x.getName().toString());
            for (Tree m : n.getMembers()) {
                vars.clear();
                declared.clear();
                scan(m, p);
            }
            for (int i = n.getTypeParameters().size(); i > 0; i--) typeVariables.pop();
            className = c;
            outer = o;
            frame = f;
            methodName = method;
            vars = v;
            declared = d;
            return null;
        }

        @Override public Void visitMethod(MethodTree n, Void p) {
            BlockTree b = n.getBody();
            // record の短い書き方のコンストラクタなど、ソースに無いメソッドは位置を持たない
            if (b == null || start(b) < 0 || start(n) < 0) return null;
            boolean constructor = n.getName().contentEquals("<init>");
            List<? extends StatementTree> list = b.getStatements();
            int from = start(b) + 1;
            if (constructor && !list.isEmpty() && isConstructorCall(list.get(0)) && start(list.get(0)) >= 0 && end(list.get(0)) > from) from = end(list.get(0));
            if (!n.getModifiers().getFlags().contains(Modifier.STATIC)) vars.add("this");
            for (VariableTree x : n.getParameters()) add(x);
            methodName = n.getName().toString();
            for (TypeParameterTree x : n.getTypeParameters()) typeVariables.push(x.getName().toString());
            wrap(from, end(b) - 1, methodName, String.join(", ", n.getParameters().stream()
                .map(x -> x.getType() == null ? "" : x.getType().toString().replaceAll("[\"\\\\\\p{Cntrl}]", "")).toList()), () -> scan(b, null));
            for (int i = n.getTypeParameters().size(); i > 0; i--) typeVariables.pop();
            return null;
        }

        @Override public Void visitMethodInvocation(MethodInvocationTree n, Void p) {
            if (n.getMethodSelect() instanceof MemberSelectTree m && m.getIdentifier().contentEquals("exit")
                && (m.getExpression().toString().equals("System") || m.getExpression().toString().equals("java.lang.System")) && start(m) >= 0) {
                edits.add(new Edit(start(m), end(m), "ide.Rt.exit", false, edits.size()));
                scan(n.getArguments(), p);
                return null;
            }
            return super.visitMethodInvocation(n, p);
        }

        /** a[i] → a[ide.Rt.ix(a,i)]。a は2回評価しても変わらない形（変数・フィールド・その要素）のときだけ */
        @Override public Void visitArrayAccess(ArrayAccessTree n, Void p) {
            if (pure(n.getExpression()) && start(n.getIndex()) >= 0) {
                open(start(n.getIndex()), "ide.Rt.ix(" + code.substring(start(n.getExpression()), end(n.getExpression())) + ",");
                scan(n.getExpression(), p);
                scan(n.getIndex(), p);
                close(end(n.getIndex()), ")");
                return null;
            }
            return super.visitArrayAccess(n, p);
        }

        /** いまの場所で使える型変数。(T) x は実行時に調べられないので、キャストの確認を入れない */
        final java.util.ArrayDeque<String> typeVariables = new java.util.ArrayDeque<>();

        @Override public Void visitTypeCast(TypeCastTree n, Void p) {
            Tree t = n.getType();
            if (t instanceof ParameterizedTypeTree x) t = x.getType();
            ExpressionTree e = n.getExpression();
            while (e instanceof ParenthesizedTree x) e = x.getExpression();
            boolean target = (t instanceof IdentifierTree || t instanceof MemberSelectTree) && !typeVariables.contains(t.toString());
            boolean poly = e instanceof LambdaExpressionTree || e instanceof MemberReferenceTree || e instanceof ConditionalExpressionTree || e instanceof SwitchExpressionTree
                || e instanceof NewClassTree || e instanceof LiteralTree;
            if (target && !poly && start(n.getExpression()) >= 0) {
                open(start(n.getExpression()), "ide.Rt.cast(" + t + ".class,");
                scan(n.getExpression(), p);
                close(end(n.getExpression()), ")");
                return null;
            }
            return super.visitTypeCast(n, p);
        }

        static boolean pure(ExpressionTree e) {
            return e instanceof IdentifierTree || e instanceof LiteralTree || e instanceof MemberSelectTree m && pure(m.getExpression())
                || e instanceof ArrayAccessTree a && pure(a.getExpression()) && pure(a.getIndex())
                || e instanceof BinaryTree b && pure(b.getLeftOperand()) && pure(b.getRightOperand())
                || e instanceof ParenthesizedTree x && pure(x.getExpression());
        }
    }
}
