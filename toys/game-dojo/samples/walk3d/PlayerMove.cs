// プレイヤー: ←→ で向きを変えて、↑↓ で前後に進む（3D）
public class PlayerMove : Behaviour
{
    public float speed = 4;    // 1 秒に進む距離
    public float turn = 150;   // 1 秒にまわる角度（度）
    public float area = 9.5f;  // 床の端。これより外へは出ない

    GameObject? nose;

    public override void Start()
    {
        nose = Find("Nose");
    }

    public override void Update()
    {
        // y 軸（上下の軸）のまわりにまわすと、左右を向く
        Transform.Rotate(0, Input.Horizontal * turn * Time.DeltaTime, 0);
        // Transform.Forward は、いま向いている前の向き（長さ 1）。Input.Vertical は ↑ が -1 なので、マイナスをかける
        var p = Transform.Position + Transform.Forward * (-Input.Vertical * speed * Time.DeltaTime);
        p.X = Math.Clamp(p.X, -area, area);
        p.Z = Math.Clamp(p.Z, -area, area);
        Transform.Position = p;

        // 前の小さい箱（向きの目印）を、自分の前に付いてこさせる
        if (nose != null)
        {
            nose.Transform.Position = Transform.Position + Transform.Forward * 0.55f + new Vector3(0, 0.1f, 0);
            nose.Transform.EulerAngles = Transform.EulerAngles;
        }
    }
}
