// ゲーム全体の記録（どこまでクリアしたか）を持つ。DontDestroyOnLoad で、シーンを切りかえても消えない。
// 再生中にヒエラルキーの「DontDestroyOnLoad」から選ぶと、cleared や unlockAll をインスペクターで変えて試せる（デバッグ用）。
// クリアの記録は Save にも書くので、再生を止めても残る（エディタの Project →「Save」で見たり消したりできる）
public class GameManager : Behaviour
{
    public int cleared;     // クリアしたいちばん先のステージ（0 ならまだどこも）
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
