// ボール: パドルの上で待って、スペース（クリック）で発射。跳ね返りは Rigidbody の Bounciness = 1
public class Ball : Behaviour
{
    public float speed = 260;
    public float speedUp = 4; // ブロックに当たるたびに速くなる

    Rigidbody? rb;
    GameManager? gm;
    GameObject? paddle;
    bool launched;
    float current;

    public override void Start()
    {
        rb = GetComponent<Rigidbody>();
        gm = Find("GameManager")?.GetComponent<GameManager>();
        paddle = Find("Paddle");
        Ready();
    }

    void Ready()
    {
        launched = false;
        current = speed;
        rb!.Velocity = Vector2.Zero;
        gm?.Say("スペースかクリックで発射");
    }

    public override void Update()
    {
        if (!launched)
        {
            // パドルの上に乗せておく
            if (paddle != null) Transform.Position = paddle.Transform.Position + new Vector2(0, -16);
            if (Input.GetKeyDown(Key.Space) || Input.GetMouseButtonDown())
            {
                launched = true;
                rb!.Velocity = Vector2.FromAngle(Rand.Range(-120, -60)) * current;
                gm?.Say("");
            }
            return;
        }

        // 横に寝すぎないようにして、速さをそろえる
        var v = rb!.Velocity.Normalized;
        if (MathF.Abs(v.Y) < 0.25f) v = new Vector2(v.X, v.Y < 0 ? -0.25f : 0.25f).Normalized;
        rb.Velocity = v * current;

        if (Transform.Position.Y > Screen.Height + 20)
        {
            Audio.Play(Sound.Hit);
            if (gm == null || gm.LoseLife()) Ready();
            else GameObject.SetActive(false);
        }
    }

    public override void OnCollision(Collision collision)
    {
        var other = collision.Other;
        if (other.Tag == "Paddle")
        {
            // パドルのどこに当たったかで、はね返る向きを変える（端ほど斜め）
            float half = other.GetComponent<Shape>()!.Size.X * other.Transform.Scale.X / 2;
            float offset = Math.Clamp((Transform.Position.X - other.Transform.Position.X) / half, -1, 1);
            rb!.Velocity = Vector2.FromAngle(-90 + offset * 60) * current;
            Audio.Play(Sound.Select);
        }
        else if (other.Tag == "Brick")
        {
            current += speedUp;
        }
    }
}
