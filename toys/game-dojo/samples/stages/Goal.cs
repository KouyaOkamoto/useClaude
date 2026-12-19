// ゴール: プレイヤーが触れたらクリア。記録して、少し待ってからステージセレクトへ
public class Goal : Behaviour
{
    public int stage = 1;

    float timer = -1; // クリアしてからの秒数（まだなら -1）

    public override void OnTrigger(GameObject other)
    {
        if (other.Tag != "Player" || timer >= 0) return;
        var gm = GameManager.Get();
        if (gm != null) gm.Clear(stage);
        else if (stage > Save.GetInt("cleared")) Save.SetInt("cleared", stage); // ステージのシーンを直接再生したとき
        other.SetActive(false);
        Audio.Play(Sound.Coin);
        var message = Find("Message")?.GetComponent<Label>();
        if (message != null) message.Text = $"ステージ {stage} クリア！";
        timer = 0;
    }

    public override void Update()
    {
        if (timer < 0) return;
        timer += Time.DeltaTime;
        if (timer > 1.5f) SceneManager.LoadScene("StageSelect");
    }
}
