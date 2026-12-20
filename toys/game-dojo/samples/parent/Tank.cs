// 戦車: 矢印キー（WASD）で走る・Z / X で砲台を回す・Space で撃つ
// 荷物（Box）に触れると SetParent で自分の子にして頭の上に乗せて運ぶ。C で下ろす。GOAL に運ぶと届けたことになる
public class Tank : Behaviour
{
    public float speed = 120;
    public float turn = 150;        // 砲台が回る速さ（度 / 秒）
    public float bullet = 320;    // 弾の速さ

    Rigidbody? rb;
    Transform? turret;
    Transform? muzzle;
    GameObject? carrying; // 頭の上に乗せている荷物
    Label? info;
    int delivered;
    int total;

    public override void Start()
    {
        rb = GetComponent<Rigidbody>();
        turret = Transform.Find("Turret");               // 子は Transform.Find で名前から探す
        muzzle = Transform.Find("Turret/Barrel/Muzzle"); // 孫やその先は「/」でつなぐ
        info = Find("Info")?.GetComponent<Label>();
        total = FindAllWithTag("Box").Count;
        Show();
    }

    public override void Update()
    {
        rb!.Velocity = new Vector2(Input.Horizontal, Input.Vertical).Normalized * speed;
        // 砲台は戦車の子なので、戦車が走るといっしょに動く。Rotation は戦車から見た角度
        if (Input.GetKey(Key.Z)) turret!.Rotation -= turn * Time.DeltaTime;
        if (Input.GetKey(Key.X)) turret!.Rotation += turn * Time.DeltaTime;
        if (Input.GetKeyDown(Key.Space)) Fire();
        if (Input.GetKeyDown(Key.C)) Drop();
    }

    void Fire()
    {
        // 砲口（Muzzle）のワールドの位置から、砲台の中心 → 砲口の向きに撃つ
        Vector2 from = muzzle!.WorldPosition;
        Vector2 dir = (from - (Vector2)turret!.WorldPosition).Normalized;
        var shot = Instantiate("Bullet", from);
        shot.GetComponent<Rigidbody>()!.Velocity = dir * bullet;
        Audio.Play(Sound.Shoot);
    }

    public override void OnTrigger(GameObject other)
    {
        if (other.Tag == "Box" && carrying == null)
        {
            carrying = other;
            // false: 見た目の位置を保たずに、親（戦車）から見た値をそのまま使う → すぐ下で頭の上に置く
            other.Transform.SetParent(Transform, false);
            other.Transform.Position = new Vector2(0, -34);
            Audio.Play(Sound.Coin);
        }
        else if (other.Tag == "Goal" && carrying != null)
        {
            Destroy(carrying); // 子を Destroy しても、親（戦車）はそのまま
            carrying = null;
            delivered++;
            Audio.Play(Sound.Select);
            Show();
        }
    }

    void Drop()
    {
        if (carrying == null) return;
        // 親を外す。2 つめを省くと（true）見た目の位置はそのまま。いまの頭の上に置いていく
        carrying.Transform.SetParent(null);
        carrying = null;
    }

    void Show()
    {
        if (info == null) return;
        info.Text = delivered == total ? "ぜんぶ届けた！"
            : $"荷物 {delivered} / {total}   矢印: 走る  Z X: 砲台  Space: 撃つ  C: 下ろす";
    }
}
