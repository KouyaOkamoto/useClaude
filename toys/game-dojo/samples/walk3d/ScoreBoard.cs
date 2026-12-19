// スコアの表示（2D の Label。3D のプロジェクトでも、画面に重ねてかかれる）
public class ScoreBoard : Behaviour
{
    int got;
    int total;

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
        if (got == total) Debug.Log("ぜんぶ集めた！");
    }

    void Show()
    {
        var label = GetComponent<Label>();
        if (label != null) label.Text = got == total ? $"ぜんぶ集めた！（{got} 枚）" : $"コイン {got} / {total}";
    }
}
