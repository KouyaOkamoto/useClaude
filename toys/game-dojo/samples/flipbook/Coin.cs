// コイン: 回るアニメ（coin）はシーンの Flipbook で再生している。全部が同じに回らないように、
// はじめのコマ（Frame）を位置でずらす
public class Coin : Behaviour
{
    public override void Start()
    {
        var anim = GetComponent<Flipbook>();
        if (anim != null && anim.FrameCount > 0) anim.Frame = (int)(Transform.Position.X / 50) % anim.FrameCount;
    }
}
