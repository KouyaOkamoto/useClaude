// 残り時間（タイマー）とスコア。ゴールしたら、ゴールのカメラになめらかに切りかえる
public class GameManager : Behaviour
{
    public int timeLimit = 60;

    int time, score, tick;
    Label? info, message;

    public bool IsOver { get; private set; }

    public override void Start()
    {
        info = Find("Info")?.GetComponent<Label>();
        message = Find("Message")?.GetComponent<Label>();
        time = timeLimit;
        tick = SetTimer(1, Tick, true); // 1 秒ごとに Tick を呼ぶ
        Show();
    }

    void Tick()
    {
        time--;
        Show();
        if (time <= 0) End("時間切れ！");
    }

    public void AddScore(int n)
    {
        score += n;
        Show();
    }

    public void Goal()
    {
        if (IsOver) return;
        var cam = Find("Goal Camera")?.GetComponent<Camera>();
        if (cam != null) Camera.SwitchTo(cam, 1.2f); // 1.2 秒かけてゴールのカメラへ
        AddScore(time * 10);
        End($"ゴール！ スコア {score}");
    }

    void End(string text)
    {
        IsOver = true;
        ClearTimer(tick);
        if (message != null) message.Text = text + "\n3 秒後にもう一度";
        SetTimer(3, () => SceneManager.LoadScene(SceneManager.CurrentScene));
    }

    void Show()
    {
        if (info != null) info.Text = $"スコア {score}   のこり {time} 秒";
    }
}
