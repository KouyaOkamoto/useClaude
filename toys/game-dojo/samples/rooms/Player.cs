// プレイヤー: ←→ で移動、スペースでジャンプ。
// シーンには置いていない。Game Mode の「プレイヤー」に選んであるので、PlayerStart の所に自動で出る
public class Player : Behaviour
{
    public float speed = 170;
    public float jump = 520;

    public override void Update()
    {
        var rb = GetComponent<Rigidbody>()!;
        rb.Velocity.X = Input.Horizontal * speed;
        if ((Input.GetKeyDown(Key.Space) || Input.GetKeyDown(Key.PadA)) && rb.Grounded)
        {
            rb.Velocity.Y = -jump;
            Audio.Play(Sound.Jump);
        }
    }
}
