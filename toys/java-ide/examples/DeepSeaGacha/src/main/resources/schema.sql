CREATE TABLE IF NOT EXISTS creature (
	id INT PRIMARY KEY,
	name VARCHAR(40) NOT NULL,
	rarity VARCHAR(3) NOT NULL,
	depth INT NOT NULL,
	note VARCHAR(100) NOT NULL
);

-- 財布は 1 行だけ。ガチャを引くときは、この行をロックする
CREATE TABLE IF NOT EXISTS wallet (
	id INT PRIMARY KEY,
	coins INT NOT NULL,
	since_ssr INT NOT NULL,
	CHECK (coins >= 0)
);

-- 引いた記録。図鑑の数も出現率も、ここから数える
CREATE TABLE IF NOT EXISTS draw (
	id INT PRIMARY KEY AUTO_INCREMENT,
	creature_id INT NOT NULL,
	drawn_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
	FOREIGN KEY (creature_id) REFERENCES creature (id)
);
