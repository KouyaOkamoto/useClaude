// タイトル: いちばん長く生きのこった時間（Save の best）を見せる。
// Tween で、題名を上から落とし（はねる）、スタートのボタンを大きく・小さくくり返す
public class Title : Behaviour
{
    public override void Start()
    {
        var label = GetComponent<Label>();
        float best = Save.GetFloat("best");
        if (label != null) label.Text = best > 0 ? $"ベスト {best:0.0} 秒" : "ベスト --";

        if (Find("TitleText") is { } title)
        {
            var to = title.Transform.Position;
            title.Transform.Position = to + new Vector3(0, -120, 0); // 画面の上の外から
            Tween.Move(title, to, 0.9f, Ease.OutBounce);
        }
        if (Find("StartButton") is { } button)
            Tween.Scale(button, new Vector3(1.08f, 1.08f, 1), 0.6f, Ease.InOutQuad).Delay(0.9f).Loop(-1, true); // 行って戻るをずっと
    }
}
