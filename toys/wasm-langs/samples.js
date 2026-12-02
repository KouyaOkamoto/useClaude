// 言語ごとのサンプル。stdin は「標準入力」欄に入る初期値、hint は「やってみよう」。
export const samples = {
  c: [
    {
      title: 'こんにちは + 標準入力',
      stdin: 'Wasm\n3 4\n',
      hint: '「中間表現」タブで main を探してみよう。scanf や printf は呼び出し（call）になっていて、中身は WASI の fd_read / fd_write に行き着きます。',
      code: `#include <stdio.h>

int main(void) {
    char name[64];
    int a, b;
    if (scanf("%63s", name) != 1) return 1;
    printf("こんにちは、%s さん\\n", name);
    if (scanf("%d %d", &a, &b) == 2)
        printf("%d + %d = %d\\n", a, b, a + b);
    return 0;
}
`,
    },
    {
      title: '最適化を見比べる（-O0 / -O2）',
      stdin: '',
      hint: '最適化を -O0 と -O2 で切り替えて「中間表現」の sum_to を比べてみよう。-O2 ではループが消えて、n*(n+1)/2 に近い計算に置き換わります。',
      code: `#include <stdio.h>

int sum_to(int n) {
    int s = 0;
    for (int i = 1; i <= n; i++) s += i;
    return s;
}

int square(int x) { return x * x; }

int main(void) {
    printf("sum_to(100) = %d\\n", sum_to(100));
    printf("square(12) = %d\\n", square(12));
    return 0;
}
`,
    },
    {
      title: 'ポインタとメモリ（Wasm は 32 ビット）',
      stdin: '',
      hint: 'Wasm（wasm32）ではポインタが 4 バイト。アドレスは「線形メモリ」という 1 本の大きな配列の中の位置です。範囲外を書くとどうなるか、最後の行のコメントを外して試してみよう。',
      code: `#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>

int global_counter = 42;

int main(void) {
    int local = 7;
    int *heap = malloc(sizeof(int) * 4);
    printf("sizeof(void*) = %zu バイト\\n", sizeof(void *));
    printf("sizeof(long)  = %zu バイト\\n", sizeof(long));
    printf("グローバル変数のアドレス: %p\\n", (void *)&global_counter);
    printf("ローカル変数のアドレス:   %p\\n", (void *)&local);
    printf("ヒープのアドレス:         %p\\n", (void *)heap);
    free(heap);

    // 線形メモリの外を指すポインタに書くと「トラップ」で止まる
    // int *bad = (int *)(uintptr_t)0xFFFFFFF0; *bad = 1;
    return 0;
}
`,
    },
    {
      title: '再帰とスタック（フィボナッチ）',
      stdin: '30\n',
      hint: '数を 40 くらいにすると時間がかかります。止めるボタンで止められます（実行は別スレッドの Worker）。',
      code: `#include <stdio.h>

long long fib(int n) {
    return n < 2 ? n : fib(n - 1) + fib(n - 2);
}

int main(void) {
    int n;
    if (scanf("%d", &n) != 1) n = 30;
    for (int i = 0; i <= n; i += 5)
        printf("fib(%d) = %lld\\n", i, fib(i));
    return 0;
}
`,
    },
  ],

  cpp: [
    {
      title: 'こんにちは + 標準入力',
      stdin: 'Wasm\n5 3 8 1\n',
      hint: 'C++ の iostream は大きいので、C の printf 版より .wasm がずっと大きくなります。「情報」のサイズを C と比べてみよう。',
      code: `#include <iostream>
#include <sstream>
#include <string>
#include <vector>
#include <algorithm>

int main() {
    std::string name;
    std::getline(std::cin, name);
    std::cout << "こんにちは、" << name << " さん" << std::endl;

    std::string line;
    std::getline(std::cin, line);
    std::istringstream in(line);
    std::vector<int> v;
    for (int x; in >> x;) v.push_back(x);
    std::sort(v.begin(), v.end());
    std::cout << "並べ替え:";
    for (int x : v) std::cout << ' ' << x;
    std::cout << '\\n';
}
`,
    },
    {
      title: 'クラスと仮想関数',
      stdin: '',
      hint: '「中間表現」で call_indirect を探してみよう。仮想関数の呼び出しは、関数テーブルを使った間接呼び出しになります。',
      code: `#include <cstdio>
#include <memory>
#include <vector>

struct Shape {
    virtual ~Shape() = default;
    virtual double area() const = 0;
    virtual const char *name() const = 0;
};

struct Circle : Shape {
    double r;
    explicit Circle(double r) : r(r) {}
    double area() const override { return 3.14159 * r * r; }
    const char *name() const override { return "円"; }
};

struct Rect : Shape {
    double w, h;
    Rect(double w, double h) : w(w), h(h) {}
    double area() const override { return w * h; }
    const char *name() const override { return "長方形"; }
};

int main() {
    std::vector<std::unique_ptr<Shape>> shapes;
    shapes.push_back(std::make_unique<Circle>(2.0));
    shapes.push_back(std::make_unique<Rect>(3.0, 4.0));
    for (const auto &s : shapes)
        std::printf("%s の面積: %.2f\\n", s->name(), s->area());
}
`,
    },
    {
      title: 'テンプレートと constexpr',
      stdin: '',
      hint: 'constexpr の計算はコンパイル時に終わるので、Wasm の中には答えの数字だけが残ります（中間表現で i32.const を探そう）。',
      code: `#include <cstdio>
#include <array>

template <typename T>
constexpr T power(T base, int exp) {
    T r = 1;
    while (exp-- > 0) r *= base;
    return r;
}

constexpr int factorial(int n) { return n <= 1 ? 1 : n * factorial(n - 1); }

int main() {
    constexpr int f10 = factorial(10);   // コンパイル時に計算される
    std::printf("10! = %d\\n", f10);
    std::printf("2^20 = %d\\n", power(2, 20));
    std::printf("1.5^3 = %.3f\\n", power(1.5, 3));

    std::array<int, 5> a{5, 4, 3, 2, 1};
    int sum = 0;
    for (int x : a) sum += x;
    std::printf("合計 = %d\\n", sum);
}
`,
    },
    {
      title: 'map で単語を数える',
      stdin: 'wasm is fast and wasm is safe and wasm is portable\n',
      hint: '標準ライブラリ（libc++）も Wasm にコンパイル済みのものがリンクされています。',
      code: `#include <iostream>
#include <map>
#include <string>

int main() {
    std::map<std::string, int> count;
    for (std::string w; std::cin >> w;) ++count[w];
    for (const auto &[word, n] : count)
        std::cout << word << ": " << n << '\\n';
}
`,
    },
  ],

  java: [
    {
      title: 'こんにちは + 標準入力',
      stdin: 'Wasm\n3 4\n',
      hint: '「中間表現」は javap -c の出力（JVM のバイトコード）。文字列の + が StringBuilder の呼び出しに変わっているのが見えます（Java 8 の javac）。',
      code: `import java.util.Scanner;

public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        String name = sc.nextLine();
        System.out.println("こんにちは、" + name + " さん");
        int a = sc.nextInt(), b = sc.nextInt();
        System.out.println(a + " + " + b + " = " + (a + b));
    }
}
`,
    },
    {
      title: 'スタックマシンを読む',
      stdin: '',
      hint: 'iload / iadd / imul / ireturn … JVM もスタックマシン。C の「中間表現」（Wasm）の local.get / i32.add と並べて比べてみよう。オプションで -v にすると定数プールも見えます。',
      code: `public class Main {
    static int calc(int a, int b) {
        return (a + b) * 2;
    }

    static int sumTo(int n) {
        int s = 0;
        for (int i = 1; i <= n; i++) s += i;
        return s;
    }

    public static void main(String[] args) {
        System.out.println("calc(3, 4) = " + calc(3, 4));
        System.out.println("sumTo(100) = " + sumTo(100));
    }
}
`,
    },
    {
      title: 'インターフェースとラムダ',
      stdin: '',
      hint: 'ラムダは invokedynamic になり、本体は lambda$main$0 のような隠れたメソッドとして出てきます。',
      code: `import java.util.*;
import java.util.function.*;

public class Main {
    interface Shape { double area(); }

    static class Circle implements Shape {
        final double r;
        Circle(double r) { this.r = r; }
        public double area() { return Math.PI * r * r; }
    }

    public static void main(String[] args) {
        List<Shape> shapes = Arrays.asList(new Circle(1), () -> 12.0, new Circle(2));
        for (Shape s : shapes) System.out.printf("%.2f%n", s.area());

        Function<Integer, Integer> twice = x -> x * 2;
        List<Integer> xs = new ArrayList<>(Arrays.asList(5, 3, 8, 1));
        xs.sort(Comparator.naturalOrder());
        xs.replaceAll(twice::apply);
        System.out.println(xs);
    }
}
`,
    },
    {
      title: '例外とスタックトレース',
      stdin: '0\n',
      hint: '0 を入れると ArithmeticException。javap の Exception table に try の範囲が出ています。',
      code: `import java.util.Scanner;

public class Main {
    static int divide(int a, int b) {
        return a / b;
    }

    public static void main(String[] args) {
        int d = new Scanner(System.in).nextInt();
        try {
            System.out.println("100 / " + d + " = " + divide(100, d));
        } catch (ArithmeticException e) {
            System.out.println("捕まえた: " + e.getMessage());
        }
        // こちらは捕まえないので、スタックトレースが出て終わる
        int[] arr = new int[3];
        System.out.println(arr[d + 5]);
    }
}
`,
    },
  ],

  csharp: [
    {
      title: 'こんにちは + 標準入力',
      stdin: 'Wasm\n3 4\n',
      hint: 'トップレベルのコードは、コンパイラが <Main>$ というメソッドに包みます。「中間表現」（IL）で探してみよう。',
      code: `var name = Console.ReadLine();
Console.WriteLine($"こんにちは、{name} さん");

var nums = Console.ReadLine()!.Split(' ').Select(int.Parse).ToArray();
Console.WriteLine($"{nums[0]} + {nums[1]} = {nums.Sum()}");
`,
    },
    {
      title: 'Debug と Release の IL',
      stdin: '',
      hint: '最適化を Debug ↔ Release で切り替えて IL を比べよう。Debug には nop（ブレークポイント用）や余分な一時変数が入ります。',
      code: `Console.WriteLine($"Calc(3, 4) = {Calc(3, 4)}");
Console.WriteLine($"SumTo(100) = {SumTo(100)}");

static int Calc(int a, int b)
{
    return (a + b) * 2;
}

static int SumTo(int n)
{
    int s = 0;
    for (int i = 1; i <= n; i++) s += i;
    return s;
}
`,
    },
    {
      title: 'record・パターンマッチ・LINQ',
      stdin: '',
      hint: 'record は 1 行でも、コンパイラが Equals や ToString などたくさんのメソッドを生成します（IL を見てみよう）。',
      code: `var shapes = new Shape[] { new Circle(1), new Rect(3, 4), new Circle(2) };

foreach (var s in shapes)
    Console.WriteLine($"{s} → 面積 {Area(s):F2}");

var big = shapes.Where(s => Area(s) > 5).Select(s => s.GetType().Name);
Console.WriteLine("面積が 5 より大きい: " + string.Join(", ", big));

static double Area(Shape s) => s switch
{
    Circle c => Math.PI * c.R * c.R,
    Rect { W: var w, H: var h } => w * h,
    _ => 0,
};

abstract record Shape;
record Circle(double R) : Shape;
record Rect(double W, double H) : Shape;
`,
    },
    {
      title: '例外とクラス',
      stdin: '0\n',
      hint: 'try / catch は IL では .try ブロックではなく、メソッド末尾の例外ハンドラ表で表されます（この簡易表示では命令列だけ）。',
      code: `var d = int.Parse(Console.ReadLine() ?? "0");
var calc = new Calculator();
try
{
    Console.WriteLine($"100 / {d} = {calc.Divide(100, d)}");
}
catch (DivideByZeroException e)
{
    Console.WriteLine("捕まえた: " + e.Message);
}
Console.WriteLine($"呼び出し回数: {calc.Count}");
int[] arr = new int[3];
Console.WriteLine(arr[d + 5]); // 捕まえない例外

class Calculator
{
    public int Count { get; private set; }
    public int Divide(int a, int b)
    {
        Count++;
        return a / b;
    }
}
`,
    },
  ],

  python: [
    {
      title: 'こんにちは + 標準入力',
      stdin: 'Wasm\n3 4\n',
      hint: '「中間表現」は dis モジュールで見た CPython のバイトコード。Wasm になった CPython が、この命令を 1 つずつ実行しています。',
      code: `name = input()
print(f"こんにちは、{name} さん")
a, b = map(int, input().split())
print(f"{a} + {b} = {a + b}")
`,
    },
    {
      title: 'スタックマシンを読む',
      stdin: '',
      hint: 'LOAD_FAST / BINARY_OP / RETURN_VALUE … Python の仮想マシンもスタックマシン。Java や C# と比べてみよう。',
      code: `def calc(a, b):
    return (a + b) * 2

def sum_to(n):
    s = 0
    for i in range(1, n + 1):
        s += i
    return s

print("calc(3, 4) =", calc(3, 4))
print("sum_to(100) =", sum_to(100))
`,
    },
    {
      title: 'クラスとジェネレータ',
      stdin: '',
      hint: 'ジェネレータの yield は YIELD_VALUE 命令。関数の実行状態を保ったまま一時停止します。',
      code: `from dataclasses import dataclass
import math

@dataclass
class Circle:
    r: float
    def area(self):
        return math.pi * self.r ** 2

def fib():
    a, b = 0, 1
    while True:
        yield a
        a, b = b, a + b

shapes = [Circle(1), Circle(2)]
for s in shapes:
    print(s, f"{s.area():.2f}")

gen = fib()
print([next(gen) for _ in range(10)])
print(sum(x * x for x in range(10)))
`,
    },
    {
      title: '例外とトレースバック',
      stdin: '0\n',
      hint: '0 を入れると ZeroDivisionError。最後の行は捕まえないので、トレースバックが出て止まります。',
      code: `def divide(a, b):
    return a / b

d = int(input())
try:
    print(f"100 / {d} = {divide(100, d)}")
except ZeroDivisionError as e:
    print("捕まえた:", e)

items = [1, 2, 3]
print(items[d + 5])
`,
    },
  ],
};
