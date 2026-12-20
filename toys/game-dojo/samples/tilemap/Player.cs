// 主人公: ←→ で歩く、スペース（↑・Z）でジャンプ。地面は Ground のタイルマップ（当たり判定あり）。
// タイルマップを読む・書きかえるところ:
//   - 頭でブロックを叩いたら（Ground と、下向きにぶつかった）、頭の上のマスを WorldToCell で調べて、
//     レンガは SetTile で消す・ボーナスは使ったブロックに取りかえる
//   - 毎フレーム、体の真ん中にある Items のタイル（当たり判定なし）を GetTileAt で調べて、
//     コイン・宝石なら消して数える・トゲなら最初の場所にもどる
public class Player : Behaviour
{
    public float speed = 150;
    public float jump = 430;

    // タイルの番号（タイルセットの左上から 0, 1, 2…）
    const int Brick = 4, Bonus = 5, Used = 6, Coin = 16, Spike = 17, Gem = 22;

    Rigidbody? rb;
    Sprite? sprite;
    Tilemap? ground, items;
    GameManager? gm;
    Vector3 start;

    public override void Start()
    {
        rb = GetComponent<Rigidbody>();
        sprite = GetComponent<Sprite>();
        ground = Find("Ground")?.GetComponent<Tilemap>();
        items = Find("Items")?.GetComponent<Tilemap>();
        gm = Find("GameManager")?.GetComponent<GameManager>();
        start = Transform.Position;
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
        // 絵はタイルセットのいちばん下の段: 立つ（x 0）・跳ぶ（16）・歩く（32。0 と交互に）
        bool step = h != 0 && (int)(Time.Elapsed * 8) % 2 == 1;
        sprite!.Region = new Rect(!rb.Grounded ? 16 : step ? 32 : 0, 48, 16, 16);

        var p = Transform.Position;
        int tile = items?.GetTileAt(p) ?? -1;
        if (tile == Coin || tile == Gem)
        {
            items!.SetTileAt(p, -1);
            Audio.Play(Sound.Coin);
            gm?.AddCoin(tile == Gem ? 5 : 1);
        }
        else if (tile == Spike || p.Y > 420) Respawn(); // トゲか、穴に落ちた
    }

    public override void OnCollision(Collision collision)
    {
        // Normal は相手からこちらへの向き。下向き（+Y）なら、下から頭をぶつけた
        if (collision.Other.Name != "Ground" || collision.Normal.Y < 0.5f || ground == null) return;
        var cell = ground.WorldToCell(Transform.Position + new Vector2(0, -12));
        int x = (int)cell.X, y = (int)cell.Y;
        int tile = ground.GetTile(x, y);
        if (tile == Brick)
        {
            ground.SetTile(x, y, -1);
            Audio.Play(Sound.Explode);
        }
        else if (tile == Bonus)
        {
            ground.SetTile(x, y, Used);
            Audio.Play(Sound.Coin);
            gm?.AddCoin(1);
        }
    }

    public override void OnTrigger(GameObject other)
    {
        if (other.Name == "Goal") gm?.Goal();
    }

    void Respawn()
    {
        Transform.Position = start;
        rb!.Velocity = Vector3.Zero;
        Audio.Play(Sound.Hit);
        gm?.Miss();
    }
}
