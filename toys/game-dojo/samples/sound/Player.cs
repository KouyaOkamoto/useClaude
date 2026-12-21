// プレイヤー: 矢印キーで動く。スペースでジャンプの音（毎回少し高さを変える）、コインとベルに触れると音が鳴る
public class Player : Behaviour
{
    public float speed = 170;

    Rigidbody? rb;

    public override void Start()
    {
        rb = GetComponent<Rigidbody>();
    }

    public override void Update()
    {
        var dir = new Vector2(Input.Horizontal, Input.Vertical).Normalized;
        rb!.Velocity = dir * speed;
        if (Input.GetKeyDown(Key.Space))
        {
            // Audio.Play("名前", 音量, ピッチ)。ピッチを少しずつ変えると、同じ音でも聞き飽きにくい
            Audio.Play("jump", 0.8f, Rand.Range(0.9f, 1.25f));
            Transform.Scale = new Vector2(1.3f, 0.7f);
            Tween.Scale(GameObject, Vector3.One, 0.25f, Ease.OutBack);
        }
    }

    public override void OnTrigger(GameObject other)
    {
        if (other.Tag == "Coin")
        {
            // コインのあった場所で鳴らす。画面の右のほうなら右から聞こえる
            Audio.PlayAt("coin", other.Transform.Position);
            Destroy(other);
        }
        else if (other.Tag == "Bell")
        {
            // ベルにつけた AudioSource を鳴らす（Spatial なので、離れるほど小さい）
            other.GetComponent<AudioSource>()!.Play();
            other.Transform.Rotation = 25;
            Tween.Rotate(other, 0, 0.6f, Ease.OutElastic);
        }
    }
}
