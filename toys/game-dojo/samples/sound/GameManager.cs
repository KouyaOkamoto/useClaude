// BGM を鳴らす。Z で止める・鳴らす、X で音量を変える。下に BGM と噴水までの距離を出す
public class GameManager : Behaviour
{
    static readonly float[] Volumes = { 0.6f, 0.3f, 1f };

    int level;
    Label? status;
    GameObject? player;
    GameObject? fountain;

    public override void Start()
    {
        status = Find("Status")?.GetComponent<Label>();
        player = Find("Player");
        fountain = Find("Fountain");
        // くり返し鳴る BGM。シーンを切りかえても続く
        Audio.PlayMusic("bgm", Volumes[level]);
    }

    public override void Update()
    {
        if (Input.GetKeyDown(Key.Z))
        {
            if (Audio.Music == "") Audio.PlayMusic("bgm", Volumes[level]);
            else Audio.StopMusic(1);  // 1 秒かけて小さくして止める
        }
        if (Input.GetKeyDown(Key.X))
        {
            level = (level + 1) % Volumes.Length;
            Audio.MusicVolume = Volumes[level];
        }
        if (status == null || player == null || fountain == null) return;
        string music = Audio.Music == "" ? "止めている" : $"{Audio.Music}（音量 {MathF.Round(Audio.MusicVolume * 100)}%）";
        float d = Vector3.Distance(player.Transform.Position, fountain.Transform.Position);
        status.Text = $"BGM: {music}   噴水まで {MathF.Round(d)}";
    }
}
