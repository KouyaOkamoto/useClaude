// 敵: 下へ進みながら（Rigidbody）、左右にゆれる
public class Enemy : Behaviour
{
    public float wobble = 40; // ゆれるはば

    float x0;
    float t;

    public override void Start()
    {
        x0 = Transform.Position.X;
        t = Rand.Range(0, 6.28f);
    }

    public override void Update()
    {
        t += Time.DeltaTime * 2;
        Transform.Position = new Vector2(x0 + MathF.Sin(t) * wobble, Transform.Position.Y);
        if (Transform.Position.Y > Screen.Height + 30) Destroy(GameObject);
    }
}
