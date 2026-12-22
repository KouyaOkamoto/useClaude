// ルール（Game Mode の「ルール」のプレハブに付いている）。どのシーンにも置いていないのに、シーンが始まると自動で 1 つ作られる。
// 取ったコインとやりなおしの回数を数えて、プレイヤーが落ちたら出しなおす
public class Rules : Behaviour
{
    public float wait = 0.6f; // 落ちてから出しなおすまでの秒数
    public int total = 4;     // コインの数

    readonly HashSet<string> taken = new(); // 取ったコイン（部屋を出入りしても、また出てこないように）
    int misses;
    bool waiting;

    // 部屋が変わっても残す。次の部屋では、残っているこれがそのまま使われる（2 つにはならない）
    public override void Start() => DontDestroyOnLoad(GameObject);

    public override void Update()
    {
        // プレイヤーは Kill Z（シーンの設定）で消える。いなくなったら、少し待って PlayerStart から出しなおす
        if (GameMode.Player == null && !waiting)
        {
            waiting = true;
            misses++;
            Audio.Play(Sound.Hit);
            SetTimer(wait, () => { waiting = false; GameMode.Respawn(); });
        }
        var text = taken.Count >= total ? "ぜんぶ集めた！" : $"コイン {taken.Count} / {total}";
        GetComponent<Label>()!.Text = $"{text}　やりなおし {misses}";
    }

    public bool IsTaken(string coin) => taken.Contains(coin);
    public void Take(string coin) => taken.Add(coin);

    // どのスクリプトからでも Rules.Get() で使える
    public static Rules? Get() => GameMode.Current?.GetComponent<Rules>();
}
