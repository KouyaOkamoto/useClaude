// ゲームの進み具合: ブロックを並べる・スコアと残りの数・メッセージ
public class GameManager : Behaviour
{
    public int rows = 5;
    public int cols = 8;
    public int lives = 3;

    int score;
    int bricks;
    Label? scoreLabel;
    Label? message;

    static readonly Color[] colors = { Color.Red, Color.Orange, Color.Yellow, Color.Green, Color.SkyBlue, Color.Purple };

    public override void Start()
    {
        scoreLabel = Find("Score")?.GetComponent<Label>();
        message = Find("Message")?.GetComponent<Label>();
        // プレハブ「Brick」を並べる
        for (int r = 0; r < rows; r++)
        {
            for (int c = 0; c < cols; c++)
            {
                var brick = Instantiate("Brick", new Vector2(44 + c * 56, 48 + r * 24));
                brick.GetComponent<Shape>()!.Color = colors[r % colors.Length];
                bricks++;
            }
        }
        Refresh();
    }

    // Brick から呼ばれる
    public void AddScore(int points)
    {
        score += points;
        bricks--;
        Refresh();
        if (bricks == 0)
        {
            Say("クリア！");
            Audio.Play(Sound.Select);
            FindWithTag("Ball")?.SetActive(false);
        }
    }

    // Ball から呼ばれる。まだ続けられるなら true
    public bool LoseLife()
    {
        lives--;
        Refresh();
        if (lives > 0) return true;
        Say("ゲームオーバー");
        Audio.Play(Sound.Explode);
        return false;
    }

    public bool Cleared => bricks == 0;

    public void Say(string text)
    {
        if (message != null) message.Text = text;
    }

    void Refresh()
    {
        if (scoreLabel != null) scoreLabel.Text = $"スコア {score}    のこり {lives}";
    }
}
