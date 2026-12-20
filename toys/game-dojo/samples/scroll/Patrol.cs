// 敵: 左右に歩いて、前に地面がない・壁があるときは向きを変える（Physics.Raycast で調べる）
public class Patrol : Behaviour
{
    public float speed = 60;

    float dir = -1;
    Rigidbody? rb;
    Collider? col;

    public override void Start()
    {
        rb = GetComponent<Rigidbody>();
        col = GetComponent<Collider>();
    }

    public override void Update()
    {
        var p = Transform.Position;
        float half = col!.Size.X * Transform.Scale.X / 2;
        // 1 歩先の足もとから下に線を飛ばす（Ground レイヤーだけに当てる）
        var foot = new Vector2(p.X + dir * (half + 2), p.Y);
        bool ground = Physics.Raycast(foot, Vector2.Down, 40, out _, "Ground");
        // 前に壁があるか（自分の中から飛ばしても、自分には当たらない）
        bool wall = Physics.Raycast(p, new Vector2(dir, 0), half + 4, out _, "Ground");
        if (rb!.Grounded && (!ground || wall)) dir = -dir;
        rb.Velocity.X = dir * speed;
    }
}
