// プレイヤー: ←→ で移動、スペース（↑・Z）でジャンプ。落ちたら最初の場所に戻る
public class Player : Behaviour
{
    public float speed = 180;
    public float jump = 520;

    Rigidbody? rb;
    Label? info;
    Vector2 start;
    int coins;

    public override void Start()
    {
        rb = GetComponent<Rigidbody>();
        info = Find("Info")?.GetComponent<Label>();
        start = Transform.Position;
    }

    public override void Update()
    {
        rb!.Velocity.X = Input.Horizontal * speed;

        // 地面や足場の上に乗っているときだけジャンプできる（Grounded）
        bool jumpKey = Input.GetKeyDown(Key.Space) || Input.GetKeyDown(Key.Up) || Input.GetKeyDown(Key.Z);
        if (jumpKey && rb.Grounded)
        {
            rb.Velocity.Y = -jump; // 上は Y がマイナス
            Audio.Play(Sound.Jump);
        }

        if (Transform.Position.Y > Screen.Height + 60)
        {
            Transform.Position = start;
            rb.Velocity = Vector2.Zero;
            Audio.Play(Sound.Hit);
            Show("落ちた！ もう一度");
        }
    }

    public override void OnTrigger(GameObject other)
    {
        if (other.Tag == "Coin")
        {
            Destroy(other);
            coins++;
            Audio.Play(Sound.Coin);
            Show($"コイン {coins} 枚");
        }
        else if (other.Tag == "Goal")
        {
            Audio.Play(Sound.Select);
            Show($"ゴール！ コイン {coins} 枚");
        }
    }

    void Show(string text)
    {
        if (info != null) info.Text = text;
    }
}
