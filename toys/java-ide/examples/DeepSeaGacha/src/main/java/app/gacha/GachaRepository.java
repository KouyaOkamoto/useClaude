package app.gacha;

import java.util.List;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class GachaRepository {

	private final JdbcClient db;

	public GachaRepository(JdbcClient db) {
		this.db = db;
	}

	public List<Creature> creatures() {
		return db.sql("""
				SELECT c.id, c.name, c.rarity, c.depth, c.note, COUNT(d.id) AS count
				FROM creature c LEFT JOIN draw d ON d.creature_id = c.id
				GROUP BY c.id ORDER BY c.depth""").query(Creature.class).list();
	}

	public Wallet wallet() {
		return db.sql("SELECT coins, since_ssr FROM wallet WHERE id = 1").query(Wallet.class).single();
	}

	/** トランザクションが終わるまで、ほかの要求を財布の前で待たせる */
	public Wallet lockWallet() {
		return db.sql("SELECT coins, since_ssr FROM wallet WHERE id = 1 FOR UPDATE").query(Wallet.class).single();
	}

	public void save(Wallet wallet) {
		db.sql("UPDATE wallet SET coins = :coins, since_ssr = :since WHERE id = 1")
				.param("coins", wallet.coins()).param("since", wallet.sinceSsr()).update();
	}

	public void addDraw(int creatureId) {
		db.sql("INSERT INTO draw (creature_id) VALUES (:id)").param("id", creatureId).update();
	}

}
