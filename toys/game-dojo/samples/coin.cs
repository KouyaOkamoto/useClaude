// はじめの一歩: 四角を矢印キーで動かして、コインを集める
class MyGame : Game
{
    // プレイヤー（四角）の中心
    float px = Width / 2, py = Height / 2;
    const float Size = 24;

    // コインの中心とスコア
    float cx, cy;
    int score = 0;

    void PlaceCoin()
    {
        cx = RandomFloat(20, Width - 20);
        cy = RandomFloat(50, Height - 20);
    }

    public override void Setup()
    {
        PlaceCoin();
    }

    public override void Update(float dt)
    {
        const float speed = 180; // 1 秒に進むピクセル数。dt をかけると、速いパソコンでも遅いパソコンでも同じ速さになる
        if (KeyDown(Key.Left)) px -= speed * dt;
        if (KeyDown(Key.Right)) px += speed * dt;
        if (KeyDown(Key.Up)) py -= speed * dt;
        if (KeyDown(Key.Down)) py += speed * dt;

        // 画面の外に出ないようにする
        px = Math.Clamp(px, Size / 2, Width - Size / 2);
        py = Math.Clamp(py, Size / 2, Height - Size / 2);

        // コインにふれたか（中心どうしの距離で調べる）
        float dx = px - cx, dy = py - cy;
        if (dx * dx + dy * dy < 22 * 22)
        {
            score++;
            PlaySound(Sound.Coin);
            PlaceCoin();
        }
    }

    public override void Draw()
    {
        Clear(Color.Navy);
        Circle(cx, cy, 10, Color.Yellow);
        CircleOutline(cx, cy, 10, Color.Orange, 2);
        Rect(px - Size / 2, py - Size / 2, Size, Size, Color.SkyBlue);
        Text($"スコア: {score}", 10, 10, Color.White, 20);
        Text("矢印キーで動かす", 10, Height - 26, Color.Gray);
    }
}
