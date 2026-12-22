// エンジン本体: シーンの読み込み、毎フレームの処理、当たり判定、描画命令、再生中のインスペクター用の値。
// C++ 版（cpp/engine.cpp）と同じ動きにする。シーンの形と命令の形は README.md を参照。
//
// 1 フレームの流れ: 入力 → Start（まだのもの）→ UI のボタン（OnClick）→ Update → タイマー
//                  → 物理（Rigidbody を動かす・当たり判定・OnCollision / OnTrigger → 離れたものの OnCollisionExit / OnTriggerExit → Kill Z）
//                  → カメラが追いかける（揺れも減らす）→ Destroy されたものを消す → （LoadScene されていれば）シーンを切りかえる
//                  → 描画命令を作る（Debug.DrawLine などはいちばん最後）
using System.Globalization;
using System.Reflection;
using System.Text;

namespace GameDojo;

enum Op { Clear = 1, Rect, Ellipse, Text, Sound, Beep, View, Light, Mesh, Cam2D, Image, Line, Line3, Stats, Play, Voice, Stop }

// シーンの文字列から読んだ 1 オブジェクト分の設計図（シーンのオブジェクトとプレハブの両方）
sealed class ObjectDef
{
    public int Id;
    public string Name = "", Tag = "";
    public bool Active = true;
    public float X, Y, Rot, SX = 1, SY = 1, Z, RX, RY, SZ = 1;
    public int Anchor, Stretch;                          // AN 行
    public int Parent;                                   // 親の id（0 なら親なし）
    public readonly List<ObjectDef> Kids = new();        // プレハブの子孫（プレハブのいちばん上だけが持つ）
    public string[]? Shape, Label, Collider, Rigidbody, Mesh, Light, Camera, Sprite, Flipbook, Tilemap, Button, Bar, Audio; // それぞれの行の値（先頭の記号を除く）
    public bool PlayerStart;                             // PS 行
    public readonly List<(string Script, List<(string Field, string Value)> Fields)> Scripts = new();
}

// シーン 1 つ分（名前・背景色・最初にあるオブジェクト）
sealed class SceneDef
{
    public string Name = "";
    public Color Background = Color.Black;
    public float GravityScale = 1;  // 重力の倍率
    public bool KillZOn;            // Kill Z を使うか
    public float KillZ;
    public string PlayerPrefab = "", ModePrefab = ""; // Game Mode（"" なら出さない）
    public readonly List<ObjectDef> Objects = new();
}

static class Scene
{
    static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

    // ---- 入力と時間 ----
    internal static uint KeysDown, KeysPressed;
    internal static Vector2 Mouse;
    internal static int MouseFlags;
    internal static Vector2 Stick;
    internal static bool MouseOverUI;
    static bool mouseWasDown;      // 前のフレームでマウスを押していたか（離した瞬間を知るため）
    static Button? pressedButton;  // ボタンの上で押し始めたもの（離すまで）
    static bool uiCapture;         // ボタンの上で押し始めてから離すまで（ゲームにマウスを渡さない）
    // 入力アクション（E 行）。Keys / Neg はキーのビット、Stick は 0 なし / 1 左スティックの X / 2 Y
    sealed class ActionDef { public string Name = ""; public bool Axis; public uint Keys, Neg; public int Stick; public float Value; public bool Held, Was, Pressed; }
    static readonly List<ActionDef> actions = new();
    internal static float DeltaTime, Elapsed;
    internal static int Frames;
    internal static RandomStream Rng = new(1);

    // ---- スクリプトの型（コンパイルしたアセンブリから） ----
    internal static Dictionary<string, Type> ScriptTypes = new();

    // ---- シーン ----
    static Color background = Color.Black;
    internal static bool Is3D;                                // D 行が 3 なら 3D のプロジェクト
    static readonly List<SceneDef> scenes = new();
    static SceneDef? current;
    static string? pendingScene;                              // LoadScene で次に読むシーン（フレームの終わりに切りかえる）
    static readonly Dictionary<string, ObjectDef> prefabs = new();
    static readonly Dictionary<int, ObjectDef> prefabOf = new();  // プレハブの中の id → そのプレハブのいちばん上
    static readonly List<GameObject> objects = new();
    static readonly List<GameObject> added = new();          // このフレームに作られたもの（次の Start で加わる）
    static readonly List<Behaviour> pendingStart = new();
    // いま触れている組（前のフレームと、このフレーム）。並びは見つけた順（離れたときに呼ぶ順を C++ 版とそろえる）
    sealed record Contact(long Key, GameObject A, GameObject B, bool Trigger);
    static List<Contact> contacts = new(), nextContacts = new();
    static HashSet<long> contactKeys = new(), nextKeys = new();
    // シーンの設定（N 行）。スクリプトから Physics.GravityScale などで変えられる
    internal static float GravityScale = 1, KillZ;
    internal static bool KillZOn;
    static int nextId = 100000;
    internal static string Error = "";

    // ---- コリジョンのレイヤー（X 行）と、レイヤーの組ごとの応答（Y 行。0 ぶつかる / 1 重なるだけ / 2 無視） ----
    const int MaxLayers = 32;
    static readonly List<string> layerNames = new() { "Default" };
    // インポートした画像（Q 行の順。IMAGE 命令ではこの番号でさす）
    static readonly List<(string Name, int W, int H)> images = new();
    // アニメ（K 行）: 名前・画像・1 秒のコマ数・くり返すか・コマ（画像の中の範囲）
    sealed class AnimDef { public string Name = "", Image = ""; public float Fps = 8; public bool Loop = true; public List<Rect> Frames = new(); }
    static readonly List<AnimDef> anims = new();
    static readonly byte[] response = new byte[MaxLayers * MaxLayers];

    // ---- タイマー（Behaviour.SetTimer） ----
    sealed class TimerEntry
    {
        public int Id;
        public Behaviour Owner = null!;
        public float Remain, Interval;
        public bool Loop, Dead;
        public Action Fn = null!;
    }
    static readonly List<TimerEntry> timers = new();
    static int nextTimer = 1;

    // ---- Tween ----
    internal enum TweenKind { Move, Rotate, Scale, Color, Value }
    sealed class TweenEntry
    {
        public int Id;
        public GameObject? Target;          // Move など。Destroy されたら止まる
        public Behaviour? Owner;            // 作ったスクリプト（エラーの説明・Value の止まる条件）
        public TweenKind Kind;
        public Vector3 From, To;            // Rotate は Z、Value は X
        public Color FromColor, ToColor;
        public float Duration, Elapsed, DelayLeft;
        public Ease Ease;
        public int Loops = 1, Played;       // Loops: 全部で何回（-1 でずっと）
        public bool Yoyo, Started, Fresh = true, Dead;
        public Action<float>? Set;
        public Action? Done;
    }
    static readonly List<TweenEntry> tweens = new();
    static int nextTween = 1;
    static Behaviour? running; // いま呼んでいるスクリプト

    // ---- 音（SND 行の音・鳴っている音） ----
    static readonly List<(string Name, float Dur)> clips = new();
    sealed class VoiceEntry
    {
        public int Id, Clip;
        public float Scale = 1, Pitch = 1;  // Scale: Play で渡した音量（AudioSource のものは、さらに Source.Volume をかける）
        public bool Loop, Music;
        public double End;                   // 鳴り終わる時刻（Elapsed。くり返しはずっと）
        public AudioSource? Source;          // AudioSource が鳴らしたもの（消えたら止める・距離で小さくする）
        public bool Main;                    // Source.Play() のもの（Source.Pitch についていく）
        public Vector3? At;                  // Audio.PlayAt の位置
        public float SentVolume = -1, SentPan, SentPitch = 1;
    }
    static readonly List<VoiceEntry> voices = new();
    static int nextVoice = 1;
    const int MaxVoices = 32;
    static VoiceEntry? music;
    internal static float MusicVolume = 1;

    // ---- カメラの切りかえ（Camera.SwitchTo） ----
    record struct Pose(Vector3 Pos, Vector3 Rot, float Fov, float Ortho = 0); // Ortho: 正投影なら、画面の上半分に入る長さ（0 なら透視）
    static float shakeStrength, shakeTime, shakeLeft; // Camera.Shake

    // ---- デバッグ描画（Debug.DrawLine など）。Kind 0 線 / 1 箱 / 2 文字 ----
    sealed class DebugDraw { public int Kind; public Vector3 A, B; public string Text = ""; public int Color; public float Left; }
    static readonly List<DebugDraw> debugDraws = new();
    const int MaxDebugDraws = 4096;
    static Camera? viewOverride;
    static Pose? blendFrom;
    static float blendTime, blendElapsed;

    // ---- セーブ（Save.SetInt など）。再生を止めても残すため、変わったら JS に渡す ----
    internal static readonly Dictionary<string, string> SaveData = new();
    internal static bool SaveDirty;
    // セーブのスロット: スロット 0 のキーはそのまま（"@" で始まるものだけ "@0:"）、ほかは "@番号:キー" で SaveData に入れる
    internal const int MaxSlot = 99;
    internal static int SaveSlot;
    // 画面の大きさ（SCREEN 行）と、Stat 表示
    internal static int ScreenW = 480, ScreenH = 360;
    internal static bool ShowStats;
    static double scriptMs, physicsMs;

    // ---- 描画命令 ----
    const int MaxCmds = 1 << 17, MaxText = 1 << 16;
    internal static readonly double[] Cmds = new double[MaxCmds];
    internal static int Count, Overflow;
    internal static readonly StringBuilder Texts = new();

    internal static void ResetBuffer() { Count = 0; Overflow = 0; Texts.Clear(); }

    internal static void Put(Op op, params double[] args)
    {
        if (Count + 1 + args.Length > MaxCmds) { Overflow++; return; }
        Cmds[Count++] = (int)op;
        foreach (var a in args) Cmds[Count++] = a;
    }
    static void PutText(string s, double x, double y, double size, double color, double align)
    {
        if (Texts.Length + s.Length > MaxText) { Overflow++; return; }
        Put(Op.Text, x, y, size, color, align, Texts.Length, s.Length);
        Texts.Append(s);
    }

    // ================= 文字列の形 =================

    internal static string Escape(string s) => s.Replace("\\", "\\\\").Replace("\t", "\\t").Replace("\n", "\\n");
    internal static string Unescape(string s)
    {
        if (s.IndexOf('\\') < 0) return s;
        var sb = new StringBuilder();
        for (int i = 0; i < s.Length; i++)
        {
            if (s[i] != '\\' || i + 1 >= s.Length) { sb.Append(s[i]); continue; }
            var c = s[++i];
            sb.Append(c == 't' ? '\t' : c == 'n' ? '\n' : c);
        }
        return sb.ToString();
    }
    static float F(string s) => float.TryParse(s, NumberStyles.Float, Inv, out var v) && float.IsFinite(v) ? v : 0;
    static int I(string s) => int.TryParse(s, NumberStyles.Integer, Inv, out var v) ? v : (int)F(s);

    // ================= 入力アクション =================
    // "Space,Z,PadA" → キーのビット（知らない名前は飛ばす）
    static uint KeyBits(string list)
    {
        uint bits = 0;
        foreach (var name in list.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            if (Enum.TryParse<Key>(name, out var k) && Enum.IsDefined(k)) bits |= 1u << (int)k;
        return bits;
    }
    internal static float Axis(Key p1, Key p2, Key p3, Key n1, Key n2, Key n3, float stick)
    {
        bool Down(Key k) => (KeysDown >> (int)k & 1) != 0;
        float v = (Down(p1) || Down(p2) || Down(p3) ? 1 : 0) - (Down(n1) || Down(n2) || Down(n3) ? 1 : 0);
        return v != 0 ? v : stick;
    }
    // 毎フレームのはじめに、アクションの値と「押しはじめ / 離した」を決める
    static void UpdateActions()
    {
        foreach (var a in actions)
        {
            float keys = ((KeysDown & a.Keys) != 0 ? 1 : 0) - ((KeysDown & a.Neg) != 0 ? 1 : 0);
            float stick = a.Stick == 1 ? Stick.X : a.Stick == 2 ? Stick.Y : 0;
            a.Value = keys != 0 ? keys : stick;
            a.Was = a.Held;
            a.Held = a.Value != 0;
            // 1 フレームの間に押して離した（Held にならなかった）ときも「押しはじめ」にする
            a.Pressed = !a.Was && (a.Held || (KeysPressed & (a.Keys | a.Neg)) != 0);
        }
    }
    internal static int ActionIndex(string name)
    {
        for (int i = 0; i < actions.Count; i++) if (actions[i].Name == name) return i;
        throw new ArgumentException(actions.Count == 0
            ? $"入力アクション「{name}」がありません（何も選んでいないときのインスペクター →「入力」で作ります）"
            : $"入力アクション「{name}」がありません（プロジェクトの設定の「入力」にある名前を書きます。いまあるのは {string.Join("・", actions.Select(a => a.Name))}）");
    }
    internal static bool ActionHeld(int i) => actions[i].Held;
    internal static bool ActionDown(int i) => actions[i].Pressed;
    internal static bool ActionUp(int i) => actions[i].Was && !actions[i].Held;
    internal static float ActionValue(int i) => actions[i].Value;
    static string Fmt(float v) => v.ToString("R", Inv);

    // フィールドの値 ←→ 文字列（型ごと）
    internal static string TypeName(Type t) =>
        t == typeof(float) ? "float" : t == typeof(int) ? "int" : t == typeof(bool) ? "bool" : t == typeof(string) ? "string" :
        t == typeof(Color) ? "Color" : t == typeof(Vector2) ? "Vector2" : t == typeof(Vector3) ? "Vector3" : "";
    internal static object ParseValue(Type t, string s)
    {
        if (t == typeof(float)) return F(s);
        if (t == typeof(int)) return I(s);
        if (t == typeof(bool)) return s == "1" || s == "true";
        if (t == typeof(string)) return Unescape(s);
        if (t == typeof(Color)) return new Color(I(s));
        if (t == typeof(Vector2)) { var p = s.Split(','); return new Vector2(F(p[0]), p.Length > 1 ? F(p[1]) : 0); }
        if (t == typeof(Vector3)) { var p = s.Split(','); return new Vector3(F(p[0]), p.Length > 1 ? F(p[1]) : 0, p.Length > 2 ? F(p[2]) : 0); }
        throw new ArgumentException(t.Name);
    }
    internal static string FormatValue(object? v) => v switch
    {
        float f => Fmt(f),
        int i => i.ToString(Inv),
        bool b => b ? "1" : "0",
        string s => Escape(s),
        Color c => c.Rgb.ToString(Inv),
        Vector2 p => Fmt(p.X) + "," + Fmt(p.Y),
        Vector3 p => Fmt(p.X) + "," + Fmt(p.Y) + "," + Fmt(p.Z),
        _ => "",
    };

    internal static IEnumerable<FieldInfo> ScriptFields(Type t) =>
        t.GetFields(BindingFlags.Public | BindingFlags.Instance).Where(f => !f.IsInitOnly && TypeName(f.FieldType) != "");

    // スクリプトの一覧（インスペクター用）: B 名前 / F フィールド 型 初期値
    internal static string DescribeScripts()
    {
        var sb = new StringBuilder();
        foreach (var (name, t) in ScriptTypes.OrderBy(p => p.Key))
        {
            sb.Append("B\t").Append(name).Append('\n');
            object? sample = null;
            try { sample = Activator.CreateInstance(t); } catch { /* コンストラクタが失敗しても、型だけは出す */ }
            foreach (var f in ScriptFields(t))
                sb.Append("F\t").Append(f.Name).Append('\t').Append(TypeName(f.FieldType)).Append('\t')
                  .Append(sample == null ? "" : FormatValue(f.GetValue(sample))).Append('\n');
        }
        return sb.ToString();
    }

    // ================= 読み込み =================

    internal static string Load(string text, int seed)
    {
        // 前の再生のオブジェクトは消えたことにする（static なフィールドに残っていても、IsDestroyed でわかるように）
        foreach (var o in objects.Concat(added)) o.IsDestroyed = true;
        objects.Clear(); added.Clear(); pendingStart.Clear(); prefabs.Clear(); prefabOf.Clear(); scenes.Clear();
        current = null; pendingScene = null;
        player = mode = null; playerFrom = modeFrom = startName = pendingStartName = "";
        SaveData.Clear(); SaveDirty = false; SaveSlot = 0;
        ScreenW = 480; ScreenH = 360; ShowStats = false; scriptMs = physicsMs = 0;
        contacts.Clear(); nextContacts.Clear(); contactKeys.Clear(); nextKeys.Clear();
        debugDraws.Clear(); shakeLeft = 0;
        GravityScale = 1; KillZOn = false; KillZ = 0;
        nextId = 100000; Frames = 0; Elapsed = 0; DeltaTime = 0;
        layerNames.Clear(); layerNames.Add("Default");
        Array.Clear(response);
        images.Clear(); anims.Clear();
        timers.Clear(); nextTimer = 1;
        tweens.Clear(); nextTween = 1; running = null;
        clips.Clear(); voices.Clear(); nextVoice = 1; music = null; MusicVolume = 1;
        viewOverride = null; blendFrom = null;
        KeysDown = KeysPressed = 0; MouseFlags = 0; Stick = default;
        MouseOverUI = mouseWasDown = uiCapture = false; pressedButton = null;
        actions.Clear();
        Rng = new RandomStream(seed);
        background = Color.Black;
        Is3D = false;
        Error = "";
        ResetBuffer();

        string start = "";
        ObjectDef? cur = null;
        SceneDef Scene0() // N 行より前に O 行があったとき（古い形）
        {
            if (scenes.Count == 0) scenes.Add(new SceneDef { Name = "Main", Background = background });
            return scenes[^1];
        }
        foreach (var raw in text.Split('\n'))
        {
            if (raw.Length == 0) continue;
            var p = raw.Split('\t');
            switch (p[0])
            {
                case "G": background = new Color(I(p[1])); if (scenes.Count > 0) scenes[^1].Background = background; break;
                case "D": Is3D = I(p[1]) == 3; break;
                case "SCREEN": ScreenW = Math.Clamp(I(p[1]), 64, 1920); ScreenH = Math.Clamp(p.Length > 2 ? I(p[2]) : 360, 64, 1920); break;
                case "M": start = Unescape(p[1]); break;
                case "N":
                    scenes.Add(new SceneDef { Name = Unescape(p[1]), Background = new Color(p.Length > 2 ? I(p[2]) : 0),
                        GravityScale = p.Length > 3 && p[3] != "" ? F(p[3]) : 1, KillZOn = p.Length > 4 && p[4] == "1", KillZ = p.Length > 5 ? F(p[5]) : 0,
                        PlayerPrefab = p.Length > 6 ? Unescape(p[6]) : "", ModePrefab = p.Length > 7 ? Unescape(p[7]) : "" });
                    break;
                case "SND": clips.Add((Unescape(p[1]), p.Length > 2 ? Math.Max(F(p[2]), 0) : 0)); break;
                case "Q": images.Add((Unescape(p[1]), p.Length > 2 ? I(p[2]) : 0, p.Length > 3 ? I(p[3]) : 0)); break;
                case "K":
                {
                    var a = new AnimDef { Name = Unescape(p[1]), Image = p.Length > 2 ? Unescape(p[2]) : "", Fps = p.Length > 3 ? F(p[3]) : 8, Loop = p.Length <= 4 || p[4] == "1" };
                    for (int i = 5; i + 3 < p.Length; i += 4) a.Frames.Add(new Rect(F(p[i]), F(p[i + 1]), F(p[i + 2]), F(p[i + 3])));
                    anims.Add(a);
                    break;
                }
                case "E":
                    actions.Add(new ActionDef { Name = Unescape(p[1]), Axis = p.Length > 2 && p[2] == "1", Keys = p.Length > 3 ? KeyBits(p[3]) : 0,
                        Neg = p.Length > 4 ? KeyBits(p[4]) : 0, Stick = p.Length > 5 ? I(p[5]) : 0 });
                    break;
                case "V": SaveData[Unescape(p[1])] = p.Length > 2 ? Unescape(p[2]) : ""; break;
                case "X":
                    layerNames.Clear();
                    foreach (var name in p.Skip(1).Take(MaxLayers)) layerNames.Add(Unescape(name));
                    if (layerNames.Count == 0) layerNames.Add("Default");
                    break;
                case "Y":
                    {
                        int a = I(p[1]), b = p.Length > 2 ? I(p[2]) : 0;
                        if (a >= 0 && b >= 0 && a < MaxLayers && b < MaxLayers)
                            response[a * MaxLayers + b] = response[b * MaxLayers + a] = (byte)Math.Clamp(p.Length > 3 ? I(p[3]) : 0, 0, 2);
                        break;
                    }
                case "O":
                case "P":
                    cur = new ObjectDef
                    {
                        Id = I(p[1]), Name = Unescape(p[2]), Tag = Unescape(p[3]), Active = p[4] == "1",
                        X = F(p[5]), Y = F(p[6]), Rot = F(p[7]), SX = F(p[8]), SY = F(p[9]),
                    };
                    if (p.Length > 13) { cur.Z = F(p[10]); cur.RX = F(p[11]); cur.RY = F(p[12]); cur.SZ = F(p[13]); }
                    if (p.Length > 14) cur.Parent = I(p[14]);
                    if (p[0] == "O") Scene0().Objects.Add(cur);
                    else if (cur.Parent != 0 && prefabOf.TryGetValue(cur.Parent, out var root)) { root.Kids.Add(cur); prefabOf[cur.Id] = root; } // プレハブの子
                    else { cur.Parent = 0; prefabs[cur.Name] = cur; prefabOf[cur.Id] = cur; }
                    break;
                case "AN": if (cur != null) { cur.Anchor = Math.Clamp(I(p[1]), 0, 8); cur.Stretch = p.Length > 2 ? Math.Clamp(I(p[2]), 0, 3) : 0; } break;
                case "S": if (cur != null) cur.Shape = p[1..]; break;
                case "L": if (cur != null) cur.Label = p[1..]; break;
                case "BN": if (cur != null) cur.Button = p[1..]; break;
                case "BR": if (cur != null) cur.Bar = p[1..]; break;
                case "AU": if (cur != null) cur.Audio = p[1..]; break;
                case "PS": if (cur != null) cur.PlayerStart = true; break;
                case "I": if (cur != null) cur.Sprite = p[1..]; break;
                case "J": if (cur != null) cur.Flipbook = p[1..]; break;
                case "U": if (cur != null) cur.Tilemap = p[1..]; break;
                case "C": if (cur != null) cur.Collider = p[1..]; break;
                case "R": if (cur != null) cur.Rigidbody = p[1..]; break;
                case "W": if (cur != null) cur.Mesh = p[1..]; break;
                case "T": if (cur != null) cur.Light = p[1..]; break;
                case "A": if (cur != null) cur.Camera = p[1..]; break;
                case "B": cur?.Scripts.Add((p[1], new())); break;
                case "F": if (cur != null && cur.Scripts.Count > 0) cur.Scripts[^1].Fields.Add((p[1], p.Length > 2 ? p[2] : "")); break;
            }
        }
        if (scenes.Count == 0) scenes.Add(new SceneDef { Name = "Main", Background = background });
        var first = scenes.FirstOrDefault(x => x.Name == start) ?? scenes[0];
        return Enter(first) ? "" : Error;
    }

    // シーンに入る: DontDestroyOnLoad していないオブジェクトを全部消して、そのシーンのオブジェクトを作る
    static bool Enter(SceneDef scene)
    {
        foreach (var o in objects.Concat(added)) if (!o.Transform.Root.GameObject.Persistent) o.IsDestroyed = true;
        Prune();
        pendingStart.RemoveAll(b => b.GameObject.IsDestroyed);
        contacts.Clear(); contactKeys.Clear();
        debugDraws.Clear(); shakeLeft = 0;
        blendFrom = null;
        current = scene;
        background = scene.Background;
        GravityScale = scene.GravityScale; KillZOn = scene.KillZOn; KillZ = scene.KillZ;
        var used = objects.Concat(added).Select(o => o.Id).ToHashSet();
        var made = new List<(ObjectDef, GameObject)>();
        foreach (var d in scene.Objects)
        {
            // 残したオブジェクトと番号がかさなるとき（同じシーンを読み直したときなど）は、新しい番号にする
            var go = Create(d, used.Contains(d.Id) ? nextId++ : d.Id);
            if (go == null) return false;
            objects.Add(go);
            made.Add((d, go));
        }
        Link(made);
        startName = pendingStartName;
        pendingStartName = "";
        return EnterGameMode();
    }

    // ---- Game Mode（シーンの設定の「プレイヤー」と「ルール」のプレハブ）----
    static GameObject? player, mode;
    static string playerFrom = "", modeFrom = ""; // player・mode を作ったプレハブの名前
    static string startName = "", pendingStartName = "";
    internal static GameObject? Player { get => player is { IsDestroyed: false } ? player : null; set => player = value; }
    internal static GameObject? Mode => mode is { IsDestroyed: false } ? mode : null;
    internal static string StartName { get => startName; set => startName = value ?? ""; }

    // シーンに入ったとき: ルールを作り、PlayerStart にプレイヤーを出す。
    // DontDestroyOnLoad で残っているもの（同じプレハブ）はそのまま使い、プレイヤーは PlayerStart に動かす
    static bool EnterGameMode()
    {
        try
        {
            if (current!.ModePrefab != "" && !(Mode != null && modeFrom == current.ModePrefab))
            {
                Destroy(Mode);
                modeFrom = current.ModePrefab;
                mode = Instantiate(modeFrom, prefabs.TryGetValue(modeFrom, out var d) ? new(d.X, d.Y, d.Z) : Vector3.Zero); // プレハブに書いた位置のまま
            }
            if (current.PlayerPrefab != "" && FindStart(startName) is { } at)
            {
                if (Player != null && playerFrom == current.PlayerPrefab)
                {
                    PutAt(player!, at);
                    if (player!.GetComponent<Rigidbody>() is { } rb) rb.Velocity = Vector3.Zero;
                }
                else SpawnPlayer(at);
            }
        }
        catch (Exception e) when (e is ArgumentException or InvalidOperationException) { Error = e.Message; return false; }
        Prune();
        objects.AddRange(added); // このフレームからかく
        added.Clear();
        return true;
    }
    static void PutAt(GameObject o, PlayerStart at)
    {
        o.Transform.WorldPosition = at.Transform.WorldPosition;
        o.Transform.WorldEulerAngles = at.Transform.WorldEulerAngles;
    }
    static GameObject SpawnPlayer(PlayerStart at)
    {
        Destroy(Player);
        player = Instantiate(playerFrom = current!.PlayerPrefab, at.Transform.WorldPosition);
        PutAt(player, at);
        return player;
    }
    // 名前の PlayerStart。"" か、見つからないときは、いちばん上の有効なもの
    static PlayerStart? FindStart(string name)
    {
        var list = Alive().Where(o => o.ActiveInHierarchy).Select(o => o.GetComponent<PlayerStart>()).OfType<PlayerStart>().ToList();
        if (name != "")
        {
            if (list.FirstOrDefault(s => s.GameObject.Name == name) is { } hit) return hit;
            Console.WriteLine($"PlayerStart「{name}」がシーン「{CurrentScene}」にありません{(list.Count > 0 ? $"（かわりに「{list[0].GameObject.Name}」から始めます）" : "")}");
        }
        return list.FirstOrDefault();
    }
    internal static GameObject Respawn(string? name)
    {
        if (current == null || current.PlayerPrefab == "") throw new InvalidOperationException($"シーン「{CurrentScene}」の「プレイヤー」のプレハブが決まっていません（何も選んでいないときのインスペクターの Game Mode で選びます）");
        var at = FindStart(name ?? startName) ?? throw new InvalidOperationException($"シーン「{CurrentScene}」に PlayerStart がありません（ヒエラルキーの ＋ から置きます）");
        return SpawnPlayer(at);
    }

    // シーンやプレハブの設計図の親子（Parent は設計図の id）を、作ったオブジェクトにつなぐ
    static void Link(List<(ObjectDef Def, GameObject Obj)> made)
    {
        var byId = new Dictionary<int, GameObject>();
        foreach (var (d, go) in made) byId.TryAdd(d.Id, go);
        foreach (var (d, go) in made)
        {
            if (d.Parent == 0 || d.Parent == d.Id || !byId.TryGetValue(d.Parent, out var p)) continue;
            if (IsInside(p.Transform, go.Transform)) continue; // 輪になっている設計図は、つながない
            go.Transform.parent = p.Transform;
            p.Transform.children.Add(go.Transform);
        }
    }

    // t が root か、その子孫か
    static bool IsInside(Transform t, Transform root)
    {
        for (var x = t; x != null; x = x.parent) if (x == root) return true;
        return false;
    }

    // Destroy したものを一覧から外す（親の子の一覧からも）
    static void Prune()
    {
        foreach (var o in objects.Concat(added))
        {
            if (!o.IsDestroyed || o.Transform.parent is not { } p) continue;
            p.children.Remove(o.Transform);
            o.Transform.parent = null;
        }
        objects.RemoveAll(o => o.IsDestroyed);
        added.RemoveAll(o => o.IsDestroyed);
    }

    internal static void SetParent(Transform t, Transform? parent, bool keepWorld)
    {
        if (t.GameObject.IsDestroyed || t.parent == parent) return;
        if (parent != null)
        {
            if (parent.GameObject.IsDestroyed) throw new ArgumentException($"「{parent.GameObject.Name}」は Destroy されているので、親にできません");
            if (IsInside(parent, t))
                throw new ArgumentException(parent == t ? $"「{t.GameObject.Name}」を自分の子にはできません"
                    : $"「{t.GameObject.Name}」を、自分の子孫の「{parent.GameObject.Name}」の子にはできません");
        }
        t.World(out var wp, out var we, out var ws);
        t.parent?.children.Remove(t);
        t.parent = parent;
        parent?.children.Add(t);
        if (!keepWorld) return;
        t.WorldEulerAngles = we;
        if (parent != null)
        {
            var ps = parent.WorldScale;
            static float Div(float a, float b) => MathF.Abs(b) < 1e-12f ? 0 : a / b;
            t.Scale = new(Div(ws.X, ps.X), Div(ws.Y, ps.Y), Div(ws.Z, ps.Z));
        }
        else t.Scale = ws;
        t.WorldPosition = wp;
    }

    static GameObject? Create(ObjectDef d, int id)
    {
        var go = new GameObject { Id = id, Name = d.Name, Tag = d.Tag, Active = d.Active };
        go.Transform.Position = new(d.X, d.Y, d.Z);
        go.Transform.EulerAngles = new(d.RX, d.RY, d.Rot);
        go.Transform.Scale = new(d.SX, d.SY, d.SZ);
        go.Transform.Anchor = (Anchor)d.Anchor; go.Transform.Stretch = (Stretch)d.Stretch;
        if (d.Shape is { } s)
            go.Add(new Shape { Kind = (ShapeKind)I(s[0]), Size = new(F(s[1]), F(s[2])), Color = new Color(I(s[3])), Order = I(s[4]), Screen = s.Length > 5 && s[5] == "1" });
        if (d.Label is { } l)
            go.Add(new Label { Size = F(l[0]), Color = new Color(I(l[1])), Order = I(l[2]), Align = (TextAlign)I(l[3]), Text = l.Length > 4 ? Unescape(l[4]) : "", Screen = l.Length > 5 && l[5] == "1" });
        if (d.Button is { } bn)
        {
            string At(int i) => i < bn.Length ? bn[i] : "";
            var b = new Button { Interactable = At(0) != "0" };
            if (At(1) != "") b.NormalColor = new Color(I(At(1)));
            if (At(2) != "") b.HoverColor = new Color(I(At(2)));
            if (At(3) != "") b.PressedColor = new Color(I(At(3)));
            if (At(4) != "") b.DisabledColor = new Color(I(At(4)));
            go.Add(b);
        }
        if (d.Bar is { } br)
        {
            string At(int i) => i < br.Length ? br[i] : "";
            var b = new Bar { Size = new(F(At(1) == "" ? "120" : At(1)), F(At(2) == "" ? "12" : At(2))), Direction = (BarDirection)Math.Clamp(I(At(5) == "" ? "0" : At(5)), 0, 3),
                Order = At(6) == "" ? 100 : I(At(6)), Screen = At(7) != "0" };
            b.Value = F(At(0) == "" ? "1" : At(0));
            if (At(3) != "") b.FillColor = new Color(I(At(3)));
            if (At(4) != "") b.BackColor = new Color(I(At(4)));
            go.Add(b);
        }
        if (d.Audio is { } au)
        {
            string At(int i) => i < au.Length ? au[i] : "";
            float Or(int i, float def) => At(i) == "" ? def : F(At(i));
            var a = new AudioSource { Volume = Or(1, 1), Pitch = Or(2, 1), Loop = At(3) == "1", PlayOnStart = At(4) == "1", Spatial = At(5) == "1",
                MinDistance = Or(6, Is3D ? 2 : 100), MaxDistance = Or(7, Is3D ? 30 : 600) };
            a.SetClipUnchecked(Unescape(At(0)));
            go.Add(a);
        }
        if (d.Sprite is { } sp)
        {
            string At(int i) => i < sp.Length ? sp[i] : "0";
            var s2 = new Sprite { Size = new(F(At(1)), F(At(2))), Color = new Color(I(At(3))), Order = I(At(4)), FlipX = At(5) == "1", FlipY = At(6) == "1",
                Region = new Rect(F(At(7)), F(At(8)), F(At(9)), F(At(10))), Screen = At(11) == "1" };
            s2.SetImageUnchecked(Unescape(sp[0]));
            go.Add(s2);
        }
        if (d.Flipbook is { } fbd)
        {
            var fb = new Flipbook { Speed = fbd.Length > 1 ? F(fbd[1]) : 1, AutoPlay = fbd.Length <= 2 || fbd[2] == "1" };
            fb.current = fbd.Length > 0 ? Unescape(fbd[0]) : "";
            go.Add(fb);
            if (FindAnim(fb.current) is { } an)
            {
                fb.playing = fb.AutoPlay;
                ApplyFrame(fb, an); // 止まっていても最初のコマを見せる
            }
        }
        if (d.Tilemap is { } tmd)
        {
            string At(int i) => i < tmd.Length ? tmd[i] : "0";
            var tm = new Tilemap { TileSize = new(F(At(1)), F(At(2))), Order = I(At(5)), Solid = At(6) == "1",
                LayerIndex = Math.Clamp(I(At(7)), 0, layerNames.Count - 1) };
            tm.SetImageUnchecked(Unescape(tmd[0]));
            ResizeTiles(tm, I(At(3)), I(At(4)));
            if (tmd.Length > 8) ParseTiles(tm.tiles, tmd[8]);
            go.Add(tm);
        }
        if (d.Collider is { } c)
            go.Add(new Collider { Kind = (ColliderKind)I(c[0]), Size = new(F(c[1]), F(c[2]), c.Length > 4 ? F(c[4]) : 32), IsTrigger = c[3] == "1",
                LayerIndex = c.Length > 5 ? Math.Clamp(I(c[5]), 0, layerNames.Count - 1) : 0, Friction = c.Length > 6 ? F(c[6]) : 0 });
        if (d.Rigidbody is { } r)
            go.Add(new Rigidbody { Velocity = new(F(r[0]), F(r[1]), r.Length > 4 ? F(r[4]) : 0), Gravity = F(r[2]), Bounciness = F(r[3]), Drag = r.Length > 5 ? F(r[5]) : 0 });
        if (d.Mesh is { } m)
            go.Add(new Mesh { Kind = (MeshKind)I(m[0]), Color = new Color(I(m[1])) });
        if (d.Light is { } lt)
            go.Add(new Light { Color = new Color(I(lt[0])), Intensity = F(lt[1]) });
        if (d.Camera is { } cam)
        {
            string At(int i) => i < cam.Length ? cam[i] : "";
            var cm = new Camera { Fov = F(cam[0]), Near = F(cam[1]), Far = F(cam[2]) };
            if (cam.Length > 3)
            {
                cm.Offset = new(F(At(4)), F(At(5)), F(At(6)));
                cm.Lag = F(At(7));
                cm.LookAtTarget = At(8) != "0";
                cm.LimitBounds = At(9) == "1";
                cm.BoundsMin = new(F(At(10)), F(At(11)));
                cm.BoundsMax = new(F(At(12)), F(At(13)));
                cm.Orthographic = At(14) == "1";
                if (At(15) != "") cm.OrthoWidth = F(At(15));
                cm.FollowName = Unescape(At(3)); // Offset などを入れたあと（Target の setter は使わない）
            }
            go.Add(cm);
        }
        if (d.PlayerStart) go.Add(new PlayerStart());
        foreach (var (script, fields) in d.Scripts)
        {
            if (!ScriptTypes.TryGetValue(script, out var t))
            {
                Error = $"「{d.Name}」に付いているスクリプト {script} が見つかりません（クラス名とスクリプト名は同じにします）";
                return null;
            }
            Behaviour b;
            try { b = (Behaviour)Activator.CreateInstance(t)!; }
            catch (Exception e) { Error = Describe(e, $"{script} のコンストラクタ（{d.Name}）"); return null; }
            foreach (var (name, value) in fields)
            {
                var f = t.GetField(name, BindingFlags.Public | BindingFlags.Instance);
                if (f == null || f.IsInitOnly || TypeName(f.FieldType) == "") continue; // 消えたフィールドは無視する
                f.SetValue(b, ParseValue(f.FieldType, value));
            }
            go.Add(b);
            pendingStart.Add(b);
        }
        return go;
    }

    // ================= スクリプトから呼ぶもの =================

    internal static GameObject Instantiate(string prefab, Vector3 position)
    {
        if (!prefabs.TryGetValue(prefab, out var d))
            throw new ArgumentException($"プレハブ「{prefab}」がありません（Project の Prefabs にある名前を書きます）");
        var go = Create(d, nextId++) ?? throw new InvalidOperationException(Error);
        go.FromPrefab = true;
        go.Transform.Position = position;
        added.Add(go);
        if (d.Kids.Count == 0) return go;
        var made = new List<(ObjectDef, GameObject)> { (d, go) };
        foreach (var k in d.Kids)
        {
            var kid = Create(k, nextId++) ?? throw new InvalidOperationException(Error);
            kid.FromPrefab = true;
            added.Add(kid);
            made.Add((k, kid));
        }
        Link(made);
        return go;
    }

    internal static void Destroy(GameObject? obj)
    {
        if (obj == null) return;
        obj.IsDestroyed = true;
        foreach (var c in obj.Transform.children) Destroy(c.GameObject); // 子も消える
    }

    internal static void LoadScene(string name, string start = "")
    {
        if (!scenes.Any(x => x.Name == name))
            throw new ArgumentException($"シーン「{name}」がありません（Project の Scenes にある名前を書きます。いまあるのは {string.Join("・", scenes.Select(x => x.Name))}）");
        pendingScene = name;
        pendingStartName = start ?? "";
    }
    internal static string CurrentScene => current?.Name ?? "";

    internal static void DontDestroyOnLoad(GameObject? obj)
    {
        if (obj != null) obj.Transform.Root.GameObject.Persistent = true; // 親ごと残す
    }

    // ---- レイヤー ----
    internal static string LayerName(int i) => i >= 0 && i < layerNames.Count ? layerNames[i] : "Default";
    internal static int LayerIndexOf(string name)
    {
        int i = layerNames.IndexOf(name ?? "");
        if (i < 0) throw new ArgumentException($"レイヤー「{name}」がありません（プロジェクトの設定にある名前を書きます。いまあるのは {string.Join("・", layerNames)}）");
        return i;
    }
    // ---- 画像 ----
    static int FindImage(string name) => images.FindIndex(x => x.Name == name);
    internal static int ImageIndexOf(string name)
    {
        if (name == "") return -1;
        int i = FindImage(name);
        if (i < 0) throw new ArgumentException(images.Count == 0
            ? $"画像「{name}」がありません（コンテンツブラウザの ＋ 追加 で画像をインポートします）"
            : $"画像「{name}」がありません（コンテンツブラウザにある名前を書きます。いまあるのは {string.Join("・", images.Select(x => x.Name))}）");
        return i;
    }
    internal static Vector2 ImageSize(string name)
    {
        int i = FindImage(name);
        return i < 0 ? Vector2.Zero : new Vector2(images[i].W, images[i].H);
    }
    // ---- アニメ（Flipbook）----
    static AnimDef? FindAnim(string name) => anims.Find(a => a.Name == name);
    static AnimDef AnimOf(string name) => FindAnim(name) ?? throw new ArgumentException(anims.Count == 0
        ? $"アニメ「{name}」がありません（コンテンツブラウザの ＋ 追加 →「新しいアニメ」で作ります）"
        : $"アニメ「{name}」がありません（コンテンツブラウザにある名前を書きます。いまあるのは {string.Join("・", anims.Select(a => a.Name))}）");
    internal static int AnimFrameCount(string name) => FindAnim(name)?.Frames.Count ?? 0;
    // いまのコマを Sprite に写す（画像と Region）
    static void ApplyFrame(Flipbook fb, AnimDef a)
    {
        if (a.Frames.Count == 0) return;
        fb.frame = Math.Clamp(fb.frame, 0, a.Frames.Count - 1);
        if (fb.GameObject.GetComponent<Sprite>() is { } sp)
        {
            sp.SetImageUnchecked(a.Image);
            sp.Region = a.Frames[fb.frame];
        }
    }
    internal static void PlayFlipbook(Flipbook fb, string name)
    {
        if (name == "") { fb.playing = false; fb.current = ""; return; }
        var a = AnimOf(name);
        if (fb.current == name && fb.playing) return;
        fb.current = name; fb.time = 0; fb.frame = 0; fb.playing = true;
        ApplyFrame(fb, a);
    }
    internal static void ResumeFlipbook(Flipbook fb)
    {
        if (FindAnim(fb.current) is not { } a || fb.playing) return;
        if (!a.Loop && fb.frame >= a.Frames.Count - 1) { fb.time = 0; fb.frame = 0; ApplyFrame(fb, a); } // 最後まで行っていたら最初から
        fb.playing = true;
    }
    internal static void SetFlipbookFrame(Flipbook fb, int frame)
    {
        if (FindAnim(fb.current) is not { } a || a.Frames.Count == 0) { fb.frame = 0; fb.time = 0; return; }
        fb.frame = Math.Clamp(frame, 0, a.Frames.Count - 1);
        fb.time = a.Fps > 0 ? fb.frame / a.Fps : 0;
        ApplyFrame(fb, a);
    }
    // 1 フレームぶん進める（カメラのあと、かく前）
    static void AdvanceFlipbooks(float dt)
    {
        foreach (var o in objects)
        {
            if (!o.ActiveInHierarchy || o.IsDestroyed) continue;
            foreach (var c in o.Components)
            {
                if (c is not Flipbook { playing: true } fb || FindAnim(fb.current) is not { } a || a.Frames.Count == 0 || a.Fps <= 0) continue;
                int n = a.Frames.Count;
                float length = n / a.Fps;
                fb.time += dt * fb.Speed;
                if (a.Loop)
                {
                    fb.time %= length;
                    if (fb.time < 0) fb.time += length;
                    fb.frame = Math.Min(n - 1, (int)(fb.time * a.Fps));
                }
                else if (fb.time >= length) { fb.time = length; fb.frame = n - 1; fb.playing = false; }
                else if (fb.time <= 0 && fb.Speed < 0) { fb.time = 0; fb.frame = 0; fb.playing = false; }
                else fb.frame = Math.Min(n - 1, (int)(fb.time * a.Fps));
                ApplyFrame(fb, a);
            }
        }
    }

    static byte Response(Collider a, Collider b) => response[a.LayerIndex * MaxLayers + b.LayerIndex];

    // ---- タイルマップ ----
    const int MaxTileSide = 1000, MaxTiles = 250000;

    static void ResizeTiles(Tilemap tm, int cols, int rows)
    {
        cols = Math.Clamp(cols, 0, MaxTileSide);
        rows = Math.Clamp(rows, 0, MaxTileSide);
        if ((long)cols * rows > MaxTiles) rows = MaxTiles / Math.Max(cols, 1);
        tm.cols = cols;
        tm.rows = rows;
        tm.tiles = new int[cols * rows];
        Array.Fill(tm.tiles, -1);
    }

    // タイルの並び: "," で区切り、1 つは「番号」か「番号*いくつ」。空きは "."（例: .*40,1*10,2）
    static void ParseTiles(int[] tiles, string s)
    {
        int i = 0;
        foreach (var tok in s.Split(','))
        {
            if (tok.Length == 0) continue;
            int star = tok.IndexOf('*');
            var head = star < 0 ? tok : tok[..star];
            int v = head == "." ? -1 : Math.Max(I(head), -1);
            int k = star < 0 ? 1 : I(tok[(star + 1)..]);
            for (; k > 0 && i < tiles.Length; k--) tiles[i++] = v;
        }
    }

    static string FormatTiles(int[] tiles)
    {
        var sb = new StringBuilder();
        for (int i = 0; i < tiles.Length;)
        {
            int j = i;
            while (j < tiles.Length && tiles[j] == tiles[i]) j++;
            if (sb.Length > 0) sb.Append(',');
            sb.Append(tiles[i] < 0 ? "." : tiles[i].ToString(Inv));
            if (j - i > 1) sb.Append('*').Append(j - i);
            i = j;
        }
        return sb.ToString();
    }

    // マップの左上（ワールド）と 1 マスの大きさ
    static (float L, float T, float W, float H) Cells(Tilemap tm)
    {
        tm.Transform.World(out var p, out _, out var k);
        float cw = MathF.Abs(tm.TileSize.X * k.X), ch = MathF.Abs(tm.TileSize.Y * k.Y);
        return (p.X - cw * tm.cols / 2, p.Y - ch * tm.rows / 2, cw, ch);
    }

    internal static Vector2 WorldToCell(Tilemap tm, Vector2 p)
    {
        var (l, t, cw, ch) = Cells(tm);
        if (cw <= 0 || ch <= 0) return new(-1, -1);
        return new(MathF.Floor((p.X - l) / cw), MathF.Floor((p.Y - t) / ch));
    }

    internal static Vector2 CellToWorld(Tilemap tm, int x, int y)
    {
        var (l, t, cw, ch) = Cells(tm);
        return new(l + (x + 0.5f) * cw, t + (y + 0.5f) * ch);
    }

    static bool Filled(Tilemap tm, int x, int y) => tm.GetTile(x, y) >= 0;

    // タイル 1 マスとのかさなり。隣もタイルの面（つなぎ目）からは押し返さないので、並んだタイルの上を引っかからずに進める。
    // anyFace なら面を選ばない（トリガー用）
    static bool TileOverlap(Tilemap tm, int x, int y, Vector3 p, Vector3 h, bool circle, Vector3 c, Vector3 hc, bool anyFace,
        out Vector3 normal, out float depth)
    {
        normal = Vector3.Zero;
        depth = 0;
        if (circle)
        {
            if (!CircleBox(p, h.X, c, hc, out normal, out depth)) return false;
            if (anyFace) return true;
            int nx = 0, ny = 0;
            if (MathF.Abs(normal.X) >= MathF.Abs(normal.Y)) nx = normal.X < 0 ? -1 : 1; else ny = normal.Y < 0 ? -1 : 1;
            return !Filled(tm, x + nx, y + ny);
        }
        var d = p - c;
        float ox = h.X + hc.X - MathF.Abs(d.X), oy = h.Y + hc.Y - MathF.Abs(d.Y);
        if (ox <= 0 || oy <= 0) return false;
        int sx = d.X < 0 ? -1 : 1, sy = d.Y < 0 ? -1 : 1;
        bool canX = anyFace || !Filled(tm, x + sx, y), canY = anyFace || !Filled(tm, x, y + sy);
        if (!canX && !canY) return false;
        if (canX && (!canY || ox <= oy)) { normal = new(sx, 0, 0); depth = ox; }
        else { normal = new(0, sy, 0); depth = oy; }
        return true;
    }

    // Solid のタイルマップと、Rigidbody のある当たり判定（2D だけ）
    static void CollideTilemaps(List<Body> bodies)
    {
        if (Is3D) return;
        foreach (var mo in objects)
        {
            if (!mo.ActiveInHierarchy || mo.IsDestroyed || mo.GetComponent<Tilemap>() is not { Solid: true } tm || tm.cols == 0 || tm.rows == 0) continue;
            var (L, T, cw, ch) = Cells(tm);
            if (cw <= 0 || ch <= 0) continue;
            var hc = new Vector3(cw / 2, ch / 2, Flat);
            foreach (var b in bodies)
            {
                if (b.Rb == null || b.Obj == mo || b.Obj.IsDestroyed || !b.Obj.ActiveInHierarchy || mo.IsDestroyed || !mo.ActiveInHierarchy) continue;
                var res = response[b.Col.LayerIndex * MaxLayers + tm.LayerIndex];
                if (res == 2) continue;
                bool trigger = b.Col.IsTrigger || res == 1, circle = b.Col.Kind == ColliderKind.Circle, touched = false;
                var first = Vector3.Zero;
                var h = Half(b);
                var p0 = Pos(b);
                int x0 = Math.Max(0, (int)MathF.Floor((p0.X - h.X - L) / cw)), x1 = Math.Min(tm.cols - 1, (int)MathF.Floor((p0.X + h.X - L) / cw));
                int y0 = Math.Max(0, (int)MathF.Floor((p0.Y - h.Y - T) / ch)), y1 = Math.Min(tm.rows - 1, (int)MathF.Floor((p0.Y + h.Y - T) / ch));
                for (int y = y0; y <= y1 && !(trigger && touched); y++)
                {
                    for (int x = x0; x <= x1; x++)
                    {
                        if (tm.tiles[y * tm.cols + x] < 0) continue;
                        var c = new Vector3(L + (x + 0.5f) * cw, T + (y + 0.5f) * ch, 0);
                        if (!TileOverlap(tm, x, y, Pos(b), h, circle, c, hc, trigger, out var n, out var depth)) continue;
                        if (!touched) { touched = true; first = n; }
                        if (trigger) break;
                        b.Obj.Transform.WorldPosition += n * depth;
                        Bounce(b.Rb, n, b.Col.Friction);
                    }
                }
                if (!touched) continue;
                long key = (long)Math.Min(b.Obj.Id, mo.Id) << 32 | (uint)Math.Max(b.Obj.Id, mo.Id);
                Touch(key, b.Obj, mo, trigger);
                if (contactKeys.Contains(key)) continue;
                if (trigger)
                {
                    Each(b.Obj, s => s.OnTrigger(mo), "OnTrigger");
                    Each(mo, s => s.OnTrigger(b.Obj), "OnTrigger");
                }
                else
                {
                    Each(b.Obj, s => s.OnCollision(new Collision(mo, first)), "OnCollision");
                    Each(mo, s => s.OnCollision(new Collision(b.Obj, -first)), "OnCollision");
                }
            }
        }
    }

    // タイルマップのマス目に沿って線を進め、最初に入るタイルを探す。始点が入っているマスには当たらない
    static bool RayTiles(Tilemap tm, Vector3 o, Vector3 d, float maxDistance, out float t, out Vector3 normal)
    {
        t = 0;
        normal = Vector3.Zero;
        if (tm.cols == 0 || tm.rows == 0) return false;
        var (L, T, cw, ch) = Cells(tm);
        if (cw <= 0 || ch <= 0) return false;
        float tmin = 0, tmax = maxDistance;
        int axis = -1;
        for (int i = 0; i < 2; i++)
        {
            float oi = i == 0 ? o.X : o.Y, di = i == 0 ? d.X : d.Y;
            float lo = i == 0 ? L : T, hi = lo + (i == 0 ? cw * tm.cols : ch * tm.rows);
            if (MathF.Abs(di) < 1e-9f)
            {
                if (oi < lo || oi > hi) return false;
                continue;
            }
            float t1 = (lo - oi) / di, t2 = (hi - oi) / di;
            if (t1 > t2) (t1, t2) = (t2, t1);
            if (t1 > tmin) { tmin = t1; axis = i; }
            tmax = MathF.Min(tmax, t2);
        }
        if (tmin > tmax) return false;
        int cx = Math.Clamp((int)MathF.Floor((o.X + d.X * tmin - L) / cw), 0, tm.cols - 1);
        int cy = Math.Clamp((int)MathF.Floor((o.Y + d.Y * tmin - T) / ch), 0, tm.rows - 1);
        int stepX = d.X > 0 ? 1 : d.X < 0 ? -1 : 0, stepY = d.Y > 0 ? 1 : d.Y < 0 ? -1 : 0;
        float nextX = stepX == 0 ? float.PositiveInfinity : (L + (cx + (stepX > 0 ? 1 : 0)) * cw - o.X) / d.X;
        float nextY = stepY == 0 ? float.PositiveInfinity : (T + (cy + (stepY > 0 ? 1 : 0)) * ch - o.Y) / d.Y;
        float deltaX = stepX == 0 ? float.PositiveInfinity : cw / MathF.Abs(d.X), deltaY = stepY == 0 ? float.PositiveInfinity : ch / MathF.Abs(d.Y);
        float cur = tmin;
        bool start = tmin <= 0; // 始点がマップの中: 最初のマスは飛ばす
        for (int guard = tm.cols + tm.rows + 2; guard > 0; guard--)
        {
            if (!start && tm.tiles[cy * tm.cols + cx] >= 0)
            {
                t = cur;
                normal = axis == 0 ? new(-stepX, 0, 0) : axis == 1 ? new(0, -stepY, 0) : -d;
                return true;
            }
            start = false;
            if (nextX < nextY) { cur = nextX; cx += stepX; nextX += deltaX; axis = 0; }
            else { cur = nextY; cy += stepY; nextY += deltaY; axis = 1; }
            if (cur > tmax || cx < 0 || cy < 0 || cx >= tm.cols || cy >= tm.rows) return false;
        }
        return false;
    }

    static void DrawTilemap(Tilemap tm, int img, float left, float top)
    {
        var (L, T, cw, ch) = Cells(tm);
        int tw = (int)tm.TileSize.X, th = (int)tm.TileSize.Y;
        if (cw <= 0 || ch <= 0 || tw <= 0 || th <= 0) return;
        int perRow = images[img].W / tw, count = perRow * (images[img].H / th);
        if (count <= 0) return;
        int x0 = Math.Max(0, (int)MathF.Floor((left - L) / cw)), x1 = Math.Min(tm.cols - 1, (int)MathF.Floor((left + Screen.Width - L) / cw));
        int y0 = Math.Max(0, (int)MathF.Floor((top - T) / ch)), y1 = Math.Min(tm.rows - 1, (int)MathF.Floor((top + Screen.Height - T) / ch));
        for (int y = y0; y <= y1; y++)
            for (int x = x0; x <= x1; x++)
            {
                int v = tm.tiles[y * tm.cols + x];
                if (v < 0 || v >= count) continue;
                // 4: マスの端をピクセルにそろえる（タイルのあいだにすき間が見えないように）
                Put(Op.Image, img, L + (x + 0.5f) * cw - left, T + (y + 0.5f) * ch - top, cw, ch, 0, Color.White.Rgb, 4,
                    v % perRow * tw, v / perRow * th, tw, th);
            }
    }

    // ---- タイマー ----
    internal static int SetTimer(Behaviour owner, float seconds, Action action, bool loop)
    {
        ArgumentNullException.ThrowIfNull(action);
        if (!float.IsFinite(seconds)) throw new ArgumentException("SetTimer の秒数が数ではありません");
        var t = new TimerEntry { Id = nextTimer++, Owner = owner, Remain = Math.Max(seconds, 0), Interval = Math.Max(seconds, 0), Loop = loop, Fn = action };
        timers.Add(t);
        return t.Id;
    }
    internal static void ClearTimer(int id)
    {
        foreach (var t in timers) if (t.Id == id) t.Dead = true;
    }
    internal static float TimerRemaining(int id)
    {
        foreach (var t in timers)
            if (t.Id == id && !t.Dead && !t.Owner.GameObject.IsDestroyed) return Math.Max(t.Remain, 0);
        return -1;
    }
    // 時間を進めて、時間になったタイマーを呼ぶ（このフレームに作られたタイマーは次のフレームから）
    static void RunTimers(float dt)
    {
        foreach (var t in timers.ToList())
        {
            if (t.Dead || t.Owner.GameObject.IsDestroyed) continue;
            t.Remain -= dt;
            if (t.Remain > 0) continue;
            if (t.Loop) t.Remain = Math.Max(t.Remain + t.Interval, 0); // 1 フレームに呼ぶのは 1 回まで
            else t.Dead = true;
            Call(t.Owner, "のタイマー", t.Fn);
        }
        timers.RemoveAll(t => t.Dead || t.Owner.GameObject.IsDestroyed);
    }

    // ---- Tween ----
    internal static TweenHandle StartTween(GameObject? target, TweenKind kind, Vector3 to, Color toColor, float seconds, Ease ease, Action<float>? set)
    {
        if (target != null && target.IsDestroyed) throw new ArgumentException($"「{target.Name}」は Destroy されているので、Tween できません");
        if (kind != TweenKind.Value) ArgumentNullException.ThrowIfNull(target);
        if (!float.IsFinite(seconds)) throw new ArgumentException("Tween の秒数が数ではありません");
        // 同じオブジェクトの同じ種類の Tween は 1 つだけ（前のものは止める）
        if (target != null) foreach (var t in tweens) if (t.Target == target && t.Kind == kind) t.Dead = true;
        var e = new TweenEntry { Id = nextTween++, Target = target, Owner = running, Kind = kind, To = to, ToColor = toColor, Duration = Math.Max(seconds, 0), Ease = ease, Set = set };
        if (kind == TweenKind.Value) { e.From = new Vector3(to.X, 0, 0); e.To = new Vector3(to.Y, 0, 0); } // Value は X から X へ
        tweens.Add(e);
        return new TweenHandle(e.Id);
    }
    static TweenEntry? FindTween(int id) => tweens.Find(t => t.Id == id && !t.Dead);
    internal static void TweenDelay(int id, float s) { if (FindTween(id) is { } t && !t.Started) t.DelayLeft = float.IsFinite(s) ? Math.Max(s, 0) : 0; }
    internal static void TweenLoop(int id, int count, bool yoyo) { if (FindTween(id) is { } t) { t.Loops = count < 0 ? -1 : Math.Max(count, 1); t.Yoyo = yoyo; } }
    internal static void TweenOnComplete(int id, Action a) { if (FindTween(id) is { } t) t.Done = a; }
    internal static void TweenCancel(int id) { if (FindTween(id) is { } t) t.Dead = true; }
    internal static bool TweenActive(int id) => FindTween(id) is { } t && !TweenGone(t);
    internal static void TweenCancelAll(GameObject obj) { foreach (var t in tweens) if (t.Target == obj) t.Dead = true; }
    static bool TweenGone(TweenEntry t) => t.Dead || (t.Target?.IsDestroyed ?? false) || (t.Kind == TweenKind.Value && (t.Owner?.GameObject.IsDestroyed ?? false));

    internal static float EaseValue(Ease ease, float t)
    {
        t = Math.Clamp(t, 0f, 1f);
        const float c1 = 1.70158f, c3 = c1 + 1, c4 = 2 * MathF.PI / 3;
        switch (ease)
        {
            case Ease.InQuad: return t * t;
            case Ease.OutQuad: return 1 - (1 - t) * (1 - t);
            case Ease.InOutQuad: return t < 0.5f ? 2 * t * t : 1 - (2 - 2 * t) * (2 - 2 * t) / 2;
            case Ease.InCubic: return t * t * t;
            case Ease.OutCubic: { float u = 1 - t; return 1 - u * u * u; }
            case Ease.InOutCubic: { if (t < 0.5f) return 4 * t * t * t; float u = 2 - 2 * t; return 1 - u * u * u / 2; }
            case Ease.InBack: return c3 * t * t * t - c1 * t * t;
            case Ease.OutBack: { float u = t - 1; return 1 + c3 * u * u * u + c1 * u * u; }
            case Ease.OutBounce:
            {
                const float n = 7.5625f, d = 2.75f;
                if (t < 1 / d) return n * t * t;
                if (t < 2 / d) { t -= 1.5f / d; return n * t * t + 0.75f; }
                if (t < 2.5f / d) { t -= 2.25f / d; return n * t * t + 0.9375f; }
                t -= 2.625f / d; return n * t * t + 0.984375f;
            }
            case Ease.OutElastic: return t == 0 ? 0 : t == 1 ? 1 : MathF.Pow(2, -10 * t) * MathF.Sin((t * 10 - 0.75f) * c4) + 1;
            default: return t;
        }
    }

    // いまの値を覚える（待ち時間が終わって動き始めるとき）
    static void TweenCapture(TweenEntry t)
    {
        var tf = t.Target?.Transform;
        switch (t.Kind)
        {
            case TweenKind.Move: t.From = tf!.Position; break;
            case TweenKind.Rotate: t.From = new Vector3(0, 0, tf!.Rotation); break;
            case TweenKind.Scale: t.From = tf!.Scale; break;
            case TweenKind.Color:
                t.FromColor = t.Target!.GetComponent<Shape>()?.Color ?? t.Target.GetComponent<Sprite>()?.Color ?? t.Target.GetComponent<Label>()?.Color ?? GameDojo.Color.White;
                break;
        }
    }
    static void TweenApply(TweenEntry t, float k)
    {
        Vector3 a = t.From, b = t.To;
        static float L(float x, float y, float k) => x + (y - x) * k;
        var tf = t.Target?.Transform;
        switch (t.Kind)
        {
            case TweenKind.Move: tf!.Position = new(L(a.X, b.X, k), L(a.Y, b.Y, k), L(a.Z, b.Z, k)); break;
            case TweenKind.Rotate: tf!.Rotation = L(a.Z, b.Z, k); break;
            case TweenKind.Scale: tf!.Scale = new(L(a.X, b.X, k), L(a.Y, b.Y, k), L(a.Z, b.Z, k)); break;
            case TweenKind.Color:
            {
                Color c0 = t.FromColor, c1 = t.ToColor;
                var c = new Color((int)MathF.Round(L(c0.R, c1.R, k)), (int)MathF.Round(L(c0.G, c1.G, k)), (int)MathF.Round(L(c0.B, c1.B, k)));
                if (t.Target!.GetComponent<Shape>() is { } sh) sh.Color = c;
                if (t.Target.GetComponent<Sprite>() is { } sp) sp.Color = c;
                if (t.Target.GetComponent<Label>() is { } lb) lb.Color = c;
                break;
            }
            case TweenKind.Value: t.Set!(L(a.X, b.X, k)); break;
        }
    }
    static void TweenCall(TweenEntry t, string what, Action a)
    {
        if (t.Owner != null) Call(t.Owner, what, a);
        else a();
    }
    // 時間を進めて値を変える（このフレームに作られた Tween は次のフレームから）
    static void RunTweens(float dt)
    {
        foreach (var t in tweens.ToList())
        {
            if (TweenGone(t)) continue;
            if (t.Fresh) { t.Fresh = false; continue; }
            float step = dt;
            if (!t.Started)
            {
                t.DelayLeft -= step;
                if (t.DelayLeft > 0) continue;
                step = -t.DelayLeft; // 待ち時間をこえた分は進める
                t.Started = true;
                TweenCapture(t);
            }
            t.Elapsed += step;
            bool finished = false;
            if (t.Elapsed >= t.Duration)
            {
                t.Played++;
                if (t.Loops < 0 || t.Played < t.Loops)
                {
                    t.Elapsed = t.Duration > 0 ? Math.Min(t.Elapsed - t.Duration, t.Duration) : 0;
                    if (t.Yoyo) { (t.From, t.To) = (t.To, t.From); (t.FromColor, t.ToColor) = (t.ToColor, t.FromColor); }
                }
                else finished = true;
            }
            float k = finished ? 1 : EaseValue(t.Ease, t.Duration > 0 ? t.Elapsed / t.Duration : 1);
            TweenCall(t, "の Tween", () => TweenApply(t, k));
            if (finished)
            {
                t.Dead = true;
                if (t.Done is { } done) TweenCall(t, "の Tween の OnComplete", done);
            }
        }
        tweens.RemoveAll(TweenGone);
    }

    // ---- 音 ----
    static int FindClip(string name) => clips.FindIndex(x => x.Name == name);
    internal static int ClipIndexOf(string name)
    {
        if (name == "") return -1;
        int i = FindClip(name);
        if (i < 0) throw new ArgumentException(clips.Count == 0
            ? $"音「{name}」がありません（コンテンツブラウザの ＋ 追加 で音をインポートします）"
            : $"音「{name}」がありません（コンテンツブラウザにある名前を書きます。いまあるのは {string.Join("・", clips.Select(x => x.Name))}）");
        return i;
    }
    internal static float ClipLength(string name) { int i = FindClip(name); return i < 0 ? 0 : clips[i].Dur; }
    static float Clamp01(float v) => float.IsFinite(v) ? Math.Clamp(v, 0, 1) : 0;
    static float SafePitch(float p) => float.IsFinite(p) ? Math.Clamp(p, 0.1f, 4) : 1;
    internal static bool VoiceAlive(int id) => id != 0 && voices.Exists(v => v.Id == id);
    internal static string MusicName => music != null ? clips[music.Clip].Name : "";

    static VoiceEntry StartVoice(int clip, float scale, float pitch, bool loop, AudioSource? src, Vector3? at, float fade, bool isMusic = false)
    {
        // 多すぎるときは、いちばん古いもの（BGM でないもの）を止める
        if (voices.Count >= MaxVoices && voices.Find(x => !x.Music) is { } old) StopVoice(old, 0);
        var v = new VoiceEntry { Id = nextVoice++, Clip = clip, Scale = Clamp01(scale), Pitch = SafePitch(pitch), Loop = loop, Source = src, At = at, Music = isMusic };
        v.End = loop ? double.PositiveInfinity : Elapsed + clips[clip].Dur / v.Pitch;
        var (vol, pan) = VoiceLevel(v);
        v.SentVolume = vol; v.SentPan = pan; v.SentPitch = v.Pitch;
        voices.Add(v);
        Put(Op.Play, v.Id, clip, vol, v.Pitch, loop ? 1 : 0, pan, fade);
        return v;
    }
    static void StopVoice(VoiceEntry v, float fade)
    {
        voices.Remove(v);
        if (music == v) music = null;
        if (v.Source != null && v.Source.voice == v.Id) v.Source.voice = 0;
        Put(Op.Stop, v.Id, float.IsFinite(fade) ? Math.Max(fade, 0) : 0);
    }
    internal static void PlayClip(string name, float volume, float pitch, AudioSource? src, Vector3? at)
    {
        int i = ClipIndexOf(name ?? "");
        if (i < 0) return;
        StartVoice(i, volume, pitch, false, src, at, 0);
    }
    internal static void PlayMusic(string name, float volume, float fade)
    {
        int i = ClipIndexOf(name ?? "");
        MusicVolume = Clamp01(volume);
        if (music != null && music.Clip == i) return; // 同じ BGM: 音量だけ（UpdateAudio が送る）
        if (music != null) StopVoice(music, fade);
        if (i < 0) return;
        music = StartVoice(i, 1, 1, true, null, null, float.IsFinite(fade) ? Math.Max(fade, 0) : 0, true);
    }
    internal static void StopMusic(float fade) { if (music != null) StopVoice(music, fade); }
    internal static void SetMusicVolume(float v) => MusicVolume = Clamp01(v);
    internal static void StopAllVoices() { foreach (var v in voices.ToList()) StopVoice(v, 0); }
    internal static void SourcePlay(AudioSource a)
    {
        if (a.GameObject.IsDestroyed) return;
        SourceStop(a);
        int i = ClipIndexOf(a.Clip);
        if (i < 0) return;
        var v = StartVoice(i, 1, a.Pitch, a.Loop, a, null, 0);
        v.Main = true;
        a.voice = v.Id;
    }
    internal static void SourceStop(AudioSource a)
    {
        if (voices.Find(v => v.Id == a.voice) is { } v) StopVoice(v, 0);
        a.voice = 0;
    }

    // 音量と左右（-1 左〜1 右）。AudioSource の Spatial と PlayAt は、聞く位置（カメラ）からの距離で小さくする
    static (float Vol, float Pan) VoiceLevel(VoiceEntry v)
    {
        if (v.Music) return (MusicVolume, 0);
        float vol = v.Scale;
        Vector3? pos = v.At;
        float min = Is3D ? 2 : 100, max = Is3D ? 30 : 600;
        if (v.Source is { } s)
        {
            vol *= Clamp01(s.Volume);
            if (s.Spatial) { pos = s.Transform.WorldPosition; min = s.MinDistance; max = s.MaxDistance; }
        }
        if (pos is not { } p) return (vol, 0);
        var pose = ViewPose();
        var d = p - pose.Pos;
        if (!Is3D) d.Z = 0;
        float dist = d.Length, pan;
        if (!float.IsFinite(min) || min < 0) min = 0;
        if (!float.IsFinite(max) || max <= min) max = min + 0.001f;
        float k = dist <= min ? 1 : dist >= max ? 0 : 1 - (dist - min) / (max - min);
        if (Is3D)
        {
            var right = Rot3.Turn(pose.Rot, Vector3.Right);
            pan = dist > 0.0001f ? Vector3.Dot(d, right) / dist : 0;
        }
        else pan = d.X / max;
        pan = Math.Clamp(pan, -1, 1) * 0.8f;
        return (vol * k, pan);
    }

    // 1 フレームの終わり: 終わった音を外し、AudioSource の再生（PlayOnStart）・停止と、音量・左右の変化を送る
    static void UpdateAudio()
    {
        foreach (var o in objects)
            foreach (var c in o.Components)
                if (c is AudioSource a)
                {
                    bool active = !o.IsDestroyed && o.ActiveInHierarchy;
                    if (active && !a.wasActive && a.PlayOnStart && a.Clip != "") SourcePlay(a);
                    else if (!active && a.wasActive && a.voice != 0) SourceStop(a);
                    a.wasActive = active;
                }
        foreach (var v in voices.ToList())
        {
            if (v.Source is { } s && (s.GameObject.IsDestroyed || !s.GameObject.ActiveInHierarchy)) { StopVoice(v, 0.05f); continue; }
            if (!v.Loop && Elapsed >= v.End) { voices.Remove(v); if (v.Source?.voice == v.Id) v.Source.voice = 0; continue; }
            if (v.Main && v.Source is { } src && SafePitch(src.Pitch) != v.Pitch)
            {
                float np = SafePitch(src.Pitch);
                if (!v.Loop) v.End = Elapsed + (v.End - Elapsed) * v.Pitch / np;
                v.Pitch = np;
            }
            var (vol, pan) = VoiceLevel(v);
            if (Math.Abs(vol - v.SentVolume) > 0.004f || Math.Abs(pan - v.SentPan) > 0.01f || v.Pitch != v.SentPitch)
            {
                v.SentVolume = vol; v.SentPan = pan; v.SentPitch = v.Pitch;
                Put(Op.Voice, v.Id, vol, pan, v.Pitch);
            }
        }
    }

    // ---- カメラ ----
    internal static Camera? CurrentCamera()
    {
        if (viewOverride is { } v && !v.GameObject.IsDestroyed && v.GameObject.ActiveInHierarchy && v.GameObject.Components.Contains(v)) return v;
        foreach (var o in objects)
            if (o.ActiveInHierarchy && !o.IsDestroyed && o.GetComponent<Camera>() is { } c) return c;
        return null;
    }
    internal static void SwitchCamera(Camera camera, float blend)
    {
        ArgumentNullException.ThrowIfNull(camera);
        var from = ViewPose();
        viewOverride = camera;
        if (blend > 0 && float.IsFinite(blend)) { blendFrom = from; blendTime = blend; blendElapsed = 0; }
        else blendFrom = null;
    }
    static Pose CameraPose(Camera? c)
    {
        if (c == null) return Is3D ? new Pose(new(0, 1, -10), Vector3.Zero, 60) : new Pose(new(Screen.Width / 2f, Screen.Height / 2f, 0), Vector3.Zero, 60);
        c.Transform.World(out var p, out var e, out _);
        return new Pose(p, e, c.Fov, Is3D && c.Orthographic ? MathF.Max(0.01f, c.OrthoWidth) / 2 * Screen.Height / Screen.Width : 0);
    }
    // いま映している見え方（切りかえの途中なら、前のカメラとのあいだ）
    static Pose ViewPose()
    {
        var to = CameraPose(CurrentCamera());
        if (blendFrom is not { } from) return to;
        float k = Math.Clamp(blendElapsed / blendTime, 0, 1);
        k = k * k * (3 - 2 * k);
        static float Angle(float a, float b, float k) => a + (((b - a) % 360 + 540) % 360 - 180) * k;
        return new Pose(Vector3.Lerp(from.Pos, to.Pos, k),
            new(Angle(from.Rot.X, to.Rot.X, k), Angle(from.Rot.Y, to.Rot.Y, k), Angle(from.Rot.Z, to.Rot.Z, k)),
            from.Fov + (to.Fov - from.Fov) * k,
            // 正投影どうしは幅もなめらかに。透視と正投影のあいだは、半分の所で切りかわる
            from.Ortho > 0 && to.Ortho > 0 ? from.Ortho + (to.Ortho - from.Ortho) * k : k < 0.5f ? from.Ortho : to.Ortho);
    }
    // 追いかける相手のいるカメラを動かす（物理のあと。2D の LimitBounds もここ）
    static void MoveCameras(float dt)
    {
        foreach (var o in objects)
        {
            if (!o.ActiveInHierarchy || o.IsDestroyed || o.GetComponent<Camera>() is not { } c) continue;
            var t = c.Transform;
            if (c.Target is { } target)
            {
                var goal = target.Transform.WorldPosition + c.Offset;
                var now = t.WorldPosition;
                if (!Is3D) goal.Z = now.Z;
                float k = !c.Snapped || c.Lag <= 0 ? 1 : 1 - MathF.Exp(-dt / c.Lag);
                c.Snapped = true;
                t.WorldPosition = Vector3.Lerp(now, goal, k);
                if (Is3D && c.LookAtTarget) t.LookAt(target.Transform.WorldPosition);
            }
            if (!Is3D && c.LimitBounds)
            {
                static float Fit(float v, float lo, float hi, float half) => hi - lo <= half * 2 ? (lo + hi) / 2 : Math.Clamp(v, lo + half, hi - half);
                var now = t.WorldPosition;
                t.WorldPosition = new(Fit(now.X, c.BoundsMin.X, c.BoundsMax.X, Screen.Width / 2f),
                    Fit(now.Y, c.BoundsMin.Y, c.BoundsMax.Y, Screen.Height / 2f), now.Z);
            }
        }
        if (blendFrom != null && (blendElapsed += dt) >= blendTime) blendFrom = null;
        if (shakeLeft > 0) shakeLeft -= dt;
    }

    internal static void Shake(float strength, float seconds)
    {
        if (!float.IsFinite(strength) || !float.IsFinite(seconds) || strength <= 0 || seconds <= 0) { shakeLeft = 0; return; }
        shakeStrength = strength; shakeTime = seconds; shakeLeft = seconds;
    }
    // 揺れのずれ（だんだん小さくなる。乱数は使わない）
    static Vector3 ShakeOffset()
    {
        if (shakeLeft <= 0) return Vector3.Zero;
        float k = shakeStrength * (shakeLeft / shakeTime), t = Elapsed;
        return new(k * MathF.Sin(t * 71.3f), k * MathF.Sin(t * 89.7f + 1.7f), Is3D ? k * MathF.Sin(t * 61.1f + 3.1f) : 0);
    }
    // 描画に使う見え方（揺れを足したもの）
    static Pose DrawPose()
    {
        var p = ViewPose();
        return p with { Pos = p.Pos + ShakeOffset() };
    }

    // ---- デバッグ描画 ----
    static void AddDebug(DebugDraw d, float seconds)
    {
        if (debugDraws.Count >= MaxDebugDraws) return;
        d.Left = float.IsFinite(seconds) && seconds > 0 ? seconds : 0;
        debugDraws.Add(d);
    }
    internal static void DebugLine(Vector3 a, Vector3 b, Color c, float seconds) => AddDebug(new DebugDraw { Kind = 0, A = a, B = b, Color = c.Rgb }, seconds);
    internal static void DebugBox(Vector3 center, Vector3 size, Color c, float seconds) => AddDebug(new DebugDraw { Kind = 1, A = center, B = size, Color = c.Rgb }, seconds);
    internal static void DebugText(Vector3 p, string text, Color c, float seconds) => AddDebug(new DebugDraw { Kind = 2, A = p, Text = text ?? "", Color = c.Rgb }, seconds);

    // デバッグ描画の命令（2D はカメラの左上 left, top を引いた画面の位置。3D は線は LINE3、文字は画面に写した位置）
    static void RenderDebug(float left, float top)
    {
        foreach (var d in debugDraws)
        {
            if (d.Kind == 2)
            {
                if (!Is3D) PutText(d.Text, d.A.X - left, d.A.Y - top, 14, d.Color, 1);
                else if (ToScreen(d.A) is { } sp) PutText(d.Text, sp.X, sp.Y, 14, d.Color, 1);
                continue;
            }
            if (d.Kind == 0) { DebugSegment(d.A, d.B, d.Color, left, top); continue; }
            var h = d.B * 0.5f;
            if (!Is3D)
            {
                float x0 = d.A.X - h.X, x1 = d.A.X + h.X, y0 = d.A.Y - h.Y, y1 = d.A.Y + h.Y;
                DebugSegment(new(x0, y0, 0), new(x1, y0, 0), d.Color, left, top);
                DebugSegment(new(x1, y0, 0), new(x1, y1, 0), d.Color, left, top);
                DebugSegment(new(x1, y1, 0), new(x0, y1, 0), d.Color, left, top);
                DebugSegment(new(x0, y1, 0), new(x0, y0, 0), d.Color, left, top);
                continue;
            }
            // 3D の箱: 8 つの角を結ぶ 12 本
            Vector3 Corner(int i) => new(d.A.X + ((i & 1) != 0 ? h.X : -h.X), d.A.Y + ((i & 2) != 0 ? h.Y : -h.Y), d.A.Z + ((i & 4) != 0 ? h.Z : -h.Z));
            for (int i = 0; i < 8; i++)
                for (int bit = 1; bit < 8; bit <<= 1)
                    if ((i & bit) == 0) DebugSegment(Corner(i), Corner(i | bit), d.Color, left, top);
        }
        float dt = DeltaTime;
        foreach (var d in debugDraws) d.Left -= dt;
        debugDraws.RemoveAll(d => d.Left <= 0);
    }
    static void DebugSegment(Vector3 a, Vector3 b, int color, float left, float top)
    {
        if (Is3D) Put(Op.Line3, a.X, a.Y, a.Z, b.X, b.Y, b.Z, color);
        else Put(Op.Line, a.X - left, a.Y - top, b.X - left, b.Y - top, color);
    }
    // 3D のワールドの点 → ゲーム画面の位置（カメラの後ろなら null）。render3d.js の camera / toScreen と同じ計算
    static Vector2? ToScreen(Vector3 p)
    {
        var pose = DrawPose();
        var d = Rot3.Inverse(pose.Rot, p - pose.Pos);
        float near = CurrentCamera()?.Near ?? 0.1f;
        if (d.Z <= MathF.Max(1e-4f, near)) return null;
        float aspect = Screen.Width / (float)Screen.Height;
        if (pose.Ortho > 0) return new Vector2((d.X / (pose.Ortho * aspect) + 1) / 2 * Screen.Width, (1 - d.Y / pose.Ortho) / 2 * Screen.Height);
        float t = 1 / MathF.Tan(Math.Clamp(pose.Fov, 1, 179) * MathF.PI / 360);
        return new Vector2((d.X * t / aspect / d.Z + 1) / 2 * Screen.Width, (1 - d.Y * t / d.Z) / 2 * Screen.Height);
    }

    // いまのスロットのキー
    static string SlotKey(string key) => SaveSlot == 0 && !key.StartsWith('@') ? key : $"@{SaveSlot}:{key}";
    // SaveData のキーのスロット
    internal static int SlotOf(string k)
    {
        if (!k.StartsWith('@')) return 0;
        int c = k.IndexOf(':');
        return c > 1 && int.TryParse(k.AsSpan(1, c - 1), NumberStyles.None, Inv, out var n) && n >= 0 && n <= MaxSlot ? n : 0;
    }
    internal static void SaveSet(string key, string value)
    {
        SaveData[SlotKey(key)] = value;
        SaveDirty = true;
    }
    internal static void SaveDelete(string key) { if (SaveData.Remove(SlotKey(key))) SaveDirty = true; }
    internal static void SaveSetRaw(string key, string value) { SaveData[key] = value; SaveDirty = true; }
    internal static void SaveDeleteRaw(string key) { if (SaveData.Remove(key)) SaveDirty = true; }
    internal static void SaveClear() { if (SaveData.Count > 0) SaveDirty = true; SaveData.Clear(); }
    internal static string? SaveGet(string key) => SaveData.TryGetValue(SlotKey(key), out var v) ? v : null;
    internal static int[] SaveSlots() => SaveData.Keys.Select(SlotOf).Distinct().Order().ToArray();
    internal static void SaveDeleteSlot(int slot)
    {
        foreach (var k in SaveData.Keys.Where(k => SlotOf(k) == slot).ToList()) { SaveData.Remove(k); SaveDirty = true; }
    }
    internal static int ParseInt(string s, int def) => int.TryParse(s, NumberStyles.Integer, Inv, out var v) ? v : float.TryParse(s, NumberStyles.Float, Inv, out var f) && float.IsFinite(f) ? (int)f : def;
    internal static float ParseFloat(string s, float def) => float.TryParse(s, NumberStyles.Float, Inv, out var v) && float.IsFinite(v) ? v : def;
    internal static string FormatInt(int v) => v.ToString(Inv);
    internal static string FormatFloat(float v) => Fmt(v);

    // セーブの中身（変わっていなければ null）: キー 値 の行
    internal static string? TakeSave()
    {
        if (!SaveDirty) return null;
        SaveDirty = false;
        var sb = new StringBuilder();
        foreach (var (k, v) in SaveData) sb.Append(Escape(k)).Append('\t').Append(Escape(v)).Append('\n');
        return sb.ToString();
    }

    static IEnumerable<GameObject> Alive() => objects.Concat(added).Where(o => !o.IsDestroyed);
    internal static GameObject? Find(string name) => Alive().FirstOrDefault(o => o.Name == name);
    internal static GameObject? FindWithTag(string tag) => Alive().FirstOrDefault(o => HasTag(o.Tag, tag));
    internal static List<GameObject> FindAllWithTag(string tag) => Alive().Where(o => HasTag(o.Tag, tag)).ToList();
    internal static List<T> FindAllOfType<T>() where T : class => Alive().SelectMany(o => o.GetComponents<T>()).ToList();

    // ---- タグ（"Enemy,Enemy.Flying" のように , でつなぐ。. は階層）----
    internal static string[] SplitTags(string tags) => (tags ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
    // "Enemy" は "Enemy" と "Enemy.Flying" に当たる（"EnemyBoss" には当たらない）
    internal static bool HasTag(string tags, string tag)
    {
        tag = (tag ?? "").Trim();
        if (tag == "") return false;
        foreach (var t in SplitTags(tags))
            if (t == tag || (t.Length > tag.Length && t[tag.Length] == '.' && t.StartsWith(tag, StringComparison.Ordinal))) return true;
        return false;
    }
    internal static string AddTag(string tags, string tag)
    {
        tag = (tag ?? "").Trim();
        var list = SplitTags(tags).ToList();
        if (tag == "" || tag.Contains(',') || list.Contains(tag)) return string.Join(",", list);
        list.Add(tag);
        return string.Join(",", list);
    }
    internal static string RemoveTag(string tags, string tag)
    {
        tag = (tag ?? "").Trim();
        return string.Join(",", SplitTags(tags).Where(t => t != tag));
    }

    // ================= 1 フレーム =================

    // 戻り値: 命令（数値）の個数。スクリプトで例外が出たら -1（説明は Error）
    internal static int Step(float dt, uint down, uint pressed, float mx, float my, int mflags, float lx = 0, float ly = 0)
    {
        ResetBuffer();
        KeysDown = down; KeysPressed = pressed; Mouse = new(mx, my); MouseFlags = mflags; Stick = new(lx, ly);
        UpdateActions();
        DeltaTime = dt;
        bool mouseDown = (mflags & 1) != 0;
        long t0 = System.Diagnostics.Stopwatch.GetTimestamp(), tPhys = 0;
        try
        {
            objects.AddRange(added);
            added.Clear();
            // Start は、そのオブジェクトの最初の Update の前に 1 回
            while (pendingStart.Count > 0)
            {
                var list = pendingStart.ToList();
                pendingStart.Clear();
                foreach (var b in list)
                    if (!b.GameObject.IsDestroyed) Call(b, "Start", () => b.Start());
            }
            UpdateButtons(mouseDown);
            foreach (var o in objects.ToList())
            {
                if (!o.ActiveInHierarchy || o.IsDestroyed) continue;
                foreach (var c in o.Components.ToList())
                    if (c is Behaviour b && !o.IsDestroyed) Call(b, "Update", () => b.Update());
            }
            RunTimers(dt);
            RunTweens(dt);
            long p0 = System.Diagnostics.Stopwatch.GetTimestamp();
            Simulate(dt);
            tPhys = System.Diagnostics.Stopwatch.GetTimestamp() - p0;
            MoveCameras(dt);
            AdvanceFlipbooks(dt);
            Prune();
            if (pendingScene != null)
            {
                var next = scenes.First(x => x.Name == pendingScene);
                pendingScene = null;
                if (!Enter(next)) throw new ScriptException(Error);
            }
        }
        catch (ScriptException e)
        {
            Error = e.Message;
            return -1;
        }
        Elapsed += dt;
        Frames++;
        UpdateAudio();
        // かかった時間（Stat 表示）: 物理（当たったときの関数も）と、それ以外（スクリプトなど）
        double ms(long t) => t * 1000.0 / System.Diagnostics.Stopwatch.Frequency;
        physicsMs = ms(tPhys);
        scriptMs = Math.Max(0, ms(System.Diagnostics.Stopwatch.GetTimestamp() - t0) - physicsMs);
        Render();
        Put(Op.Stats, ShowStats ? 1 : 0, objects.Count(o => !o.IsDestroyed), (float)scriptMs, (float)physicsMs);
        return Count;
    }

    sealed class ScriptException(string message) : Exception(message);

    static void Call(Behaviour b, string what, Action action)
    {
        var saved = running;
        running = b;
        try { action(); }
        catch (ScriptException) { throw; }
        catch (Exception e)
        {
            var name = what.StartsWith("の") ? b.GetType().Name + what : $"{b.GetType().Name}.{what}";
            throw new ScriptException(Describe(e, $"{name}（{b.GameObject.Name}）"));
        }
        finally { running = saved; }
    }

    // 例外の説明。スタックトレースはエンジンの中（GameDojo.）と .NET の中（System.）を除いて、あなたのコードの部分だけ残す
    internal static string Describe(Exception e, string where)
    {
        if (e is TargetInvocationException { InnerException: { } inner }) e = inner;
        var sb = new StringBuilder($"{where} で {e.GetType().Name}: {e.Message}");
        foreach (var line in (e.StackTrace ?? "").Split('\n'))
        {
            var t = line.Trim();
            if (t.Length == 0 || t.Contains("GameDojo.") || t.Contains("System.")) continue;
            sb.Append("\n  ").Append(t);
        }
        return sb.ToString();
    }

    // ================= 物理と当たり判定 =================

    struct Body { public GameObject Obj; public Collider Col; public Rigidbody? Rb; }

    static void Simulate(float dt)
    {
        foreach (var o in objects)
        {
            if (!o.ActiveInHierarchy || o.IsDestroyed) continue;
            var rb = o.GetComponent<Rigidbody>();
            if (rb == null) continue;
            rb.Grounded = false;
            rb.Velocity.Y += (Is3D ? -rb.Gravity : rb.Gravity) * GravityScale * dt; // 2D は画面の下（+Y）、3D は下（-Y）
            if (rb.Drag > 0) rb.Velocity *= MathF.Max(0, 1 - rb.Drag * dt);
            o.Transform.WorldPosition += rb.Velocity * dt;
        }

        var bodies = new List<Body>();
        foreach (var o in objects)
        {
            if (!o.ActiveInHierarchy || o.IsDestroyed) continue;
            var col = o.GetComponent<Collider>();
            if (col != null) bodies.Add(new Body { Obj = o, Col = col, Rb = o.GetComponent<Rigidbody>() });
        }

        nextContacts.Clear(); nextKeys.Clear();
        for (int i = 0; i < bodies.Count; i++)
        {
            for (int j = i + 1; j < bodies.Count; j++)
            {
                var a = bodies[i];
                var b = bodies[j];
                if (a.Obj.IsDestroyed || b.Obj.IsDestroyed || !a.Obj.ActiveInHierarchy || !b.Obj.ActiveInHierarchy) continue;
                var res = Response(a.Col, b.Col);
                if (res == 2) continue; // 無視するレイヤーの組
                if (!Overlap(a, b, out var normal, out var depth)) continue; // normal: b から a へ
                long key = (long)Math.Min(a.Obj.Id, b.Obj.Id) << 32 | (uint)Math.Max(a.Obj.Id, b.Obj.Id);
                bool trigger = a.Col.IsTrigger || b.Col.IsTrigger || res == 1;
                Touch(key, a.Obj, b.Obj, trigger);
                bool isNew = !contactKeys.Contains(key);
                if (trigger)
                {
                    if (!isNew) continue;
                    Each(a.Obj, s => s.OnTrigger(b.Obj), "OnTrigger");
                    Each(b.Obj, s => s.OnTrigger(a.Obj), "OnTrigger");
                    continue;
                }
                if (a.Rb != null || b.Rb != null)
                {
                    float shareA = a.Rb == null ? 0 : b.Rb == null ? 1 : 0.5f;
                    if (a.Rb != null) a.Obj.Transform.WorldPosition += normal * (depth * shareA);
                    if (b.Rb != null) b.Obj.Transform.WorldPosition -= normal * (depth * (1 - shareA));
                    float friction = MathF.Max(a.Col.Friction, b.Col.Friction);
                    if (a.Rb != null) Bounce(a.Rb, normal, friction);
                    if (b.Rb != null) Bounce(b.Rb, -normal, friction);
                }
                if (!isNew) continue;
                Each(a.Obj, s => s.OnCollision(new Collision(b.Obj, normal)), "OnCollision");
                Each(b.Obj, s => s.OnCollision(new Collision(a.Obj, -normal)), "OnCollision");
            }
        }
        CollideTilemaps(bodies);
        // 前のフレームで触れていて、このフレームでは触れていない組（相手が消えた・無効になったときも）
        foreach (var c in contacts)
        {
            if (nextKeys.Contains(c.Key)) continue;
            if (!c.A.IsDestroyed && c.A.ActiveInHierarchy)
                Each(c.A, s => { if (c.Trigger) s.OnTriggerExit(c.B); else s.OnCollisionExit(c.B); }, c.Trigger ? "OnTriggerExit" : "OnCollisionExit");
            if (!c.B.IsDestroyed && c.B.ActiveInHierarchy)
                Each(c.B, s => { if (c.Trigger) s.OnTriggerExit(c.A); else s.OnCollisionExit(c.A); }, c.Trigger ? "OnTriggerExit" : "OnCollisionExit");
        }
        (contacts, nextContacts) = (nextContacts, contacts);
        (contactKeys, nextKeys) = (nextKeys, contactKeys);
        // Kill Z: Rigidbody のあるものが下に落ちすぎたら消す
        if (KillZOn)
            foreach (var o in objects)
            {
                if (o.IsDestroyed || !o.ActiveInHierarchy || o.GetComponent<Rigidbody>() == null) continue;
                float y = o.Transform.WorldPosition.Y;
                if (Is3D ? y < KillZ : y > KillZ) Destroy(o);
            }
    }

    // このフレームで触れている組を覚える（同じ組は 1 回だけ）
    static void Touch(long key, GameObject a, GameObject b, bool trigger)
    {
        if (nextKeys.Add(key)) nextContacts.Add(new Contact(key, a, b, trigger));
    }

    // ---- UI のボタン ----
    // マウスの下のいちばん手前のボタンを探して、乗った・押した・離したを調べる。押して、同じボタンの上で離したら OnClick
    static void UpdateButtons(bool mouseDown)
    {
        bool pressedNow = (MouseFlags & 2) != 0 || (mouseDown && !mouseWasDown);
        bool released = (mouseWasDown || pressedNow) && !mouseDown; // 1 フレームの中で押して離したときも
        mouseWasDown = mouseDown;
        float left = 0, top = 0;
        if (!Is3D && (CurrentCamera() != null || blendFrom != null))
        {
            var pose = ViewPose();
            left = pose.Pos.X - Screen.Width / 2f;
            top = pose.Pos.Y - Screen.Height / 2f;
        }
        Button? hover = null;
        int bestOrder = int.MinValue;
        foreach (var o in objects)
        {
            if (o.IsDestroyed || !o.ActiveInHierarchy || o.GetComponent<Button>() is not { } b) continue;
            b.WasClicked = false;
            if (ButtonHit(o, left, top) is { } order && order >= bestOrder) { bestOrder = order; hover = b; }
        }
        if (pressedButton != null && (pressedButton.GameObject.IsDestroyed || !pressedButton.GameObject.ActiveInHierarchy || !pressedButton.Interactable)) pressedButton = null;
        if (pressedNow && hover != null)
        {
            uiCapture = true;
            if (hover.Interactable) pressedButton = hover;
        }
        Button? clicked = null;
        if (released)
        {
            if (pressedButton != null && pressedButton == hover) clicked = pressedButton;
            pressedButton = null;
        }
        MouseOverUI = hover != null || uiCapture;
        if (uiCapture) MouseFlags = 0; // ボタンで押し始めたら、離すまでゲームにはマウスを渡さない
        if (released || !mouseDown) uiCapture = false;
        foreach (var o in objects)
        {
            if (o.IsDestroyed || o.GetComponent<Button>() is not { } b) continue;
            b.IsHovered = b == hover;
            b.IsPressed = b == pressedButton && b == hover;
            var col = !b.Interactable ? b.DisabledColor : b.IsPressed ? b.PressedColor
                : b.IsHovered && (pressedButton == null || pressedButton == b) ? b.HoverColor : b.NormalColor;
            if (o.GetComponent<Shape>() is { } s) s.Color = col;
            else if (o.GetComponent<Sprite>() is { } sp) sp.Color = col;
        }
        if (clicked != null)
        {
            clicked.WasClicked = true;
            Each(clicked.GameObject, s => s.OnClick(), "OnClick");
        }
    }

    // マウスがボタン o の形（Shape か Sprite）の中にあれば、その Order。なければ null
    static int? ButtonHit(GameObject o, float left, float top)
    {
        float w, h; int order; bool screen, circle = false;
        if (o.GetComponent<Shape>() is { } s) { w = s.Size.X; h = s.Size.Y; order = s.Order; screen = s.Screen; circle = s.Kind == ShapeKind.Circle; }
        else if (o.GetComponent<Sprite>() is { } sp) { w = sp.Size.X; h = sp.Size.Y; order = sp.Order; screen = sp.Screen; }
        else return null;
        w = o.Transform.StretchW(w); h = o.Transform.StretchH(h);
        o.Transform.World(out var wp, out var we, out var ws);
        float px = Mouse.X + (screen || Is3D ? 0 : left), py = Mouse.Y + (screen || Is3D ? 0 : top);
        // 2D の回転（z）だけを戻して、形から見た位置にする
        float a = -we.Z * MathF.PI / 180, dx = px - wp.X, dy = py - wp.Y;
        float lx = dx * MathF.Cos(a) - dy * MathF.Sin(a), ly = dx * MathF.Sin(a) + dy * MathF.Cos(a);
        float hw = MathF.Abs(w * ws.X) / 2, hh = MathF.Abs(h * ws.Y) / 2;
        if (hw <= 0 || hh <= 0) return null;
        bool inside = circle ? (lx * lx) / (hw * hw) + (ly * ly) / (hh * hh) <= 1 : MathF.Abs(lx) <= hw && MathF.Abs(ly) <= hh;
        return inside ? order : null;
    }

    static void Each(GameObject o, Action<Behaviour> f, string what)
    {
        foreach (var c in o.Components.ToList())
            if (c is Behaviour b && !o.IsDestroyed) Call(b, what, () => f(b));
    }

    // 相手に向かって進んでいる分の速さを、跳ね返りに合わせて反対に向ける
    // 摩擦（friction）があれば、押し返された強さ（-vn）に合わせて、面に沿った速さも落とす
    static void Bounce(Rigidbody rb, Vector3 n, float friction)
    {
        float vn = Vector3.Dot(rb.Velocity, n);
        if (vn < 0)
        {
            rb.Velocity -= n * ((1 + rb.Bounciness) * vn);
            if (friction > 0)
            {
                var vt = rb.Velocity - n * Vector3.Dot(rb.Velocity, n);
                float lt = vt.Length;
                if (lt > 1e-6f) rb.Velocity -= vt * (MathF.Min(friction * -vn, lt) / lt);
            }
        }
        if (Is3D ? n.Y > 0.5f : n.Y < -0.5f) rb.Grounded = true; // 下から押し返された
    }

    // 2D では Z の向きにはいつも重なっているものとして、同じ計算で済ませる
    const float Flat = 1e9f;

    static Vector3 Half(Body b)
    {
        var s = b.Col.Size;
        var k = b.Obj.Transform.WorldScale;
        return new(MathF.Abs(s.X * k.X) / 2, MathF.Abs(s.Y * k.Y) / 2, Is3D ? MathF.Abs(s.Z * k.Z) / 2 : Flat);
    }

    static Vector3 Pos(Body b)
    {
        var p = b.Obj.Transform.WorldPosition;
        return Is3D ? p : new Vector3(p.X, p.Y, 0);
    }

    // かさなっていれば true。normal は b から a へ向かう向き（長さ 1）、depth はめり込んだ深さ
    static bool Overlap(Body a, Body b, out Vector3 normal, out float depth)
    {
        normal = Vector3.Zero;
        depth = 0;
        var pa = Pos(a);
        var pb = Pos(b);
        var ha = Half(a);
        var hb = Half(b);
        bool ca = a.Col.Kind == ColliderKind.Circle, cb = b.Col.Kind == ColliderKind.Circle;
        if (!ca && !cb) return BoxBox(pa, ha, pb, hb, out normal, out depth);
        if (ca && cb)
        {
            float ra = ha.X, rb = hb.X;
            var d = pa - pb;
            float len = d.Length;
            if (len >= ra + rb) return false;
            normal = len > 1e-6f ? d / len : Is3D ? Vector3.Up : new Vector3(0, -1, 0);
            depth = ra + rb - len;
            return true;
        }
        // 箱と球: 球の側から見た向きにそろえて計算し、必要なら向きを反対にする
        bool aIsCircle = ca;
        var pc = aIsCircle ? pa : pb;
        float r = aIsCircle ? ha.X : hb.X;
        var pbx = aIsCircle ? pb : pa;
        var hbx = aIsCircle ? hb : ha;
        if (!CircleBox(pc, r, pbx, hbx, out var n, out depth)) return false; // n: 箱から球へ
        normal = aIsCircle ? n : -n;
        return true;
    }

    // いちばん浅い軸の向きに押し返す
    static bool BoxBox(Vector3 pa, Vector3 ha, Vector3 pb, Vector3 hb, out Vector3 normal, out float depth)
    {
        normal = Vector3.Zero;
        depth = 0;
        var d = pa - pb;
        float ox = ha.X + hb.X - MathF.Abs(d.X), oy = ha.Y + hb.Y - MathF.Abs(d.Y), oz = ha.Z + hb.Z - MathF.Abs(d.Z);
        if (ox <= 0 || oy <= 0 || oz <= 0) return false;
        if (ox <= oy && ox <= oz) { normal = new(d.X < 0 ? -1 : 1, 0, 0); depth = ox; }
        else if (oy <= oz) { normal = new(0, d.Y < 0 ? -1 : 1, 0); depth = oy; }
        else { normal = new(0, 0, d.Z < 0 ? -1 : 1); depth = oz; }
        return true;
    }

    static bool CircleBox(Vector3 pc, float r, Vector3 pb, Vector3 hb, out Vector3 normal, out float depth)
    {
        normal = Vector3.Zero;
        depth = 0;
        var near = new Vector3(Math.Clamp(pc.X, pb.X - hb.X, pb.X + hb.X), Math.Clamp(pc.Y, pb.Y - hb.Y, pb.Y + hb.Y),
            Math.Clamp(pc.Z, pb.Z - hb.Z, pb.Z + hb.Z));
        var d = pc - near;
        float len = d.Length;
        if (len > 1e-6f)
        {
            if (len >= r) return false;
            normal = d / len;
            depth = r - len;
            return true;
        }
        // 球の中心が箱の中にある: いちばん近い面から外へ
        return BoxBox(pc, new Vector3(r, r, Is3D ? r : Flat), pb, hb, out normal, out depth);
    }

    // ================= レイキャスト =================

    internal static bool Raycast(Vector3 origin, Vector3 direction, float maxDistance, out RaycastHit hit, string[]? layers)
    {
        hit = default;
        if (!Is3D) { origin.Z = 0; direction.Z = 0; }
        float len = direction.Length;
        if (len < 1e-6f || !(maxDistance > 0)) return false;
        var dir = direction / len;
        long mask = -1;
        if (layers is { Length: > 0 })
        {
            mask = 0;
            foreach (var l in layers) mask |= 1L << LayerIndexOf(l);
        }
        float best = maxDistance;
        bool found = false;
        foreach (var o in objects.Concat(added))
        {
            if (!o.ActiveInHierarchy || o.IsDestroyed || o.GetComponent<Collider>() is not { } col || col.IsTrigger) continue;
            if ((mask >> col.LayerIndex & 1) == 0) continue;
            var body = new Body { Obj = o, Col = col };
            var p = Pos(body);
            var h = Half(body);
            if (!(col.Kind == ColliderKind.Circle ? RaySphere(origin, dir, p, h.X, out var t, out var n) : RayBox(origin, dir, p, h, out t, out n))) continue;
            if (t > best) continue;
            best = t;
            found = true;
            hit = new RaycastHit { GameObject = o, Point = origin + dir * t, Normal = n, Distance = t };
        }
        if (!Is3D)
        {
            foreach (var o in objects.Concat(added))
            {
                if (!o.ActiveInHierarchy || o.IsDestroyed || o.GetComponent<Tilemap>() is not { Solid: true } tm || (mask >> tm.LayerIndex & 1) == 0) continue;
                if (!RayTiles(tm, origin, dir, best, out var t, out var n) || t > best) continue;
                best = t;
                found = true;
                hit = new RaycastHit { GameObject = o, Point = origin + dir * t, Normal = n, Distance = t };
            }
        }
        return found;
    }

    // 箱（軸にそろった）に入る所。始点が中にあれば当たらない
    static bool RayBox(Vector3 o, Vector3 d, Vector3 p, Vector3 h, out float t, out Vector3 normal)
    {
        t = 0;
        normal = Vector3.Zero;
        float near = float.NegativeInfinity, far = float.PositiveInfinity;
        int axis = -1;
        float sign = 0;
        for (int i = 0; i < 3; i++)
        {
            float oi = i == 0 ? o.X : i == 1 ? o.Y : o.Z, di = i == 0 ? d.X : i == 1 ? d.Y : d.Z;
            float lo = (i == 0 ? p.X : i == 1 ? p.Y : p.Z) - (i == 0 ? h.X : i == 1 ? h.Y : h.Z);
            float hi = (i == 0 ? p.X : i == 1 ? p.Y : p.Z) + (i == 0 ? h.X : i == 1 ? h.Y : h.Z);
            if (MathF.Abs(di) < 1e-9f)
            {
                if (oi < lo || oi > hi) return false;
                continue;
            }
            float t1 = (lo - oi) / di, t2 = (hi - oi) / di;
            if (t1 > t2) (t1, t2) = (t2, t1);
            if (t1 > near) { near = t1; axis = i; sign = di > 0 ? -1 : 1; }
            far = MathF.Min(far, t2);
            if (near > far) return false;
        }
        if (axis < 0 || near < 0) return false;
        t = near;
        normal = axis == 0 ? new(sign, 0, 0) : axis == 1 ? new(0, sign, 0) : new(0, 0, sign);
        return true;
    }

    // 球（2D では円）に入る所。始点が中にあれば当たらない
    static bool RaySphere(Vector3 o, Vector3 d, Vector3 c, float r, out float t, out Vector3 normal)
    {
        t = 0;
        normal = Vector3.Zero;
        var m = o - c;
        float b = Vector3.Dot(m, d), cc = Vector3.Dot(m, m) - r * r;
        if (cc < 0 || b > 0) return false;
        float disc = b * b - cc;
        if (disc < 0) return false;
        t = MathF.Max(-b - MathF.Sqrt(disc), 0);
        normal = r > 1e-6f ? (o + d * t - c) / r : -d;
        return true;
    }

    // ================= 描画 =================

    static void Render()
    {
        float left = 0, top = 0; // 2D のカメラが映す範囲の左上（ワールドの座標）
        if (Is3D) Render3D();
        else
        {
            Put(Op.Clear, background.Rgb);
            if (CurrentCamera() != null || blendFrom != null || shakeLeft > 0)
            {
                var pose = DrawPose();
                left = pose.Pos.X - Screen.Width / 2f;
                top = pose.Pos.Y - Screen.Height / 2f;
                Put(Op.Cam2D, left, top);
            }
        }
        var items = new List<(int Order, int Seq, Component C)>();
        int seq = 0;
        foreach (var o in objects)
        {
            if (!o.ActiveInHierarchy) continue;
            foreach (var c in o.Components)
            {
                if (c is Shape s) items.Add((s.Order, seq++, s));
                else if (c is Label l) items.Add((l.Order, seq++, l));
                else if (c is Sprite sp) items.Add((sp.Order, seq++, sp));
                else if (c is Bar bar) items.Add((bar.Order, seq++, bar));
                else if (c is Tilemap tm && !Is3D) items.Add((tm.Order, seq++, tm));
            }
        }
        items.Sort((x, y) => x.Order != y.Order ? x.Order.CompareTo(y.Order) : x.Seq.CompareTo(y.Seq));
        foreach (var (_, _, c) in items)
        {
            c.Transform.World(out var wp, out var we, out var ws);
            // 2D のカメラが動いていれば、画面に固定するもの（Screen）以外はずらしてかく
            bool fixedOnScreen = c is Shape { Screen: true } || c is Label { Screen: true } || c is Sprite { Screen: true } || c is Bar { Screen: true };
            float dx = fixedOnScreen ? 0 : left, dy = fixedOnScreen ? 0 : top;
            if (c is Shape s)
                Put(s.Kind == ShapeKind.Circle ? Op.Ellipse : Op.Rect, wp.X - dx, wp.Y - dy,
                    s.Transform.StretchW(s.Size.X) * ws.X, s.Transform.StretchH(s.Size.Y) * ws.Y, we.Z, s.Color.Rgb);
            else if (c is Label l)
                PutText(l.Text ?? "", wp.X - dx, wp.Y - dy, l.Size, l.Color.Rgb, (int)l.Align);
            else if (c is Sprite sp && FindImage(sp.Image) is var img and >= 0)
                Put(Op.Image, img, wp.X - dx, wp.Y - dy, sp.Transform.StretchW(sp.Size.X) * ws.X, sp.Transform.StretchH(sp.Size.Y) * ws.Y, we.Z, sp.Color.Rgb,
                    (sp.FlipX ? 1 : 0) | (sp.FlipY ? 2 : 0), sp.Region.X, sp.Region.Y, sp.Region.Width, sp.Region.Height);
            else if (c is Tilemap tm && FindImage(tm.Image) is var ti and >= 0)
                DrawTilemap(tm, ti, left, top);
            else if (c is Bar bar)
            {
                float w = bar.Transform.StretchW(bar.Size.X) * ws.X, h = bar.Transform.StretchH(bar.Size.Y) * ws.Y, v = bar.Value;
                Put(Op.Rect, wp.X - dx, wp.Y - dy, w, h, we.Z, bar.BackColor.Rgb);
                if (v > 0)
                {
                    // 伸びる向きに合わせて、中の四角の大きさと真ん中（回転の前の、バーから見た位置）を決める
                    bool horiz = bar.Direction is BarDirection.LeftToRight or BarDirection.RightToLeft;
                    float fw = horiz ? w * v : w, fh = horiz ? h : h * v;
                    float ox = bar.Direction == BarDirection.LeftToRight ? (fw - w) / 2 : bar.Direction == BarDirection.RightToLeft ? (w - fw) / 2 : 0;
                    float oy = bar.Direction == BarDirection.TopToBottom ? (fh - h) / 2 : bar.Direction == BarDirection.BottomToTop ? (h - fh) / 2 : 0;
                    float ra = we.Z * MathF.PI / 180;
                    Put(Op.Rect, wp.X - dx + ox * MathF.Cos(ra) - oy * MathF.Sin(ra), wp.Y - dy + ox * MathF.Sin(ra) + oy * MathF.Cos(ra), fw, fh, we.Z, bar.FillColor.Rgb);
                }
            }
        }
        RenderDebug(left, top);
    }

    // 3D: カメラ（いちばん上の有効なもの。なければ決まった位置）→ 光 → 形。そのあとの 2D の命令は画面に重ねてかく
    static void Render3D()
    {
        var cam = CurrentCamera();
        var pose = DrawPose();
        Put(Op.View, background.Rgb, pose.Pos.X, pose.Pos.Y, pose.Pos.Z, pose.Rot.X, pose.Rot.Y, pose.Rot.Z, pose.Fov,
            cam?.Near ?? 0.1, cam?.Far ?? 1000, pose.Ortho);
        foreach (var o in objects)
        {
            if (!o.ActiveInHierarchy) continue;
            foreach (var c in o.Components)
            {
                if (c is not Light and not Mesh) continue;
                o.Transform.World(out var p, out var e, out var k);
                if (c is Light l) Put(Op.Light, e.X, e.Y, e.Z, l.Color.Rgb, l.Intensity);
                else if (c is Mesh m)
                    Put(Op.Mesh, (int)m.Kind, p.X, p.Y, p.Z, e.X, e.Y, e.Z, k.X, k.Y, k.Z, m.Color.Rgb);
            }
        }
    }

    // ================= 再生中のヒエラルキーとインスペクター =================

    // Z いまのシーン / H id 名前 有効 プレハブから 残す（DontDestroyOnLoad） / そのあとに選んでいるオブジェクトの全部の値（シーンと同じ形）
    internal static string Snapshot(int selected)
    {
        var sb = new StringBuilder();
        sb.Append("Z\t").Append(Escape(CurrentScene)).Append('\n');
        GameObject? sel = null;
        foreach (var o in objects.Concat(added))
        {
            if (o.IsDestroyed) continue;
            sb.Append("H\t").Append(o.Id).Append('\t').Append(Escape(o.Name)).Append('\t').Append(o.Active ? 1 : 0)
              .Append('\t').Append(o.FromPrefab ? 1 : 0).Append('\t').Append(o.Transform.Root.GameObject.Persistent ? 1 : 0)
              .Append('\t').Append(o.Transform.parent?.GameObject.Id ?? 0).Append('\n');
            if (o.Id == selected) sel = o;
        }
        if (sel != null) WriteObject(sb, sel);
        return sb.ToString();
    }

    static void WriteObject(StringBuilder sb, GameObject o)
    {
        var t = o.Transform;
        sb.Append("O\t").Append(o.Id).Append('\t').Append(Escape(o.Name)).Append('\t').Append(Escape(o.Tag)).Append('\t')
          .Append(o.Active ? 1 : 0).Append('\t').Append(Fmt(t.Position.X)).Append('\t').Append(Fmt(t.Position.Y)).Append('\t')
          .Append(Fmt(t.Rotation)).Append('\t').Append(Fmt(t.Scale.X)).Append('\t').Append(Fmt(t.Scale.Y)).Append('\t')
          .Append(Fmt(t.Position.Z)).Append('\t').Append(Fmt(t.RotX)).Append('\t').Append(Fmt(t.RotY)).Append('\t').Append(Fmt(t.Scale.Z))
          .Append('\t').Append(t.parent?.GameObject.Id ?? 0).Append('\n');
        if (t.Anchor != Anchor.TopLeft || t.Stretch != Stretch.None) sb.Append($"AN\t{(int)t.Anchor}\t{(int)t.Stretch}\n");
        foreach (var c in o.Components)
        {
            switch (c)
            {
                case Shape s:
                    sb.Append($"S\t{(int)s.Kind}\t{Fmt(s.Size.X)}\t{Fmt(s.Size.Y)}\t{s.Color.Rgb}\t{s.Order}\t{(s.Screen ? 1 : 0)}\n");
                    break;
                case Label l:
                    sb.Append($"L\t{Fmt(l.Size)}\t{l.Color.Rgb}\t{l.Order}\t{(int)l.Align}\t{Escape(l.Text ?? "")}\t{(l.Screen ? 1 : 0)}\n");
                    break;
                case Button bn:
                    sb.Append($"BN\t{(bn.Interactable ? 1 : 0)}\t{bn.NormalColor.Rgb}\t{bn.HoverColor.Rgb}\t{bn.PressedColor.Rgb}\t{bn.DisabledColor.Rgb}\n");
                    break;
                case Bar br:
                    sb.Append($"BR\t{Fmt(br.Value)}\t{Fmt(br.Size.X)}\t{Fmt(br.Size.Y)}\t{br.FillColor.Rgb}\t{br.BackColor.Rgb}\t{(int)br.Direction}\t{br.Order}\t{(br.Screen ? 1 : 0)}\n");
                    break;
                case PlayerStart:
                    sb.Append("PS\n");
                    break;
                case AudioSource au:
                    sb.Append($"AU\t{Escape(au.Clip)}\t{Fmt(au.Volume)}\t{Fmt(au.Pitch)}\t{(au.Loop ? 1 : 0)}\t{(au.PlayOnStart ? 1 : 0)}\t{(au.Spatial ? 1 : 0)}\t{Fmt(au.MinDistance)}\t{Fmt(au.MaxDistance)}\t{(VoiceAlive(au.voice) ? 1 : 0)}\n");
                    break;
                case Sprite sp:
                    sb.Append($"I\t{Escape(sp.Image)}\t{Fmt(sp.Size.X)}\t{Fmt(sp.Size.Y)}\t{sp.Color.Rgb}\t{sp.Order}\t{(sp.FlipX ? 1 : 0)}\t{(sp.FlipY ? 1 : 0)}")
                      .Append($"\t{Fmt(sp.Region.X)}\t{Fmt(sp.Region.Y)}\t{Fmt(sp.Region.Width)}\t{Fmt(sp.Region.Height)}\t{(sp.Screen ? 1 : 0)}\n");
                    break;
                case Flipbook fb:
                    sb.Append($"J\t{Escape(fb.current)}\t{Fmt(fb.Speed)}\t{(fb.AutoPlay ? 1 : 0)}\t{fb.frame}\t{(fb.playing ? 1 : 0)}\n");
                    break;
                case Tilemap tm:
                    sb.Append($"U\t{Escape(tm.Image)}\t{Fmt(tm.TileSize.X)}\t{Fmt(tm.TileSize.Y)}\t{tm.cols}\t{tm.rows}\t{tm.Order}\t{(tm.Solid ? 1 : 0)}\t{tm.LayerIndex}\t{FormatTiles(tm.tiles)}\n");
                    break;
                case Collider k:
                    sb.Append($"C\t{(int)k.Kind}\t{Fmt(k.Size.X)}\t{Fmt(k.Size.Y)}\t{(k.IsTrigger ? 1 : 0)}\t{Fmt(k.Size.Z)}\t{k.LayerIndex}\t{Fmt(k.Friction)}\n");
                    break;
                case Rigidbody r:
                    sb.Append($"R\t{Fmt(r.Velocity.X)}\t{Fmt(r.Velocity.Y)}\t{Fmt(r.Gravity)}\t{Fmt(r.Bounciness)}\t{Fmt(r.Velocity.Z)}\t{Fmt(r.Drag)}\n");
                    break;
                case Mesh m:
                    sb.Append($"W\t{(int)m.Kind}\t{m.Color.Rgb}\n");
                    break;
                case Light l:
                    sb.Append($"T\t{l.Color.Rgb}\t{Fmt(l.Intensity)}\n");
                    break;
                case Camera cm:
                    sb.Append($"A\t{Fmt(cm.Fov)}\t{Fmt(cm.Near)}\t{Fmt(cm.Far)}\t{Escape(cm.Target?.Name ?? "")}\t{Fmt(cm.Offset.X)}\t{Fmt(cm.Offset.Y)}\t{Fmt(cm.Offset.Z)}")
                      .Append($"\t{Fmt(cm.Lag)}\t{(cm.LookAtTarget ? 1 : 0)}\t{(cm.LimitBounds ? 1 : 0)}\t{Fmt(cm.BoundsMin.X)}\t{Fmt(cm.BoundsMin.Y)}\t{Fmt(cm.BoundsMax.X)}\t{Fmt(cm.BoundsMax.Y)}\t{(cm.Orthographic ? 1 : 0)}\t{Fmt(cm.OrthoWidth)}\n");
                    break;
                case Behaviour b:
                    sb.Append("B\t").Append(b.GetType().Name).Append('\n');
                    foreach (var f in ScriptFields(b.GetType()))
                        sb.Append("F\t").Append(f.Name).Append('\t').Append(FormatValue(f.GetValue(b))).Append('\n');
                    break;
            }
        }
    }

    // 再生中にインスペクターで値を変えたとき。path は README.md の「再生中に値を変える」
    internal static void Set(int id, string path, string value)
    {
        var o = objects.Concat(added).FirstOrDefault(x => x.Id == id && !x.IsDestroyed);
        if (o == null) return;
        var t = o.Transform;
        var p = path.Split('.');
        switch (p[0])
        {
            case "name": o.Name = Unescape(value); return;
            case "tag": o.Tag = Unescape(value); return;
            case "active": o.Active = value == "1"; return;
            case "tf":
                switch (p[1])
                {
                    case "x": t.Position.X = F(value); break;
                    case "y": t.Position.Y = F(value); break;
                    case "rot": t.Rotation = F(value); break;
                    case "anchor": t.Anchor = (Anchor)Math.Clamp(I(value), 0, 8); break;
                    case "stretch": t.Stretch = (Stretch)Math.Clamp(I(value), 0, 3); break;
                    case "sx": t.Scale.X = F(value); break;
                    case "sy": t.Scale.Y = F(value); break;
                    case "z": t.Position.Z = F(value); break;
                    case "rx": t.RotX = F(value); break;
                    case "ry": t.RotY = F(value); break;
                    case "sz": t.Scale.Z = F(value); break;
                }
                return;
            case "mesh" when o.GetComponent<Mesh>() is { } m:
                if (p[1] == "kind") m.Kind = (MeshKind)I(value);
                else if (p[1] == "color") m.Color = new Color(I(value));
                return;
            case "light" when o.GetComponent<Light>() is { } lt:
                if (p[1] == "color") lt.Color = new Color(I(value));
                else if (p[1] == "intensity") lt.Intensity = F(value);
                return;
            case "cam" when o.GetComponent<Camera>() is { } cam:
                switch (p[1])
                {
                    case "fov": cam.Fov = F(value); break;
                    case "near": cam.Near = F(value); break;
                    case "far": cam.Far = F(value); break;
                    case "ortho": cam.Orthographic = value == "1"; break;
                    case "owidth": cam.OrthoWidth = F(value); break;
                    case "follow": cam.Target = null; cam.FollowName = Unescape(value); break; // 名前で探しなおす
                    case "ox": cam.Offset.X = F(value); break;
                    case "oy": cam.Offset.Y = F(value); break;
                    case "oz": cam.Offset.Z = F(value); break;
                    case "lag": cam.Lag = F(value); break;
                    case "look": cam.LookAtTarget = value == "1"; break;
                    case "limit": cam.LimitBounds = value == "1"; break;
                    case "minx": cam.BoundsMin.X = F(value); break;
                    case "miny": cam.BoundsMin.Y = F(value); break;
                    case "maxx": cam.BoundsMax.X = F(value); break;
                    case "maxy": cam.BoundsMax.Y = F(value); break;
                }
                return;
            case "shape" when o.GetComponent<Shape>() is { } s:
                switch (p[1])
                {
                    case "kind": s.Kind = (ShapeKind)I(value); break;
                    case "w": s.Size.X = F(value); break;
                    case "h": s.Size.Y = F(value); break;
                    case "color": s.Color = new Color(I(value)); break;
                    case "order": s.Order = I(value); break;
                    case "screen": s.Screen = value == "1"; break;
                }
                return;
            case "button" when o.GetComponent<Button>() is { } bn:
                switch (p[1])
                {
                    case "interactable": bn.Interactable = value == "1"; break;
                    case "normal": bn.NormalColor = new Color(I(value)); break;
                    case "hover": bn.HoverColor = new Color(I(value)); break;
                    case "pressed": bn.PressedColor = new Color(I(value)); break;
                    case "disabled": bn.DisabledColor = new Color(I(value)); break;
                }
                return;
            case "au" when o.GetComponent<AudioSource>() is { } au:
                switch (p[1])
                {
                    case "clip": { var n = Unescape(value); au.SetClipUnchecked(FindClip(n) >= 0 ? n : ""); break; }
                    case "volume": au.Volume = F(value); break;
                    case "pitch": au.Pitch = F(value); break;
                    case "loop": au.Loop = value == "1"; break;
                    case "start": au.PlayOnStart = value == "1"; break;
                    case "spatial": au.Spatial = value == "1"; break;
                    case "min": au.MinDistance = F(value); break;
                    case "max": au.MaxDistance = F(value); break;
                }
                return;
            case "bar" when o.GetComponent<Bar>() is { } br:
                switch (p[1])
                {
                    case "value": br.Value = F(value); break;
                    case "w": br.Size.X = F(value); break;
                    case "h": br.Size.Y = F(value); break;
                    case "fill": br.FillColor = new Color(I(value)); break;
                    case "back": br.BackColor = new Color(I(value)); break;
                    case "dir": br.Direction = (BarDirection)Math.Clamp(I(value), 0, 3); break;
                    case "order": br.Order = I(value); break;
                    case "screen": br.Screen = value == "1"; break;
                }
                return;
            case "label" when o.GetComponent<Label>() is { } l:
                switch (p[1])
                {
                    case "text": l.Text = Unescape(value); break;
                    case "size": l.Size = F(value); break;
                    case "color": l.Color = new Color(I(value)); break;
                    case "order": l.Order = I(value); break;
                    case "align": l.Align = (TextAlign)I(value); break;
                    case "screen": l.Screen = value == "1"; break;
                }
                return;
            case "spr" when o.GetComponent<Sprite>() is { } sp:
                switch (p[1])
                {
                    case "image": sp.SetImageUnchecked(Unescape(value)); break;
                    case "w": sp.Size.X = F(value); break;
                    case "h": sp.Size.Y = F(value); break;
                    case "color": sp.Color = new Color(I(value)); break;
                    case "order": sp.Order = I(value); break;
                    case "flipx": sp.FlipX = value == "1"; break;
                    case "flipy": sp.FlipY = value == "1"; break;
                    case "rx": sp.Region.X = F(value); break;
                    case "ry": sp.Region.Y = F(value); break;
                    case "rw": sp.Region.Width = F(value); break;
                    case "rh": sp.Region.Height = F(value); break;
                    case "screen": sp.Screen = value == "1"; break;
                }
                return;
            case "fb" when o.GetComponent<Flipbook>() is { } fb:
                switch (p[1])
                {
                    case "anim":
                        var name = Unescape(value);
                        if (FindAnim(name) is { } an) { fb.current = name; fb.time = 0; fb.frame = 0; fb.playing = true; ApplyFrame(fb, an); }
                        else { fb.current = name; fb.playing = false; }
                        break;
                    case "speed": fb.Speed = F(value); break;
                    case "auto": fb.AutoPlay = value == "1"; break;
                }
                return;
            case "tm" when o.GetComponent<Tilemap>() is { } tm:
                switch (p[1])
                {
                    case "image": tm.SetImageUnchecked(Unescape(value)); break;
                    case "tw": tm.TileSize.X = F(value); break;
                    case "th": tm.TileSize.Y = F(value); break;
                    case "order": tm.Order = I(value); break;
                    case "solid": tm.Solid = value == "1"; break;
                    case "layer": tm.LayerIndex = Math.Clamp(I(value), 0, layerNames.Count - 1); break;
                }
                return;
            case "col" when o.GetComponent<Collider>() is { } k:
                switch (p[1])
                {
                    case "kind": k.Kind = (ColliderKind)I(value); break;
                    case "w": k.Size.X = F(value); break;
                    case "h": k.Size.Y = F(value); break;
                    case "d": k.Size.Z = F(value); break;
                    case "trigger": k.IsTrigger = value == "1"; break;
                    case "layer": k.LayerIndex = Math.Clamp(I(value), 0, layerNames.Count - 1); break;
                    case "friction": k.Friction = F(value); break;
                }
                return;
            case "rb" when o.GetComponent<Rigidbody>() is { } r:
                switch (p[1])
                {
                    case "vx": r.Velocity.X = F(value); break;
                    case "vy": r.Velocity.Y = F(value); break;
                    case "vz": r.Velocity.Z = F(value); break;
                    case "gravity": r.Gravity = F(value); break;
                    case "bounciness": r.Bounciness = F(value); break;
                    case "drag": r.Drag = F(value); break;
                }
                return;
            case "B" when p.Length == 3:
                // B.<何番目のスクリプトか>.<フィールド名>
                var scripts = o.Components.OfType<Behaviour>().ToList();
                int index = I(p[1]);
                if (index < 0 || index >= scripts.Count) return;
                var f = scripts[index].GetType().GetField(p[2], BindingFlags.Public | BindingFlags.Instance);
                if (f != null && !f.IsInitOnly && TypeName(f.FieldType) != "")
                    f.SetValue(scripts[index], ParseValue(f.FieldType, value));
                return;
        }
    }
}
