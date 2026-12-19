// コイン: くるくる回る。Is Trigger の Collider なので、プレイヤーが重なると OnTrigger が呼ばれる
public class Coin : Behaviour
{
    public float spin = 180; // 1 秒に回る角度（度）

    public override void Update()
    {
        Transform.Rotate(0, spin * Time.DeltaTime, 0);
    }

    public override void OnTrigger(GameObject other)
    {
        if (other.Tag != "Player") return;
        Find("Score")?.GetComponent<ScoreBoard>()?.Add(1);
        Audio.Play(Sound.Coin);
        Destroy(GameObject);
    }
}
