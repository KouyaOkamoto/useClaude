// ゲーム全体の記録（どこまでクリアしたか）を持つ。DontDestroyOnLoad で、シーンを切りかえても消えない。
// 再生中にヒエラルキーの「DontDestroyOnLoad」から選ぶと、cleared や unlockAll をインスペクターで変えて試せる（デバッグ用）。
// クリアの記録は Save にも書くので、再生を止めても残る（エディタの下の「セーブ」タブで見たり消したりできる）
// セーブデータは 3 つ（スロット 1〜3）。Save.Slot を切りかえると、同じキー（"cleared" など）でもスロットごとに別の値になる
public class GameManager : Behaviour
{
    public int cleared;     // クリアしたいちばん先のステージ（0 ならまだどこも）
    public int slot = 1;    // いま遊んでいるセーブデータ（1〜3）
    public bool unlockAll;  // デバッグ用: true なら全部のステージを選べる

    bool kept;

    public override void Start()
    {
        // ステージセレクトに戻るたびに、このシーンの GameManager がもう 1 つ作られる。
        // 前から残っているものがあれば、新しいほう（こちら）を消す
        foreach (var o in FindAllWithTag("GameManager"))
        {
            if (o != GameObject && o.GetComponent<GameManager>()!.kept)
            {
                Destroy(GameObject);
                return;
            }
        }
        kept = true;
        DontDestroyOnLoad(GameObject);
        Save.Slot = 0; // 最後に使ったスロットは、スロット 0 に覚えておく
        UseSlot(Save.GetInt("slot", 1));
    }

    // セーブデータを切りかえて、そのスロットの記録を読む
    public void UseSlot(int s)
    {
        slot = Math.Clamp(s, 1, 3);
        Save.Slot = 0;
        Save.SetInt("slot", slot);
        Save.Slot = slot; // ここから先の Save.GetInt・SetInt は、このスロットの値
        cleared = Save.GetInt("cleared");
    }

    public bool IsUnlocked(int stage) => unlockAll || stage <= cleared + 1;

    public void Clear(int stage)
    {
        if (stage <= cleared) return;
        cleared = stage;
        Save.SetInt("cleared", cleared);
    }

    // どのシーンからでも呼べるように。ステージのシーンを直接再生したときは null
    public static GameManager? Get() => FindWithTag("GameManager")?.GetComponent<GameManager>();
}
