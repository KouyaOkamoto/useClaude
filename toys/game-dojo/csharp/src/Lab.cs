// スクリプトのコンパイル（Roslyn）と、エンジン（Engine.cs）の呼び出し口。
// JS とのやりとり（JSExport）は Program.cs。ここはローカルの .NET でもテストできるように JS に依存しない。
using System.Reflection;
using System.Reflection.Metadata;
using System.Text;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;

namespace GameDojo;

public static class Lab
{
    static List<MetadataReference>? references;
    static readonly StringWriter output = new();

    // dotnet new console と同じ「暗黙の using」に、ゲームの API を足したもの
    const string ImplicitUsings =
        "global using System;\n" +
        "global using System.Collections.Generic;\n" +
        "global using System.Linq;\n" +
        "global using System.Text;\n" +
        "global using GameDojo;\n";

    // 参照アセンブリ（API の「型と名前だけ」の dll）は GameLab.dll に埋め込んである（Refs.props）。
    // ゲームの API は GameLab.dll 自身なので、読み込まれているものからメタデータを取り出して渡す
    static unsafe List<MetadataReference> References()
    {
        if (references != null) return references;
        var asm = typeof(Lab).Assembly;
        references = new();
        foreach (var name in asm.GetManifestResourceNames())
        {
            if (!name.StartsWith("ref/")) continue;
            using var s = asm.GetManifestResourceStream(name)!;
            using var ms = new MemoryStream();
            s.CopyTo(ms);
            references.Add(MetadataReference.CreateFromImage(ms.ToArray(), filePath: name[4..]));
        }
        if (!asm.TryGetRawMetadata(out byte* blob, out int length))
            throw new InvalidOperationException("ゲームの API を読み込めませんでした");
        var module = ModuleMetadata.CreateFromMetadata((IntPtr)blob, length);
        references.Add(AssemblyMetadata.Create(module).GetReference(filePath: "GameLab.dll"));
        return references;
    }

    public static string Version() =>
        $"Roslyn {typeof(CSharpCompilation).Assembly.GetName().Version} / .NET {Environment.Version} / C# {LanguageVersion.Latest.MapSpecifiedToEffectiveVersion().ToDisplayString()}";

    static int generation;

    // スクリプト（ファイル名と中身の組）をまとめてコンパイルして読み込む。
    // 戻り値: 1 行目が "OK" か "FAIL"、2 行目以降がエラーと警告
    public static string Compile(string[] names, string[] sources)
    {
        Scene.ScriptTypes = new();
        var parse = new CSharpParseOptions(LanguageVersion.Latest);
        var trees = new List<SyntaxTree>();
        for (int i = 0; i < names.Length; i++)
            trees.Add(CSharpSyntaxTree.ParseText(sources[i], parse, path: names[i], encoding: Encoding.UTF8));
        trees.Add(CSharpSyntaxTree.ParseText(ImplicitUsings, parse, path: "GlobalUsings.cs", encoding: Encoding.UTF8));
        var options = new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary)
            .WithOptimizationLevel(OptimizationLevel.Release)
            .WithNullableContextOptions(NullableContextOptions.Enable)
            .WithAllowUnsafe(true)
            .WithConcurrentBuild(false); // ブラウザはスレッドなし
        // 同じ名前のアセンブリを何度も読み込むと古い型と混ざるので、毎回名前を変える
        var compilation = CSharpCompilation.Create($"Scripts{++generation}", trees, References(), options);

        // PDB（行番号の情報）は出さない。ブラウザ版 .NET では PDB を書く処理がスレッド待ちで止まるため
        using var pe = new MemoryStream();
        var result = compilation.Emit(pe);
        var sb = new StringBuilder(result.Success ? "OK\n" : "FAIL\n");
        foreach (var d in result.Diagnostics.Where(d => d.Severity >= DiagnosticSeverity.Warning)
                                            .OrderBy(d => d.Location.SourceTree?.FilePath).ThenBy(d => d.Location.SourceSpan.Start))
        {
            var pos = d.Location.GetLineSpan();
            var where = d.Location.IsInSource ? $"{pos.Path}({pos.StartLinePosition.Line + 1},{pos.StartLinePosition.Character + 1}): " : "";
            sb.Append(where).Append(d.Severity == DiagnosticSeverity.Error ? "error " : "warning ")
              .Append(d.Id).Append(": ").Append(d.GetMessage()).Append('\n');
        }
        if (!result.Success) return sb.ToString();

        var asm = Assembly.Load(pe.ToArray());
        foreach (var t in asm.GetTypes())
        {
            if (t.IsAbstract || !typeof(Behaviour).IsAssignableFrom(t)) continue;
            if (Scene.ScriptTypes.ContainsKey(t.Name))
            {
                sb.Clear().Append("FAIL\n").Append($"error: スクリプトのクラス名 {t.Name} が 2 つあります\n");
                Scene.ScriptTypes = new();
                return sb.ToString();
            }
            if (t.GetConstructor(Type.EmptyTypes) == null)
            {
                sb.Clear().Append("FAIL\n").Append($"error: {t.Name} に引数なしのコンストラクタがありません\n");
                Scene.ScriptTypes = new();
                return sb.ToString();
            }
            Scene.ScriptTypes[t.Name] = t;
        }
        return sb.ToString();
    }

    public static string Scripts() => Scene.DescribeScripts();

    // シーンを読み込む。戻り値: 空文字なら成功、それ以外はエラーの説明
    public static string Load(string scene, int seed)
    {
        Console.SetOut(output);
        Console.SetError(output);
        try
        {
            return Scene.Load(scene, seed);
        }
        catch (Exception e)
        {
            return Scene.Describe(e, "シーンの読み込み");
        }
    }

    public static int Step(double dt, int down, int pressed, double mx, double my, int mflags, double lx, double ly) =>
        Scene.Step((float)dt, (uint)down, (uint)pressed, (float)mx, (float)my, mflags, (float)lx, (float)ly);

    public static ArraySegment<double> Commands() => new(Scene.Cmds, 0, Scene.Count);
    public static string Texts() => Scene.Texts.ToString();
    public static int Overflow() => Scene.Overflow;
    public static string Error() => Scene.Error;
    public static string Snapshot(int selected) => Scene.Snapshot(selected);
    public static void Set(int id, string path, string value) => Scene.Set(id, path, value);

    // セーブの中身（変わっていなければ空。変わっていれば 1 行目が "S"、そのあと キー 値 の行）
    public static string TakeSave() => Scene.TakeSave() is { } s ? "S\n" + s : "";
    // エディタの「Save」から変える。op: s 書く / d 消す / c 全部消す
    public static void SetSave(string op, string key, string value)
    {
        if (op == "s") Scene.SaveSetRaw(key, value); // キーはスロットを含んだまま（"@2:best" など）
        else if (op == "d") Scene.SaveDeleteRaw(key);
        else if (op == "c") Scene.SaveClear();
    }

    // Console.WriteLine などで出した文字を取り出す（取り出したら空にする）
    public static string TakeOutput()
    {
        var sb = output.GetStringBuilder();
        if (sb.Length == 0) return "";
        var s = sb.ToString();
        sb.Clear();
        return s;
    }
}
