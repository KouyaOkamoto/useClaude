// カメラ: target（名前）の後ろ上の、決まった位置から追いかけて、target を見る
public class FollowCamera : Behaviour
{
    public string target = "Player";
    public Vector3 offset = new Vector3(0, 5, -8); // target から見たカメラの位置
    public float smooth = 4;                        // 大きいほど、すぐに追いつく

    GameObject? t;

    public override void Start()
    {
        t = Find(target);
        if (t != null) Transform.Position = t.Transform.Position + offset;
    }

    public override void Update()
    {
        if (t == null) return;
        Transform.Position = Vector3.Lerp(Transform.Position, t.Transform.Position + offset, smooth * Time.DeltaTime);
        Transform.LookAt(t.Transform.Position);
    }
}
