// ひよこ: ←→ で歩く、スペース（↑・Z）でジャンプ。
// いまの様子（空中・歩いている・止まっている）に合わせて、Flipbook で jump・walk・idle のアニメを切りかえる。
// Play は同じアニメを再生中なら何もしないので、Update で毎フレーム呼んでよい
public class Chick : Behaviour
{
    public float speed = 160;
    public float jump = 480;

    Rigidbody? rb;
    Sprite? sprite;
    Flipbook? anim;
    GameManager? gm;

    public override void Start()
    {
        rb = GetComponent<Rigidbody>();
        sprite = GetComponent<Sprite>();
        anim = GetComponent<Flipbook>();
        gm = Find("GameManager")?.GetComponent<GameManager>();
    }

    public override void Update()
    {
        float h = Input.Horizontal;
        rb!.Velocity.X = h * speed;
        if (h != 0) sprite!.FlipX = h < 0; // 絵は右向き
        bool jumpKey = Input.GetKeyDown(Key.Space) || Input.GetKeyDown(Key.Up) || Input.GetKeyDown(Key.Z);
        if (jumpKey && rb.Grounded)
        {
            rb.Velocity.Y = -jump;
            Audio.Play(Sound.Jump);
        }
        if (!rb.Grounded) anim!.Play("jump");
        else if (h != 0) anim!.Play("walk");
        else anim!.Play("idle");
    }

    public override void OnTrigger(GameObject other)
    {
        if (other.Tag != "Coin") return;
        Instantiate("Sparkle", other.Transform.Position); // キラッ（くり返さないアニメ。終わったら自分で消える）
        Destroy(other);
        Audio.Play(Sound.Coin);
        gm?.AddCoin();
    }
}
