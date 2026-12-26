package app.gacha;

import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class GachaService {

	public static final int PRICE = 10;
	public static final int ALLOWANCE = 300;

	private final GachaRepository repository;
	private final GachaMachine machine = new GachaMachine(new SecureRandom());

	public GachaService(GachaRepository repository) {
		this.repository = repository;
	}

	public Sea sea() {
		Wallet wallet = repository.wallet();
		Map<Rarity, Integer> permille = new EnumMap<>(Rarity.class);
		for (Rarity r : Rarity.values()) permille.put(r, r.permille);
		return new Sea(wallet.coins(), GachaMachine.CEILING - wallet.sinceSsr(), repository.creatures(), permille);
	}

	@Transactional
	public List<Prize> draw(int count) {
		if (count != 1 && count != GachaMachine.BUNDLE) throw new IllegalArgumentException("引けるのは 1 回か " + GachaMachine.BUNDLE + " 回です");
		Wallet wallet = repository.lockWallet();
		if (wallet.coins() < PRICE * count) throw new IllegalStateException("コインが足りません");

		List<Creature> all = repository.creatures();
		Set<Integer> owned = new HashSet<>();
		for (Creature c : all) if (c.count() > 0) owned.add(c.id());

		List<Prize> prizes = new ArrayList<>();
		int coins = wallet.coins() - PRICE * count;
		int since = wallet.sinceSsr();
		for (Rarity rarity : machine.draw(count, since)) {
			Creature hit = machine.pick(all.stream().filter(c -> c.rarity() == rarity).toList());
			boolean fresh = owned.add(hit.id());
			int refund = fresh ? 0 : rarity.refund;
			repository.addDraw(hit.id());
			coins += refund;
			since = rarity == Rarity.SSR ? 0 : since + 1;
			prizes.add(new Prize(hit.id(), fresh, refund));
		}
		repository.save(new Wallet(coins, since));
		return prizes;
	}

	/** 10 連を引けなくなったら、もらえる */
	@Transactional
	public void allowance() {
		Wallet wallet = repository.lockWallet();
		if (wallet.coins() >= PRICE * GachaMachine.BUNDLE) throw new IllegalStateException("コインはまだ足りています");
		repository.save(new Wallet(wallet.coins() + ALLOWANCE, wallet.sinceSsr()));
	}

}
