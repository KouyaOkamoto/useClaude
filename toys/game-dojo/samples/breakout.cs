// ブロック崩し: ←→ キー（またはマウス・タッチ）でバーを動かし、ボールでブロックを全部こわす
class MyGame : Game
{
    // ---- ブロック ----
    const int Cols = 10, Rows = 5;
    const float BW = 42, BH = 16, Gap = 4, Top = 50;
    bool[,] alive = new bool[Rows, Cols];
    static readonly Color[] RowColors = { Color.Red, Color.Orange, Color.Yellow, Color.Green, Color.SkyBlue };

    float BlockX(int c) => (Width - (Cols * BW + (Cols - 1) * Gap)) / 2 + c * (BW + Gap);
    float BlockY(int r) => Top + r * (BH + Gap);

    // ---- バーとボール ----
    float barX = Width / 2; // バーの中心
    const float BarW = 70, BarH = 10, BarY = Height - 30;
    float bx, by, vx, vy;   // ボールの中心と速さ（1 秒に進むピクセル数）
    const float R = 6;
    bool launched = false;

    int lives = 3, score = 0, left = 0;
    enum State { Play, Clear, Over }
    State state = State.Play;

    void ResetBall()
    {
        launched = false;
        vx = vy = 0;
    }

    void ResetGame()
    {
        for (int r = 0; r < Rows; r++)
            for (int c = 0; c < Cols; c++)
                alive[r, c] = true;
        left = Rows * Cols;
        lives = 3;
        score = 0;
        state = State.Play;
        ResetBall();
    }

    public override void Setup() => ResetGame();

    // 円（ボール）と四角がかさなっているか: 四角の中でいちばん円の中心に近い点までの距離で調べる
    bool HitRect(float x, float y, float w, float h)
    {
        float nx = Math.Clamp(bx, x, x + w), ny = Math.Clamp(by, y, y + h);
        float dx = bx - nx, dy = by - ny;
        return dx * dx + dy * dy < R * R;
    }

    public override void Update(float dt)
    {
        if (state != State.Play)
        {
            if (KeyPressed(Key.Enter) || KeyPressed(Key.Space) || MousePressed) ResetGame();
            return;
        }

        if (KeyDown(Key.Left)) barX -= 320 * dt;
        if (KeyDown(Key.Right)) barX += 320 * dt;
        if (MouseDown) barX = MouseX;
        barX = Math.Clamp(barX, BarW / 2, Width - BarW / 2);

        if (!launched) // バーの上に乗せておく
        {
            bx = barX;
            by = BarY - R;
            if (KeyPressed(Key.Space) || KeyPressed(Key.Up) || MousePressed)
            {
                launched = true;
                vx = RandomFloat(-150, 150);
                vy = -260;
                PlaySound(Sound.Select);
            }
            return;
        }

        float oldX = bx;
        bx += vx * dt;
        by += vy * dt;

        // 壁で跳ね返る
        if (bx < R) { bx = R; vx = -vx; }
        if (bx > Width - R) { bx = Width - R; vx = -vx; }
        if (by < R) { by = R; vy = -vy; }

        // バーで跳ね返る。当たった場所が端に近いほど、横向きに飛ぶ
        if (vy > 0 && HitRect(barX - BarW / 2, BarY, BarW, BarH))
        {
            float t = Math.Clamp((bx - barX) / (BarW / 2), -1f, 1f);
            float speed = Math.Min(MathF.Sqrt(vx * vx + vy * vy) * 1.03f, 480f); // 少しずつ速くなる
            vx = speed * 0.8f * t;
            vy = -MathF.Sqrt(speed * speed - vx * vx);
            by = BarY - R;
            Beep(440, 0.05f);
        }

        // ブロック（1 フレームに 1 つまで）
        for (int r = 0; r < Rows; r++)
        {
            for (int c = 0; c < Cols; c++)
            {
                if (!alive[r, c]) continue;
                float x = BlockX(c), y = BlockY(r);
                if (!HitRect(x, y, BW, BH)) continue;
                alive[r, c] = false;
                left--;
                score += 10 * (Rows - r);
                PlaySound(Sound.Hit);
                // 前のフレームでブロックの横にいたなら左右に、そうでなければ上下に跳ね返る
                if (oldX < x || oldX > x + BW) vx = -vx;
                else vy = -vy;
                if (left == 0) { state = State.Clear; PlaySound(Sound.Coin); }
                return;
            }
        }

        // 下に落ちた
        if (by > Height + R)
        {
            lives--;
            PlaySound(Sound.Explode);
            if (lives == 0) state = State.Over;
            else ResetBall();
        }
    }

    public override void Draw()
    {
        Clear(new Color(15, 23, 42));
        for (int r = 0; r < Rows; r++)
            for (int c = 0; c < Cols; c++)
                if (alive[r, c]) Rect(BlockX(c), BlockY(r), BW, BH, RowColors[r]);

        Rect(barX - BarW / 2, BarY, BarW, BarH, Color.White);
        Circle(bx, by, R, Color.Yellow);

        Text($"スコア {score}", 10, 10, Color.White, 18);
        Text($"のこり {lives}", Width - 90, 10, Color.White, 18);
        if (!launched && state == State.Play) Text("スペース（またはタップ）で発射", 130, 220, Color.Gray);
        if (state == State.Clear) Text("クリア！ Enter でもう一度", 120, 200, Color.Yellow, 22);
        if (state == State.Over) Text("ゲームオーバー  Enter でもう一度", 100, 200, Color.Red, 22);
    }
}
