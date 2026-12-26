package app.gacha;

/** 引いた 1 つ。初めてなら fresh、2 つ目からは refund 枚が戻る */
public record Prize(int creatureId, boolean fresh, int refund) {
}
