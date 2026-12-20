// 敵（カブトムシ）: minX から maxX の間を行ったり来たりする。絵は右向きなので、左に進むときは FlipX で反転する
public class Patrol : Behaviour
{
    public float speed = 50;
    public float minX = 0;
    public float maxX = 480;

    float dir = 1;
    Rigidbody? rb;
    Sprite? sprite;

    public override void Start()
    {
        rb = GetComponent<Rigidbody>();
        sprite = GetComponent<Sprite>();
    }

    public override void Update()
    {
        float x = Transform.Position.X;
        if (x < minX) dir = 1;
        else if (x > maxX) dir = -1;
        rb!.Velocity.X = dir * speed;
        sprite!.FlipX = dir < 0;
    }
}
