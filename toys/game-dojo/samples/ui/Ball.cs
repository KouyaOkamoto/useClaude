// 降ってくるボール（プレハブ）。画面の下に出たら消える
public class Ball : Behaviour
{
    public override void Update()
    {
        if (Transform.Position.Y > Screen.Height + 20) Destroy(GameObject);
    }
}
