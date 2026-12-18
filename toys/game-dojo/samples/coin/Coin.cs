// コイン: 横の大きさを変えて、くるくる回っているように見せる
public class Coin : Behaviour
{
    public float spin = 3; // 回る速さ

    float phase;

    public override void Start()
    {
        phase = Transform.Position.X * 0.05f; // コインごとに少しずらす
    }

    public override void Update()
    {
        float w = MathF.Abs(MathF.Cos(Time.Elapsed * spin + phase));
        Transform.Scale = new Vector2(0.15f + w * 0.85f, 1);
    }
}
