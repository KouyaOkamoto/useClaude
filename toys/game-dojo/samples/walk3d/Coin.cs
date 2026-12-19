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
        // 3D の当たり判定はまだエンジンにないので、プレイヤーとの距離で調べる
        if (player != null && Vector3.Distance(Transform.Position, player.Transform.Position) < 1)
        {
            Find("Score")?.GetComponent<ScoreBoard>()?.Add(1);
            Audio.Play(Sound.Coin);
            Destroy(GameObject);
        }
    }
}
