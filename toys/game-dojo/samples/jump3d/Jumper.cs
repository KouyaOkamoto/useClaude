// プレイヤー: ←→↑↓ で歩いて、スペースでジャンプ。Rigidbody と Collider があるので、床に乗り・壁に止められる
public class Jumper : Behaviour
{
    public float speed = 5;    // 歩く速さ（メートル/秒）
    public float jump = 9;     // ジャンプした瞬間の上向きの速さ
    public float fallY = -6;   // ここより下に落ちたら、シーンを読み直してやりなおし

    Rigidbody? rb;

    public override void Start()
    {
        rb = GetComponent<Rigidbody>();
    }

    public override void Update()
    {
        if (rb == null) return;
        // ↑ で奥（+Z）、→ で右（+X）。ななめでも速くならないように長さを 1 までにする
        var move = new Vector3(Input.Horizontal, 0, -Input.Vertical);
        if (move.Length > 1) move = move.Normalized;
        // 上下の速さ（重力とジャンプ）はそのままにして、横の速さだけ決める
        rb.Velocity = new Vector3(move.X * speed, rb.Velocity.Y, move.Z * speed);
        // 進む向きを向く（Y 軸のまわりの回転。奥が 0 度、右が 90 度）
        if (move.Length > 0.1f) Transform.EulerAngles = new Vector3(0, MathF.Atan2(move.X, move.Z) * 180 / MathF.PI, 0);
        // Grounded: 何かの上に乗っているときだけジャンプできる
        if (Input.GetKeyDown(Key.Space) && rb.Grounded)
        {
            rb.Velocity = new Vector3(rb.Velocity.X, jump, rb.Velocity.Z);
            Audio.Play(Sound.Jump);
        }
        if (Transform.Position.Y < fallY) SceneManager.LoadScene(SceneManager.CurrentScene);
    }
}
