// JS（workers/csharp-game-worker.js）から呼ぶ入口。中身は Lab.cs、ゲームの API は Api.cs。
using System.Globalization;
using System.Runtime.InteropServices.JavaScript;

namespace GameDojo;

static partial class Interop
{
    [JSExport] internal static string Version() => Lab.Version();
    [JSExport] internal static string Compile(string source) => Lab.Compile(source);
    [JSExport] internal static string Start(int seed) => Lab.Start(seed);
    [JSExport] internal static int Step(double dt, int down, int pressed, double mx, double my, int mflags) =>
        Lab.Step(dt, down, pressed, mx, my, mflags);
    [JSExport]
    [return: JSMarshalAs<JSType.MemoryView>]
    internal static ArraySegment<double> Commands() => Lab.Commands();
    [JSExport] internal static string Texts() => Lab.Texts();
    [JSExport] internal static int Overflow() => Lab.Overflow();
    [JSExport] internal static void Reset() => Lab.Reset();
    [JSExport] internal static string Error() => Lab.Error();
    [JSExport] internal static string TakeOutput() => Lab.TakeOutput();

    public static void Main()
    {
        // コンパイラのエラーメッセージを日本語にする（Roslyn の ja リソースを同梱）
        CultureInfo.CurrentUICulture = new CultureInfo("ja");
    }
}
