package dojo;

import java.util.ArrayList;
import java.util.List;
import java.util.Random;

/**
 * 隠しテスト用の大きな入力を作る（計算量の悪い解を時間切れで落とすため）。種（seed）が同じなら毎回同じ値になる。
 */
public final class Gen {
    private Gen() { }

    /** 0 以上 bound 未満の乱数を n 個 */
    public static int[] ints(int n, long seed, int bound) {
        Random r = new Random(seed);
        int[] a = new int[n];
        for (int i = 0; i < n; i++) a[i] = r.nextInt(bound);
        return a;
    }

    /** 小さい順に並んだ、重複のない n 個（差は 1〜maxGap） */
    public static int[] sorted(int n, long seed, int maxGap) {
        Random r = new Random(seed);
        int[] a = new int[n];
        int v = 0;
        for (int i = 0; i < n; i++) {
            v += 1 + r.nextInt(maxGap);
            a[i] = v;
        }
        return a;
    }

    public static List<Integer> list(int n, long seed, int bound) {
        List<Integer> l = new ArrayList<>(n);
        for (int x : ints(n, seed, bound)) l.add(x);
        return l;
    }

    /** alphabet の文字からなる長さ n の文字列 */
    public static String string(int n, long seed, String alphabet) {
        Random r = new Random(seed);
        StringBuilder sb = new StringBuilder(n);
        for (int i = 0; i < n; i++) sb.append(alphabet.charAt(r.nextInt(alphabet.length())));
        return sb.toString();
    }
}
