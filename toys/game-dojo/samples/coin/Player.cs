// プレイヤー: 矢印キー（WASD）で動いて、コインに触れたら集める
public class Player : Behaviour
{
    public float speed = 160; // インスペクターで変えられる（再生中でも）

    Rigidbody? rb;
    Label? score;
    int coins;
    int total;

    public override void Start()
    {
        rb = GetComponent<Rigidbody>();
        score = Find("Score")?.GetComponent<Label>();
        total = FindAllWithTag("Coin").Count;
        ShowScore();
    }

    public override void Update()
    {
        // 斜めでも同じ速さになるように、長さ 1 にしてから speed をかける
        var dir = new Vector2(Input.Horizontal, Input.Vertical).Normalized;
        rb!.Velocity = dir * speed;
    }

    // Is Trigger の Collider（コイン）に触れた瞬間に呼ばれる
    public override void OnTrigger(GameObject other)
    {
        if (other.Tag != "Coin") return;
        Destroy(other);
        coins++;
        Audio.Play(Sound.Coin);
        ShowScore();
        if (coins == total) Debug.Log("ぜんぶ集めた！");
    }

    void ShowScore()
    {
        if (score == null) return;
        score.Text = coins == total ? "クリア！" : $"コイン {coins} / {total}";
    }
}
