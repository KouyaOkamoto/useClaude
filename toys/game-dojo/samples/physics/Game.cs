// ゲームの進行: 葉っぱ（Drag でふわふわ落ちる）を降らせる・スコア・
// プレイヤーが Kill Z（シーンの設定）より下に落ちて消えたら、出しなおして画面を揺らす（Camera.Shake）・C キーでデバッグ表示
public class Game : Behaviour
{
    public float leafEvery = 0.7f;

    public static int Score;
    public static bool ShowDebug;
    public static string State = "";

    Label? scoreLabel, stateLabel;

    public override void Start()
    {
        Score = 0;
        ShowDebug = false;
        State = "";
        scoreLabel = Find("Score")?.GetComponent<Label>();
        stateLabel = Find("State")?.GetComponent<Label>();
        SetTimer(leafEvery, DropLeaf, true);
    }

    void DropLeaf()
    {
        var leaf = Instantiate("Leaf", new Vector2(Rand.Range(20, 460), -10));
        leaf.GetComponent<Rigidbody>()!.Velocity.X = Rand.Range(-60, 60); // 横の速さも Drag でだんだん落ちる
    }

    public override void Update()
    {
        if (Input.GetKeyDown(Key.C)) ShowDebug = !ShowDebug;
        if (Find("Player") == null)
        {
            // Kill Z で消えた: 出しなおして、画面を揺らす
            Instantiate("Player", new Vector2(60, 280));
            Camera.Shake(10, 0.5f);
            Audio.Play(Sound.Explode);
            Score = Math.Max(0, Score - 3);
        }
        if (scoreLabel != null) scoreLabel.Text = "葉っぱ " + Score;
        if (stateLabel != null)
            stateLabel.Text = State + (Physics.GravityScale < 1 ? "・低重力" : "") + (ShowDebug ? "（デバッグ表示中）" : "");
    }
}
