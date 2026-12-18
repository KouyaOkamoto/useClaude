// ブロック: ボールが当たったら消えて、点が入る
public class Brick : Behaviour
{
    public int points = 10;

    public override void OnCollision(Collision collision)
    {
        if (collision.Other.Tag != "Ball") return;
        Destroy(GameObject);
        Audio.Play(Sound.Hit);
        Find("GameManager")?.GetComponent<GameManager>()?.AddScore(points);
    }
}
