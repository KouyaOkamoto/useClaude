// ダメージを受けられるもの（インターフェース）。Player・Enemy・Crate がこれを実装する。
// 種類が違っても GetComponent<IDamageable>() や FindAllOfType<IDamageable>() で探して、同じ TakeDamage で呼べる
public interface IDamageable
{
    void TakeDamage(int amount);
}
