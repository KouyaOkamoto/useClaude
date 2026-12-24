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
                        @Override public void close() { classes.put(name, toByteArray()); }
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
        final JavacTaskPool pool = new JavacTaskPool(1);
        final MemoryFiles files;

        Workshop(String classPath) throws java.io.IOException {
            StandardJavaFileManager std = ToolProvider.getSystemJavaCompiler().getStandardFileManager(null, Locale.JAPAN, StandardCharsets.UTF_8);
            List<File> cp = new ArrayList<>();
            for (String p : classPath.split(File.pathSeparator)) if (!p.isEmpty()) cp.add(new File(p));
            std.setLocation(StandardLocation.CLASS_PATH, cp);
            files = new MemoryFiles(std);
        }

        <Z> Z run(List<String> options, DiagnosticCollector<JavaFileObject> dc, List<Source> units, JavacTaskPool.Worker<Z> worker) {
            return pool.getTask(new java.io.StringWriter(), files, dc, options, null, units, task -> {
                Context context = ((JavacTaskImpl) task).getContext(); // call() の後は取れなくなる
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
            });
        }
    }

    private static final Map<String, Workshop> WORKSHOPS = new HashMap<>();

    /** purpose ごとに分ける（オプションの違う使い方を混ぜない） */
    static Workshop workshop(String purpose, String classPath) throws java.io.IOException {
        String key = purpose + "\n" + classPath;
        Workshop w = WORKSHOPS.get(key);
        if (w == null) WORKSHOPS.put(key, w = new Workshop(classPath));
        return w;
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
        w.files.classes = new LinkedHashMap<>();
        Result r = new Result();
        r.ok = units.isEmpty() || w.run(OPTIONS, dc, units, JavacTask::call);
        r.diagnostics = dc.getDiagnostics();
        r.classes = w.files.classes;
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
        Result r = compile(classPath, mode == Mode.PLAIN ? rest : instrument(rest, mode));
        if (r.ok) return r;
        for (int i = 0; i < 20; i++) {
            Result plain = compile(classPath, rest);
            if (plain.ok) {
                for (Mode m : mode == Mode.DEBUG ? List.of(Mode.DEBUG, Mode.RUN) : mode == Mode.COVER ? List.of(Mode.COVER, Mode.RUN) : List.of(Mode.RUN)) {
                    if (mode == Mode.COVER && m == Mode.RUN) for (Source s : rest) Cov.drop(s.path);
                    r = compile(classPath, instrument(rest, m));
                    if (r.ok) return r;
                }
                return plain;
            }
            Set<String> bad = new HashSet<>();
            for (Diagnostic<? extends JavaFileObject> d : plain.diagnostics) {
                if (d.getKind() == Diagnostic.Kind.ERROR && d.getSource() instanceof JavaFileObject f) bad.add(pathOf(f));
            }
            int before = rest.size();
            if (mode == Mode.COVER) bad.forEach(Cov::drop);
            rest.removeIf(s -> bad.contains(s.path));
            if (rest.size() == before) return plain;
        }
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

    static List<Source> instrument(List<Source> units, Mode mode) throws java.io.IOException {
        if (units.isEmpty()) return units;
        return workshop("parse", "").run(List.of("-proc:none"), new DiagnosticCollector<>(), units, task -> {
            try {
                Trees trees = Trees.instance(task);
                List<Source> out = new ArrayList<>();
                int i = 0;
                for (CompilationUnitTree cu : task.parse()) {
                    Source s = units.get(i);
                    out.add(new Source(s.path, new Inserter(cu, trees.getSourcePositions(), s.code, Dbg.fileId(s.path), mode, mode == Mode.COVER ? Cov.unit(s.path, s.code) : null).run()));
                    i++;
                }
                return out;
            } catch (java.io.IOException e) {
                throw new java.io.UncheckedIOException(e);
            }
        });
    }

    /** 改行を増やさずに差し込むので、スタックトレースの行番号は元のソースと同じになる */
    private static final class Inserter extends TreeScanner<Void, Void> {
        private record Edit(int from, int to, String text, boolean close, int order) { }

        final CompilationUnitTree cu;
        final SourcePositions positions;
        final String code;
        final int file;
        final boolean debug;
        /** カバレッジを記録するとき */
        final Cov.Unit cover;
        final List<Edit> edits = new ArrayList<>();
        /** いま使える変数（値が入っていることが分かっているもの）。ラムダ式とクラスの境目で空にする */
        List<String> vars = new ArrayList<>();
        /** 表示用のクラス名（Outer.Inner）と、いちばん外側のクラスの完全な名前 */
        String className = "";
        String outer = "";
        final String fileName;
        /** いまのメソッドの Frame を入れた変数。初期化子の中では null */
        String frame;
        int frames;

        Inserter(CompilationUnitTree cu, SourcePositions positions, String code, int file, Mode mode, Cov.Unit cover) {
            this.cover = cover;
            this.cu = cu;
            this.positions = positions;
            this.code = code;
            this.file = file;
            this.debug = mode == Mode.DEBUG;
            this.fileName = cu.getSourceFile().getName().replaceFirst(".*/", "");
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
