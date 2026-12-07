import java.lang.reflect.*;
import java.util.*;
import java.nio.file.*;

public class GenStubs {
  public static void main(String[] a) throws Exception {
    gen(java.sql.Connection.class, "BaseConnection", a[0]);
    gen(java.sql.PreparedStatement.class, "BaseStatement", a[0]);
    gen(java.sql.ResultSet.class, "BaseResultSet", a[0]);
    gen(java.sql.ResultSetMetaData.class, "BaseResultSetMetaData", a[0]);
    gen(java.sql.DatabaseMetaData.class, "BaseDatabaseMetaData", a[0]);
  }
  static String t(Type t) { return t.getTypeName().replace('$', '.'); }
  static void gen(Class<?> iface, String name, String dir) throws Exception {
    StringBuilder sb = new StringBuilder();
    sb.append("package dojo.pg;\n\n");
    sb.append("// 自動生成（runner/GenStubs.java: java runner/GenStubs.java runner/src/dojo/pg）。").append(iface.getName()).append(" のメソッドを「未対応」の例外にしておき、\n");
    sb.append("// 対応するものだけ Pg* のクラスで上書きする。\n");
    sb.append("@SuppressWarnings({\"deprecation\", \"unchecked\", \"rawtypes\"})\n");
    sb.append("abstract class ").append(name).append(" implements ").append(iface.getName()).append(" {\n");
    sb.append("    static java.sql.SQLFeatureNotSupportedException unsupported(String m) {\n");
    sb.append("        return new java.sql.SQLFeatureNotSupportedException(m + \" はこの学習用ドライバ（jdbc:pglite）では使えません\");\n    }\n");
    TreeMap<String, Method> ms = new TreeMap<>();
    for (Method m : iface.getMethods()) {
      if (m.isDefault() || Modifier.isStatic(m.getModifiers())) continue;
      String key = m.getName() + Arrays.toString(m.getParameterTypes());
      ms.putIfAbsent(key, m);
    }
    for (Method m : ms.values()) {
      sb.append("    @Override public ");
      TypeVariable<Method>[] tv = m.getTypeParameters();
      if (tv.length > 0) {
        StringJoiner j = new StringJoiner(", ", "<", "> ");
        for (TypeVariable<Method> v : tv) j.add(v.getName());
        sb.append(j);
      }
      sb.append(t(m.getGenericReturnType())).append(' ').append(m.getName()).append('(');
      Type[] ps = m.getGenericParameterTypes();
      for (int i = 0; i < ps.length; i++) {
        if (i > 0) sb.append(", ");
        String pt = t(ps[i]);
        if (m.isVarArgs() && i == ps.length - 1) pt = pt.replaceFirst("\\[\\]$", "...");
        sb.append(pt).append(" a").append(i);
      }
      boolean sqlEx = Arrays.asList(m.getExceptionTypes()).contains(java.sql.SQLException.class);
      StringJoiner ex = new StringJoiner(", ", " throws ", "");
      for (Class<?> e : m.getExceptionTypes()) ex.add(e.getName());
      sb.append(")").append(m.getExceptionTypes().length > 0 ? ex.toString() : "").append(" { throw ")
        .append(sqlEx ? "unsupported" : "new UnsupportedOperationException").append("(\"").append(m.getName())
        .append(sqlEx ? "\"); }\n" : " はこの学習用ドライバ（jdbc:pglite）では使えません\"); }\n");
    }
    sb.append("}\n");
    Files.writeString(Path.of(dir, name + ".java"), sb.toString());
  }
}
