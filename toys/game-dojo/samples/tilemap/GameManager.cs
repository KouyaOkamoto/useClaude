// コインの数とミスの数を出す。コインの数は、はじめに Items のタイルマップを 1 マスずつ調べて数える。
// ゴールしたら 3 秒後にもう一度
public class GameManager : Behaviour
{
    const int CoinTile = 16;

    int total, got, misses;
    bool finished;
    Label? info, message;

    public override void Start()
    {
        info = Find("Info")?.GetComponent<Label>();
        message = Find("Message")?.GetComponent<Label>();
        var items = Find("Items")?.GetComponent<Tilemap>();
        if (items != null)
            for (int y = 0; y < items.Rows; y++)
                for (int x = 0; x < items.Columns; x++)
                    if (items.GetTile(x, y) == CoinTile) total++;
        Show();
    }

    public void AddCoin(int n)
    {
        got += n;
        Show();
    }

    public void Miss()
    {
        misses++;
        Show();
    }

    public void Goal()
    {
        if (finished) return;
        finished = true;
        Audio.Play(Sound.Select);
        if (message != null) message.Text = $"ゴール！ コイン {got}\n3 秒後にもう一度";
        SetTimer(3, () => SceneManager.LoadScene(SceneManager.CurrentScene));
    }

    void Show()
    {
        if (info != null) info.Text = $"コイン {got} / {total}   ミス {misses}";
    }
}
