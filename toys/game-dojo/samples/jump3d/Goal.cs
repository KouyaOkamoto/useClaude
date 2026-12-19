// ゴールの旗: プレイヤーが（Trigger の）当たり判定に入ったらゴール
public class Goal : Behaviour
{
    bool done;

    public override void OnTrigger(GameObject other)
    {
        if (done || other.Tag != "Player") return;
        done = true;
        Find("Score")?.GetComponent<ScoreBoard>()?.Finish();
        Audio.Play(Sound.Select);
    }
}
