// コイン: 取ったことを Rules に覚えてもらう（部屋にもどっても、また出てこない）
public class Coin : Behaviour
{
    string Id => SceneManager.CurrentScene + "/" + GameObject.Name;

    public override void Start() { if (Rules.Get()?.IsTaken(Id) == true) Destroy(GameObject); }

    public override void OnTrigger(GameObject other)
    {
        if (other != GameMode.Player) return;
        Rules.Get()?.Take(Id);
        Audio.Play(Sound.Coin);
        Destroy(GameObject);
    }
}
