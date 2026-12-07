package dojo.pg;

import java.sql.SQLException;
import java.sql.Types;

/** 結果セットの列の情報（列の数・名前・型） */
final class PgResultSetMetaData extends BaseResultSetMetaData {
    private final Pg.Result r;

    PgResultSetMetaData(Pg.Result r) {
        this.r = r;
    }

    private int check(int i) throws SQLException {
        if (i < 1 || i > r.names.length) {
            throw new SQLException("The column index is out of range: " + i + ", number of columns: " + r.names.length + ".", "22023");
        }
        return i - 1;
    }

    @Override public int getColumnCount() { return r.names.length; }
    @Override public String getColumnName(int i) throws SQLException { return r.names[check(i)]; }
    @Override public String getColumnLabel(int i) throws SQLException { return r.names[check(i)]; }
    @Override public int getColumnType(int i) throws SQLException { return Pg.sqlType(r.oids[check(i)]); }
    @Override public String getColumnTypeName(int i) throws SQLException { return Pg.typeName(r.oids[check(i)]); }
    @Override public String getColumnClassName(int i) throws SQLException { return Pg.className(r.oids[check(i)]); }
    @Override public int isNullable(int i) throws SQLException { check(i); return columnNullableUnknown; }
    @Override public boolean isAutoIncrement(int i) throws SQLException { check(i); return false; }
    @Override public boolean isCaseSensitive(int i) throws SQLException {
        int t = getColumnType(i);
        return t == Types.VARCHAR || t == Types.CHAR || t == Types.OTHER;
    }
    @Override public boolean isSearchable(int i) throws SQLException { check(i); return true; }
    @Override public boolean isCurrency(int i) throws SQLException { check(i); return false; }
    @Override public boolean isSigned(int i) throws SQLException {
        int t = getColumnType(i);
        return t == Types.SMALLINT || t == Types.INTEGER || t == Types.BIGINT || t == Types.REAL || t == Types.DOUBLE || t == Types.NUMERIC;
    }
    @Override public int getColumnDisplaySize(int i) throws SQLException { check(i); return 0; }
    @Override public int getPrecision(int i) throws SQLException { check(i); return 0; }
    @Override public int getScale(int i) throws SQLException { check(i); return 0; }
    @Override public String getSchemaName(int i) throws SQLException { check(i); return ""; }
    @Override public String getTableName(int i) throws SQLException { check(i); return ""; }
    @Override public String getCatalogName(int i) throws SQLException { check(i); return ""; }
    @Override public boolean isReadOnly(int i) throws SQLException { check(i); return false; }
    @Override public boolean isWritable(int i) throws SQLException { check(i); return true; }
    @Override public boolean isDefinitelyWritable(int i) throws SQLException { check(i); return false; }

    @Override public boolean isWrapperFor(Class<?> c) { return c.isInstance(this); }

    @Override public <T> T unwrap(Class<T> c) throws SQLException {
        if (c.isInstance(this)) return c.cast(this);
        throw new SQLException("Cannot unwrap to " + c.getName());
    }
}
