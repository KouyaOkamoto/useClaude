// 自機: 矢印キーで動いて、スペース（Z）で弾を撃つ。敵に当たったらゲームオーバー
public class Ship : Behaviour
{
    public float speed = 240;
    public float fireInterval = 0.18f; // 弾を撃つ間かく（秒）

    float cooldown;
    int score;
    Label? scoreLabel;

    public override void Start()
    {
        scoreLabel = Find("Score")?.GetComponent<Label>();
    }

    public override void Update()
    {
        var p = Transform.Position + new Vector2(Input.GetAxis("Horizontal"), Input.GetAxis("Vertical")) * speed * Time.DeltaTime;
        p.X = Math.Clamp(p.X, 16, Screen.Width - 16);
        p.Y = Math.Clamp(p.Y, 140, Screen.Height - 14);
        Transform.Position = p;

        cooldown -= Time.DeltaTime;
        // Fire は入力アクション（Space・Z・パッドの A と R）。押している間、fireInterval ごとに撃つ
        if (Input.GetAction("Fire") && cooldown <= 0)
        {
            Instantiate("Bullet", Transform.Position + new Vector2(0, -20)); // プレハブから弾を作る
            Audio.Play(Sound.Shoot);
            cooldown = fireInterval;
        }
    }

    public override void OnTrigger(GameObject other)
    {
        if (other.Tag != "Enemy") return;
        Destroy(other);
        Audio.Play(Sound.Explode);
        GameObject.SetActive(false); // 自機を止めて隠す
        var message = Find("Message")?.GetComponent<Label>();
        if (message != null) message.Text = $"GAME OVER\nスコア {score}";
        Debug.Log($"ゲームオーバー（スコア {score}）");
    }

    // Bullet から呼ばれる
    public void AddScore(int points)
    {
        score += points;
        if (scoreLabel != null) scoreLabel.Text = $"スコア {score}";
    }
}
