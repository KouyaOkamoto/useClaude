// ステージのプレイヤー: ←→ で移動、スペース（↑・Z）でジャンプ。落ちたらステージの最初から。Esc でステージセレクトへ
public class Runner : Behaviour
{
    public float speed = 180;
    public float jump = 520;

    Rigidbody? rb;

    public override void Start()
    {
        rb = GetComponent<Rigidbody>();
    }

    public override void Update()
    {
        rb!.Velocity.X = Input.Horizontal * speed;
        bool jumpKey = Input.GetKeyDown(Key.Space) || Input.GetKeyDown(Key.Up) || Input.GetKeyDown(Key.Z);
        if (jumpKey && rb.Grounded)
        {
            rb.Velocity.Y = -jump;
            Audio.Play(Sound.Jump);
        }

        if (Transform.Position.Y > Screen.Height + 60)
        {
            Audio.Play(Sound.Hit);
            SceneManager.LoadScene(SceneManager.CurrentScene); // 同じシーンを読み直す = やりなおし
        }
        if (Input.GetKeyDown(Key.Escape)) SceneManager.LoadScene("StageSelect");
    }
}
