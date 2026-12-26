package app.gacha;

/** めずらしさ。めずらしくない順に並べる（compareTo で比べる） */
public enum Rarity {

	N(600, 1), R(280, 2), SR(95, 5), SSR(25, 20);

	/** 1000 回あたりの出る回数 */
	public final int permille;
	/** もう持っているときに戻るコイン */
	public final int refund;

	Rarity(int permille, int refund) {
		this.permille = permille;
		this.refund = refund;
	}

}
