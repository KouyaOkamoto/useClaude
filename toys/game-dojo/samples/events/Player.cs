// プレイヤー: 矢印キーで動いて、スペースでまわりにボム。HP が変わった・やられたことをイベントで知らせる
public class Player : Behaviour, IDamageable
{
    public float speed = 160;
    public int maxHp = 5;
    public float bombRange = 70;

    // ほかのスクリプトに知らせるイベント（Hud・Enemy が += や Add で登録する）
    public Event<int, int> HealthChanged = new();  // いまの HP と最大の HP
    public Event Died = new();

    int hp;
    float safeUntil;  // この時間（Time.Elapsed）まではダメージを受けない
    bool dead;
    Rigidbody? rb;
    Shape? shape;

    public override void Start()
    {
        hp = maxHp;
        rb = GetComponent<Rigidbody>();
        shape = GetComponent<Shape>();
    }

    public override void Update()
    {
        if (dead)
        {
            rb!.Velocity = Vector2.Zero;
            return;
        }
        rb!.Velocity = new Vector2(Input.Horizontal, Input.Vertical).Normalized * speed;
        // ダメージを受けたあとの無敵の間は点滅
        bool blink = Time.Elapsed < safeUntil && (int)(Time.Elapsed * 10) % 2 == 0;
        shape!.Color = blink ? Color.White : new Color(79, 195, 247);
        if (Input.GetKeyDown(Key.Space)) Bomb();
    }

    void Bomb()
    {
        Debug.DrawBox(Transform.Position, new Vector2(bombRange * 2, bombRange * 2), Color.Orange, 0.15f);
        Audio.Play(Sound.Explode);
        // IDamageable を実装したものを全部探す（敵でも箱でも同じ呼び方でダメージを与えられる）
        foreach (var d in FindAllOfType<IDamageable>())
        {
            if (ReferenceEquals(d, this)) continue;
            var c = (Component)d;  // IDamageable はスクリプト（Component）が実装しているので、位置が取れる
            if (Vector3.Distance(c.Transform.Position, Transform.Position) <= bombRange) d.TakeDamage(1);
        }
    }

    public void TakeDamage(int amount)
    {
        if (dead || Time.Elapsed < safeUntil) return;
        hp = Math.Max(0, hp - amount);
        safeUntil = Time.Elapsed + 1;
        Audio.Play(Sound.Hit);
        HealthChanged.Invoke(hp, maxHp);  // 登録した全員に知らせる
        if (hp == 0)
        {
            dead = true;
            shape!.Color = Color.Gray;
            Died.Invoke();
        }
    }
}
