// 主人公: ←→ で移動、スペース（↑・Z）でジャンプ。絵は右向きにかいてあるので、左に進むときは FlipX で反転する。
// 敵（Enemy レイヤー。Player とは「重なるだけ」の組）にふれるとライフが減って、少しのあいだ Color で赤く点滅する
public class Hero : Behaviour
{
    public float speed = 180;
    public float jump = 520;

    Rigidbody? rb;
    Sprite? sprite;
    GameManager? gm;
    bool hurt, knocked;
    int blink;

    public override void Start()
    {
        rb = GetComponent<Rigidbody>();
        sprite = GetComponent<Sprite>();
        gm = Find("GameManager")?.GetComponent<GameManager>();
    }

    public override void Update()
    {
        if (gm != null && gm.IsOver)
        {
            rb!.Velocity.X = 0;
            return;
        }
        if (knocked) return; // はじき飛ばされている間は動かせない
        float h = Input.Horizontal;
        rb!.Velocity.X = h * speed;
        if (h != 0) sprite!.FlipX = h < 0; // 止まったときは、最後に進んだ向きのまま
        bool jumpKey = Input.GetKeyDown(Key.Space) || Input.GetKeyDown(Key.Up) || Input.GetKeyDown(Key.Z);
        if (jumpKey && rb.Grounded)
        {
            rb.Velocity.Y = -jump;
            Audio.Play(Sound.Jump);
        }
    }

    public override void OnTrigger(GameObject other)
    {
        if (other.Tag == "Item")
        {
            var item = other.GetComponent<Item>();
            Destroy(other);
            Audio.Play(Sound.Coin);
            gm?.AddScore(item?.Points ?? 0);
        }
        else if (other.Tag == "Enemy" && !hurt) Hurt(other);
    }

    void Hurt(GameObject enemy)
    {
        hurt = knocked = true;
        gm?.Damage();
        Audio.Play(Sound.Hit);
        float dir = Transform.Position.X < enemy.Transform.Position.X ? -1 : 1;
        rb!.Velocity = new Vector2(dir * 160, -280); // 敵と反対の向きにはじく
        blink = SetTimer(0.1f, Blink, true);         // 0.1 秒ごとに色を切りかえる
        SetTimer(0.3f, () => knocked = false);
        SetTimer(1.2f, EndHurt);                     // 1.2 秒は、ふれてもライフが減らない
    }

    void Blink()
    {
        // Color は絵にかける色。白ならそのまま、赤なら赤っぽくなる
        sprite!.Color = sprite.Color == Color.White ? Color.Red : Color.White;
    }

    void EndHurt()
    {
        ClearTimer(blink);
        sprite!.Color = Color.White;
        hurt = false;
    }
}
