// コイン: くるくる回って、プレイヤーが近づいたら拾われる
public class Coin : Behaviour
{
    public float spin = 180; // 1 秒に回る角度（度）

    GameObject? player;

    public override void Start()
    {
        player = FindWithTag("Player");
    }

    public override void Update()
    {
        Transform.Rotate(0, spin * Time.DeltaTime, 0);
        // 当たり判定を使わずに、プレイヤーとの距離で調べる（Trigger を使うやり方はサンプル jump3d）
        if (player != null && Vector3.Distance(Transform.Position, player.Transform.Position) < 1)
        {
            Find("Score")?.GetComponent<ScoreBoard>()?.Add(1);
            Audio.Play(Sound.Coin);
            Destroy(GameObject);
        }
    }
}
