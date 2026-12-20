// プレイヤー: ←→（A・D・ゲームパッド）で左右に動く。ボールに当たると HP が減る。一時停止中とゲームオーバーのあとは動かない
public class Player : Behaviour
{
    public float speed = 260;

    Game? game;

    public override void Start() => game = Game.Get();

    public override void Update()
    {
        if (game == null || game.Paused || game.Over) return;
        var p = Transform.Position;
        p.X = Math.Clamp(p.X + Input.Horizontal * speed * Time.DeltaTime, 22, Screen.Width - 22);
        Transform.Position = p;
    }

    public override void OnTrigger(GameObject other)
    {
        if (other.Tag != "Ball" || game == null || game.Over) return;
        Destroy(other);
        game.Damage();
    }
}
