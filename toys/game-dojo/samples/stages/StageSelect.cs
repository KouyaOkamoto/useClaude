// ステージセレクト: ←→ でえらんで、スペースかエンターで始める。まだ開いていないステージはえらべない
public class StageSelect : Behaviour
{
    public int stageCount = 3;

    int cursor = 1;
    GameManager? gm;

    public override void Start()
    {
        gm = GameManager.Get();
        cursor = Math.Clamp(Save.GetInt("last", 1), 1, stageCount); // 前に遊んだステージから
        if (!Unlocked(cursor)) cursor = 1;
    }

    public override void Update()
    {
        int dx = (Input.GetKeyDown(Key.Right) || Input.GetKeyDown(Key.D) ? 1 : 0)
               - (Input.GetKeyDown(Key.Left) || Input.GetKeyDown(Key.A) ? 1 : 0);
        if (dx != 0)
        {
            int next = cursor + dx;
            if (next >= 1 && next <= stageCount && Unlocked(next))
            {
                cursor = next;
                Audio.Play(Sound.Select);
            }
            else Audio.Beep(140, 0.08f);
        }
        if (Input.GetKeyDown(Key.Space) || Input.GetKeyDown(Key.Enter))
        {
            Save.SetInt("last", cursor);
            SceneManager.LoadScene("Stage" + cursor);
        }

        // 見た目は毎フレームかきなおす（再生中に GameManager の値を変えても、すぐに変わる）
        for (int i = 1; i <= stageCount; i++)
        {
            bool open = Unlocked(i);
            bool done = gm != null && i <= gm.cleared;
            var box = Find("Button" + i)?.GetComponent<Shape>();
            var text = Find("ButtonText" + i)?.GetComponent<Label>();
            if (box != null) box.Color = !open ? Color.DarkGray : i == cursor ? Color.Orange : done ? Color.Green : Color.Blue;
            if (text != null) text.Text = !open ? "カギ" : done ? $"{i} ★" : $"{i}";
        }
        var c = Find("Cursor");
        var b = Find("Button" + cursor);
        if (c != null && b != null) c.Transform.Position = b.Transform.Position + new Vector2(0, 52);
        var progress = Find("Progress")?.GetComponent<Label>();
        if (progress != null) progress.Text = $"クリア {gm?.cleared ?? 0} / {stageCount}";
    }

    bool Unlocked(int stage) => gm == null || gm.IsUnlocked(stage);
}
