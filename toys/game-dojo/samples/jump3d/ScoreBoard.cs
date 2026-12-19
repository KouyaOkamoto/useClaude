// スコアの表示（2D の Label。3D のプロジェクトでも、画面に重ねてかかれる）
public class ScoreBoard : Behaviour
{
    int got;
    int total;
    bool goal;

    public override void Start()
    {
        total = FindAllWithTag("Coin").Count;
        Show();
    }

    // コインを拾ったら Coin から呼ばれる
    public void Add(int n)
    {
        got += n;
        Show();
    }

    // ゴールしたら Goal から呼ばれる
    public void Finish()
    {
        goal = true;
        Show();
        Debug.Log($"ゴール！ コイン {got} / {total}");
    }

    void Show()
    {
        var label = GetComponent<Label>();
        if (label != null) label.Text = (goal ? "ゴール！ " : "") + $"コイン {got} / {total}";
    }
}
