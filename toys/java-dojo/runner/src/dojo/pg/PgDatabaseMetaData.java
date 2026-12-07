package dojo.pg;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;

/** データベースの情報（製品名・版・対応している機能）。テーブルの一覧などは SQL（information_schema）で調べる */
final class PgDatabaseMetaData extends BaseDatabaseMetaData {
    private final PgConnection conn;
    private final String url;

    PgDatabaseMetaData(PgConnection conn, String url) {
        this.conn = conn;
        this.url = url;
    }

    @Override public String getDatabaseProductName() { return "PostgreSQL"; }

    @Override public String getDatabaseProductVersion() throws SQLException {
        return Pg.query("SHOW server_version", null, true, false).get(0).rows.get(0)[0];
    }

    @Override public int getDatabaseMajorVersion() throws SQLException {
        return Integer.parseInt(getDatabaseProductVersion().split("\\.")[0]);
    }

    @Override public int getDatabaseMinorVersion() throws SQLException {
        String[] v = getDatabaseProductVersion().split("\\.");
        return v.length > 1 ? Integer.parseInt(v[1].replaceAll("\\D.*", "")) : 0;
    }

    @Override public String getDriverName() { return "dojo PGlite JDBC（学習用）"; }
    @Override public String getDriverVersion() { return "1.0"; }
    @Override public int getDriverMajorVersion() { return 1; }
    @Override public int getDriverMinorVersion() { return 0; }
    @Override public int getJDBCMajorVersion() { return 4; }
    @Override public int getJDBCMinorVersion() { return 3; }
    @Override public String getURL() { return url; }
    @Override public String getUserName() { return "postgres"; }
    @Override public Connection getConnection() { return conn; }
    @Override public String getIdentifierQuoteString() { return "\""; }
    @Override public boolean supportsTransactions() { return true; }
    @Override public boolean supportsTransactionIsolationLevel(int level) {
        return level == Connection.TRANSACTION_READ_COMMITTED || level == Connection.TRANSACTION_REPEATABLE_READ
                || level == Connection.TRANSACTION_SERIALIZABLE || level == Connection.TRANSACTION_READ_UNCOMMITTED;
    }
    @Override public int getDefaultTransactionIsolation() { return Connection.TRANSACTION_READ_COMMITTED; }
    @Override public boolean supportsBatchUpdates() { return true; }
    @Override public boolean supportsGetGeneratedKeys() { return true; }
    @Override public boolean supportsSavepoints() { return true; }
    @Override public boolean supportsMultipleResultSets() { return true; }
    @Override public boolean supportsResultSetType(int type) { return type == ResultSet.TYPE_FORWARD_ONLY; }
    @Override public boolean isReadOnly() { return false; }

    @Override public boolean isWrapperFor(Class<?> c) { return c.isInstance(this); }

    @Override public <T> T unwrap(Class<T> c) throws SQLException {
        if (c.isInstance(this)) return c.cast(this);
        throw new SQLException("Cannot unwrap to " + c.getName());
    }
}
