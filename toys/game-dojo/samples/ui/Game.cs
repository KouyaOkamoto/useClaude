// ゲームの進行: ボールを降らせる・HP をバー（Bar）で見せる・時間のスコア・一時停止とゲームオーバーのパネル
// パネル（PausePanel・OverPanel）は、はじめは無効にしてある。Active を true にすると、子のボタンごと出てくる
// Tween: HP のバーはなめらかに減らし、パネルは上からすべりこませる
public class Game : Behaviour
{
    public int maxHp = 5;
    public float interval = 0.5f; // ボールを降らせる間かく（秒）

    public bool Paused { get; private set; }
    public bool Over { get; private set; }

    int hp;
    float time;
    Bar? hpBar;
    Label? score;
    GameObject? pausePanel, overPanel;
    Button? pauseButton;

    public override void Start()
    {
        hp = maxHp;
        hpBar = Find("HPBar")?.GetComponent<Bar>();
        score = Find("Score")?.GetComponent<Label>();
        pausePanel = Find("PausePanel");
        overPanel = Find("OverPanel");
        pauseButton = Find("PauseButton")?.GetComponent<Button>();
        SetTimer(interval, Spawn, true);
        if (hpBar != null) hpBar.Value = 1;
        ShowHp();
    }

    public override void Update()
    {
        if (Input.GetKeyDown(Key.Escape) && !Over) SetPaused(!Paused); // Esc でも一時停止
        if (Paused || Over) return;
        time += Time.DeltaTime;
        if (score != null) score.Text = $"{time:0.0} 秒";
    }

    void Spawn()
    {
        if (Paused || Over) return;
        Instantiate("Ball", new Vector2(Rand.Range(16, Screen.Width - 16), -12));
    }

    // Player から呼ばれる
    public void Damage()
    {
        if (Over) return;
        hp--;
        Audio.Play(Sound.Hit);
        ShowHp();
        if (hp <= 0) GameOver();
    }

    void ShowHp()
    {
        if (hpBar == null) return;
        var bar = hpBar;
        Tween.Value(bar.Value, (float)hp / maxHp, 0.35f, v => bar.Value = v); // 0〜1 へ、なめらかに
        hpBar.FillColor = hp <= 2 ? Color.Red : new Color(34, 197, 94); // 少なくなったら赤
    }

    // MenuButton（一時停止のボタン・つづける）と Esc から呼ばれる
    public void SetPaused(bool paused)
    {
        if (Over) return;
        Paused = paused;
        if (pausePanel != null) { pausePanel.Active = paused; if (paused) SlideIn(pausePanel, Ease.OutBack); }
        // ボールを無効にすると、その場で止まる（速さもそのまま残る）
        foreach (var b in FindAllWithTag("Ball")) b.Active = !paused;
    }

    void GameOver()
    {
        Over = true;
        Audio.Play(Sound.Explode);
        foreach (var b in FindAllWithTag("Ball")) b.Active = false;
        if (pauseButton != null) pauseButton.Interactable = false; // もう押せない（灰色になる）
        float best = Save.GetFloat("best");
        if (time > best) Save.SetFloat("best", time);
        var label = overPanel?.Transform.Find("Result")?.GameObject.GetComponent<Label>(); // パネルの子から探す
        if (label != null) label.Text = time > best ? $"{time:0.0} 秒（ベスト更新！）" : $"{time:0.0} 秒（ベスト {best:0.0} 秒）";
        if (overPanel != null) { overPanel.Active = true; SlideIn(overPanel, Ease.OutBounce); }
    }

    // パネルを画面の上の外に置いて、もとの位置まで Tween で動かす
    static void SlideIn(GameObject panel, Ease ease)
    {
        var to = new Vector3(0, 5, 0); // シーンで置いた位置（アンカーは真ん中）
        panel.Transform.Position = to + new Vector3(0, -Screen.Height, 0);
        Tween.Move(panel, to, 0.45f, ease);
    }

    public static Game? Get() => FindWithTag("GameController")?.GetComponent<Game>();
}
