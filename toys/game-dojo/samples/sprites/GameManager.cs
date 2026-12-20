// スコアとライフ。ライフは画面に固定した Sprite（ハート）で見せる。ダメージを受けたら、
// Region（画像の中の使う範囲）を空のハートに切りかえる
public class GameManager : Behaviour
{
    readonly List<Sprite> hearts = new();
    int lives, score, left;
    Label? info, message;

    public bool IsOver { get; private set; }

    public override void Start()
    {
        info = Find("Info")?.GetComponent<Label>();
        message = Find("Message")?.GetComponent<Label>();
        foreach (var name in new[] { "Life", "Life (1)", "Life (2)" })
        {
            var s = Find(name)?.GetComponent<Sprite>();
            if (s != null) hearts.Add(s);
        }
        lives = hearts.Count;
        left = FindAllWithTag("Item").Count;
        Show();
    }

    public void AddScore(int n)
    {
        score += n;
        left--;
        Show();
        if (left <= 0) End($"クリア！ スコア {score}");
    }

    public void Damage()
    {
        if (IsOver) return;
        lives--;
        // items.png は 16 × 16 の絵が横に 4 つ（リンゴ・星・ハート・空のハート）。x = 32 がハート、48 が空のハート
        for (int i = 0; i < hearts.Count; i++)
            hearts[i].Region = new Rect(i < lives ? 32 : 48, 0, 16, 16);
        if (lives <= 0) End("ゲームオーバー");
    }

    void End(string text)
    {
        IsOver = true;
        if (message != null) message.Text = text + "\n2 秒後にもう一度";
        SetTimer(2, () => SceneManager.LoadScene(SceneManager.CurrentScene));
    }

    void Show()
    {
        if (info != null) info.Text = $"スコア {score}   のこり {left} こ";
    }
}
