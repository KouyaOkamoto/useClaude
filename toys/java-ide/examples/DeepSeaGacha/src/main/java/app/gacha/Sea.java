package app.gacha;

import java.util.List;
import java.util.Map;

/** 画面に出すものすべて */
public record Sea(int coins, int untilCeiling, List<Creature> creatures, Map<Rarity, Integer> permille) {
}
