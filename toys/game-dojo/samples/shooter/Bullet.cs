// 弾: Rigidbody の Velocity で上へ飛ぶ（プレハブで決めてある）。敵に当たったら両方消える
public class Bullet : Behaviour
{
    public override void Update()
    {
        if (Transform.Position.Y < -20) Destroy(GameObject); // 画面の外に出たら消す
    }

    public override void OnTrigger(GameObject other)
    {
        if (other.Tag != "Enemy") return;
        Destroy(other);
        Destroy(GameObject);
        Audio.Play(Sound.Hit);
        Find("Ship")?.GetComponent<Ship>()?.AddScore(100);
    }
}
