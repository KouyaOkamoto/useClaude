package dojo.pg;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.Date;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.SQLWarning;
import java.sql.Statement;
import java.sql.Time;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeFormatterBuilder;
import java.time.temporal.ChronoField;
import java.util.Calendar;
import java.util.UUID;

/**
 * 結果セット（前から順に読むだけ。TYPE_FORWARD_ONLY / CONCUR_READ_ONLY）。
 * 値は PostgreSQL のテキスト形式で持っていて、getXxx のときに列の型を見て変換する。
 */
public final class PgResultSet extends BaseResultSet {
    final Pg.Result result;
    private final PgStatement stmt;
    private final int limit;
    private int row = -1;
    private boolean closed;
    private boolean wasNull;

    private static final DateTimeFormatter TS = new DateTimeFormatterBuilder()
            .appendPattern("yyyy-MM-dd HH:mm:ss").optionalStart().appendFraction(ChronoField.NANO_OF_SECOND, 0, 9, true).optionalEnd()
            .toFormatter();
    private static final DateTimeFormatter TSTZ = new DateTimeFormatterBuilder().append(TS)
            .appendPattern("[XXX][XX][X]").toFormatter();

    PgResultSet(PgStatement stmt, Pg.Result result, int maxRows) {
        this.stmt = stmt;
        this.result = result;
        this.limit = maxRows > 0 ? Math.min(maxRows, result.rows.size()) : result.rows.size();
        PgConnection.OPEN.add(this);
    }

    void closeQuietly() {
        closed = true;
        PgConnection.OPEN.remove(this);
    }

    private void checkOpen() throws SQLException {
        if (closed) throw new SQLException("This ResultSet is closed.（close した ResultSet は使えません）", "55000");
    }

    /** いまの行の i 列目（1 から）のテキスト */
    private String raw(int i) throws SQLException {
        checkOpen();
        if (row < 0) throw new SQLException("ResultSet not positioned properly, perhaps you need to call next.（先に next() を呼びます）", "24000");
        if (row >= limit) throw new SQLException("ResultSet not positioned properly, perhaps you need to call next.（もう行がありません）", "24000");
        if (i < 1 || i > result.names.length) {
            throw new SQLException("The column index is out of range: " + i + ", number of columns: " + result.names.length + ".", "22023");
        }
        String v = result.rows.get(row)[i - 1];
        wasNull = v == null;
        return v;
    }

    private int oid(int i) {
        return result.oids[i - 1];
    }

    private static SQLException bad(String type, String v) {
        return new SQLException("Bad value for type " + type + " : " + v + "（" + type + " に変換できません）", "22003");
    }

    @Override public boolean next() throws SQLException {
        checkOpen();
        if (row < limit) row++;
        return row < limit;
    }

    @Override public void close() {
        closeQuietly();
    }

    @Override public boolean isClosed() {
        return closed;
    }

    @Override public boolean wasNull() throws SQLException {
        checkOpen();
        return wasNull;
    }

    @Override public int findColumn(String label) throws SQLException {
        checkOpen();
        for (int i = 0; i < result.names.length; i++) {
            if (result.names[i].equalsIgnoreCase(label)) return i + 1;
        }
        throw new SQLException("The column name " + label + " was not found in this ResultSet.（列 " + label
                + " はありません。列は " + String.join(", ", result.names) + "）", "42703");
    }

    @Override public ResultSetMetaData getMetaData() throws SQLException {
        checkOpen();
        return new PgResultSetMetaData(result);
    }

    @Override public Statement getStatement() {
        return stmt;
    }

    @Override public int getRow() {
        return row >= 0 && row < limit ? row + 1 : 0;
    }

    @Override public boolean isBeforeFirst() throws SQLException {
        checkOpen();
        return row < 0 && limit > 0;
    }

    @Override public boolean isAfterLast() throws SQLException {
        checkOpen();
        return row >= limit && limit > 0;
    }

    @Override public boolean isFirst() throws SQLException {
        checkOpen();
        return row == 0 && limit > 0;
    }

    @Override public boolean isLast() throws SQLException {
        checkOpen();
        return row == limit - 1 && limit > 0;
    }

    @Override public int getType() { return TYPE_FORWARD_ONLY; }
    @Override public int getConcurrency() { return CONCUR_READ_ONLY; }
    @Override public int getHoldability() { return HOLD_CURSORS_OVER_COMMIT; }
    @Override public int getFetchDirection() { return FETCH_FORWARD; }
    @Override public void setFetchDirection(int d) throws SQLException {
        if (d != FETCH_FORWARD) throw unsupported("FETCH_FORWARD 以外の向き");
    }
    @Override public void setFetchSize(int rows) { }
    @Override public int getFetchSize() { return 0; }
    @Override public SQLWarning getWarnings() { return null; }
    @Override public void clearWarnings() { }

    // ---- 値の取り出し ----

    @Override public String getString(int i) throws SQLException {
        return raw(i);
    }

    @Override public boolean getBoolean(int i) throws SQLException {
        String v = raw(i);
        if (v == null) return false;
        String s = v.trim().toLowerCase();
        return switch (s) {
            case "t", "true", "yes", "on", "1" -> true;
            case "f", "false", "no", "off", "0" -> false;
            default -> {
                try {
                    yield new BigDecimal(s).signum() != 0;
                } catch (NumberFormatException e) {
                    throw bad("boolean", v);
                }
            }
        };
    }

    private BigDecimal number(int i, String type) throws SQLException {
        String v = raw(i);
        if (v == null) return null;
        if (oid(i) == Pg.BOOL) return v.equals("t") ? BigDecimal.ONE : BigDecimal.ZERO;
        try {
            return new BigDecimal(v.trim());
        } catch (NumberFormatException e) {
            throw bad(type, v);
        }
    }

    private long integral(int i, String type, long min, long max) throws SQLException {
        BigDecimal d = number(i, type);
        if (d == null) return 0;
        BigDecimal t = d.setScale(0, RoundingMode.DOWN);
        if (t.compareTo(BigDecimal.valueOf(min)) < 0 || t.compareTo(BigDecimal.valueOf(max)) > 0) throw bad(type, d.toPlainString());
        return t.longValue();
    }

    @Override public byte getByte(int i) throws SQLException { return (byte) integral(i, "byte", Byte.MIN_VALUE, Byte.MAX_VALUE); }
    @Override public short getShort(int i) throws SQLException { return (short) integral(i, "short", Short.MIN_VALUE, Short.MAX_VALUE); }
    @Override public int getInt(int i) throws SQLException { return (int) integral(i, "int", Integer.MIN_VALUE, Integer.MAX_VALUE); }
    @Override public long getLong(int i) throws SQLException { return integral(i, "long", Long.MIN_VALUE, Long.MAX_VALUE); }

    @Override public double getDouble(int i) throws SQLException {
        String v = raw(i);
        if (v == null) return 0;
        if (oid(i) == Pg.BOOL) return v.equals("t") ? 1 : 0;
        try {
            return Double.parseDouble(v.trim());
        } catch (NumberFormatException e) {
            throw bad("double", v);
        }
    }

    @Override public float getFloat(int i) throws SQLException {
        return (float) getDouble(i);
    }

    @Override public BigDecimal getBigDecimal(int i) throws SQLException {
        return number(i, "BigDecimal");
    }

    @Override public BigDecimal getBigDecimal(int i, int scale) throws SQLException {
        BigDecimal d = getBigDecimal(i);
        return d == null ? null : d.setScale(scale, RoundingMode.HALF_UP);
    }

    private LocalDateTime localDateTime(int i) throws SQLException {
        String v = raw(i);
        if (v == null) return null;
        try {
            if (oid(i) == Pg.DATE) return LocalDate.parse(v).atStartOfDay();
            if (oid(i) == Pg.TIMESTAMPTZ) return OffsetDateTime.parse(v, TSTZ).atZoneSameInstant(ZoneOffset.UTC).toLocalDateTime();
            return LocalDateTime.parse(v.replace('T', ' '), TS);
        } catch (RuntimeException e) {
            throw bad("timestamp", v);
        }
    }

    @Override public Timestamp getTimestamp(int i) throws SQLException {
        String v = raw(i);
        if (v == null) return null;
        if (oid(i) == Pg.TIMESTAMPTZ) {
            try {
                return Timestamp.from(OffsetDateTime.parse(v, TSTZ).toInstant());
            } catch (RuntimeException e) {
                throw bad("timestamp", v);
            }
        }
        return Timestamp.valueOf(localDateTime(i));
    }

    @Override public Timestamp getTimestamp(int i, Calendar cal) throws SQLException {
        return getTimestamp(i);
    }

    @Override public Date getDate(int i) throws SQLException {
        LocalDateTime t = localDateTime(i);
        return t == null ? null : Date.valueOf(t.toLocalDate());
    }

    @Override public Date getDate(int i, Calendar cal) throws SQLException {
        return getDate(i);
    }

    @Override public Time getTime(int i) throws SQLException {
        String v = raw(i);
        if (v == null) return null;
        try {
            if (oid(i) == Pg.TIME) return Time.valueOf(LocalTime.parse(v));
            return Time.valueOf(localDateTime(i).toLocalTime());
        } catch (RuntimeException e) {
            throw bad("time", v);
        }
    }

    @Override public Time getTime(int i, Calendar cal) throws SQLException {
        return getTime(i);
    }

    @Override public Object getObject(int i) throws SQLException {
        String v = raw(i);
        if (v == null) return null;
        return switch (oid(i)) {
            case Pg.BOOL -> getBoolean(i);
            case Pg.INT2, Pg.INT4 -> getInt(i);
            case Pg.INT8, Pg.OID -> getLong(i);
            case Pg.FLOAT4 -> getFloat(i);
            case Pg.FLOAT8 -> getDouble(i);
            case Pg.NUMERIC -> getBigDecimal(i);
            case Pg.DATE -> getDate(i);
            case Pg.TIME -> getTime(i);
            case Pg.TIMESTAMP, Pg.TIMESTAMPTZ -> getTimestamp(i);
            case Pg.UUID -> UUID.fromString(v);
            default -> v; // text / varchar / json / jsonb / 配列 / interval などは文字列
        };
    }

    @Override public <T> T getObject(int i, Class<T> type) throws SQLException {
        if (type == null) throw new SQLException("型を指定してください");
        Object v;
        String r = raw(i);
        if (r == null) return null;
        if (type == String.class) v = r;
        else if (type == Integer.class) v = getInt(i);
        else if (type == Long.class) v = getLong(i);
        else if (type == Short.class) v = getShort(i);
        else if (type == Double.class) v = getDouble(i);
        else if (type == Float.class) v = getFloat(i);
        else if (type == BigDecimal.class) v = getBigDecimal(i);
        else if (type == Boolean.class) v = getBoolean(i);
        else if (type == LocalDate.class) v = localDateTime(i).toLocalDate();
        else if (type == LocalDateTime.class) {
            if (oid(i) == Pg.TIMESTAMPTZ) {
                throw new SQLException("timestamptz（タイムゾーン付き）の列は LocalDateTime ではなく OffsetDateTime で受け取ります", "22003");
            }
            v = localDateTime(i);
        } else if (type == LocalTime.class) v = getTime(i).toLocalTime();
        else if (type == OffsetDateTime.class) {
            v = oid(i) == Pg.TIMESTAMPTZ ? OffsetDateTime.parse(r, TSTZ).withOffsetSameInstant(ZoneOffset.UTC)
                    : localDateTime(i).atOffset(ZoneOffset.UTC);
        } else if (type == Instant.class) v = getTimestamp(i).toInstant();
        else if (type == UUID.class) v = UUID.fromString(r);
        else if (type == Date.class) v = getDate(i);
        else if (type == Timestamp.class) v = getTimestamp(i);
        else if (type == Time.class) v = getTime(i);
        else if (type == Object.class) v = getObject(i);
        else throw unsupported("getObject(" + type.getSimpleName() + ")");
        return type.cast(v);
    }

    // 列名で取り出す版
    @Override public String getString(String c) throws SQLException { return getString(findColumn(c)); }
    @Override public boolean getBoolean(String c) throws SQLException { return getBoolean(findColumn(c)); }
    @Override public byte getByte(String c) throws SQLException { return getByte(findColumn(c)); }
    @Override public short getShort(String c) throws SQLException { return getShort(findColumn(c)); }
    @Override public int getInt(String c) throws SQLException { return getInt(findColumn(c)); }
    @Override public long getLong(String c) throws SQLException { return getLong(findColumn(c)); }
    @Override public float getFloat(String c) throws SQLException { return getFloat(findColumn(c)); }
    @Override public double getDouble(String c) throws SQLException { return getDouble(findColumn(c)); }
    @Override public BigDecimal getBigDecimal(String c) throws SQLException { return getBigDecimal(findColumn(c)); }
    @Override public BigDecimal getBigDecimal(String c, int scale) throws SQLException { return getBigDecimal(findColumn(c), scale); }
    @Override public Date getDate(String c) throws SQLException { return getDate(findColumn(c)); }
    @Override public Date getDate(String c, Calendar cal) throws SQLException { return getDate(findColumn(c)); }
    @Override public Time getTime(String c) throws SQLException { return getTime(findColumn(c)); }
    @Override public Time getTime(String c, Calendar cal) throws SQLException { return getTime(findColumn(c)); }
    @Override public Timestamp getTimestamp(String c) throws SQLException { return getTimestamp(findColumn(c)); }
    @Override public Timestamp getTimestamp(String c, Calendar cal) throws SQLException { return getTimestamp(findColumn(c)); }
    @Override public Object getObject(String c) throws SQLException { return getObject(findColumn(c)); }
    @Override public <T> T getObject(String c, Class<T> type) throws SQLException { return getObject(findColumn(c), type); }

    @Override public boolean isWrapperFor(Class<?> c) {
        return c.isInstance(this);
    }

    @Override public <T> T unwrap(Class<T> c) throws SQLException {
        if (c.isInstance(this)) return c.cast(this);
        throw new SQLException("Cannot unwrap to " + c.getName());
    }
}
