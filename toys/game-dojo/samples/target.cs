// 的あて: 30 秒のあいだに、出てくる的をクリック（タップ）する。小さい的ほど高得点
class MyGame : Game
{
    // record class: 値をまとめるだけのクラスを短く書ける
    record class Target(float X, float Y, float R) { public float Life = Lifetime; }
    record class Popup(float X, int Points) { public float Y, Life = 0.6f; } // 「+20」の表示

    const float Limit = 30;    // 制限時間（秒）
    const float Lifetime = 2;  // 的が消えるまでの秒数
    List<Target> targets = new();
    List<Popup> popups = new();
    float spawnTimer = 0, timeLeft = Limit;
    int score = 0, misses = 0;
    bool finished = false;

    void ResetGame()
    {
        targets.Clear();
        popups.Clear();
        spawnTimer = 0;
        timeLeft = Limit;
        score = misses = 0;
        finished = false;
    }

    public override void Update(float dt)
    {
        foreach (var p in popups) { p.Y -= 30 * dt; p.Life -= dt; }
        popups.RemoveAll(p => p.Life <= 0);

        if (finished)
        {
            if (KeyPressed(Key.Enter) || MousePressed) ResetGame();
            return;
        }

        timeLeft -= dt;
        if (timeLeft <= 0)
        {
            timeLeft = 0;
            finished = true;
            PlaySound(Sound.Select);
            return;
        }

        spawnTimer -= dt;
        if (spawnTimer <= 0)
        {
            spawnTimer = 0.6f;
            float r = RandomFloat(12, 32);
            targets.Add(new Target(RandomFloat(r, Width - r), RandomFloat(40 + r, Height - r), r));
        }
        foreach (var t in targets) t.Life -= dt;
        misses += targets.RemoveAll(t => t.Life <= 0); // RemoveAll は消した数を返す

        if (MousePressed)
        {
            // 上にかかれている（あとから出た）的から順に調べる
            for (int i = targets.Count - 1; i >= 0; i--)
            {
                var t = targets[i];
                float dx = MouseX - t.X, dy = MouseY - t.Y;
                if (dx * dx + dy * dy <= t.R * t.R)
                {
                    int points = (int)(40 - t.R);
                    score += points;
                    popups.Add(new Popup(t.X, points) { Y = t.Y });
                    PlaySound(Sound.Coin);
                    targets.RemoveAt(i);
                    return;
                }
            }
            Beep(150, 0.08f); // はずれ
        }
    }

    public override void Draw()
    {
        Clear(new Color(240, 244, 248));
        foreach (var t in targets)
        {
            Circle(t.X, t.Y, t.R, Color.Red);
            Circle(t.X, t.Y, t.R * 0.66f, Color.White);
            Circle(t.X, t.Y, t.R * 0.33f, Color.Red);
            // 外側の輪が、消えるまでの時間を表す
            CircleOutline(t.X, t.Y, t.R + 4 + 10 * (t.Life / Lifetime), Color.Gray, 1);
        }
        foreach (var p in popups) Text($"+{p.Points}", p.X - 12, p.Y - 10, Color.Green, 18);

        // 残り時間のバー
        Rect(0, 0, Width, 30, Color.Navy);
        Rect(0, 26, Width * (timeLeft / Limit), 4, timeLeft < 5 ? Color.Red : Color.Yellow);
        Text($"スコア {score}", 10, 5, Color.White, 18);
        Text($"にがした {misses}", Width - 120, 5, Color.White, 18);
        if (finished)
        {
            Rect(90, 130, 300, 100, Color.Navy);
            Text($"おしまい！ スコア {score}", 120, 150, Color.Yellow, 22);
            Text("クリックでもう一度", 165, 195, Color.White);
        }
    }
}
