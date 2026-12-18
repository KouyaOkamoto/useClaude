// パドル: ←→ で動く。マウス・タッチで押している間は、その位置についていく
public class Paddle : Behaviour
{
    public float speed = 360;

    public override void Update()
    {
        var p = Transform.Position;
        if (Input.GetMouseButton()) p.X = Input.MousePosition.X;
        p.X += Input.Horizontal * speed * Time.DeltaTime;

        float half = GetComponent<Shape>()!.Size.X * Transform.Scale.X / 2;
        p.X = Math.Clamp(p.X, 8 + half, Screen.Width - 8 - half); // 壁の内側だけ
        Transform.Position = p;
    }
}
