// トゲ: 触れたものが IDamageable なら（プレイヤーでも敵でも）ダメージ。相手のクラスを知らなくてよい
public class Spikes : Behaviour
{
    public int damage = 1;

    public override void OnTrigger(GameObject other)
    {
        other.GetComponent<IDamageable>()?.TakeDamage(damage);
    }
}
