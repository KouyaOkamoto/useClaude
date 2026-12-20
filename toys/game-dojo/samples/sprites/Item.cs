// アイテム: kind が 0 ならリンゴ（10 点）、1 なら星（50 点）。
// 絵は 1 枚の items.png に並べてあって、Sprite の Region（画像の中の使う範囲）で 1 つを切り出す
public class Item : Behaviour
{
    public int kind = 0;

    float baseY;

    public int Points => kind == 1 ? 50 : 10;

    public override void Start()
    {
        var sprite = GetComponent<Sprite>();
        if (sprite != null) sprite.Region = new Rect(kind * 16, 0, 16, 16); // kind を変えるだけで絵も変わる
        baseY = Transform.Position.Y;
    }

    public override void Update()
    {
        // ふわふわ上下に動かす（位置によって少しずらす）
        var p = Transform.Position;
        Transform.Position = new Vector2(p.X, baseY + MathF.Sin(Time.Elapsed * 4 + p.X * 0.05f) * 3);
    }
}
