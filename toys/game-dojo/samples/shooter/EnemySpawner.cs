// 敵を出す係（形のないオブジェクトに付ける）。だんだん間かくを短くする
public class EnemySpawner : Behaviour
{
    public float interval = 0.9f; // 敵を出す間かく（秒）

    float timer = 1;

    public override void Update()
    {
        var ship = Find("Ship");
        if (ship == null || !ship.Active) return; // ゲームオーバーなら出さない

        timer -= Time.DeltaTime;
        if (timer > 0) return;
        timer = interval;
        interval = MathF.Max(0.35f, interval * 0.97f);

        var enemy = Instantiate("Enemy", new Vector2(Rand.Range(40, Screen.Width - 40), -20));
        enemy.GetComponent<Rigidbody>()!.Velocity = new Vector2(0, Rand.Range(70, 150));
    }
}
