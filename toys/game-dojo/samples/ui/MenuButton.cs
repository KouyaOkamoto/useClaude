// ボタンを押したとき（Button コンポーネントが OnClick を呼ぶ）。command でやることを決める（インスペクターで変えられる）
//   start・retry: ゲームを始める / title: タイトルへ / pause: 一時停止 / resume: つづける
public class MenuButton : Behaviour
{
    public string command = "start";

    public override void OnClick()
    {
        Audio.Play(Sound.Select);
        switch (command)
        {
            case "start":
            case "retry": SceneManager.LoadScene("Game"); break;
            case "title": SceneManager.LoadScene("Title"); break;
            case "pause": Game.Get()?.SetPaused(true); break;
            case "resume": Game.Get()?.SetPaused(false); break;
            default: Debug.Log($"MenuButton: 知らない command「{command}」"); break;
        }
    }
}
