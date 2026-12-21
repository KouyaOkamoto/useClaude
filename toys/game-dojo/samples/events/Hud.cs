// 画面の表示: プレイヤー・敵・箱のイベントに登録して、HP のバー・スコア・メッセージを変える。
// Hud は「いつ HP が減ったか」を毎フレーム調べなくてよく、プレイヤーも Hud のことを知らなくてよい
public class Hud : Behaviour
{
    Bar? hpBar;
    Label? score;
    Label? listeners;
    Label? message;
    Player? player;
    int points;
    int enemiesLeft;

    public override void Start()
    {
        hpBar = Find("HPBar")?.GetComponent<Bar>();
        score = Find("Score")?.GetComponent<Label>();
        listeners = Find("Listeners")?.GetComponent<Label>();
        message = Find("Message")?.GetComponent<Label>();
        player = Find("Player")?.GetComponent<Player>();
        if (player != null)
        {
            player.HealthChanged += ShowHp;  // Add(this, ShowHp) と同じ
            player.Died += OnDied;
        }
        foreach (var e in FindAllOfType<Enemy>())
        {
            e.Defeated += OnEnemyDefeated;
            enemiesLeft++;
        }
        foreach (var c in FindAllOfType<Crate>()) c.Broken += AddPoints;
        ShowScore();
    }

    public override void Update()
    {
        // 倒された敵は自動で外れるので、数が減っていく
        if (listeners != null && player != null) listeners.Text = $"Died を聞いているスクリプト {player.Died.Count}";
    }

    void ShowHp(int hp, int max)
    {
        if (hpBar != null) Tween.Value(hpBar.Value, (float)hp / max, 0.3f, v => hpBar.Value = v);
    }

    void AddPoints(int p)
    {
        points += p;
        ShowScore();
    }

    void OnEnemyDefeated(int p)
    {
        AddPoints(p);
        enemiesLeft--;
        if (enemiesLeft == 0 && message != null) message.Text = "クリア！";
    }

    void OnDied()
    {
        if (message != null) message.Text = "やられた… 2 秒後にやりなおし";
        SetTimer(2, () => SceneManager.LoadScene(SceneManager.CurrentScene));
    }

    void ShowScore()
    {
        if (score != null) score.Text = $"スコア {points}";
    }
}
