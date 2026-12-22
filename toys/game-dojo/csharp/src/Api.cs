// ゲーム道場（C#）でスクリプトから使える型。エンジン本体（シーンの読み込み・毎フレームの処理・当たり判定）は Engine.cs。
// C++ 版（cpp/engine.h）と同じ並び・同じ意味にしてある（名前の付け方だけ各言語に合わせる）。
//
//   public class Player : Behaviour
//   {
//       public float speed = 200;                 // public なフィールドはインスペクターに出る
//       public override void Start() { }          // 最初のフレームの前に 1 回
//       public override void Update() { }         // 毎フレーム
//       public override void OnCollision(Collision c) { }   // ぶつかった瞬間
//       public override void OnTrigger(GameObject other) { } // トリガーに入った瞬間
//       public override void OnCollisionExit(GameObject other) { } // 離れた瞬間（OnTriggerExit も）
//   }
//
// 2D: 座標はピクセル。画面の左上が (0, 0)、右が x のプラス、下が y のプラス。回転は度（時計回り）。
// 3D: 座標はメートルのつもりの単位。右が x、上が y、奥が z のプラス。回転は度（x・y・z 軸のまわり）。
//     Shape と Label は 3D でも画面に重ねてかく（位置はピクセル。スコアなどの表示に使う）。
using System.Globalization;

namespace GameDojo;

// ---- 値の型 ----

/// <summary>2 次元のベクトル（位置・速さ・向き）。</summary>
public struct Vector2 : IEquatable<Vector2>
{
    public float X, Y;
    public Vector2(float x, float y) { X = x; Y = y; }

    public static Vector2 Zero => new(0, 0);
    public static Vector2 One => new(1, 1);
    public static Vector2 Up => new(0, -1);    // 画面の上（y は下がプラスなので -1）
    public static Vector2 Down => new(0, 1);
    public static Vector2 Left => new(-1, 0);
    public static Vector2 Right => new(1, 0);

    public readonly float Length => MathF.Sqrt(X * X + Y * Y);
    /// <summary>向きはそのままで長さを 1 にしたもの（長さ 0 なら Zero）</summary>
    public readonly Vector2 Normalized { get { var l = Length; return l > 1e-6f ? new(X / l, Y / l) : Zero; } }

    public static Vector2 operator +(Vector2 a, Vector2 b) => new(a.X + b.X, a.Y + b.Y);
    public static Vector2 operator -(Vector2 a, Vector2 b) => new(a.X - b.X, a.Y - b.Y);
    public static Vector2 operator -(Vector2 a) => new(-a.X, -a.Y);
    public static Vector2 operator *(Vector2 a, float k) => new(a.X * k, a.Y * k);
    public static Vector2 operator *(float k, Vector2 a) => new(a.X * k, a.Y * k);
    public static Vector2 operator /(Vector2 a, float k) => new(a.X / k, a.Y / k);
    public static bool operator ==(Vector2 a, Vector2 b) => a.X == b.X && a.Y == b.Y;
    public static bool operator !=(Vector2 a, Vector2 b) => !(a == b);

    public static float Dot(Vector2 a, Vector2 b) => a.X * b.X + a.Y * b.Y;
    public static float Distance(Vector2 a, Vector2 b) => (a - b).Length;
    /// <summary>a から b へ t（0〜1）の割合だけ進んだ点</summary>
    public static Vector2 Lerp(Vector2 a, Vector2 b, float t) => a + (b - a) * Math.Clamp(t, 0f, 1f);
    /// <summary>a から b へ、最大 maxDistance だけ近づいた点</summary>
    public static Vector2 MoveTowards(Vector2 a, Vector2 b, float maxDistance)
    {
        var d = b - a;
        var l = d.Length;
        return l <= maxDistance || l < 1e-6f ? b : a + d / l * maxDistance;
    }
    /// <summary>v を、向き normal（長さ 1）の面で跳ね返したもの</summary>
    public static Vector2 Reflect(Vector2 v, Vector2 normal) => v - 2 * Dot(v, normal) * normal;
    /// <summary>角度（度。右が 0、時計回り）の向きの、長さ 1 のベクトル</summary>
    public static Vector2 FromAngle(float degrees)
    {
        var r = degrees * MathF.PI / 180;
        return new(MathF.Cos(r), MathF.Sin(r));
    }

    public readonly bool Equals(Vector2 o) => this == o;
    public override readonly bool Equals(object? o) => o is Vector2 v && this == v;
    public override readonly int GetHashCode() => HashCode.Combine(X, Y);
    public override readonly string ToString() =>
        $"({X.ToString("0.##", CultureInfo.InvariantCulture)}, {Y.ToString("0.##", CultureInfo.InvariantCulture)})";
}

/// <summary>3 次元のベクトル（3D の位置・向き・大きさ）。Vector2 とはそのまま入れかえられる（Vector2 にすると Z は消える）</summary>
public struct Vector3 : IEquatable<Vector3>
{
    public float X, Y, Z;
    public Vector3(float x, float y, float z = 0) { X = x; Y = y; Z = z; }

    public static Vector3 Zero => new(0, 0, 0);
    public static Vector3 One => new(1, 1, 1);
    public static Vector3 Up => new(0, 1, 0);       // 3D の上（2D の Vector2.Up とは向きが反対）
    public static Vector3 Down => new(0, -1, 0);
    public static Vector3 Left => new(-1, 0, 0);
    public static Vector3 Right => new(1, 0, 0);
    public static Vector3 Forward => new(0, 0, 1);  // 奥
    public static Vector3 Back => new(0, 0, -1);

    public readonly float Length => MathF.Sqrt(X * X + Y * Y + Z * Z);
    /// <summary>向きはそのままで長さを 1 にしたもの（長さ 0 なら Zero）</summary>
    public readonly Vector3 Normalized { get { var l = Length; return l > 1e-6f ? new(X / l, Y / l, Z / l) : Zero; } }

    public static implicit operator Vector3(Vector2 v) => new(v.X, v.Y, 0);
    public static implicit operator Vector2(Vector3 v) => new(v.X, v.Y);

    public static Vector3 operator +(Vector3 a, Vector3 b) => new(a.X + b.X, a.Y + b.Y, a.Z + b.Z);
    public static Vector3 operator -(Vector3 a, Vector3 b) => new(a.X - b.X, a.Y - b.Y, a.Z - b.Z);
    // Vector2 とまぜたとき（2D のスクリプトの Transform.Position + new Vector2(...) など）は Vector3 にする
    public static Vector3 operator +(Vector3 a, Vector2 b) => new(a.X + b.X, a.Y + b.Y, a.Z);
    public static Vector3 operator +(Vector2 a, Vector3 b) => new(a.X + b.X, a.Y + b.Y, b.Z);
    public static Vector3 operator -(Vector3 a, Vector2 b) => new(a.X - b.X, a.Y - b.Y, a.Z);
    public static Vector3 operator -(Vector2 a, Vector3 b) => new(a.X - b.X, a.Y - b.Y, -b.Z);
    public static Vector3 operator -(Vector3 a) => new(-a.X, -a.Y, -a.Z);
    public static Vector3 operator *(Vector3 a, float k) => new(a.X * k, a.Y * k, a.Z * k);
    public static Vector3 operator *(float k, Vector3 a) => new(a.X * k, a.Y * k, a.Z * k);
    public static Vector3 operator /(Vector3 a, float k) => new(a.X / k, a.Y / k, a.Z / k);
    public static bool operator ==(Vector3 a, Vector3 b) => a.X == b.X && a.Y == b.Y && a.Z == b.Z;
    public static bool operator !=(Vector3 a, Vector3 b) => !(a == b);
    public static bool operator ==(Vector3 a, Vector2 b) => a == (Vector3)b;
    public static bool operator !=(Vector3 a, Vector2 b) => !(a == (Vector3)b);
    public static bool operator ==(Vector2 a, Vector3 b) => (Vector3)a == b;
    public static bool operator !=(Vector2 a, Vector3 b) => !((Vector3)a == b);

    public static float Dot(Vector3 a, Vector3 b) => a.X * b.X + a.Y * b.Y + a.Z * b.Z;
    /// <summary>a と b の両方に直角な向き（外積）</summary>
    public static Vector3 Cross(Vector3 a, Vector3 b) => new(a.Y * b.Z - a.Z * b.Y, a.Z * b.X - a.X * b.Z, a.X * b.Y - a.Y * b.X);
    public static float Distance(Vector3 a, Vector3 b) => (a - b).Length;
    /// <summary>a から b へ t（0〜1）の割合だけ進んだ点</summary>
    public static Vector3 Lerp(Vector3 a, Vector3 b, float t) => a + (b - a) * Math.Clamp(t, 0f, 1f);
    /// <summary>a から b へ、最大 maxDistance だけ近づいた点</summary>
    public static Vector3 MoveTowards(Vector3 a, Vector3 b, float maxDistance)
    {
        var d = b - a;
        var l = d.Length;
        return l <= maxDistance || l < 1e-6f ? b : a + d / l * maxDistance;
    }

    public readonly bool Equals(Vector3 o) => this == o;
    public override readonly bool Equals(object? o) => o is Vector3 v && this == v;
    public override readonly int GetHashCode() => HashCode.Combine(X, Y, Z);
    public override readonly string ToString() =>
        $"({X.ToString("0.##", CultureInfo.InvariantCulture)}, {Y.ToString("0.##", CultureInfo.InvariantCulture)}, {Z.ToString("0.##", CultureInfo.InvariantCulture)})";
}

/// <summary>色。new Color(255, 128, 0) か、Color.Red のように書く。</summary>
public readonly struct Color : IEquatable<Color>
{
    public readonly int Rgb;
    public Color(int r, int g, int b) => Rgb = (Clamp(r) << 16) | (Clamp(g) << 8) | Clamp(b);
    internal Color(int rgb) => Rgb = rgb & 0xffffff;
    static int Clamp(int v) => v < 0 ? 0 : v > 255 ? 255 : v;
    public int R => (Rgb >> 16) & 255;
    public int G => (Rgb >> 8) & 255;
    public int B => Rgb & 255;

    public static readonly Color Black = new(0x000000), White = new(0xffffff), Gray = new(0x808080),
        DarkGray = new(0x404040), Red = new(0xe53935), Orange = new(0xfb8c00), Yellow = new(0xfdd835),
        Green = new(0x43a047), SkyBlue = new(0x4fc3f7), Blue = new(0x1e88e5), Purple = new(0x8e24aa),
        Pink = new(0xf06292), Brown = new(0x795548), Navy = new(0x1a237e);

    public bool Equals(Color o) => Rgb == o.Rgb;
    public override bool Equals(object? o) => o is Color c && c.Rgb == Rgb;
    public override int GetHashCode() => Rgb;
    public static bool operator ==(Color a, Color b) => a.Rgb == b.Rgb;
    public static bool operator !=(Color a, Color b) => a.Rgb != b.Rgb;
    public override string ToString() => "#" + Rgb.ToString("x6");
}

public enum Key
{
    Left, Right, Up, Down, Space, Enter, Z, X, C, A, S, D, W, Shift, Escape,
    // ゲームパッド（標準の並び。A は下のボタン、L / R は肩のボタン、上下左右は十字キー）
    PadA, PadB, PadX, PadY, PadL, PadR, PadStart, PadSelect, PadUp, PadDown, PadLeft, PadRight,
}
public enum Sound { Coin, Jump, Hit, Explode, Shoot, Select }
public enum ShapeKind { Rect, Circle }
public enum ColliderKind { Box, Circle, Sphere = Circle }
public enum TextAlign { Left, Center }
public enum MeshKind { Box, Sphere, Plane, Cylinder }
public enum BarDirection { LeftToRight, RightToLeft, BottomToTop, TopToBottom }
/// <summary>アンカー: 親のないオブジェクトの Position を、画面のどこから測るか（TopLeft なら今までどおり画面の左上から）</summary>
public enum Anchor { TopLeft, Top, TopRight, Left, Center, Right, BottomLeft, Bottom, BottomRight }
/// <summary>画面に合わせて伸ばす向き。伸ばすと Shape・Sprite・Bar の幅（高さ）は「画面の幅（高さ）+ Size」になる</summary>
public enum Stretch { None, Horizontal, Vertical, Both }

// ---- ゲームオブジェクトとコンポーネント ----

public sealed class GameObject
{
    public int Id { get; internal set; }
    public string Name { get; set; } = "";
    /// <summary>タグ。いくつも付けるときは "Enemy,Boss" のように , でつなぐ。"Enemy.Flying" のように . で階層にできる</summary>
    public string Tag { get; set; } = "";
    /// <summary>タグの一覧（Tag を , で分けたもの）</summary>
    public string[] Tags => Scene.SplitTags(Tag);
    /// <summary>タグを持っているか。"Enemy" は "Enemy" にも "Enemy.Flying" にも当たる（下の階層も含む）</summary>
    public bool HasTag(string tag) => Scene.HasTag(Tag, tag);
    /// <summary>タグを足す（もうあれば何もしない）</summary>
    public void AddTag(string tag) => Tag = Scene.AddTag(Tag, tag);
    /// <summary>タグを外す（同じ名前のものだけ。下の階層は残る）</summary>
    public void RemoveTag(string tag) => Tag = Scene.RemoveTag(Tag, tag);
    /// <summary>false のあいだは Update も当たり判定も描画もされない（子も止まる）</summary>
    public bool Active { get; set; } = true;
    /// <summary>自分と親が全部 Active か（親を無効にすると子も止まる）</summary>
    public bool ActiveInHierarchy => Active && (Transform.parent == null || Transform.parent.GameObject.ActiveInHierarchy);
    public Transform Transform { get; }
    /// <summary>Destroy されたら true（そのオブジェクトはもう使わない）</summary>
    public bool IsDestroyed { get; internal set; }
    internal readonly List<Component> Components = new();
    internal bool FromPrefab;
    internal bool Persistent; // DontDestroyOnLoad したもの

    internal GameObject()
    {
        Transform = new Transform();
        Add(Transform);
    }
    internal void Add(Component c)
    {
        c.GameObject = this;
        Components.Add(c);
    }

    /// <summary>付いているコンポーネント（スクリプトを含む）を探す。なければ null</summary>
    public T? GetComponent<T>() where T : class
    {
        foreach (var c in Components) if (c is T t) return t;
        return null;
    }
    /// <summary>付いているコンポーネントのうち、T のもの（インターフェースでもよい）を全部。付いている順</summary>
    public List<T> GetComponents<T>() where T : class
    {
        var list = new List<T>();
        foreach (var c in Components) if (c is T t) list.Add(t);
        return list;
    }
    public void SetActive(bool active) => Active = active;
    public override string ToString() => Name;
}

public abstract class Component
{
    public GameObject GameObject { get; internal set; } = null!;
    public Transform Transform => GameObject.Transform;
    public T? GetComponent<T>() where T : class => GameObject.GetComponent<T>();
    public List<T> GetComponents<T>() where T : class => GameObject.GetComponents<T>();
}

public sealed class Transform : Component
{
    /// <summary>位置。親がいれば親からの位置（親の回転・大きさの中で）、いなければワールドの位置。2D では X・Y だけ使う</summary>
    public Vector3 Position;
    /// <summary>2D の回転（度。時計回り）。3D では z 軸のまわりの回転（EulerAngles.Z と同じ）。親がいれば親からの回転</summary>
    public float Rotation;
    internal float RotX, RotY;
    /// <summary>大きさの倍率。親がいれば親の大きさにさらにかける。2D では X・Y だけ使う</summary>
    public Vector3 Scale = Vector3.One;
    internal Transform? parent;
    internal readonly List<Transform> children = new();
    /// <summary>アンカー（親がないときだけ効く。3D のプロジェクトでは画面に重ねる 2D に使う）。Center なら Position は画面の真ん中からの位置。画面の大きさが変わってもついて動く。変えても Position はそのまま</summary>
    public Anchor Anchor;
    /// <summary>画面に合わせて伸ばす（親がないときだけ）。Horizontal なら横の位置は画面の真ん中から測り、Shape・Sprite・Bar の幅は 画面の幅 + Size.X</summary>
    public Stretch Stretch;
    // アンカーの点（効かないときは (0, 0)）
    internal Vector3 AnchorPoint()
    {
        if (parent != null || (Anchor == Anchor.TopLeft && Stretch == Stretch.None)) return Vector3.Zero;
        int a = (int)Anchor;
        float ax = (Stretch & Stretch.Horizontal) != 0 ? 0.5f : a % 3 * 0.5f, ay = (Stretch & Stretch.Vertical) != 0 ? 0.5f : a / 3 * 0.5f;
        return new(ax * Scene.ScreenW, ay * Scene.ScreenH, 0);
    }
    // 伸ばしたときの幅・高さ（伸ばさなければそのまま）
    internal float StretchW(float w) => parent == null && (Stretch & Stretch.Horizontal) != 0 ? Scene.ScreenW + w : w;
    internal float StretchH(float h) => parent == null && (Stretch & Stretch.Vertical) != 0 ? Scene.ScreenH + h : h;

    /// <summary>3D の回転（度）。z 軸 → x 軸 → y 軸の順にまわす。Transform.EulerAngles = new Vector3(0, 90, 0) のように書く</summary>
    public Vector3 EulerAngles
    {
        get => new(RotX, RotY, Rotation);
        set { RotX = value.X; RotY = value.Y; Rotation = value.Z; }
    }
    public void Translate(Vector3 delta) => Position += delta;
    /// <summary>いまの向きから、さらに x・y・z 軸のまわりにまわす（度）</summary>
    public void Rotate(float x, float y, float z) { RotX += x; RotY += y; Rotation += z; }
    /// <summary>3D で target（ワールドの位置）の方を向く（z 軸のまわりの回転は 0 にする）</summary>
    public void LookAt(Vector3 target)
    {
        var d = target - WorldPosition;
        float h = MathF.Sqrt(d.X * d.X + d.Z * d.Z);
        if (h < 1e-6f && MathF.Abs(d.Y) < 1e-6f) return;
        WorldEulerAngles = new(MathF.Atan2(-d.Y, h) * 180 / MathF.PI, MathF.Atan2(d.X, d.Z) * 180 / MathF.PI, 0);
    }

    /// <summary>3D でこのオブジェクトが向いている前（ワールドの向き。回転 0 なら Vector3.Forward）</summary>
    public Vector3 Forward => Rot3.Turn(WorldEulerAngles, Vector3.Forward);
    public Vector3 Right => Rot3.Turn(WorldEulerAngles, Vector3.Right);
    public Vector3 Up => Rot3.Turn(WorldEulerAngles, Vector3.Up);

    // ---- 親子 ----

    /// <summary>親（いなければ null）</summary>
    public Transform? Parent => parent;
    /// <summary>いちばん上の親（親がいなければ自分）</summary>
    public Transform Root { get { var t = this; while (t.parent != null) t = t.parent; return t; } }
    public int ChildCount => children.Count;
    /// <summary>i 番目（0 から）の子</summary>
    public Transform GetChild(int index) => index >= 0 && index < children.Count ? children[index]
        : throw new ArgumentOutOfRangeException(nameof(index), $"「{GameObject.Name}」の子は {children.Count} 個です（0 から数えます）");
    /// <summary>子の一覧（その時点の写し）</summary>
    public Transform[] Children => children.ToArray();
    /// <summary>名前で子を探す。"Arm/Hand" のように / で孫もたどれる。なければ null</summary>
    public Transform? Find(string path)
    {
        var t = this;
        foreach (var name in (path ?? "").Split('/'))
        {
            t = t.children.Find(c => !c.GameObject.IsDestroyed && c.GameObject.Name == name);
            if (t == null) return null;
        }
        return t;
    }
    /// <summary>親を変える（null で親から外す）。worldPositionStays なら画面の上の位置・向き・大きさは変えない（Position などを付けかえる）</summary>
    public void SetParent(Transform? parent, bool worldPositionStays = true) => Scene.SetParent(this, parent, worldPositionStays);

    /// <summary>ワールドの位置（親の位置・回転・大きさを全部かけたもの）。入れると親から見た Position を合わせる</summary>
    public Vector3 WorldPosition
    {
        get { World(out var p, out _, out _); return p; }
        set
        {
            if (parent == null) { Position = value - AnchorPoint(); return; }
            parent.World(out var pp, out var pe, out var ps);
            var d = Rot3.Inverse(pe, value - pp);
            Position = new(Div(d.X, ps.X), Div(d.Y, ps.Y), Div(d.Z, ps.Z));
        }
    }
    /// <summary>ワールドの回転（2D の回転・3D の z 軸のまわり）</summary>
    public float WorldRotation
    {
        get => WorldEulerAngles.Z;
        set { var e = WorldEulerAngles; WorldEulerAngles = new(e.X, e.Y, value); }
    }
    /// <summary>ワールドの 3D の回転（度）</summary>
    public Vector3 WorldEulerAngles
    {
        get { World(out _, out var e, out _); return e; }
        set
        {
            if (parent == null) { EulerAngles = value; return; }
            parent.World(out _, out var pe, out _);
            EulerAngles = Rot3.Local(pe, value);
        }
    }
    /// <summary>ワールドの大きさ（親の大きさを全部かけたもの）</summary>
    public Vector3 WorldScale { get { World(out _, out _, out var s); return s; } }
    /// <summary>このオブジェクトから見た位置 → ワールドの位置</summary>
    public Vector3 TransformPoint(Vector3 point)
    {
        World(out var p, out var e, out var s);
        return p + Rot3.Apply(e, new Vector3(point.X * s.X, point.Y * s.Y, point.Z * s.Z));
    }
    /// <summary>ワールドの位置 → このオブジェクトから見た位置</summary>
    public Vector3 InverseTransformPoint(Vector3 point)
    {
        World(out var p, out var e, out var s);
        var d = Rot3.Inverse(e, point - p);
        return new(Div(d.X, s.X), Div(d.Y, s.Y), Div(d.Z, s.Z));
    }

    static float Div(float a, float b) => MathF.Abs(b) < 1e-12f ? 0 : a / b;

    // ワールドの位置・回転・大きさ。親がいなければ自分の値のまま
    internal void World(out Vector3 pos, out Vector3 euler, out Vector3 scale)
    {
        if (parent == null) { pos = Position + AnchorPoint(); euler = EulerAngles; scale = Scale; return; }
        parent.World(out var pp, out var pe, out var ps);
        scale = new(ps.X * Scale.X, ps.Y * Scale.Y, ps.Z * Scale.Z);
        pos = pp + Rot3.Apply(pe, new Vector3(Position.X * ps.X, Position.Y * ps.Y, Position.Z * ps.Z));
        euler = Rot3.Combine(pe, EulerAngles);
    }
}

// 回転の計算（EulerAngles は z → x → y の順にまわす）。z だけの回転どうしは足し算で済ませる（2D と同じ値になるように）
static class Rot3
{
    const float K = MathF.PI / 180;

    internal static Vector3 Turn(Vector3 e, Vector3 v)
    {
        float cz = MathF.Cos(e.Z * K), sz = MathF.Sin(e.Z * K);
        v = new(v.X * cz - v.Y * sz, v.X * sz + v.Y * cz, v.Z);
        float cx = MathF.Cos(e.X * K), sx = MathF.Sin(e.X * K);
        v = new(v.X, v.Y * cx - v.Z * sx, v.Y * sx + v.Z * cx);
        float cy = MathF.Cos(e.Y * K), sy = MathF.Sin(e.Y * K);
        return new(v.X * cy + v.Z * sy, v.Y, -v.X * sy + v.Z * cy);
    }
    // 親の回転 e でまわす（回転がなければそのまま）
    internal static Vector3 Apply(Vector3 e, Vector3 v) => e.X == 0 && e.Y == 0 && e.Z == 0 ? v : Turn(e, v);
    // 逆にまわす（y → x → z の順に、反対の向きへ）
    internal static Vector3 Inverse(Vector3 e, Vector3 v)
    {
        if (e.X == 0 && e.Y == 0 && e.Z == 0) return v;
        float cy = MathF.Cos(e.Y * K), sy = MathF.Sin(e.Y * K);
        v = new(v.X * cy - v.Z * sy, v.Y, v.X * sy + v.Z * cy);
        float cx = MathF.Cos(e.X * K), sx = MathF.Sin(e.X * K);
        v = new(v.X, v.Y * cx + v.Z * sx, -v.Y * sx + v.Z * cx);
        float cz = MathF.Cos(e.Z * K), sz = MathF.Sin(e.Z * K);
        return new(v.X * cz + v.Y * sz, -v.X * sz + v.Y * cz, v.Z);
    }
    // 回転の行列（行ごと 3 つずつ）
    static float[] Matrix(Vector3 e)
    {
        float cx = MathF.Cos(e.X * K), sx = MathF.Sin(e.X * K), cy = MathF.Cos(e.Y * K), sy = MathF.Sin(e.Y * K);
        float cz = MathF.Cos(e.Z * K), sz = MathF.Sin(e.Z * K);
        return [cy * cz + sy * sx * sz, -cy * sz + sy * sx * cz, sy * cx,
                cx * sz, cx * cz, -sx,
                -sy * cz + cy * sx * sz, sy * sz + cy * sx * cz, cy * cx];
    }
    static float[] Mul(float[] a, float[] b, bool transposeA)
    {
        var r = new float[9];
        for (int i = 0; i < 3; i++)
            for (int j = 0; j < 3; j++)
            {
                float v = 0;
                for (int k = 0; k < 3; k++) v += (transposeA ? a[k * 3 + i] : a[i * 3 + k]) * b[k * 3 + j];
                r[i * 3 + j] = v;
            }
        return r;
    }
    static Vector3 Euler(float[] m)
    {
        float s = Math.Clamp(-m[5], -1f, 1f);
        float x = MathF.Asin(s), y, z;
        if (MathF.Abs(s) < 0.99999f) { y = MathF.Atan2(m[2], m[8]); z = MathF.Atan2(m[3], m[4]); }
        else { y = MathF.Atan2(-m[6], m[0]); z = 0; }
        return new(x / K, y / K, z / K);
    }
    // 親の回転 p の中で l だけまわした、ワールドの回転
    internal static Vector3 Combine(Vector3 p, Vector3 l) =>
        p.X == 0 && p.Y == 0 && l.X == 0 && l.Y == 0 ? new Vector3(0, 0, p.Z + l.Z) : Euler(Mul(Matrix(p), Matrix(l), false));
    // ワールドの回転 w になるような、親の回転 p から見た回転
    internal static Vector3 Local(Vector3 p, Vector3 w) =>
        p.X == 0 && p.Y == 0 && w.X == 0 && w.Y == 0 ? new Vector3(0, 0, w.Z - p.Z) : Euler(Mul(Matrix(p), Matrix(w), true));
}

/// <summary>四角か円をかく。大きさは Size × Transform.Scale。Order が大きいほど手前</summary>
public sealed class Shape : Component
{
    public ShapeKind Kind = ShapeKind.Rect;
    public Vector2 Size = new(32, 32);
    public Color Color = Color.White;
    public int Order;
    /// <summary>true なら画面に固定する（2D でカメラが動いても動かない。スコアなどの表示に使う）。3D ではいつも画面に固定</summary>
    public bool Screen;
}

/// <summary>文字をかく。位置は Transform.Position（Align が Left なら左上、Center なら上の真ん中）</summary>
public sealed class Label : Component
{
    public string Text = "";
    public float Size = 16;
    public Color Color = Color.White;
    public int Order = 100;
    public TextAlign Align = TextAlign.Left;
    /// <summary>true なら画面に固定する（2D でカメラが動いても動かない。スコアなどの表示に使う）。3D ではいつも画面に固定</summary>
    public bool Screen;
}

/// <summary>押せるボタン。同じオブジェクトの Shape か Sprite の形のところを、マウス（タッチ）で押して離すと
/// スクリプトの OnClick() が呼ばれる。色は Shape（Sprite）の Color を、ふつう・乗った・押している・押せないの色に変えて見せる。
/// 重なっていれば、いちばん手前（Order が大きい）のボタンだけが押される。ボタンで押し始めたあいだ、Input の GetMouseButton などは false になる</summary>
public sealed class Button : Component
{
    /// <summary>false なら押せない（DisabledColor になる）</summary>
    public bool Interactable = true;
    public Color NormalColor = new(0x3b82f6);
    public Color HoverColor = new(0x60a5fa);
    public Color PressedColor = new(0x1d4ed8);
    public Color DisabledColor = new(0x4b5563);
    /// <summary>マウスが上に乗っているか</summary>
    public bool IsHovered { get; internal set; }
    /// <summary>押しているあいだ true</summary>
    public bool IsPressed { get; internal set; }
    /// <summary>このフレームで押された（OnClick が呼ばれた）なら true</summary>
    public bool WasClicked { get; internal set; }
}

/// <summary>HP やゲージのバー。Size の四角の後ろを BackColor で、Value（0〜1）の分だけを FillColor でかく。
/// 位置は Transform.Position（真ん中）。大きさは Size × Transform.Scale</summary>
public sealed class Bar : Component
{
    float value = 1;
    /// <summary>0〜1（外の値は 0 か 1 にする）</summary>
    public float Value { get => value; set => this.value = float.IsFinite(value) ? Math.Clamp(value, 0, 1) : 0; }
    public Vector2 Size = new(120, 12);
    public Color FillColor = new(0x22c55e);
    public Color BackColor = new(0x1f2937);
    /// <summary>どちらから伸びるか</summary>
    public BarDirection Direction = BarDirection.LeftToRight;
    public int Order = 100;
    /// <summary>true なら画面に固定する（3D ではいつも画面に固定）</summary>
    public bool Screen = true;
}

/// <summary>四角い範囲（Sprite.Region などで使う）。X, Y は左上、Width, Height は大きさ（ピクセル）</summary>
public struct Rect
{
    public float X, Y, Width, Height;
    public Rect(float x, float y, float width, float height) { X = x; Y = y; Width = width; Height = height; }
    public override readonly string ToString() => $"({X}, {Y}, {Width}, {Height})";
}

/// <summary>画像をかく。画像はコンテンツブラウザでインポートしたもので、名前（Image）で選ぶ。
/// 大きさは Size × Transform.Scale。Color は画像にかける色（白ならそのまま）。Region の大きさが 0 なら画像の全部を使う</summary>
public sealed class Sprite : Component
{
    string image = "";
    /// <summary>画像の名前（コンテンツブラウザにある名前。ないとエラー。"" なら何もかかない）</summary>
    public string Image { get => image; set { Scene.ImageIndexOf(value ?? ""); image = value ?? ""; } }
    public Vector2 Size = new(32, 32);
    public Color Color = Color.White;
    public int Order;
    /// <summary>左右 / 上下を反転してかく（キャラクターの向きを変えるなど）</summary>
    public bool FlipX, FlipY;
    /// <summary>画像の中の使う範囲（ピクセル。1 枚の画像に絵を並べたシートから 1 つを切り出す）。大きさ 0 なら全部</summary>
    public Rect Region;
    /// <summary>true なら画面に固定する（2D でカメラが動いても動かない）。3D ではいつも画面に固定</summary>
    public bool Screen;
    /// <summary>いまの画像の大きさ（ピクセル。画像がなければ 0）</summary>
    public Vector2 ImageSize => Scene.ImageSize(image);
    internal void SetImageUnchecked(string name) => image = name; // シーンから作るとき（ない画像は、かかないだけ）
}

/// <summary>パラパラアニメ。同じオブジェクトの Sprite の画像と Region を、アニメ（コンテンツブラウザのアセット）のコマに合わせて書きかえる</summary>
public sealed class Flipbook : Component
{
    internal string current = "";
    internal float time;
    internal int frame;
    internal bool playing;
    /// <summary>速さの倍率（1 がアニメの fps どおり。2 なら 2 倍の速さ、0 なら止まる）</summary>
    public float Speed = 1;
    /// <summary>はじめから再生するか（シーンに置いたとき・Instantiate したとき）</summary>
    public bool AutoPlay = true;
    /// <summary>いまのアニメの名前（"" なら何もない）</summary>
    public string Current => current;
    /// <summary>再生中か（くり返さないアニメは、最後のコマまで行くと false になる）</summary>
    public bool IsPlaying => playing;
    /// <summary>いまのコマの番号（0 から）。入れるとそのコマに飛ぶ</summary>
    public int Frame { get => frame; set => Scene.SetFlipbookFrame(this, value); }
    /// <summary>いまのアニメのコマの数</summary>
    public int FrameCount => Scene.AnimFrameCount(current);
    /// <summary>アニメを最初から再生する（ない名前はエラー）。同じアニメを再生中なら何もしない（Update で毎フレーム呼んでよい）</summary>
    public void Play(string name) => Scene.PlayFlipbook(this, name ?? "");
    /// <summary>止めたところから続きを再生する（最後まで行って止まっていたら最初から）</summary>
    public void Play() => Scene.ResumeFlipbook(this);
    /// <summary>いまのコマで止める</summary>
    public void Pause() => playing = false;
    /// <summary>止めて、最初のコマにもどす</summary>
    public void Stop() { playing = false; Scene.SetFlipbookFrame(this, 0); }
}

/// <summary>タイルマップ（2D）。タイルセットの画像を TileSize のマスに切って、列 × 行のマス目に並べてかく。
/// 位置（Transform）はマップ全体の中心。マスの大きさは TileSize × Transform.Scale。回転は効かない。
/// マス (x, y) は左上が (0, 0)、右が +x、下が +y。タイルの番号は画像の左上のマスが 0 で、右へ、下の段へと数える。-1 は空き</summary>
public sealed class Tilemap : Component
{
    string image = "";
    internal int cols, rows;
    internal int[] tiles = Array.Empty<int>();
    internal int LayerIndex;
    /// <summary>タイルセットの画像の名前（コンテンツブラウザにある名前。ないとエラー）</summary>
    public string Image { get => image; set { Scene.ImageIndexOf(value ?? ""); image = value ?? ""; } }
    /// <summary>1 マスの大きさ（ピクセル）。画像をこの大きさで切り、マップにもこの大きさ（× Scale）で並べる</summary>
    public Vector2 TileSize = new(16, 16);
    public int Order;
    /// <summary>true なら、タイルのあるマスに当たり判定がある（Rigidbody のあるものを押し返す）</summary>
    public bool Solid;
    /// <summary>当たり判定のレイヤー（Collider と同じ）</summary>
    public string Layer { get => Scene.LayerName(LayerIndex); set => LayerIndex = Scene.LayerIndexOf(value); }
    /// <summary>列の数（横のマスの数）</summary>
    public int Columns => cols;
    /// <summary>行の数（縦のマスの数）</summary>
    public int Rows => rows;
    /// <summary>マス (x, y) のタイルの番号（空き・マップの外なら -1）</summary>
    public int GetTile(int x, int y) => x >= 0 && y >= 0 && x < cols && y < rows ? tiles[y * cols + x] : -1;
    /// <summary>マス (x, y) にタイルを置く（-1 で消す）。マップの外なら何もしない</summary>
    public void SetTile(int x, int y, int tile)
    {
        if (x >= 0 && y >= 0 && x < cols && y < rows) tiles[y * cols + x] = tile < 0 ? -1 : tile;
    }
    /// <summary>ワールドの位置が入っているマス（X が列、Y が行。マップの外でも数を返す）</summary>
    public Vector2 WorldToCell(Vector2 position) => Scene.WorldToCell(this, position);
    /// <summary>マス (x, y) の中心のワールドの位置</summary>
    public Vector2 CellToWorld(int x, int y) => Scene.CellToWorld(this, x, y);
    /// <summary>ワールドの位置にあるタイルの番号（GetTile(WorldToCell(position)) と同じ）</summary>
    public int GetTileAt(Vector2 position) { var c = WorldToCell(position); return GetTile((int)c.X, (int)c.Y); }
    /// <summary>ワールドの位置のマスにタイルを置く（-1 で消す）</summary>
    public void SetTileAt(Vector2 position, int tile) { var c = WorldToCell(position); SetTile((int)c.X, (int)c.Y, tile); }
    internal void SetImageUnchecked(string name) => image = name;
}

/// <summary>3D の形をかく（3D のプロジェクトだけ）。大きさは 1 × Transform.Scale（Plane は横 1 × 奥 1 の床）</summary>
public sealed class Mesh : Component
{
    public MeshKind Kind = MeshKind.Box;
    public Color Color = Color.White;
}

/// <summary>3D の光（太陽のように、どこでも同じ向きから当たる）。向きは Transform の前（Forward）</summary>
public sealed class Light : Component
{
    public Color Color = Color.White;
    /// <summary>明るさ（1 がふつう）</summary>
    public float Intensity = 1;
}

/// <summary>カメラ。いちばん上の（有効な）カメラから見た様子をかく（Camera.SwitchTo で切りかえられる）。
/// 3D では向きは Transform の前（Forward）。2D では Transform の位置が画面の真ん中になる（カメラがなければ (240, 180)）</summary>
public sealed class Camera : Component
{
    /// <summary>縦の見える角度（度。3D だけ）</summary>
    public float Fov = 60;
    /// <summary>これより近い・遠いものはかかない（3D だけ）</summary>
    public float Near = 0.1f, Far = 1000;
    /// <summary>true なら正投影（遠近をつけない。遠くても同じ大きさ。3D だけ）。Fov のかわりに OrthoWidth で見える広さを決める</summary>
    public bool Orthographic;
    /// <summary>正投影のとき、画面の横幅に入る長さ（3D だけ）</summary>
    public float OrthoWidth = 16;

    GameObject? target;
    internal string FollowName = "";
    internal bool Snapped;
    /// <summary>追いかける相手（null なら追いかけない）。インスペクターの Follow で選んだものが入る</summary>
    public GameObject? Target
    {
        get => target != null && !target.IsDestroyed ? target : FollowName != "" ? target = Scene.Find(FollowName) : null;
        set { target = value; FollowName = ""; Snapped = false; }
    }
    /// <summary>相手からどれだけ離れた所にいるか（2D は Z を使わない）</summary>
    public Vector3 Offset;
    /// <summary>追いつくまでの遅れ（だいたいの秒数。0 ならぴったり付いていく）</summary>
    public float Lag;
    /// <summary>3D で、いつも相手の方を向く</summary>
    public bool LookAtTarget = true;
    /// <summary>2D で、映す範囲（480 × 360）を BoundsMin〜BoundsMax の四角（ワールドの座標）の中に限る</summary>
    public bool LimitBounds;
    public Vector2 BoundsMin, BoundsMax = new(Screen.Width, Screen.Height);

    /// <summary>いまゲーム画面を映しているカメラ（なければ null）</summary>
    public static Camera? Current => Scene.CurrentCamera();
    /// <summary>このカメラに切りかえる。blendTime 秒かけて、いまの見え方からなめらかに移る（0 ならすぐ）</summary>
    public static void SwitchTo(Camera camera, float blendTime = 0) => Scene.SwitchCamera(camera, blendTime);
    /// <summary>画面を揺らす。strength は揺れの大きさ（2D はピクセル、3D は長さ）、seconds 秒かけて小さくなって止まる。
    /// 画面に固定したもの（Screen）は揺れない</summary>
    public static void Shake(float strength, float seconds) => Scene.Shake(strength, seconds);
}

/// <summary>当たり判定の形。回転は無視する（いつも軸にそろった四角・円。3D では箱・球）</summary>
public sealed class Collider : Component
{
    public ColliderKind Kind = ColliderKind.Box;
    /// <summary>大きさ（× Transform.Scale）。2D では Z を使わない</summary>
    public Vector3 Size = new(32, 32, 32);
    /// <summary>true ならすり抜けて、OnTrigger だけ呼ばれる</summary>
    public bool IsTrigger;
    /// <summary>摩擦（0: つるつる 〜 1: よく止まる）。ぶつかった 2 つのうち大きい方が効き、面に沿った速さを落とす</summary>
    public float Friction;
    internal int LayerIndex;
    /// <summary>コリジョンのレイヤー（プロジェクトの設定で作る。はじめは "Default"）。レイヤーの組ごとに、ぶつかる・重なるだけ・無視するが決まる</summary>
    public string Layer { get => Scene.LayerName(LayerIndex); set => LayerIndex = Scene.LayerIndexOf(value); }
}

/// <summary>速さと重力で動く。Collider があれば、ほかの（トリガーでない）Collider に押し返される</summary>
public sealed class Rigidbody : Component
{
    public Vector3 Velocity;
    /// <summary>下向きの重力（1 秒あたりに速さが増える量）。2D は +Y、3D は -Y の向きにかかる</summary>
    public float Gravity;
    /// <summary>跳ね返り（0: 止まる 〜 1: 同じ速さで跳ね返る）</summary>
    public float Bounciness;
    /// <summary>空気の抵抗（0 なら減らない）。1 秒に速さの Drag 倍ぶん減る。重力で落ちる速さにも効く</summary>
    public float Drag;
    /// <summary>このフレームで、下にあるものの上に乗ったら true</summary>
    public bool Grounded { get; internal set; }
}

/// <summary>ぶつかった相手と、相手からこちらへ向かう向き（長さ 1）</summary>
public sealed class Collision
{
    public GameObject Other { get; }
    public Vector3 Normal { get; }
    internal Collision(GameObject other, Vector3 normal) { Other = other; Normal = normal; }
}

/// <summary>レイキャストで当たったもの・当たった点・その面の向き（長さ 1）・始点からの距離</summary>
public struct RaycastHit
{
    public GameObject GameObject { get; internal set; }
    public Vector3 Point { get; internal set; }
    public Vector3 Normal { get; internal set; }
    public float Distance { get; internal set; }
}

/// <summary>当たり判定を調べる（線を飛ばして、最初に当たる Collider を探す）</summary>
public static class Physics
{
    /// <summary>origin から direction の向きに maxDistance まで線を飛ばし、最初に当たった Collider を hit に入れる。
    /// layers を書くと、そのレイヤーの Collider だけに当たる。Trigger と、origin を中に含む Collider（自分自身など）には当たらない</summary>
    public static bool Raycast(Vector3 origin, Vector3 direction, float maxDistance, out RaycastHit hit, params string[] layers) =>
        Scene.Raycast(origin, direction, maxDistance, out hit, layers);
    /// <summary>start から end まで線を飛ばす（Raycast と同じ。向きと長さを 2 つの点で書く）</summary>
    public static bool Linecast(Vector3 start, Vector3 end, out RaycastHit hit, params string[] layers) =>
        Scene.Raycast(start, end - start, (end - start).Length, out hit, layers);
    /// <summary>重力の倍率（シーンの設定。全部の Rigidbody の Gravity にかける。0.3 なら月のように軽く）。シーンを切りかえるとその設定にもどる</summary>
    public static float GravityScale { get => Scene.GravityScale; set => Scene.GravityScale = float.IsFinite(value) ? value : 1; }
    /// <summary>Kill Z を使うか（シーンの設定）。true なら、Rigidbody のあるものが KillZ より下に落ちたら Destroy する</summary>
    public static bool KillZEnabled { get => Scene.KillZOn; set => Scene.KillZOn = value; }
    /// <summary>Kill Z の高さ（シーンの設定）。2D は Y がこれより大きく（画面の下へ）、3D は Y がこれより小さくなったら消える</summary>
    public static float KillZ { get => Scene.KillZ; set => Scene.KillZ = float.IsFinite(value) ? value : 0; }
}

/// <summary>あなたのスクリプトの元になるクラス。public なフィールドはインスペクターで値を変えられる</summary>
public abstract class Behaviour : Component
{
    public virtual void Start() { }
    public virtual void Update() { }
    public virtual void OnCollision(Collision collision) { }
    public virtual void OnTrigger(GameObject other) { }
    /// <summary>ぶつかっていた相手と離れたとき（相手が Destroy されたり無効になったりしたときも）</summary>
    public virtual void OnCollisionExit(GameObject other) { }
    /// <summary>トリガーで重なっていた相手と離れたとき（相手が Destroy されたり無効になったりしたときも）</summary>
    public virtual void OnTriggerExit(GameObject other) { }
    /// <summary>このオブジェクトの Button が押されたとき（押して、ボタンの上で離したとき）</summary>
    public virtual void OnClick() { }

    /// <summary>seconds 秒たったら action を呼ぶ（loop が true なら seconds 秒ごとに）。戻り値はタイマーの番号（ClearTimer で止める）。
    /// このオブジェクトが Destroy されたら止まる（シーンを切りかえたときも）</summary>
    public int SetTimer(float seconds, Action action, bool loop = false) => Scene.SetTimer(this, seconds, action, loop);
    /// <summary>タイマーを止める（もう止まっていても何もしない）</summary>
    public void ClearTimer(int timer) => Scene.ClearTimer(timer);
    /// <summary>タイマーがまだ動いているか</summary>
    public bool IsTimerActive(int timer) => Scene.TimerRemaining(timer) >= 0;
    /// <summary>タイマーが次に呼ぶまでの秒数（止まっていれば -1）</summary>
    public float GetTimerRemaining(int timer) => Scene.TimerRemaining(timer);

    /// <summary>プレハブ（Project の Prefabs）から新しいオブジェクトを作る</summary>
    public static GameObject Instantiate(string prefab, Vector3 position) => Scene.Instantiate(prefab, position);
    /// <summary>オブジェクトを消す（フレームの終わりに消える）</summary>
    public static void Destroy(GameObject obj) => Scene.Destroy(obj);
    /// <summary>名前でオブジェクトを探す。なければ null</summary>
    public static GameObject? Find(string name) => Scene.Find(name);
    /// <summary>タグを持つオブジェクトを探す（HasTag と同じく下の階層も当たる）。なければ null</summary>
    public static GameObject? FindWithTag(string tag) => Scene.FindWithTag(tag);
    public static List<GameObject> FindAllWithTag(string tag) => Scene.FindAllWithTag(tag);
    /// <summary>シーンにある T のコンポーネント（インターフェースでもよい）を全部。Destroy されたものは入らない（無効なものは入る。FindAllWithTag と同じ）</summary>
    public static List<T> FindAllOfType<T>() where T : class => Scene.FindAllOfType<T>();
    /// <summary>シーンを切りかえても消さないようにする（スコアやクリアの記録を持つオブジェクトなど）</summary>
    public static void DontDestroyOnLoad(GameObject obj) => Scene.DontDestroyOnLoad(obj);
}

// ---- シーンとセーブ ----

public static class SceneManager
{
    /// <summary>シーン（Project の Scenes）を切りかえる。このフレームの終わりに、DontDestroyOnLoad したもの以外を消して読み込む</summary>
    public static void LoadScene(string name) => Scene.LoadScene(name);
    /// <summary>シーンを切りかえて、start という名前の PlayerStart からプレイヤーを始める（扉で部屋を行き来するなど）</summary>
    public static void LoadScene(string name, string start) => Scene.LoadScene(name, start);
    /// <summary>いまのシーンの名前</summary>
    public static string CurrentScene => Scene.CurrentScene;
}

/// <summary>プレイヤーの始まる所の印。シーンの設定（Game Mode）で「プレイヤー」のプレハブを決めておくと、シーンが始まるときにここへ出る。
/// いくつもあるときは、ヒエラルキーでいちばん上の有効なもの（LoadScene や GameMode.StartName で、オブジェクトの名前で選べる）</summary>
public sealed class PlayerStart : Component { }

/// <summary>シーンの設定の Game Mode。「プレイヤー」のプレハブは PlayerStart に、「ルール」のプレハブはシーンに 1 つ、シーンが始まるときに自動で作られる</summary>
public static class GameMode
{
    /// <summary>いまのプレイヤー（いない・Destroy されたなら null）。自分で作ったものを入れてもよい</summary>
    public static GameObject? Player { get => Scene.Player; set => Scene.Player = value; }
    /// <summary>ルールのオブジェクト（決めていなければ null）。GameMode.Current?.GetComponent&lt;Rules&gt;() のように使う</summary>
    public static GameObject? Current => Scene.Mode;
    /// <summary>次の Respawn で使う PlayerStart のオブジェクトの名前（チェックポイントに触れたら入れる）。"" ならいちばん上のもの。シーンを切りかえるともどる</summary>
    public static string StartName { get => Scene.StartName; set => Scene.StartName = value; }
    /// <summary>プレイヤーを PlayerStart から出しなおす（いまのプレイヤーは Destroy する）。start で PlayerStart の名前を書ける（書かなければ StartName）</summary>
    public static GameObject Respawn(string? start = null) => Scene.Respawn(start);
}

/// <summary>再生を止めても、ページを読み直しても残る値（ブラウザに保存する）。エディタの「Save」で見たり変えたりできる。
/// Slot を変えると、そのあとの Set〜・Get〜・HasKey・DeleteKey はそのスロットの値を使う（セーブデータを 3 つ持つ、など）</summary>
public static class Save
{
    /// <summary>いま使うスロット（0〜99。はじめは 0）。再生を始めるたびに 0 にもどる</summary>
    public static int Slot { get => Scene.SaveSlot; set => Scene.SaveSlot = Math.Clamp(value, 0, Scene.MaxSlot); }
    /// <summary>値が 1 つでも入っているスロットの番号（小さい順）</summary>
    public static int[] Slots() => Scene.SaveSlots();
    /// <summary>そのスロットに値が 1 つでも入っているか</summary>
    public static bool HasSlot(int slot) => Scene.SaveSlots().Contains(slot);
    /// <summary>そのスロットの値を全部消す</summary>
    public static void DeleteSlot(int slot) => Scene.SaveDeleteSlot(slot);
    public static void SetInt(string key, int value) => Scene.SaveSet(key, Scene.FormatInt(value));
    public static int GetInt(string key, int defaultValue = 0) => Scene.SaveGet(key) is { } s ? Scene.ParseInt(s, defaultValue) : defaultValue;
    public static void SetFloat(string key, float value) => Scene.SaveSet(key, Scene.FormatFloat(value));
    public static float GetFloat(string key, float defaultValue = 0) => Scene.SaveGet(key) is { } s ? Scene.ParseFloat(s, defaultValue) : defaultValue;
    public static void SetString(string key, string value) => Scene.SaveSet(key, value ?? "");
    public static string GetString(string key, string defaultValue = "") => Scene.SaveGet(key) ?? defaultValue;
    public static bool HasKey(string key) => Scene.SaveGet(key) != null;
    public static void DeleteKey(string key) => Scene.SaveDelete(key);
    /// <summary>全部のスロットの値を消す</summary>
    public static void DeleteAll() => Scene.SaveClear();
}

// ---- 入力・時間・音など ----

public static class Input
{
    /// <summary>押している間ずっと true</summary>
    public static bool GetKey(Key key) => (Scene.KeysDown >> (int)key & 1) != 0;
    /// <summary>押した瞬間のフレームだけ true</summary>
    public static bool GetKeyDown(Key key) => (Scene.KeysPressed >> (int)key & 1) != 0;
    /// <summary>←→ で -1 / 0 / 1（A・D キー、ゲームパッドの十字キーと左スティックでも）</summary>
    public static float Horizontal => Scene.Axis(Key.Right, Key.D, Key.PadRight, Key.Left, Key.A, Key.PadLeft, Scene.Stick.X);
    /// <summary>↑↓ で -1 / 0 / 1（W・S キー、ゲームパッドでも。上が -1）</summary>
    public static float Vertical => Scene.Axis(Key.Down, Key.S, Key.PadDown, Key.Up, Key.W, Key.PadUp, Scene.Stick.Y);
    /// <summary>ゲームパッドの左スティック（-1〜1。上が -1。少しだけ倒したときは 0）</summary>
    public static Vector2 LeftStick => Scene.Stick;
    /// <summary>入力アクション（プロジェクトの設定の「入力」）を押している間ずっと true。軸のアクションは 0 でなければ true</summary>
    public static bool GetAction(string name) => Scene.ActionHeld(Scene.ActionIndex(name));
    /// <summary>入力アクションを押した瞬間のフレームだけ true（割り当てたキーのどれかを押しはじめたとき）</summary>
    public static bool GetActionDown(string name) => Scene.ActionDown(Scene.ActionIndex(name));
    /// <summary>入力アクションを離した瞬間のフレームだけ true（割り当てたキーが全部離れたとき）</summary>
    public static bool GetActionUp(string name) => Scene.ActionUp(Scene.ActionIndex(name));
    /// <summary>軸のアクションの値（-1〜1）。＋側のキーで 1、－側のキーで -1、キーを押していなければスティック。ボタンのアクションは押していれば 1</summary>
    public static float GetAxis(string name) => Scene.ActionValue(Scene.ActionIndex(name));
    public static Vector2 MousePosition => Scene.Mouse;
    public static bool GetMouseButton() => (Scene.MouseFlags & 1) != 0;
    public static bool GetMouseButtonDown() => (Scene.MouseFlags & 2) != 0;
    /// <summary>マウスが Button の上にあるか（ボタンを押しているあいだも true）</summary>
    public static bool MouseOverUI => Scene.MouseOverUI;
}

public static class Time
{
    /// <summary>前のフレームからの秒数（だいたい 1/60）</summary>
    public static float DeltaTime => Scene.DeltaTime;
    /// <summary>再生してからの秒数</summary>
    public static float Elapsed => Scene.Elapsed;
    public static int FrameCount => Scene.Frames;
}

public static class Audio
{
    /// <summary>はじめから入っている効果音を鳴らす</summary>
    public static void Play(Sound sound) => Scene.Put(Op.Sound, (int)sound);
    public static void Beep(float freq, float seconds) => Scene.Put(Op.Beep, freq, seconds);
    /// <summary>インポートした音（コンテンツブラウザの名前）を 1 回鳴らす。volume は 0〜1、pitch は速さ（2 で 1 オクターブ高く・倍の速さ）</summary>
    public static void Play(string name, float volume = 1, float pitch = 1) => Scene.PlayClip(name, volume, pitch, null, null);
    /// <summary>position（ワールドの位置）で鳴らす。カメラから遠いほど小さく、右にあれば右から聞こえる</summary>
    public static void PlayAt(string name, Vector3 position, float volume = 1, float pitch = 1) => Scene.PlayClip(name, volume, pitch, null, position);
    /// <summary>BGM をくり返し鳴らす（前の BGM は fade 秒で小さくして止める）。同じ BGM が鳴っていれば音量だけ変える。シーンを切りかえても続く</summary>
    public static void PlayMusic(string name, float volume = 1, float fade = 0.5f) => Scene.PlayMusic(name, volume, fade);
    /// <summary>BGM を fade 秒で小さくして止める</summary>
    public static void StopMusic(float fade = 0.5f) => Scene.StopMusic(fade);
    /// <summary>いま鳴っている BGM の名前（なければ ""）</summary>
    public static string Music => Scene.MusicName;
    /// <summary>BGM の音量（0〜1）</summary>
    public static float MusicVolume { get => Scene.MusicVolume; set => Scene.SetMusicVolume(value); }
    /// <summary>インポートした音の長さ（秒）</summary>
    public static float Length(string name) => Scene.ClipLength(name);
    /// <summary>鳴っている音を全部止める（BGM も）</summary>
    public static void StopAll() => Scene.StopAllVoices();
}

/// <summary>音を鳴らす部品。Clip（インポートした音の名前）を Play() で鳴らす。
/// Spatial なら、カメラ（2D は映している真ん中）から MinDistance までは同じ大きさで、MaxDistance で聞こえなくなる。左右にも振る</summary>
public sealed class AudioSource : Component
{
    string clip = "";
    public string Clip { get => clip; set { Scene.ClipIndexOf(value ?? ""); clip = value ?? ""; } }
    public float Volume = 1;
    /// <summary>速さ（2 で 1 オクターブ高く）</summary>
    public float Pitch = 1;
    public bool Loop;
    /// <summary>true なら、有効になったとき（シーンに出たとき）に鳴らす</summary>
    public bool PlayOnStart;
    /// <summary>true なら距離で小さくする</summary>
    public bool Spatial;
    public float MinDistance = 100, MaxDistance = 600;
    internal int voice;
    internal bool wasActive;
    internal void SetClipUnchecked(string name) => clip = name;

    /// <summary>Clip を鳴らす（鳴っていれば、はじめから）</summary>
    public void Play() { Scene.SourcePlay(this); }
    /// <summary>止める</summary>
    public void Stop() { Scene.SourceStop(this); }
    /// <summary>Play() で鳴らした音がまだ鳴っているか</summary>
    public bool IsPlaying => Scene.VoiceAlive(voice);
    /// <summary>この場所で、別の音を 1 回鳴らす（Clip の音は止めない）</summary>
    public void PlayOneShot(string name, float volume = 1) => Scene.PlayClip(name, volume, Pitch, this, null);
}

public static class Rand
{
    /// <summary>lo 以上 hi 未満の小数</summary>
    public static float Range(float lo, float hi) => Scene.Rng.Range(lo, hi);
    /// <summary>lo 以上 hi 以下の整数</summary>
    public static int Int(int lo, int hi) => Scene.Rng.Int(lo, hi);
    /// <summary>確率 p（0〜1）で true</summary>
    public static bool Chance(float p) => Scene.Rng.Chance(p);
    /// <summary>種を決める。同じ種なら、このあとの Range・Int・Chance は毎回同じ並びになる（決めなければ、再生するたびに変わる）</summary>
    public static void Seed(int seed) => Scene.Rng.Reset(seed);
}

/// <summary>種を決めて使う、自分だけの乱数の並び。ほかで Rand を何回使っても、こちらの並びは変わらない
/// （ステージの形は RandomStream、敵の動きは Rand、のように分ける）</summary>
public sealed class RandomStream
{
    uint state;
    /// <summary>いまの並びの種</summary>
    public int Seed { get; private set; }
    public RandomStream(int seed) => Reset(seed);
    /// <summary>並びのはじめにもどす</summary>
    public void Reset() => Reset(Seed);
    /// <summary>種をかえて、その並びのはじめから</summary>
    public void Reset(int seed)
    {
        Seed = seed;
        unchecked
        {
            // 1, 2, 3 … のような近い種でも、はじめからばらばらになるように混ぜる（C++ の engine.cpp と同じ計算）
            uint s = (uint)seed + 0x9E3779B9u;
            s ^= s >> 16; s *= 0x85EBCA6Bu; s ^= s >> 13; s *= 0xC2B2AE35u; s ^= s >> 16;
            state = s != 0 ? s : 2463534242u;
        }
    }
    uint Next() { state ^= state << 13; state ^= state >> 17; state ^= state << 5; return state; }
    float Next01() => (Next() >> 8) / (float)(1 << 24);
    /// <summary>lo 以上 hi 未満の小数</summary>
    public float Range(float lo, float hi) => lo + (hi - lo) * Next01();
    /// <summary>lo 以上 hi 以下の整数</summary>
    public int Int(int lo, int hi)
    {
        if (hi < lo) return lo;
        unchecked
        {
            uint n = (uint)hi - (uint)lo + 1;
            return n == 0 ? (int)Next() : (int)((uint)lo + Next() % n);
        }
    }
    /// <summary>確率 p（0〜1）で true</summary>
    public bool Chance(float p) => Next01() < p;
}

/// <summary>ゲーム画面の大きさ（ピクセル）。プロジェクトの設定で変えられる（はじめは 480 × 360）</summary>
public static class Screen
{
    public static int Width => Scene.ScreenW;
    public static int Height => Scene.ScreenH;
}

public static class Debug
{
    /// <summary>コンソールに出す（Console.WriteLine と同じ）</summary>
    public static void Log(object? value) => Console.WriteLine(value);
    /// <summary>true にすると、ゲーム画面の右上に FPS・オブジェクトの数・スクリプトと物理にかかった時間を出す（ゲームタブの「Stat」と同じ）</summary>
    public static bool ShowStats { get => Scene.ShowStats; set => Scene.ShowStats = value; }
    /// <summary>線をかく（ワールドの位置。2D では Z を使わない）。seconds 秒のあいだ残る（0 ならこのフレームだけ）。いちばん手前にかく</summary>
    public static void DrawLine(Vector3 from, Vector3 to, Color color, float seconds = 0) => Scene.DebugLine(from, to, color, seconds);
    public static void DrawLine(Vector3 from, Vector3 to) => Scene.DebugLine(from, to, Color.Yellow, 0);
    /// <summary>箱の枠をかく（center が真ん中、size が大きさ。2D は四角）</summary>
    public static void DrawBox(Vector3 center, Vector3 size, Color color, float seconds = 0) => Scene.DebugBox(center, size, color, seconds);
    public static void DrawBox(Vector3 center, Vector3 size) => Scene.DebugBox(center, size, Color.Yellow, 0);
    /// <summary>文字をかく（position はワールドの位置。文字の上の真ん中になる）</summary>
    public static void DrawText(Vector3 position, string text, Color color, float seconds = 0) => Scene.DebugText(position, text, color, seconds);
    public static void DrawText(Vector3 position, string text) => Scene.DebugText(position, text, Color.Yellow, 0);
}

/// <summary>Tween の動き方（はじめと終わりの速さ）。Out は最後にゆっくり、In は最初がゆっくり、InOut は両方</summary>
public enum Ease { Linear, InQuad, OutQuad, InOutQuad, InCubic, OutCubic, InOutCubic, InBack, OutBack, OutBounce, OutElastic }

/// <summary>Tween の番号。.Delay(秒)・.Loop(回数)・.OnComplete(処理) をつなげて書ける</summary>
public readonly struct TweenHandle
{
    public readonly int Id;
    internal TweenHandle(int id) => Id = id;
    /// <summary>始める前に seconds 秒待つ</summary>
    public TweenHandle Delay(float seconds) { Scene.TweenDelay(Id, seconds); return this; }
    /// <summary>count 回くり返す（-1 でずっと）。yoyo なら行って戻る</summary>
    public TweenHandle Loop(int count = -1, bool yoyo = false) { Scene.TweenLoop(Id, count, yoyo); return this; }
    /// <summary>終わったら action を呼ぶ（Cancel したときと、対象が Destroy されたときは呼ばない）</summary>
    public TweenHandle OnComplete(Action action) { Scene.TweenOnComplete(Id, action); return this; }
    /// <summary>止める（その場で止まる。終わりの値にはしない）</summary>
    public void Cancel() => Scene.TweenCancel(Id);
    /// <summary>まだ動いているか（待っている間も true）</summary>
    public bool IsActive => Scene.TweenActive(Id);
}

/// <summary>値を時間をかけてなめらかに変える。対象のオブジェクトが Destroy されたら止まる。同じオブジェクトに同じ種類の Tween を始めると、前のものは止まる</summary>
public static class Tween
{
    /// <summary>Transform.Position を to まで seconds 秒で動かす（親がいれば親から見た位置）</summary>
    public static TweenHandle Move(GameObject obj, Vector3 to, float seconds, Ease ease = Ease.OutQuad) => Scene.StartTween(obj, Scene.TweenKind.Move, to, default, seconds, ease, null);
    /// <summary>Transform.Rotation（2D の回転、度）を to まで回す</summary>
    public static TweenHandle Rotate(GameObject obj, float to, float seconds, Ease ease = Ease.OutQuad) => Scene.StartTween(obj, Scene.TweenKind.Rotate, new Vector3(0, 0, to), default, seconds, ease, null);
    /// <summary>Transform.Scale を to まで変える</summary>
    public static TweenHandle Scale(GameObject obj, Vector3 to, float seconds, Ease ease = Ease.OutQuad) => Scene.StartTween(obj, Scene.TweenKind.Scale, to, default, seconds, ease, null);
    /// <summary>Shape・Sprite・Label の Color を to まで変える</summary>
    public static TweenHandle Color(GameObject obj, Color to, float seconds, Ease ease = Ease.OutQuad) => Scene.StartTween(obj, Scene.TweenKind.Color, default, to, seconds, ease, null);
    /// <summary>from から to まで seconds 秒で変わる数を、毎フレーム set に渡す（Bar.Value など）。呼んだスクリプトのオブジェクトが Destroy されたら止まる</summary>
    public static TweenHandle Value(float from, float to, float seconds, Action<float> set, Ease ease = Ease.OutQuad)
    {
        ArgumentNullException.ThrowIfNull(set);
        return Scene.StartTween(null, Scene.TweenKind.Value, new Vector3(from, to, 0), default, seconds, ease, set);
    }
    /// <summary>obj の Tween を全部止める</summary>
    public static void Cancel(GameObject obj) => Scene.TweenCancelAll(obj);
    /// <summary>ease の 0〜1 の t のときの値（0 で 0、1 で 1）</summary>
    public static float Evaluate(Ease ease, float t) => Scene.EaseValue(ease, t);
}

/// <summary>
/// 起きたことを、登録した相手に知らせる（UE のイベント ディスパッチャー）。public Event&lt;int&gt; Damaged = new(); のようにフィールドにして、
/// 知りたい側が Damaged += OnDamaged（または Damaged.Add(this, OnDamaged)）、起きた側が Damaged.Invoke(5) で全員を呼ぶ。
/// 登録したスクリプトのオブジェクトが Destroy されたら、自動で外れる（呼ばれない）
/// </summary>
public abstract class EventBase<TDelegate> where TDelegate : Delegate
{
    sealed class Entry
    {
        public TDelegate Handler = null!;
        public Component? Owner;
        public bool Removed;
    }
    readonly List<Entry> entries = new();
    int depth;

    static bool Dead(Entry e) => e.Removed || (e.Owner != null && e.Owner.GameObject?.IsDestroyed == true);
    void Tidy()
    {
        if (depth == 0) entries.RemoveAll(Dead);
    }
    /// <summary>呼ばれる関数を足す。スクリプトのメソッドか this を使うラムダなら、そのオブジェクトが Destroy されたとき自動で外れる</summary>
    public void Add(TDelegate handler) => Add(handler?.Target as Component, handler!);
    /// <summary>owner（ふつうは this）のオブジェクトが Destroy されたら自動で外れるように足す</summary>
    public void Add(Component? owner, TDelegate handler)
    {
        ArgumentNullException.ThrowIfNull(handler);
        entries.Add(new Entry { Handler = handler, Owner = owner });
    }
    /// <summary>Add した関数を外す（同じものをいくつも足していれば、最後に足した 1 つ）。なければ何もしない</summary>
    public void Remove(TDelegate handler)
    {
        for (int i = entries.Count - 1; i >= 0; i--)
            if (!entries[i].Removed && entries[i].Handler.Equals(handler)) { entries[i].Removed = true; break; }
        Tidy();
    }
    /// <summary>owner が足したものを全部外す</summary>
    public void RemoveAll(Component owner)
    {
        foreach (var e in entries) if (ReferenceEquals(e.Owner, owner)) e.Removed = true;
        Tidy();
    }
    /// <summary>全部外す</summary>
    public void Clear()
    {
        foreach (var e in entries) e.Removed = true;
        Tidy();
    }
    /// <summary>いま呼ばれる関数の数（Destroy されたものの分は数えない）</summary>
    public int Count => entries.Count(e => !Dead(e));

    // 足した順に呼ぶ。呼んでいる途中で足したものは次の Invoke から、外したものはもう呼ばない
    protected void Fire(Action<TDelegate> call)
    {
        depth++;
        try
        {
            int n = entries.Count;
            for (int i = 0; i < n; i++)
            {
                var e = entries[i];
                if (!Dead(e)) call(e.Handler);
            }
        }
        finally
        {
            depth--;
            Tidy();
        }
    }
}

public sealed class Event : EventBase<Action>
{
    public void Invoke() => Fire(h => h());
    public static Event operator +(Event e, Action handler) { e.Add(handler); return e; }
    public static Event operator -(Event e, Action handler) { e.Remove(handler); return e; }
}
public sealed class Event<T> : EventBase<Action<T>>
{
    public void Invoke(T a) => Fire(h => h(a));
    public static Event<T> operator +(Event<T> e, Action<T> handler) { e.Add(handler); return e; }
    public static Event<T> operator -(Event<T> e, Action<T> handler) { e.Remove(handler); return e; }
}
public sealed class Event<T1, T2> : EventBase<Action<T1, T2>>
{
    public void Invoke(T1 a, T2 b) => Fire(h => h(a, b));
    public static Event<T1, T2> operator +(Event<T1, T2> e, Action<T1, T2> handler) { e.Add(handler); return e; }
    public static Event<T1, T2> operator -(Event<T1, T2> e, Action<T1, T2> handler) { e.Remove(handler); return e; }
}
public sealed class Event<T1, T2, T3> : EventBase<Action<T1, T2, T3>>
{
    public void Invoke(T1 a, T2 b, T3 c) => Fire(h => h(a, b, c));
    public static Event<T1, T2, T3> operator +(Event<T1, T2, T3> e, Action<T1, T2, T3> handler) { e.Add(handler); return e; }
    public static Event<T1, T2, T3> operator -(Event<T1, T2, T3> e, Action<T1, T2, T3> handler) { e.Remove(handler); return e; }
}
