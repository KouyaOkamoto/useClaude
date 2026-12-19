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
//   }
//
// 座標はピクセル。画面の左上が (0, 0)、右が x のプラス、下が y のプラス。回転は度（時計回り）。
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

public enum Key { Left, Right, Up, Down, Space, Enter, Z, X, C, A, S, D, W, Shift, Escape }
public enum Sound { Coin, Jump, Hit, Explode, Shoot, Select }
public enum ShapeKind { Rect, Circle }
public enum ColliderKind { Box, Circle }
public enum TextAlign { Left, Center }

// ---- ゲームオブジェクトとコンポーネント ----

public sealed class GameObject
{
    public int Id { get; internal set; }
    public string Name { get; set; } = "";
    public string Tag { get; set; } = "";
    /// <summary>false のあいだは Update も当たり判定も描画もされない</summary>
    public bool Active { get; set; } = true;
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
    public void SetActive(bool active) => Active = active;
    public override string ToString() => Name;
}

public abstract class Component
{
    public GameObject GameObject { get; internal set; } = null!;
    public Transform Transform => GameObject.Transform;
    public T? GetComponent<T>() where T : class => GameObject.GetComponent<T>();
}

public sealed class Transform : Component
{
    public Vector2 Position;
    /// <summary>回転（度。時計回り）</summary>
    public float Rotation;
    public Vector2 Scale = Vector2.One;
    public void Translate(Vector2 delta) => Position += delta;
}

/// <summary>四角か円をかく。大きさは Size × Transform.Scale。Order が大きいほど手前</summary>
public sealed class Shape : Component
{
    public ShapeKind Kind = ShapeKind.Rect;
    public Vector2 Size = new(32, 32);
    public Color Color = Color.White;
    public int Order;
}

/// <summary>文字をかく。位置は Transform.Position（Align が Left なら左上、Center なら上の真ん中）</summary>
public sealed class Label : Component
{
    public string Text = "";
    public float Size = 16;
    public Color Color = Color.White;
    public int Order = 100;
    public TextAlign Align = TextAlign.Left;
}

/// <summary>当たり判定の形。回転は無視する（いつも軸にそろった四角・円）</summary>
public sealed class Collider : Component
{
    public ColliderKind Kind = ColliderKind.Box;
    public Vector2 Size = new(32, 32);
    /// <summary>true ならすり抜けて、OnTrigger だけ呼ばれる</summary>
    public bool IsTrigger;
}

/// <summary>速さと重力で動く。Collider があれば、ほかの（トリガーでない）Collider に押し返される</summary>
public sealed class Rigidbody : Component
{
    public Vector2 Velocity;
    /// <summary>下向きの重力（1 秒あたりに速さが増える量）</summary>
    public float Gravity;
    /// <summary>跳ね返り（0: 止まる 〜 1: 同じ速さで跳ね返る）</summary>
    public float Bounciness;
    /// <summary>このフレームで、下にあるものの上に乗ったら true</summary>
    public bool Grounded { get; internal set; }
}

/// <summary>ぶつかった相手と、相手からこちらへ向かう向き（長さ 1）</summary>
public sealed class Collision
{
    public GameObject Other { get; }
    public Vector2 Normal { get; }
    internal Collision(GameObject other, Vector2 normal) { Other = other; Normal = normal; }
}

/// <summary>あなたのスクリプトの元になるクラス。public なフィールドはインスペクターで値を変えられる</summary>
public abstract class Behaviour : Component
{
    public virtual void Start() { }
    public virtual void Update() { }
    public virtual void OnCollision(Collision collision) { }
    public virtual void OnTrigger(GameObject other) { }

    /// <summary>プレハブ（Project の Prefabs）から新しいオブジェクトを作る</summary>
    public static GameObject Instantiate(string prefab, Vector2 position) => Scene.Instantiate(prefab, position);
    /// <summary>オブジェクトを消す（フレームの終わりに消える）</summary>
    public static void Destroy(GameObject obj) => Scene.Destroy(obj);
    /// <summary>名前でオブジェクトを探す。なければ null</summary>
    public static GameObject? Find(string name) => Scene.Find(name);
    public static GameObject? FindWithTag(string tag) => Scene.FindWithTag(tag);
    public static List<GameObject> FindAllWithTag(string tag) => Scene.FindAllWithTag(tag);
    /// <summary>シーンを切りかえても消さないようにする（スコアやクリアの記録を持つオブジェクトなど）</summary>
    public static void DontDestroyOnLoad(GameObject obj) => Scene.DontDestroyOnLoad(obj);
}

// ---- シーンとセーブ ----

public static class SceneManager
{
    /// <summary>シーン（Project の Scenes）を切りかえる。このフレームの終わりに、DontDestroyOnLoad したもの以外を消して読み込む</summary>
    public static void LoadScene(string name) => Scene.LoadScene(name);
    /// <summary>いまのシーンの名前</summary>
    public static string CurrentScene => Scene.CurrentScene;
}

/// <summary>再生を止めても、ページを読み直しても残る値（ブラウザに保存する）。エディタの「Save」で見たり変えたりできる</summary>
public static class Save
{
    public static void SetInt(string key, int value) => Scene.SaveSet(key, Scene.FormatInt(value));
    public static int GetInt(string key, int defaultValue = 0) => Scene.SaveGet(key) is { } s ? Scene.ParseInt(s, defaultValue) : defaultValue;
    public static void SetFloat(string key, float value) => Scene.SaveSet(key, Scene.FormatFloat(value));
    public static float GetFloat(string key, float defaultValue = 0) => Scene.SaveGet(key) is { } s ? Scene.ParseFloat(s, defaultValue) : defaultValue;
    public static void SetString(string key, string value) => Scene.SaveSet(key, value ?? "");
    public static string GetString(string key, string defaultValue = "") => Scene.SaveGet(key) ?? defaultValue;
    public static bool HasKey(string key) => Scene.SaveGet(key) != null;
    public static void DeleteKey(string key) => Scene.SaveDelete(key);
    public static void DeleteAll() => Scene.SaveClear();
}

// ---- 入力・時間・音など ----

public static class Input
{
    /// <summary>押している間ずっと true</summary>
    public static bool GetKey(Key key) => (Scene.KeysDown >> (int)key & 1) != 0;
    /// <summary>押した瞬間のフレームだけ true</summary>
    public static bool GetKeyDown(Key key) => (Scene.KeysPressed >> (int)key & 1) != 0;
    /// <summary>←→ で -1 / 0 / 1（A・D キーでも）</summary>
    public static float Horizontal => (GetKey(Key.Right) || GetKey(Key.D) ? 1 : 0) - (GetKey(Key.Left) || GetKey(Key.A) ? 1 : 0);
    /// <summary>↑↓ で -1 / 0 / 1（W・S キーでも。上が -1）</summary>
    public static float Vertical => (GetKey(Key.Down) || GetKey(Key.S) ? 1 : 0) - (GetKey(Key.Up) || GetKey(Key.W) ? 1 : 0);
    public static Vector2 MousePosition => Scene.Mouse;
    public static bool GetMouseButton() => (Scene.MouseFlags & 1) != 0;
    public static bool GetMouseButtonDown() => (Scene.MouseFlags & 2) != 0;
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
    public static void Play(Sound sound) => Scene.Put(Op.Sound, (int)sound);
    public static void Beep(float freq, float seconds) => Scene.Put(Op.Beep, freq, seconds);
}

public static class Rand
{
    /// <summary>lo 以上 hi 未満の小数</summary>
    public static float Range(float lo, float hi) => lo + (hi - lo) * (float)Scene.Rng.NextDouble();
    /// <summary>lo 以上 hi 以下の整数</summary>
    public static int Int(int lo, int hi) => hi < lo ? lo : Scene.Rng.Next(lo, hi + 1);
    /// <summary>確率 p（0〜1）で true</summary>
    public static bool Chance(float p) => Scene.Rng.NextDouble() < p;
}

public static class Screen
{
    public const int Width = 480;
    public const int Height = 360;
}

public static class Debug
{
    /// <summary>コンソールに出す（Console.WriteLine と同じ）</summary>
    public static void Log(object? value) => Console.WriteLine(value);
}
