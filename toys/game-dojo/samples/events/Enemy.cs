// 敵: 左右に行ったり来たり。プレイヤーにぶつかるとダメージ。IDamageable なので、ボムやトゲで HP が減る
public class Enemy : Behaviour, IDamageable
{
    public float speed = 70;
    public int hp = 2;
    public int points = 100;

    public Event<int> Defeated = new();  // 倒されたとき（もらえる点を渡す）。Hud が登録する

    float dir = 1;
    bool cheering;
    Rigidbody? rb;

    public override void Start()
    {
        rb = GetComponent<Rigidbody>();
        // プレイヤーがやられたら知らせてもらう。この敵が Destroy されたら、自動で外れる（もう呼ばれない）
        Find("Player")?.GetComponent<Player>()?.Died.Add(this, Cheer);
    }

    public override void Update()
    {
        rb!.Velocity = cheering ? Vector2.Zero : new Vector2(dir * speed, 0);
        if (cheering) Transform.Rotation += 360 * Time.DeltaTime;  // よろこんで回る
    }

    public override void OnCollision(Collision c)
    {
        // 横からぶつかったら向きを変える（Normal は相手から自分への向き）
        if (c.Normal.X > 0.5f) dir = 1;
        else if (c.Normal.X < -0.5f) dir = -1;
        if (c.Other.HasTag("Player")) c.Other.GetComponent<IDamageable>()?.TakeDamage(1);
    }

    public void TakeDamage(int amount)
    {
        if (hp <= 0) return;
        hp -= amount;
        GetComponent<Shape>()!.Color = Color.White;
        Tween.Color(GameObject, new Color(239, 68, 68), 0.3f);
        if (hp <= 0)
        {
            Defeated.Invoke(points);  // 登録した全員（Hud）に知らせてから消える
            Destroy(GameObject);
        }
    }

    void Cheer() => cheering = true;
}
