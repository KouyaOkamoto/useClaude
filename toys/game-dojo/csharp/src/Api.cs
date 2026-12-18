// ゲーム道場（C#）で使える API。あなたのコードは Game を継承したクラスを 1 つ書く。
//
//   class MyGame : Game
//   {
//       public override void Setup() { }            // 最初に 1 回だけ（書かなくてもよい）
//       public override void Update(float dt) { }   // 毎フレーム（dt は前のフレームからの秒数）
//       public override void Draw() { }             // 毎フレーム Update のあと。ここで絵をかく（書かなくてもよい）
//   }
//
// 画面は横 Width × 縦 Height。左上が (0, 0) で、右が x のプラス、下が y のプラス。
// 関数の並びと意味は C++ 版（cpp/game.h）とそろえてある。
namespace GameDojo;

/// <summary>色。new Color(255, 128, 0) か、Color.Red のように書く。</summary>
public readonly struct Color
{
    public readonly int Rgb;
    public Color(int r, int g, int b) => Rgb = (Clamp(r) << 16) | (Clamp(g) << 8) | Clamp(b);
    Color(int rgb) => Rgb = rgb;
    static int Clamp(int v) => v < 0 ? 0 : v > 255 ? 255 : v;

    public static readonly Color Black = new(0x000000), White = new(0xffffff), Gray = new(0x808080),
        DarkGray = new(0x404040), Red = new(0xe53935), Orange = new(0xfb8c00), Yellow = new(0xfdd835),
        Green = new(0x43a047), SkyBlue = new(0x4fc3f7), Blue = new(0x1e88e5), Purple = new(0x8e24aa),
        Pink = new(0xf06292), Brown = new(0x795548), Navy = new(0x1a237e);
}

public enum Key { Left, Right, Up, Down, Space, Enter, Z, X, C, A, S, D, W, Shift, Escape }

public enum Sound { Coin, Jump, Hit, Explode, Shoot, Select }

public abstract class Game
{
    public const int Width = 480;
    public const int Height = 360;

    public virtual void Setup() { }
    public abstract void Update(float dt);
    public virtual void Draw() { }

    // ---- かく ----
    protected void Clear(Color color) => Frame.Put(Op.Clear, color.Rgb);
    protected void Rect(float x, float y, float w, float h, Color color) => Frame.Put(Op.Rect, x, y, w, h, color.Rgb);
    protected void RectOutline(float x, float y, float w, float h, Color color, float width = 1) =>
        Frame.Put(Op.RectOutline, x, y, w, h, color.Rgb, width);
    protected void Circle(float x, float y, float r, Color color) => Frame.Put(Op.Circle, x, y, r, color.Rgb);
    protected void CircleOutline(float x, float y, float r, Color color, float width = 1) =>
        Frame.Put(Op.CircleOutline, x, y, r, color.Rgb, width);
    protected void Line(float x1, float y1, float x2, float y2, Color color, float width = 1) =>
        Frame.Put(Op.Line, x1, y1, x2, y2, color.Rgb, width);
    protected void Text(string s, float x, float y, Color color, float size = 16) => Frame.PutText(s ?? "", x, y, color.Rgb, size);

    // ---- キーボード ----
    protected bool KeyDown(Key key) => (Frame.KeysDown >> (int)key & 1) != 0;
    protected bool KeyPressed(Key key) => (Frame.KeysPressed >> (int)key & 1) != 0;

    // ---- マウス（タッチ） ----
    protected float MouseX => Frame.MouseX;
    protected float MouseY => Frame.MouseY;
    protected bool MouseDown => (Frame.MouseFlags & 1) != 0;
    protected bool MousePressed => (Frame.MouseFlags & 2) != 0;

    // ---- 音 ----
    protected void PlaySound(Sound s) => Frame.Put(Op.Sound, (int)s);
    protected void Beep(float freq, float seconds) => Frame.Put(Op.Beep, freq, seconds);

    // ---- そのほか ----
    /// <summary>lo 以上 hi 未満の小数</summary>
    protected float RandomFloat(float lo, float hi) => lo + (hi - lo) * (float)Frame.Rng.NextDouble();
    /// <summary>lo 以上 hi 以下の整数</summary>
    protected int RandomInt(int lo, int hi) => hi < lo ? lo : Frame.Rng.Next(lo, hi + 1);
    /// <summary>ゲームが始まってからの秒数</summary>
    protected float Time => Frame.Elapsed;
    /// <summary>ゲームが始まってからのフレーム数</summary>
    protected int FrameCount => Frame.Frames;
}

// 命令の番号（C++ 版の game.cpp と同じ）
enum Op { Clear = 1, Rect, RectOutline, Circle, CircleOutline, Line, Text, Sound, Beep }

// 1 フレーム分の命令をためる場所。JS は Commands() / Texts() でまとめて読む
static class Frame
{
    const int MaxCmds = 1 << 16;
    const int MaxText = 1 << 16;
    internal static readonly double[] Cmds = new double[MaxCmds];
    internal static int Count;
    internal static readonly System.Text.StringBuilder Texts = new();
    internal static int Overflow;

    internal static uint KeysDown, KeysPressed;
    internal static float MouseX, MouseY;
    internal static int MouseFlags;
    internal static float Elapsed;
    internal static int Frames;
    internal static Random Rng = new();

    internal static void Reset()
    {
        Count = 0;
        Texts.Clear();
        Overflow = 0;
    }

    static bool Room(int n)
    {
        if (Count + n <= MaxCmds) return true;
        Overflow++;
        return false;
    }

    internal static void Put(Op op, double a)
    {
        if (!Room(2)) return;
        Cmds[Count++] = (int)op; Cmds[Count++] = a;
    }
    internal static void Put(Op op, double a, double b)
    {
        if (!Room(3)) return;
        Cmds[Count++] = (int)op; Cmds[Count++] = a; Cmds[Count++] = b;
    }
    internal static void Put(Op op, double a, double b, double c, double d)
    {
        if (!Room(5)) return;
        Cmds[Count++] = (int)op; Cmds[Count++] = a; Cmds[Count++] = b; Cmds[Count++] = c; Cmds[Count++] = d;
    }
    internal static void Put(Op op, double a, double b, double c, double d, double e)
    {
        if (!Room(6)) return;
        Cmds[Count++] = (int)op; Cmds[Count++] = a; Cmds[Count++] = b; Cmds[Count++] = c; Cmds[Count++] = d; Cmds[Count++] = e;
    }
    internal static void Put(Op op, double a, double b, double c, double d, double e, double f)
    {
        if (!Room(7)) return;
        Cmds[Count++] = (int)op; Cmds[Count++] = a; Cmds[Count++] = b; Cmds[Count++] = c; Cmds[Count++] = d; Cmds[Count++] = e; Cmds[Count++] = f;
    }
    internal static void PutText(string s, double x, double y, double color, double size)
    {
        if (Texts.Length + s.Length > MaxText || !Room(7)) { Overflow++; return; }
        Cmds[Count++] = (int)Op.Text; Cmds[Count++] = x; Cmds[Count++] = y; Cmds[Count++] = color; Cmds[Count++] = size;
        Cmds[Count++] = Texts.Length; Cmds[Count++] = s.Length;
        Texts.Append(s);
    }
}
