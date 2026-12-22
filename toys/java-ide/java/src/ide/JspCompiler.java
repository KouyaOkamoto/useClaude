package ide;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import javax.tools.Diagnostic;

import org.apache.jasper.compiler.Compiler;
import org.apache.jasper.compiler.ErrorDispatcher;
import org.apache.jasper.compiler.JavacErrorDetail;
import org.apache.jasper.compiler.SmapStratum;

/** JSP から作られたサーブレットを javac でコンパイルする（標準の Eclipse コンパイラ ECJ を配らずに済ませる） */
public final class JspCompiler extends Compiler {
    /** 配備してからコンパイルした JSP。配備のたびに空にするので、直した JSP（とインクルード先）は必ず作り直される */
    static final java.util.Set<String> FRESH = java.util.concurrent.ConcurrentHashMap.newKeySet();

    @Override public boolean isOutDated() { return isOutDated(true); }
    @Override public boolean isOutDated(boolean checkClass) { return !FRESH.contains(ctxt.getClassFileName()); }

    /**
     * 元のメソッドから、ファイルの更新日時をそろえる処理を除いたもの。
     * CheerpJ の /files では File.setLastModified が失敗し、元のままだと必ず例外になる
     */
    @Override public void compile(boolean compileClass, boolean jspcMode) throws Exception {
        if (errDispatcher == null) errDispatcher = new ErrorDispatcher(jspcMode);
        try {
            Map<String, SmapStratum> smaps = generateJava();
            if (compileClass) {
                generateClass(smaps);
                FRESH.add(ctxt.getClassFileName());
                if (jsw != null) jsw.setServletClassLastModifiedTime(System.currentTimeMillis());
            }
        } finally {
            if (tfp != null && ctxt.isPrototypeMode()) tfp.removeProtoTypeFiles(null);
            tfp = null;
            errDispatcher = null;
            pageInfo = null;
            pageNodes = null;
            if (ctxt.getWriter() != null) {
                ctxt.getWriter().close();
                ctxt.setWriter(null);
            }
        }
    }

    @Override protected void generateClass(Map<String, SmapStratum> smaps) throws Exception {
        String source = ctxt.getServletJavaFileName();
        String code = Files.readString(Path.of(source), StandardCharsets.UTF_8);
        String name = ctxt.getServletPackageName() + "." + ctxt.getServletClassName();
        StringBuilder cp = new StringBuilder(Web.classPath);
        String classes = ctxt.getRealPath("/WEB-INF/classes");
        if (classes != null) cp.append(File.pathSeparator).append(classes);
        Build.Result r = Build.compileForRun(cp.toString(), List.of(new Build.Source(name.replace('.', '/') + ".java", code)), Build.Mode.PLAIN);
        List<JavacErrorDetail> errors = new ArrayList<>();
        for (Diagnostic<?> d : r.diagnostics) {
            if (d.getKind() == Diagnostic.Kind.ERROR) {
                errors.add(ErrorDispatcher.createJavacError(source, pageNodes, new StringBuilder(d.getMessage(java.util.Locale.JAPAN)), (int) d.getLineNumber(), ctxt));
            }
        }
        if (!errors.isEmpty()) errDispatcher.javacError(errors.toArray(new JavacErrorDetail[0]));
        for (Map.Entry<String, byte[]> e : r.classes.entrySet()) {
            String file = e.getKey().substring(e.getKey().lastIndexOf('.') + 1) + ".class";
            Files.write(Path.of(ctxt.getOutputDir(), file), e.getValue());
        }
    }
}
