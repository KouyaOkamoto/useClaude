package dojo.pg;

import java.sql.SQLException;
import java.sql.Savepoint;

/** Connection.setSavepoint の戻り値 */
final class PgSavepoint implements Savepoint {
    final String sqlName;
    private final int id;
    private final String name;

    PgSavepoint(int id, String name) {
        this.id = id;
        this.name = name;
        this.sqlName = name != null ? "\"" + name.replace("\"", "\"\"") + "\"" : "dojo_sp_" + id;
    }

    @Override public int getSavepointId() throws SQLException {
        if (name != null) throw new SQLException("名前付きのセーブポイントには ID がありません");
        return id;
    }

    @Override public String getSavepointName() throws SQLException {
        if (name == null) throw new SQLException("名前のないセーブポイントです");
        return name;
    }
}
