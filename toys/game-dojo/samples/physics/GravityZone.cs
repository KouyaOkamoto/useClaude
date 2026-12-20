// 低重力ゾーン（Trigger）: プレイヤーが入ったらシーンの重力の倍率（Physics.GravityScale）を下げ、出たら（OnTriggerExit）もどす
public class GravityZone : Behaviour
{
    public float scale = 0.35f;

    public override void OnTrigger(GameObject other)
    {
        if (other.HasTag("Player")) Physics.GravityScale = scale;
    }

    public override void OnTriggerExit(GameObject other)
    {
        if (other.HasTag("Player")) Physics.GravityScale = 1;
    }
}
