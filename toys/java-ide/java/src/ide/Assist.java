package ide;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import javax.lang.model.element.Element;
import javax.lang.model.element.ElementKind;
import javax.lang.model.element.ExecutableElement;
import javax.lang.model.element.Modifier;
import javax.lang.model.element.PackageElement;
import javax.lang.model.element.TypeElement;
import javax.lang.model.type.ArrayType;
import javax.lang.model.type.DeclaredType;
import javax.lang.model.type.ExecutableType;
import javax.lang.model.type.TypeKind;
import javax.lang.model.type.TypeMirror;
import javax.lang.model.type.TypeVariable;
import javax.tools.DiagnosticCollector;

import com.sun.source.tree.*;
import com.sun.source.util.JavacTask;
import com.sun.source.util.TreePath;
import com.sun.source.util.TreePathScanner;
import com.sun.source.util.Trees;

/** コード補完（コンテンツ・アシスト）。カーソル位置に目印の名前を入れて javac に読ませ、型から候補を出す */
final class Assist {
    private Assist() { }

    private static final String MARK = "__caret__";
    private static final List<String> OPTIONS = List.of("-proc:none", "-XDshould-stop.ifError=FLOW");
    private static final Set<String> OBJECT_NOISE = Set.of("wait", "notify", "notifyAll", "finalize", "clone", "getClass");

    static List<Object> complete(String classPath, List<Build.Source> units, String file, int offset) throws java.io.IOException {
        List<Build.Source> marked = new ArrayList<>();
        for (Build.Source s : units) {
            if (!s.path.equals(file)) {
                marked.add(s);
                continue;
            }
            int e = s.code.indexOf('\n', offset);
            String rest = s.code.substring(offset, e < 0 ? s.code.length() : e).strip();
            marked.add(0, new Build.Source(file, s.code.substring(0, offset) + MARK + (rest.isEmpty() ? "();" : "") + s.code.substring(offset)));
        }
        return Build.workshop("assist", classPath).run(OPTIONS, new DiagnosticCollector<>(), marked, task -> {
            try {
                CompilationUnitTree cu = task.parse().iterator().next();
                task.analyze();
                return items(task, cu);
            } catch (java.io.IOException e) {
                throw new java.io.UncheckedIOException(e);
            }
        });
    }

    private static List<Object> items(JavacTask task, CompilationUnitTree cu) {
        Trees trees = Trees.instance(task);
        TreePath[] found = new TreePath[1];
        new TreePathScanner<Void, Void>() {
            @Override public Void visitMemberSelect(MemberSelectTree n, Void p) {
                if (n.getIdentifier().toString().endsWith(MARK)) found[0] = getCurrentPath();
                return super.visitMemberSelect(n, p);
            }

            @Override public Void visitIdentifier(IdentifierTree n, Void p) {
                if (n.getName().toString().endsWith(MARK) && found[0] == null) found[0] = getCurrentPath();
                return super.visitIdentifier(n, p);
            }

            @Override public Void visitErroneous(ErroneousTree n, Void p) { return scan(n.getErrorTrees(), p); }
        }.scan(cu, null);
        if (found[0] == null) return List.of();
        Map<String, Object> out = new LinkedHashMap<>();
        TreePath path = found[0];
        com.sun.source.tree.Scope scope = trees.getScope(path);
        TypeElement here = scope.getEnclosingClass();
        if (path.getLeaf() instanceof MemberSelectTree select) {
            String prefix = prefix(select.getIdentifier().toString());
            TreePath left = new TreePath(path, select.getExpression());
            Element e = trees.getElement(left);
            if (e instanceof PackageElement pkg) {
                for (Element x : pkg.getEnclosedElements()) {
                    if (match(x, prefix) && x.getModifiers().contains(Modifier.PUBLIC)) put(out, x.getSimpleName().toString(), "class", pkg.getQualifiedName().toString(), null);
                }
                return new ArrayList<>(out.values());
            }
            TypeMirror type = trees.getTypeMirror(left);
            if (type == null) return List.of();
            boolean isStatic = e != null && (e.getKind().isClass() || e.getKind().isInterface());
            members(task, type, isStatic, prefix, out, here);
            if (type.getKind() == TypeKind.ARRAY && "length".startsWith(prefix)) put(out, "length", "field", "int", null);
            if (isStatic && "class".startsWith(prefix)) put(out, "class", "keyword", "", null);
        } else {
            String prefix = prefix(((IdentifierTree) path.getLeaf()).getName().toString());
            for (com.sun.source.tree.Scope s = scope; s != null && s.getEnclosingClass() != null; s = s.getEnclosingScope()) {
                for (Element x : s.getLocalElements()) {
                    if (x.getSimpleName().toString().contains(MARK) || !match(x, prefix)) continue;
                    if (x.getKind().isClass() || x.getKind().isInterface()) put(out, x.getSimpleName().toString(), "class", "", null);
                    else if (x.getKind() != ElementKind.CONSTRUCTOR && x.getKind() != ElementKind.METHOD && x.asType().getKind() != TypeKind.ERROR) put(out, x.getSimpleName().toString(), "variable", simple(x.asType().toString()), null);
                }
            }
            for (Element c = here; c != null; c = c.getEnclosingElement()) {
                if (c instanceof TypeElement t) members(task, t.asType(), false, prefix, out, here);
            }
        }
        return new ArrayList<>(out.values());
    }

    private static String prefix(String s) { return s.substring(0, s.length() - MARK.length()).toLowerCase(java.util.Locale.ROOT); }
    private static boolean match(Element e, String prefix) { return e.getSimpleName().toString().toLowerCase(java.util.Locale.ROOT).startsWith(prefix); }

    private static void members(JavacTask task, TypeMirror type, boolean onlyStatic, String prefix, Map<String, Object> out, TypeElement here) {
        while (type instanceof TypeVariable v) type = v.getUpperBound();
        if (type instanceof ArrayType) type = task.getElements().getTypeElement("java.lang.Object").asType();
        if (!(type instanceof DeclaredType declared) || !(declared.asElement() instanceof TypeElement owner)) return;
        List<Element> list = new ArrayList<>(task.getElements().getAllMembers(owner));
        // 自分のクラスのメンバーを先に、java.lang.Object のものを最後に
        list.sort(Comparator.comparingInt(x -> x.getEnclosingElement().equals(owner) ? 0 : x.getEnclosingElement().toString().equals("java.lang.Object") ? 2 : 1));
        for (Element x : list) {
            if (x.getKind() == ElementKind.CONSTRUCTOR || x.getKind() == ElementKind.STATIC_INIT || x.getKind() == ElementKind.INSTANCE_INIT || !match(x, prefix)) continue;
            Set<Modifier> m = x.getModifiers();
            if (onlyStatic && !m.contains(Modifier.STATIC)) continue;
            boolean same = here != null && outermost(here).equals(outermost(x));
            if (!same && m.contains(Modifier.PRIVATE)) continue;
            if (!same && !m.contains(Modifier.PUBLIC) && !task.getElements().getPackageOf(x).equals(here == null ? null : task.getElements().getPackageOf(here))) continue;
            String name = x.getSimpleName().toString();
            String from = x.getEnclosingElement().getSimpleName().toString();
            if (from.equals("Object") && OBJECT_NOISE.contains(name)) continue;
            if (x instanceof ExecutableElement method) {
                ExecutableType t;
                try {
                    t = (ExecutableType) task.getTypes().asMemberOf(declared, x);
                } catch (IllegalArgumentException e) {
                    t = (ExecutableType) x.asType();
                }
                List<String> ps = new ArrayList<>();
                List<String> names = new ArrayList<>();
                for (int i = 0; i < method.getParameters().size(); i++) {
                    String n = method.getParameters().get(i).getSimpleName().toString();
                    names.add(n);
                    ps.add(simple(t.getParameterTypes().get(i).toString()) + " " + n);
                }
                String key = name + "(" + String.join(", ", ps) + ")";
                out.putIfAbsent(key, Json.map("label", name, "detail", "(" + String.join(", ", ps) + ")", "kind", "method",
                    "type", simple(t.getReturnType().toString()) + " - " + from, "args", names));
            } else if (x.getKind().isClass() || x.getKind().isInterface()) {
                put(out, name, "class", from, null);
            } else {
                put(out, name, "field", simple(x.asType().toString()) + " - " + from, null);
            }
        }
    }

    private static Element outermost(Element e) {
        while (e.getEnclosingElement() != null && !(e.getEnclosingElement() instanceof PackageElement)) e = e.getEnclosingElement();
        return e;
    }

    private static void put(Map<String, Object> out, String label, String kind, String type, String detail) {
        out.putIfAbsent(label, Json.map("label", label, "kind", kind, "type", type, "detail", detail == null ? "" : detail));
    }

    /** java.util.List<java.lang.String> → List<String> */
    static String simple(String type) { return type.replaceAll("@[\\w.]+(\\([^)]*\\))?\\s*", "").replaceAll("\\b(?:[a-z_][\\w]*\\.)+(?=[A-Z])", ""); }

    private static final String[] PACKAGES = {
        "java.lang", "java.util", "java.util.function", "java.util.stream", "java.util.concurrent", "java.util.concurrent.atomic", "java.util.regex", "java.io", "java.nio.file",
        "java.nio.charset", "java.math", "java.text", "java.time", "java.time.format", "java.time.temporal", "java.sql", "java.net", "java.lang.reflect", "javax.sql", "javax.naming",
        "jakarta.servlet", "jakarta.servlet.http", "jakarta.servlet.annotation",
        // テストを書くのに使うものだけ。クラスパスに JUnit がなければ出ない
        "org.junit.jupiter.api", "org.junit.jupiter.api.io", "org.junit.jupiter.api.condition", "org.junit.jupiter.api.extension", "org.junit.jupiter.params", "org.junit.jupiter.params.provider",
    };

    /** クラス名の候補（import も付ける）と「インポートの編成」に使う、クラス名とパッケージの表 */
    static Map<String, Object> types(String classPath) throws java.io.IOException {
        return Build.workshop("assist", classPath).run(OPTIONS, new DiagnosticCollector<>(), List.of(new Build.Source("T.java", "class T {}")), task -> {
            Map<String, Object> m = new LinkedHashMap<>();
            for (String p : PACKAGES) {
                PackageElement e = task.getElements().getPackageElement(p);
                if (e == null) continue;
                List<String> names = new ArrayList<>();
                for (Element x : e.getEnclosedElements()) if (x.getModifiers().contains(Modifier.PUBLIC)) names.add(x.getSimpleName().toString());
                if (!names.isEmpty()) m.put(p, names);
            }
            return m;
        });
    }
}
