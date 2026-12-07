package dojo.pg;

import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.SQLWarning;
import java.sql.Statement;
import java.time.temporal.TemporalAccessor;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Calendar;
import java.util.List;
import java.util.UUID;

/**
 * Statement と PreparedStatement（sql が null なら Statement）。
 * - Statement は単純問い合わせで送る。「;」で区切った複数の文もそのまま実行される（SQL インジェクションの体験ができる）
 * - PreparedStatement は ? を $1, $2 … にして、値と別に送る（拡張問い合わせ。文は1つだけ）。値は文字列（テキスト形式）で送り、
 *   型はサーバーが文から決める
 */
public final class PgStatement extends BaseStatement {
    private final PgConnection conn;
    private final String sql; // PreparedStatement の元の SQL（Statement なら null）
    private final String pgSql; // ? を $n にしたもの
    private final int paramCount;
    private final String[] keyColumns; // RETURN_GENERATED_KEYS のとき（空なら RETURNING *）
    private final String[] params;
    private final boolean[] set;
    private final List<Object> batch = new ArrayList<>();
    private boolean closed;
    private List<Pg.Result> results = List.of();
    private int current;
    private PgResultSet currentRs;
    private Pg.Result keys;
    private int maxRows;

    record Converted(String sql, int count) { }

    PgStatement(PgConnection conn, String sql, String[] keyColumns) throws SQLException {
        this.conn = conn;
        this.sql = sql;
        this.keyColumns = keyColumns;
        if (sql != null) {
            Converted c = placeholders(sql);
            this.pgSql = c.sql();
            this.paramCount = c.count();
        } else {
            this.pgSql = null;
            this.paramCount = 0;
        }
        this.params = new String[paramCount];
        this.set = new boolean[paramCount];
        PgConnection.OPEN.add(this);
    }

    /** ? を $1, $2 … に置き換える（文字列・識別子・コメント・ドル引用の中は除く。?? は ? そのもの） */
    static Converted placeholders(String sql) {
        StringBuilder sb = new StringBuilder(sql.length() + 8);
        int n = 0;
        int i = 0;
        while (i < sql.length()) {
            char c = sql.charAt(i);
            if (c == '\'' || c == '"') {
                int j = i + 1;
                while (j < sql.length()) {
                    if (sql.charAt(j) == c) {
                        if (j + 1 < sql.length() && sql.charAt(j + 1) == c) { j += 2; continue; }
                        break;
                    }
                    j++;
                }
                j = Math.min(j + 1, sql.length());
                sb.append(sql, i, j);
                i = j;
            } else if (c == '-' && sql.startsWith("--", i)) {
                int j = sql.indexOf('\n', i);
                j = j < 0 ? sql.length() : j;
                sb.append(sql, i, j);
                i = j;
            } else if (c == '/' && sql.startsWith("/*", i)) {
                int j = sql.indexOf("*/", i + 2);
                j = j < 0 ? sql.length() : j + 2;
                sb.append(sql, i, j);
                i = j;
            } else if (c == '$' && (i == 0 || !Character.isLetterOrDigit(sql.charAt(i - 1)))
                    && sql.indexOf('$', i + 1) > i && sql.substring(i + 1, sql.indexOf('$', i + 1)).matches("[A-Za-z_]*")) {
                String tag = sql.substring(i, sql.indexOf('$', i + 1) + 1);
                int j = sql.indexOf(tag, i + tag.length());
                j = j < 0 ? sql.length() : j + tag.length();
                sb.append(sql, i, j);
                i = j;
            } else if (c == '?') {
                if (i + 1 < sql.length() && sql.charAt(i + 1) == '?') {
                    sb.append('?');
                    i += 2;
                } else {
                    sb.append('$').append(++n);
                    i++;
                }
            } else {
                sb.append(c);
                i++;
            }
        }
        return new Converted(sb.toString(), n);
    }

    private void checkOpen() throws SQLException {
        if (closed) throw new SQLException("This statement has been closed.（close した Statement は使えません）", "55000");
        conn.checkOpen();
    }

    private void checkPrepared(String method) throws SQLException {
        if (sql != null) {
            throw new SQLException("Can't use query methods that take a query string on a PreparedStatement.（PreparedStatement の "
                    + method + " には SQL を渡しません）", "42809");
        }
    }

    private void checkNotPrepared() throws SQLException {
        if (sql == null) throw new SQLException("Statement には SQL を渡してください（引数なしの execute は PreparedStatement 用です）");
    }

    /** RETURN_GENERATED_KEYS のとき、INSERT / UPDATE / DELETE の後ろに RETURNING を付ける */
    private String withReturning(String s) {
        if (keyColumns == null) return s;
        String body = s.stripTrailing();
        while (body.endsWith(";")) body = body.substring(0, body.length() - 1).stripTrailing();
        String head = body.stripLeading().toUpperCase();
        if (!(head.startsWith("INSERT") || head.startsWith("UPDATE") || head.startsWith("DELETE") || head.startsWith("WITH"))) return s;
        if (body.toUpperCase().matches("(?s).*\\bRETURNING\\b.*")) return body;
        if (keyColumns.length == 0) return body + " RETURNING *";
        StringBuilder sb = new StringBuilder(body).append(" RETURNING ");
        for (int k = 0; k < keyColumns.length; k++) {
            if (k > 0) sb.append(", ");
            sb.append('"').append(keyColumns[k].replace("\"", "\"\"")).append('"');
        }
        return sb.toString();
    }

    private void run(String text, List<String> values) throws SQLException {
        checkOpen();
        closeCurrent();
        keys = null;
        conn.beforeQuery();
        String toSend = withReturning(text);
        results = Pg.query(toSend, values, values == null, true);
        current = 0;
        if (keyColumns != null && !results.isEmpty() && toSend != text && results.get(0).hasRows) {
            keys = results.get(0);
            results = new ArrayList<>(results);
            Pg.Result k = results.get(0);
            results.set(0, new Pg.Result(new String[0], new int[0], List.of(), k.command, k.count, false));
        }
    }

    private List<String> values() throws SQLException {
        List<String> v = new ArrayList<>(paramCount);
        for (int i = 0; i < paramCount; i++) {
            if (!set[i]) {
                throw new SQLException("No value specified for parameter " + (i + 1) + ".（" + (i + 1) + " 番目の ? に値を設定していません）", "22023");
            }
            v.add(params[i]);
        }
        return v;
    }

    private ResultSet queryResult() throws SQLException {
        List<Pg.Result> withRows = results.stream().filter(r -> r.hasRows).toList();
        if (withRows.isEmpty()) {
            throw new SQLException("No results were returned by the query.（結果を返さない SQL です。INSERT / UPDATE / DELETE などには executeUpdate を使います）", "02000");
        }
        if (withRows.size() > 1) throw new SQLException("Multiple ResultSets were returned by the query.", "0100D");
        current = results.indexOf(withRows.get(0));
        currentRs = new PgResultSet(this, withRows.get(0), maxRows);
        return currentRs;
    }

    private int updateResult() throws SQLException {
        Pg.Result r = results.isEmpty() ? null : results.get(0);
        if (r != null && r.hasRows) {
            throw new SQLException("A result was returned when none was expected.（結果を返す SQL です。SELECT には executeQuery を使います）", "0100E");
        }
        return r == null ? 0 : r.count;
    }

    // ---- Statement（SQL を渡す） ----

    @Override public ResultSet executeQuery(String s) throws SQLException {
        checkPrepared("executeQuery");
        run(s, null);
        return queryResult();
    }

    @Override public int executeUpdate(String s) throws SQLException {
        checkPrepared("executeUpdate");
        run(s, null);
        return updateResult();
    }

    @Override public long executeLargeUpdate(String s) throws SQLException {
        return executeUpdate(s);
    }

    @Override public boolean execute(String s) throws SQLException {
        checkPrepared("execute");
        run(s, null);
        return !results.isEmpty() && results.get(0).hasRows;
    }

    @Override public int executeUpdate(String s, int autoGeneratedKeys) throws SQLException {
        if (autoGeneratedKeys == RETURN_GENERATED_KEYS) throw unsupported("Statement の RETURN_GENERATED_KEYS（PreparedStatement で使ってください）");
        return executeUpdate(s);
    }

    @Override public void addBatch(String s) throws SQLException {
        checkPrepared("addBatch");
        checkOpen();
        batch.add(s);
    }

    // ---- PreparedStatement ----

    @Override public ResultSet executeQuery() throws SQLException {
        checkNotPrepared();
        run(pgSql, values());
        return queryResult();
    }

    @Override public int executeUpdate() throws SQLException {
        checkNotPrepared();
        run(pgSql, values());
        return updateResult();
    }

    @Override public long executeLargeUpdate() throws SQLException {
        return executeUpdate();
    }

    @Override public boolean execute() throws SQLException {
        checkNotPrepared();
        run(pgSql, values());
        return !results.isEmpty() && results.get(0).hasRows;
    }

    @Override public void addBatch() throws SQLException {
        checkNotPrepared();
        checkOpen();
        batch.add(values());
    }

    @Override public void clearBatch() throws SQLException {
        checkOpen();
        batch.clear();
    }

    @Override @SuppressWarnings("unchecked")
    public int[] executeBatch() throws SQLException {
        checkOpen();
        int[] counts = new int[batch.size()];
        try {
            for (int k = 0; k < batch.size(); k++) {
                Object b = batch.get(k);
                if (b instanceof String s) run(s, null);
                else run(pgSql, (List<String>) b);
                counts[k] = updateResult();
            }
        } finally {
            batch.clear();
        }
        return counts;
    }

    @Override public void clearParameters() throws SQLException {
        checkOpen();
        Arrays.fill(params, null);
        Arrays.fill(set, false);
    }

    private void param(int i, String text) throws SQLException {
        checkOpen();
        if (sql == null) throw new SQLException("Statement には値を設定できません（PreparedStatement を使います）");
        if (i < 1 || i > paramCount) {
            throw new SQLException("The column index is out of range: " + i + ", number of columns: " + paramCount + ".（? は " + paramCount + " 個です）", "22023");
        }
        params[i - 1] = text;
        set[i - 1] = true;
    }

    @Override public void setNull(int i, int type) throws SQLException { param(i, null); }
    @Override public void setNull(int i, int type, String name) throws SQLException { param(i, null); }
    @Override public void setBoolean(int i, boolean v) throws SQLException { param(i, String.valueOf(v)); }
    @Override public void setByte(int i, byte v) throws SQLException { param(i, String.valueOf(v)); }
    @Override public void setShort(int i, short v) throws SQLException { param(i, String.valueOf(v)); }
    @Override public void setInt(int i, int v) throws SQLException { param(i, String.valueOf(v)); }
    @Override public void setLong(int i, long v) throws SQLException { param(i, String.valueOf(v)); }
    @Override public void setFloat(int i, float v) throws SQLException { param(i, String.valueOf(v)); }
    @Override public void setDouble(int i, double v) throws SQLException { param(i, String.valueOf(v)); }
    @Override public void setBigDecimal(int i, BigDecimal v) throws SQLException { param(i, v == null ? null : v.toPlainString()); }
    @Override public void setString(int i, String v) throws SQLException { param(i, v); }
    @Override public void setNString(int i, String v) throws SQLException { param(i, v); }
    @Override public void setDate(int i, java.sql.Date v) throws SQLException { param(i, v == null ? null : v.toString()); }
    @Override public void setDate(int i, java.sql.Date v, Calendar cal) throws SQLException { setDate(i, v); }
    @Override public void setTime(int i, java.sql.Time v) throws SQLException { param(i, v == null ? null : v.toString()); }
    @Override public void setTime(int i, java.sql.Time v, Calendar cal) throws SQLException { setTime(i, v); }
    @Override public void setTimestamp(int i, java.sql.Timestamp v) throws SQLException {
        param(i, v == null ? null : v.toLocalDateTime().toString());
    }
    @Override public void setTimestamp(int i, java.sql.Timestamp v, Calendar cal) throws SQLException { setTimestamp(i, v); }

    @Override public void setObject(int i, Object v) throws SQLException {
        if (v == null) {
            param(i, null);
        } else if (v instanceof String || v instanceof Integer || v instanceof Long || v instanceof Short || v instanceof Byte
                || v instanceof Boolean || v instanceof Double || v instanceof Float || v instanceof UUID
                || v instanceof java.math.BigInteger || v instanceof java.sql.Date || v instanceof java.sql.Time) {
            param(i, v.toString());
        } else if (v instanceof BigDecimal b) {
            param(i, b.toPlainString());
        } else if (v instanceof java.sql.Timestamp t) {
            setTimestamp(i, t);
        } else if (v instanceof TemporalAccessor) {
            param(i, v.toString()); // LocalDate / LocalDateTime / LocalTime / OffsetDateTime / Instant
        } else if (v instanceof Character || v instanceof Enum<?>) {
            param(i, v instanceof Enum<?> e ? e.name() : v.toString());
        } else {
            throw new SQLException("Can't infer the SQL type to use for an instance of " + v.getClass().getName()
                    + ". Use setObject() with an explicit Types value to specify the type to use.（この型の値は setObject できません）", "07006");
        }
    }

    @Override public void setObject(int i, Object v, int targetType) throws SQLException { setObject(i, v); }
    @Override public void setObject(int i, Object v, int targetType, int scale) throws SQLException { setObject(i, v); }

    // ---- 結果 ----

    private void closeCurrent() {
        if (currentRs != null) currentRs.closeQuietly();
        currentRs = null;
    }

    @Override public ResultSet getResultSet() throws SQLException {
        checkOpen();
        if (current >= results.size() || !results.get(current).hasRows) return null;
        if (currentRs == null || currentRs.result != results.get(current)) {
            closeCurrent();
            currentRs = new PgResultSet(this, results.get(current), maxRows);
        }
        return currentRs;
    }

    @Override public int getUpdateCount() throws SQLException {
        checkOpen();
        if (current >= results.size() || results.get(current).hasRows) return -1;
        return results.get(current).count;
    }

    @Override public long getLargeUpdateCount() throws SQLException {
        return getUpdateCount();
    }

    @Override public boolean getMoreResults() throws SQLException {
        checkOpen();
        closeCurrent();
        current++;
        return current < results.size() && results.get(current).hasRows;
    }

    @Override public boolean getMoreResults(int how) throws SQLException {
        return getMoreResults();
    }

    @Override public ResultSet getGeneratedKeys() throws SQLException {
        checkOpen();
        Pg.Result k = keys != null ? keys : new Pg.Result(new String[0], new int[0], List.of(), "", 0, true);
        closeCurrent();
        currentRs = new PgResultSet(this, k, 0);
        return currentRs;
    }

    @Override public java.sql.ResultSetMetaData getMetaData() throws SQLException {
        checkOpen();
        return currentRs == null ? null : currentRs.getMetaData();
    }

    @Override public void close() {
        closeCurrent();
        closed = true;
        PgConnection.OPEN.remove(this);
    }

    @Override public boolean isClosed() {
        return closed;
    }

    @Override public Connection getConnection() throws SQLException {
        checkOpen();
        return conn;
    }

    @Override public void setMaxRows(int max) throws SQLException {
        if (max < 0) throw new SQLException("Maximum number of rows must be a value grater than or equal to 0.", "22023");
        maxRows = max;
    }

    @Override public int getMaxRows() { return maxRows; }
    @Override public void setFetchSize(int rows) { }
    @Override public int getFetchSize() { return 0; }
    @Override public void setQueryTimeout(int seconds) { }
    @Override public int getQueryTimeout() { return 0; }
    @Override public void setEscapeProcessing(boolean on) { }
    @Override public SQLWarning getWarnings() { return null; }
    @Override public void clearWarnings() { }
    @Override public int getResultSetType() { return ResultSet.TYPE_FORWARD_ONLY; }
    @Override public int getResultSetConcurrency() { return ResultSet.CONCUR_READ_ONLY; }
    @Override public int getResultSetHoldability() { return ResultSet.HOLD_CURSORS_OVER_COMMIT; }
    @Override public void setPoolable(boolean on) { }
    @Override public boolean isPoolable() { return sql != null; }
    @Override public void closeOnCompletion() { }
    @Override public boolean isCloseOnCompletion() { return false; }

    @Override public boolean isWrapperFor(Class<?> c) {
        return c.isInstance(this);
    }

    @Override public <T> T unwrap(Class<T> c) throws SQLException {
        if (c.isInstance(this)) return c.cast(this);
        throw new SQLException("Cannot unwrap to " + c.getName());
    }

    @Override public String toString() {
        return sql != null ? sql : "PgStatement";
    }
}
