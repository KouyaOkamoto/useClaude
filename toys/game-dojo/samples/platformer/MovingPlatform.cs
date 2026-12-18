// 動く足場: 最初の位置を中心に、左右に行ったり来たりする
public class MovingPlatform : Behaviour
{
    public float distance = 48; // 動くはば（片側）
    public float speed = 1.5f;  // 速さ

    Vector2 origin;

    public override void Start()
    {
        origin = Transform.Position;
    }

    public override void Update()
    {
        float x = MathF.Sin(Time.Elapsed * speed) * distance;
        Transform.Position = origin + new Vector2(x, 0);
    }
}
