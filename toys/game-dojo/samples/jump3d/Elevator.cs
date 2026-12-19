// エレベーター: low と high の高さを行ったり来たりする。Rigidbody はないが、上に乗ったものは押し上げられる
public class Elevator : Behaviour
{
    public float low = 1;
    public float high = 4;
    public float speed = 1; // 大きいほど速く往復する

    public override void Update()
    {
        float t = 0.5f - 0.5f * MathF.Cos(Time.Elapsed * speed); // 0 → 1 → 0 となめらかに
        var p = Transform.Position;
        Transform.Position = new Vector3(p.X, low + (high - low) * t, p.Z);
    }
}
