// 噴水: ゆらゆら大きさを変えるだけ。音は AudioSource（Loop・再生時に鳴らす・Spatial）が鳴らしている
public class Fountain : Behaviour
{
    public override void Update()
    {
        float k = 1 + 0.06f * MathF.Sin(Time.Elapsed * 5);
        Transform.Scale = new Vector2(k, k);
    }
}
