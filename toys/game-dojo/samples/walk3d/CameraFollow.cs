// カメラ: target（名前）の後ろの、少し高い所から追いかける
public class CameraFollow : Behaviour
{
    public string target = "Player";
    public float distance = 7;  // どれだけ後ろか
    public float height = 4;    // どれだけ高いか
    public float smooth = 5;    // 大きいほど、すぐに追いつく

    GameObject? t;

    public override void Start()
    {
        t = Find(target);
        if (t != null) Transform.Position = Goal();
    }

    public override void Update()
    {
        if (t == null) return;
        // 行きたい所へ、少しずつ近づく（急に動かないように）
        Transform.Position = Vector3.Lerp(Transform.Position, Goal(), smooth * Time.DeltaTime);
        Transform.LookAt(t.Transform.Position + new Vector3(0, 0.5f, 0));
    }

    // target の向きの、後ろで上
    Vector3 Goal() => t!.Transform.Position - t.Transform.Forward * distance + new Vector3(0, height, 0);
}
