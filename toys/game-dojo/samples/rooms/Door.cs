// 扉: 触れているときに ↓ を押すと、scene の部屋の door という名前の PlayerStart へ行く。
// 扉には PlayerStart も付けてあるので、向こうの扉から出てくる
public class Door : Behaviour
{
    public string scene = "Cave";
    public string door = "FieldDoor";

    bool near;

    public override void OnTrigger(GameObject other) { if (other == GameMode.Player) near = true; }
    public override void OnTriggerExit(GameObject other) { if (other == GameMode.Player || GameMode.Player == null) near = false; }

    public override void Update()
    {
        GetComponent<Shape>()!.Color = near ? new Color(245, 158, 11) : new Color(146, 64, 14);
        if (!near || !(Input.GetKeyDown(Key.Down) || Input.GetKeyDown(Key.S) || Input.GetKeyDown(Key.PadDown))) return;
        Audio.Play(Sound.Select);
        SceneManager.LoadScene(scene, door);
    }
}
