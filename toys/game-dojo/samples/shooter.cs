// シューティング: ←→ で移動、Z（またはスペース）で弾を撃つ。敵にぶつかったらゲームオーバー
// マウス・タッチなら、押している間その位置へ動いて自動で撃つ
class MyGame : Game
{
    // class は参照型なので、foreach の中で中身を書きかえられる（C++ の auto& のかわり）
    class Bullet { public float X, Y; }
    class Enemy { public float X, Y, VX, VY; public bool Dead; }
    class Spark { public float X, Y, VX, VY, Life; } // 爆発の火花
    class Star { public float X, Y, Speed; }         // 背景の星

    float playerX = Width / 2;
    const float PlayerY = Height - 40;
    List<Bullet> bullets = new();
    List<Enemy> enemies = new();
    List<Spark> sparks = new();
    List<Star> stars = new();
    float shotCool = 0;   // 次に撃てるまでの秒数
    float spawnTimer = 0; // 次の敵が出るまでの秒数
    float playTime = 0;
    int score = 0;
    bool gameOver = false;

    void ResetGame()
    {
        bullets.Clear();
        enemies.Clear();
        sparks.Clear();
        playerX = Width / 2;
        playTime = 0;
        score = 0;
        gameOver = false;
    }

    public override void Setup()
    {
        for (int i = 0; i < 60; i++)
            stars.Add(new Star { X = RandomFloat(0, Width), Y = RandomFloat(0, Height), Speed = RandomFloat(20, 80) });
        ResetGame();
    }

    void Explode(float x, float y)
    {
        for (int i = 0; i < 16; i++)
        {
            float a = RandomFloat(0, MathF.Tau), s = RandomFloat(40, 160);
            sparks.Add(new Spark { X = x, Y = y, VX = MathF.Cos(a) * s, VY = MathF.Sin(a) * s, Life = RandomFloat(0.3f, 0.7f) });
        }
    }

    public override void Update(float dt)
    {
        foreach (var s in stars)
        {
            s.Y += s.Speed * dt;
            if (s.Y > Height) { s.Y = 0; s.X = RandomFloat(0, Width); }
        }
        foreach (var p in sparks) { p.X += p.VX * dt; p.Y += p.VY * dt; p.Life -= dt; }
        sparks.RemoveAll(p => p.Life <= 0); // 条件に合うものをまとめて消す

        if (gameOver)
        {
            if (KeyPressed(Key.Enter) || KeyPressed(Key.Space) || MousePressed) ResetGame();
            return;
        }
        playTime += dt;

        // 自機
        bool shooting = KeyDown(Key.Z) || KeyDown(Key.Space);
        if (KeyDown(Key.Left)) playerX -= 260 * dt;
        if (KeyDown(Key.Right)) playerX += 260 * dt;
        if (MouseDown)
        {
            playerX += Math.Clamp(MouseX - playerX, -300 * dt, 300 * dt);
            shooting = true;
        }
        playerX = Math.Clamp(playerX, 12f, Width - 12f);

        shotCool -= dt;
        if (shooting && shotCool <= 0)
        {
            bullets.Add(new Bullet { X = playerX, Y = PlayerY - 12 });
            shotCool = 0.15f;
            PlaySound(Sound.Shoot);
        }
        foreach (var b in bullets) b.Y -= 420 * dt;

        // 敵が出てくる間隔は、時間がたつほど短くなる
        spawnTimer -= dt;
        if (spawnTimer <= 0)
        {
            spawnTimer = Math.Max(0.25f, 1.0f - playTime * 0.02f);
            enemies.Add(new Enemy { X = RandomFloat(20, Width - 20), Y = -20, VX = RandomFloat(-60, 60), VY = RandomFloat(60, 110) + playTime * 2 });
        }
        foreach (var e in enemies)
        {
            e.X += e.VX * dt;
            e.Y += e.VY * dt;
            if (e.X < 14 || e.X > Width - 14) e.VX = -e.VX;
        }

        // 弾と敵の当たり判定（円どうし）
        foreach (var b in bullets)
        {
            foreach (var e in enemies)
            {
                if (e.Dead) continue;
                float dx = b.X - e.X, dy = b.Y - e.Y;
                if (dx * dx + dy * dy < 14 * 14)
                {
                    e.Dead = true;
                    b.Y = -100; // 弾も消す（画面の外に出して、下でまとめて消える）
                    score += 100;
                    Explode(e.X, e.Y);
                    PlaySound(Sound.Explode);
                    break;
                }
            }
        }
        // 自機と敵
        foreach (var e in enemies)
        {
            float dx = playerX - e.X, dy = PlayerY - e.Y;
            if (!e.Dead && dx * dx + dy * dy < 18 * 18)
            {
                gameOver = true;
                Explode(playerX, PlayerY);
                PlaySound(Sound.Hit);
            }
        }

        bullets.RemoveAll(b => b.Y < -10);
        enemies.RemoveAll(e => e.Dead || e.Y > Height + 20);
    }

    public override void Draw()
    {
        Clear(new Color(8, 8, 24));
        foreach (var s in stars) Rect(s.X, s.Y, 2, 2, s.Speed > 50 ? Color.White : Color.Gray);
        foreach (var b in bullets) Rect(b.X - 2, b.Y - 6, 4, 12, Color.Yellow);
        foreach (var e in enemies)
        {
            Circle(e.X, e.Y, 12, Color.Purple);
            Circle(e.X - 4, e.Y - 2, 3, Color.White);
            Circle(e.X + 4, e.Y - 2, 3, Color.White);
        }
        foreach (var p in sparks) Circle(p.X, p.Y, 2 + p.Life * 3, p.Life > 0.3f ? Color.Yellow : Color.Orange);
        if (!gameOver)
        {
            // 自機（四角と線で作る）
            Rect(playerX - 4, PlayerY - 12, 8, 20, Color.SkyBlue);
            Rect(playerX - 12, PlayerY, 24, 8, Color.Blue);
            Line(playerX - 12, PlayerY + 8, playerX - 16, PlayerY + 14, Color.SkyBlue, 2);
            Line(playerX + 12, PlayerY + 8, playerX + 16, PlayerY + 14, Color.SkyBlue, 2);
        }
        Text($"スコア {score}", 10, 10, Color.White, 18);
        if (gameOver) Text("ゲームオーバー  Enter でもう一度", 100, 170, Color.Red, 22);
    }
}
