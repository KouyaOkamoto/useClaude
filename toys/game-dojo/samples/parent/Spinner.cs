// くるくる回る。子は親といっしょに回るので、「軌道」の空のオブジェクトを回すと、その子（惑星）が周りを回る
public class Spinner : Behaviour
{
    public float speed = 60; // 1 秒に回る角度（度）

    public override void Update()
    {
        Transform.Rotation += speed * Time.DeltaTime; // Rotation は親から見た角度
    }
}
