// プレイヤー: ←→ で加速する（手を離すと床の Friction で止まる。氷の上はすべる）。Space でジャンプ。
// いま触れている床を OnCollision / OnCollisionExit で覚えて、どこにいるかを Game に知らせる（タグ "Ground" と "Ground.Ice"）
public class Player : Behaviour
{
    public float accel = 1600;
    public float maxSpeed = 240;
    public float jump = 460;

    Rigidbody? rb;
    readonly List<GameObject> grounds = new();

    public override void Start() => rb = GetComponent<Rigidbody>();

    public override void Update()
    {
        if (rb == null) return;
        rb.Velocity.X = Math.Clamp(rb.Velocity.X + Input.Horizontal * accel * Time.DeltaTime, -maxSpeed, maxSpeed);
        bool jumpKey = Input.GetKeyDown(Key.Space) || Input.GetKeyDown(Key.Up) || Input.GetKeyDown(Key.W) || Input.GetKeyDown(Key.PadA);
        if (jumpKey && rb.Grounded)
        {
            rb.Velocity.Y = -jump;
            Audio.Play(Sound.Jump);
        }
        // HasTag("Ground") は "Ground.Ice" にも当たる（階層タグ）
        Game.State = grounds.Exists(g => g.HasTag("Ground.Ice")) ? "氷の上（すべる）" : grounds.Count > 0 ? "ふつうの床" : "空中";

        if (Game.ShowDebug)
        {
            // デバッグ表示: 当たり判定の箱・速さの向き（赤い線）・横の速さの数。
            // Update は物理（動かす）の前なので、動いているあいだは 1 フレームぶん後ろにかかる
            var p = Transform.Position;
            Debug.DrawBox(p, new Vector2(24, 24), Color.Yellow);
            Debug.DrawLine(p, p + rb.Velocity * 0.2f, Color.Red);
            Debug.DrawText(p + new Vector2(0, -34), "vx " + (int)rb.Velocity.X, Color.White);
        }
    }

    public override void OnCollision(Collision collision)
    {
        if (collision.Other.HasTag("Ground") && !grounds.Contains(collision.Other)) grounds.Add(collision.Other);
    }

    public override void OnCollisionExit(GameObject other) => grounds.Remove(other);

    public override void OnTrigger(GameObject other)
    {
        if (!other.HasTag("Item")) return; // 葉っぱのタグは "Item.Leaf"
        Destroy(other);
        Game.Score++;
        Audio.Play(Sound.Coin);
    }
}
