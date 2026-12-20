// タイトル: いちばん長く生きのこった時間（Save の best）を見せる
public class Title : Behaviour
{
    public override void Start()
    {
        var label = GetComponent<Label>();
        float best = Save.GetFloat("best");
        if (label != null) label.Text = best > 0 ? $"ベスト {best:0.0} 秒" : "ベスト --";
    }
}
