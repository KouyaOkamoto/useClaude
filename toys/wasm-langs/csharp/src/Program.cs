// JS（csharp-worker.js）から呼ぶ入口。中身は Lab.cs / IlDump.cs。
using System.Globalization;
using System.Runtime.InteropServices.JavaScript;

namespace CsLab;

public static partial class Interop
{
    // 実行中の出力を少しずつ JS へ送る
    [JSImport("output", "cslab")]
    internal static partial void Output(string text);

    [JSExport] public static string Version() => Lab.Version();
    [JSExport] public static string Compile(string source, bool optimize) => Lab.Compile(source, optimize);
    [JSExport] public static int ImageSize() => Lab.ImageSize;
    [JSExport] public static string Disassemble() => Lab.Disassemble();
    [JSExport] public static void Run(string stdin) => Lab.Run(stdin, Output);

    public static void Main()
    {
        // コンパイラのエラーメッセージを日本語にする（Roslyn の ja リソースを同梱）
        CultureInfo.CurrentUICulture = new CultureInfo("ja");
    }
}
