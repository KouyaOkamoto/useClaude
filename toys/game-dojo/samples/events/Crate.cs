// 箱: ボムを当てると壊れる。Enemy とは別のクラスでも、IDamageable を実装しているので同じように探して呼べる
public class Crate : Behaviour, IDamageable
{
    public int points = 10;

    public Event<int> Broken = new();  // 壊れたとき（もらえる点）

    public void TakeDamage(int amount)
    {
        if (GameObject.IsDestroyed) return;
        Broken.Invoke(points);
        Destroy(GameObject);
    }
}
