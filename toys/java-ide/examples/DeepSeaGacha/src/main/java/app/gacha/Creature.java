package app.gacha;

/** 図鑑の 1 種。count は、これまでに引いた数 */
public record Creature(int id, String name, Rarity rarity, int depth, String note, int count) {
}
