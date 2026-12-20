// 集めたコインを数える。全部集めたら 3 秒後にもう一度
public class GameManager : Behaviour
{
    int total, got;
    Label? info, message;

    public override void Start()
    {
        info = Find("Info")?.GetComponent<Label>();
        message = Find("Message")?.GetComponent<Label>();
        total = FindAllWithTag("Coin").Count;
        Show();
    }

    public void AddCoin()
    {
        got++;
        Show();
        if (got < total) return;
        if (message != null) message.Text = "ぜんぶ集めた！\n3 秒後にもう一度";
        SetTimer(3, () => SceneManager.LoadScene(SceneManager.CurrentScene));
    }

    void Show()
    {
        if (info != null) info.Text = $"コイン {got} / {total}";
    }
}
