// チェックポイントの旗: 触れると、次のやりなおし（GameMode.Respawn）がここからになる。旗には PlayerStart も付けてある
public class Checkpoint : Behaviour
{
    public override void OnTrigger(GameObject other)
    {
        if (other != GameMode.Player || GameMode.StartName == GameObject.Name) return;
        GameMode.StartName = GameObject.Name;
        Audio.Play(Sound.Coin);
    }

    public override void Update() =>
        GetComponent<Shape>()!.Color = GameMode.StartName == GameObject.Name ? new Color(34, 197, 94) : new Color(156, 163, 175);
}
