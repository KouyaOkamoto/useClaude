// 弾: 戦車が Velocity を決めて飛ばす。的に当たったら両方消える。壁に当たるか、life 秒たったら消える
// （プレハブの子の Glow も、Instantiate でいっしょに作られて、Destroy でいっしょに消える）
public class Bullet : Behaviour
{
    public float life = 1.5f;

    public override void Update()
    {
        life -= Time.DeltaTime;
        if (life <= 0) Destroy(GameObject);
    }

    public override void OnTrigger(GameObject other)
    {
        if (other.Tag == "Target")
        {
            Destroy(other);
            Destroy(GameObject);
            Audio.Play(Sound.Hit);
        }
        else if (other.Tag == "Wall") Destroy(GameObject);
    }
}
