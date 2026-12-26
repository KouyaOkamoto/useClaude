package app.gacha;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Arrays;
import java.util.List;
import java.util.Random;
import java.util.random.RandomGenerator;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class GachaMachineTest {

	/** いつも一番小さい目が出る。つまり、いちばん出やすいものばかり出る */
	private static final RandomGenerator UNLUCKY = new Random() {
		@Override
		public int nextInt(int bound) {
			return 0;
		}
	};

	@Test
	@DisplayName("出やすさの合計は 1000")
	void total() {
		assertEquals(1000, Arrays.stream(Rarity.values()).mapToInt(r -> r.permille).sum());
	}

	@Test
	@DisplayName("運が悪くても、10 連の最後は R")
	void bundle() {
		List<Rarity> got = new GachaMachine(UNLUCKY).draw(10, 0);
		assertEquals(9, got.stream().filter(r -> r == Rarity.N).count());
		assertEquals(Rarity.R, got.get(9));
	}

	@Test
	@DisplayName("1 回ずつなら、R の保証はない")
	void single() {
		assertEquals(List.of(Rarity.N), new GachaMachine(UNLUCKY).draw(1, 0));
	}

	@Test
	@DisplayName("49 回外したら 50 回目は SSR。48 回ではまだ")
	void ceiling() {
		GachaMachine machine = new GachaMachine(UNLUCKY);
		assertEquals(List.of(Rarity.SSR), machine.draw(1, 49));
		assertEquals(List.of(Rarity.N), machine.draw(1, 48));
	}

	@Test
	@DisplayName("10 連の途中で天井に届くと SSR が 1 つだけ出て、数え直しになる")
	void ceilingInBundle() {
		List<Rarity> got = new GachaMachine(UNLUCKY).draw(10, 45);
		assertEquals(Rarity.SSR, got.get(4));
		assertEquals(1, got.stream().filter(r -> r == Rarity.SSR).count());
	}

	@Test
	@DisplayName("たくさん引くと、決めた割合に近づく")
	void rate() {
		GachaMachine machine = new GachaMachine(new Random(1));
		int[] count = new int[Rarity.values().length];
		int times = 20000;
		// 天井が混ざらないように、毎回 0 回目として引く
		for (int i = 0; i < times; i++) count[machine.draw(1, 0).get(0).ordinal()]++;
		for (Rarity r : Rarity.values()) {
			double actual = 1000.0 * count[r.ordinal()] / times;
			assertTrue(Math.abs(actual - r.permille) < 15, r + " は " + actual);
		}
	}

}
