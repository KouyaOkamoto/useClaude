package app.gacha;

import java.util.List;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
public class GachaController {

	private final GachaService gacha;

	public GachaController(GachaService gacha) {
		this.gacha = gacha;
	}

	@GetMapping("/sea")
	public Sea sea() {
		return gacha.sea();
	}

	@PostMapping("/draws")
	public DrawResult draw(@RequestBody DrawForm form) {
		List<Prize> prizes = gacha.draw(form.count());
		return new DrawResult(prizes, gacha.sea());
	}

	@PostMapping("/allowance")
	public Sea allowance() {
		gacha.allowance();
		return gacha.sea();
	}

}
