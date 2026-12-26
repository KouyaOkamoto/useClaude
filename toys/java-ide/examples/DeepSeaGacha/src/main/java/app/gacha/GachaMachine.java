package app.gacha;

import java.util.ArrayList;
import java.util.List;
import java.util.random.RandomGenerator;

/** 抽選の決まり。データベースを知らないので、これだけでテストできる */
public class GachaMachine {

	/** SSR が出ないまま続いたとき、この回数目は必ず SSR になる */
	public static final int CEILING = 50;
	/** この回数をまとめて引くと、R 以上が 1 つは出る */
	public static final int BUNDLE = 10;

	private final RandomGenerator random;

	public GachaMachine(RandomGenerator random) {
		this.random = random;
	}

	/** sinceSsr は、最後の SSR のあとに引いた回数 */
	public List<Rarity> draw(int count, int sinceSsr) {
		List<Rarity> out = new ArrayList<>();
		for (int i = 0; i < count; i++) {
			Rarity rarity;
			if (sinceSsr + 1 >= CEILING) rarity = Rarity.SSR;
			else if (count == BUNDLE && i == count - 1 && out.stream().allMatch(r -> r == Rarity.N)) rarity = roll(Rarity.R);
			else rarity = roll(Rarity.N);
			sinceSsr = rarity == Rarity.SSR ? 0 : sinceSsr + 1;
			out.add(rarity);
		}
		return out;
	}

	public <T> T pick(List<T> list) {
		return list.get(random.nextInt(list.size()));
	}

	/** lowest 以上の中から、出やすさの比で 1 つ選ぶ */
	private Rarity roll(Rarity lowest) {
		int total = 0;
		for (Rarity r : Rarity.values()) if (r.compareTo(lowest) >= 0) total += r.permille;
		int n = random.nextInt(total);
		for (Rarity r : Rarity.values()) {
			if (r.compareTo(lowest) < 0) continue;
			if (n < r.permille) return r;
			n -= r.permille;
		}
		throw new IllegalStateException();
	}

}
