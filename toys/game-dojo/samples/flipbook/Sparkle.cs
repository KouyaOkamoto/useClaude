// キラッ: くり返さないアニメ（kira）を 1 回再生して、終わったら（IsPlaying が false になったら）消える
public class Sparkle : Behaviour
{
    Flipbook? anim;

    public override void Start() => anim = GetComponent<Flipbook>();

    public override void Update()
    {
        if (anim != null && !anim.IsPlaying) Destroy(GameObject);
    }
}
