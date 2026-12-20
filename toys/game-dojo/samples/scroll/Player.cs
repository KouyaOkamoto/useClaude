// プレイヤー: ←→ で移動、スペース（↑・Z）でジャンプ。敵は上から踏むと倒せる。
// コインは Item レイヤー（Player と「重なるだけ」の組）なので、Is Trigger にしなくても OnTrigger が呼ばれる
public class Player : Behaviour
{
    public float speed = 200;
    public float jump = 560;

    Rigidbody? rb;
    GameManager? gm;
    Vector2 start;

    public override void Start()
    {
        rb = GetComponent<Rigidbody>();
        gm = Find("GameManager")?.GetComponent<GameManager>();
        start = Transform.Position;
    }

    public override void Update()
    {
        if (gm != null && gm.IsOver)
        {
            rb!.Velocity.X = 0;
            return;
        }
        rb!.Velocity.X = Input.Horizontal * speed;
        bool jumpKey = Input.GetKeyDown(Key.Space) || Input.GetKeyDown(Key.Up) || Input.GetKeyDown(Key.Z);
        if (jumpKey && rb.Grounded)
        {
            rb.Velocity.Y = -jump;
            Audio.Play(Sound.Jump);
        }
        if (Transform.Position.Y > Screen.Height + 80) Respawn(); // 穴に落ちた
    }

    public override void OnCollision(Collision c)
    {
        if (c.Other.Tag != "Enemy") return;
        if (c.Normal.Y < -0.5f) // 相手から自分への向きが上（2D は上が -Y）= 上から踏んだ
        {
            Destroy(c.Other);
            rb!.Velocity.Y = -jump * 0.6f;
            Audio.Play(Sound.Hit);
            gm?.AddScore(100);
        }
        else Respawn();
    }

    public override void OnTrigger(GameObject other)
    {
        if (other.Tag == "Coin")
        {
            Destroy(other);
            Audio.Play(Sound.Coin);
            gm?.AddScore(10);
        }
        else if (other.Tag == "Goal")
        {
            Audio.Play(Sound.Select);
            gm?.Goal();
        }
    }

    void Respawn()
    {
        Transform.Position = start;
        rb!.Velocity = Vector2.Zero;
        Audio.Play(Sound.Explode);
    }
}
