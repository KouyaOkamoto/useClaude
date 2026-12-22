// 「? API」タブの中身。C++ は cpp/engine.h、C# は csharp/src/Api.cs と同じ内容にそろえる
const CS = {
  intro: 'スクリプトは Behaviour を継承したクラスです。ファイル名とクラス名をそろえます（Player.cs なら class Player）。public のフィールドはインスペクターで変えられます。',
  example: `public class Player : Behaviour
{
    public float speed = 150;      // インスペクターで変えられる
    Rigidbody? rb;

    public override void Start() { rb = GetComponent<Rigidbody>(); }

    public override void Update()
    {
        rb!.Velocity = new Vector2(Input.Horizontal * speed, rb.Velocity.Y);
        if (Input.GetKeyDown(Key.Space) && rb.Grounded) rb.Velocity = new Vector2(rb.Velocity.X, -400);
    }

    public override void OnTrigger(GameObject other)
    {
        if (other.Tag == "Coin") { Destroy(other); Audio.Play(Sound.Coin); }
    }
}`,
  groups: [
    ['Behaviour（スクリプト）で書く関数', [
      ['public override void Start()', '最初の Update の前に 1 回'],
      ['public override void Update()', '毎フレーム（だいたい 1 秒に 60 回）'],
      ['public override void OnCollision(Collision c)', 'ぶつかった瞬間。c.Other が相手、c.Normal が相手から自分への向き'],
      ['public override void OnTrigger(GameObject other)', 'Is Trigger の Collider と重なった瞬間（どちらかが Trigger）'],
      ['public override void OnCollisionExit(GameObject other)', 'ぶつかっていた相手と離れた瞬間（相手が Destroy・無効になったときも）'],
      ['public override void OnTriggerExit(GameObject other)', 'Trigger で重なっていた相手と離れた瞬間（ゾーンから出たときなど）'],
    ]],
    ['Behaviour の中で使えるもの', [
      ['GameObject / Transform', '自分のオブジェクト / 自分の Transform'],
      ['GetComponent<Rigidbody>()', '同じオブジェクトのコンポーネント（なければ null）。Shape・Label・Collider・ほかのスクリプトも'],
      ['Instantiate("Bullet", pos)', 'プレハブから作る。作った GameObject が返る'],
      ['Destroy(obj)', 'オブジェクトを消す（そのフレームの終わりに）。自分なら Destroy(GameObject)'],
      ['Find("名前") / FindWithTag("Tag")', 'オブジェクトを探す（なければ null）'],
      ['FindAllWithTag("Enemy")', 'その Tag のオブジェクト全部（List）。"Enemy.Flying" のような下の階層のタグも当たる'],
      ['obj.HasTag("Enemy") / AddTag / RemoveTag / Tags', 'タグを持っているか（"Enemy.Flying" にも当たる）/ 足す / 外す / 一覧。Tag は "Enemy,Boss" のように , でいくつも付けられる'],
      ['DontDestroyOnLoad(GameObject)', 'シーンを切りかえても消さない（スコアやクリアの記録を持つオブジェクトに）。再生中はヒエラルキーの「DontDestroyOnLoad」に出る'],
    ]],
    ['イベントとインターフェース（UE のイベント ディスパッチャー / インターフェース）', [
      ['public Event<int> Damaged = new();', '知らせるイベント（Event・Event<T>・Event<T1, T2>・Event<T1, T2, T3>）。起きた側がフィールドにする'],
      ['player.Damaged += OnDamaged; / Damaged.Add(this, hp => …)', '知りたい側が登録する。そのスクリプトのオブジェクトが Destroy されたら自動で外れる（this を使うラムダも）'],
      ['Damaged.Invoke(5)', '登録した全員を、登録した順に呼ぶ。途中で足したものは次から、外したものはもう呼ばない'],
      ['Damaged -= OnDamaged / RemoveAll(this) / Clear() / Count', '外す / this の分を全部外す / 全部外す / いま呼ばれる数'],
      ['public interface IDamageable { void TakeDamage(int n); }', 'インターフェース。class Enemy : Behaviour, IDamageable のように実装する（C# の event もそのまま使える）'],
      ['other.GetComponent<IDamageable>()?.TakeDamage(1)', 'インターフェースでも探せる。相手のクラスを知らなくてよい'],
      ['GetComponents<IDamageable>() / FindAllOfType<IDamageable>()', 'そのオブジェクトの全部 / シーンの全部（List。Destroy されたものは入らない、無効なものは入る）'],
    ]],
    ['タイマー（UE の Set Timer）', [
      ['int t = SetTimer(2, () => Fire())', '2 秒たったら Fire() を呼ぶ。戻り値はタイマーの番号'],
      ['SetTimer(0.5f, Spawn, true)', 'loop を true にすると 0.5 秒ごとに呼ぶ（1 フレームに 1 回まで）'],
      ['ClearTimer(t) / IsTimerActive(t) / GetTimerRemaining(t)', '止める / 動いているか / 次に呼ぶまでの秒数（止まっていれば -1）'],
      ['（止まるとき）', 'タイマーを作ったオブジェクトが Destroy されたとき・シーンを切りかえたとき（DontDestroyOnLoad したものは続く）。無効（Active = false）のあいだも時間は進む'],
    ]],
    ['Tween（値を秒数をかけてなめらかに変える）', [
      ['Tween.Move(obj, new Vector3(200, 100, 0), 0.5f)', 'Position（親がいれば親からの位置）を 0.5 秒で (200, 100) まで動かす。変わり方は Ease.OutQuad（終わりがゆっくり）'],
      ['Tween.Rotate(obj, 90, 1) / Tween.Scale(obj, new Vector3(2, 2, 1), 0.3f)', 'Rotation（度）/ Scale を変える'],
      ['Tween.Color(obj, Color.Red, 0.5f)', 'Shape・Sprite・Label の色を変える'],
      ['Tween.Value(0, 100, 1, v => hp.Value = v / 100)', '0 から 100 まで変わる数を毎フレーム渡す（数の表示やバーをなめらかに）'],
      ['Tween.Move(obj, to, 1, Ease.OutBounce)', '変わり方: Linear・InQuad・OutQuad・InOutQuad・InCubic・OutCubic・InOutCubic・InBack・OutBack（行きすぎて戻る）・OutBounce（はねる）・OutElastic（ばね）'],
      ['.Delay(0.5f) / .Loop() / .Loop(3, true) / .OnComplete(() => …)', '続けて書く: 0.5 秒待ってから / ずっとくり返す / 全部で 3 回、行って戻る（yoyo）/ 終わったら呼ぶ'],
      ['var h = Tween.Move(…); h.Cancel(); h.IsActive', 'その Tween を止める（値はそのまま）/ まだ動いて（待って）いるか'],
      ['Tween.Cancel(obj) / Tween.Evaluate(Ease.OutBack, 0.3f)', 'obj の Tween を全部止める / 0〜1 の t を変わり方で変えた値'],
      ['（決まりごと）', '始まるのは次のフレームから（待ち時間のあとの値から動く）。同じオブジェクトの同じ種類（Move どうしなど）を作りなおすと前のものは止まる。obj が Destroy されたら止まる（Value は呼んだスクリプトのオブジェクトが消えたら）'],
    ]],
    ['当たり判定を調べる（レイキャスト。UE の Line Trace）', [
      ['Physics.Raycast(origin, dir, 300, out var hit)', 'origin から dir の向きに 300 まで線を飛ばし、最初に当たった Collider があれば true'],
      ['hit.GameObject / Point / Normal / Distance', '当たったもの / 当たった点 / その面の向き（長さ 1）/ 始点からの距離'],
      ['Physics.Raycast(..., out var hit, "Ground", "Enemy")', 'うしろにレイヤーの名前を書くと、そのレイヤーの Collider だけに当たる'],
      ['Physics.Linecast(a, b, out var hit)', 'a から b までの線で調べる（あいだに壁があるか、など）'],
      ['（当たらないもの）', 'Trigger の Collider、無効なもの、始点を中に含む Collider（自分自身から飛ばしても自分には当たらない）'],
      ['（タイルマップ）', '当たり判定のある Tilemap のタイルにも当たる（hit の相手はタイルマップのオブジェクト）。始点が入っているマスには当たらない'],
    ]],
    ['コリジョンのレイヤー（UE の Object Channel / Collision Preset）', [
      ['プロジェクトの設定', '何も選ばないときのインスペクターで、レイヤーを作り、組ごとに ■ ぶつかる / ◩ 重なるだけ / · 無視 を決める'],
      ['Collider.Layer', 'レイヤーの名前（"Default" など）。インスペクターの Layer で選ぶ。スクリプトで Layer = "Ghost" と変えてもよい'],
      ['重なるだけ', 'Trigger と同じ（押し返さずに OnTrigger）。無視なら OnCollision も OnTrigger も呼ばれない'],
    ]],
    ['カメラ（UE の Spring Arm / Set View Target with Blend）', [
      ['Camera の Follow / Offset / Lag', 'インスペクターで選んだ相手 + Offset の位置へ、Lag 秒くらいかけて追いかける（0 ならぴったり）。3D は「相手を向く」も'],
      ['camera.Target = obj', 'スクリプトで追いかける相手を変える（null で止める）'],
      ['Camera.Current', 'いまゲーム画面を映しているカメラ（ふつうはヒエラルキーでいちばん上の有効なカメラ）'],
      ['Camera.SwitchTo(cam, 1.5f)', 'cam に切りかえる。1.5 秒かけてなめらかに移る（0 ならすぐ）'],
      ['Camera.Shake(10, 0.5f)', '画面を揺らす（強さ 10 ピクセルから 0.5 秒で止まる。3D は長さ）。画面に固定したものは揺れない'],
      ['2D のカメラ', 'カメラの位置が画面の真ん中になる（横スクロールなど）。LimitBounds・BoundsMin・BoundsMax で映す範囲をステージの中に限る。動かしたくない表示は Shape・Label の Screen（画面に固定）を true に'],
    ]],
    ['Game Mode とプレイヤースタート', [
      ['設定', '何も選んでいないときのインスペクターで「プレイヤー」と「ルール」のプレハブを選ぶ（プロジェクト全体。シーンごとにも変えられる）。シーンが始まるとき、プレイヤーは PlayerStart の位置と回転で、ルールは 1 つ、自動で作られる（Start より前）。PlayerStart のないシーンではプレイヤーは出ない'],
      ['GameMode.Player', 'いまのプレイヤー（いない・Destroy されたなら null）'],
      ['GameMode.Current', 'ルールのオブジェクト。スコアや勝ち負けを受け持つスクリプトを付けておいて、GameMode.Current?.GetComponent<Rules>() のように使う'],
      ['GameMode.Respawn()', 'プレイヤーを PlayerStart から出しなおす（いまのプレイヤーは消す）。("名前") でどの PlayerStart からかを書ける'],
      ['GameMode.StartName = "Flag"', '次の Respawn で使う PlayerStart の名前（チェックポイント）。シーンを切りかえるともどる'],
      ['DontDestroyOnLoad したとき', '次のシーンでは、残っているものをそのまま使う（2 つにはならない）。プレイヤーは PlayerStart に動かす'],
    ]],
    ['シーンとセーブ', [
      ['SceneManager.LoadScene("Stage2")', 'シーン（コンテンツブラウザのシーン。フォルダに関係なく名前で探す）を切りかえる。そのフレームの終わりに、DontDestroyOnLoad したもの以外を消して読み込む'],
      ['SceneManager.LoadScene("Cave", "LeftDoor")', 'シーンを切りかえて、LeftDoor という名前の PlayerStart からプレイヤーを始める（扉で部屋を行き来する）'],
      ['SceneManager.LoadScene(SceneManager.CurrentScene)', '同じシーンを読み直す（やりなおし）。CurrentScene はいまのシーンの名前'],
      ['Save.SetInt("cleared", 2) / Save.GetInt("cleared")', '再生を止めても残る値を書く / 読む（なければ 0。GetInt("キー", 1) なら 1）。下のパネルの「セーブ」タブで見たり変えたりできる'],
      ['Save.SetFloat / GetFloat / SetString / GetString', '小数・文字列で書く / 読む'],
      ['Save.HasKey("k") / DeleteKey("k") / DeleteAll()', 'あるか / 消す / 全部消す（全部のスロット）'],
      ['Save.Slot = 2', 'セーブデータを切りかえる（0〜99。はじめは 0、再生するたびに 0 にもどる）。そのあとの SetInt・GetInt などは、スロット 2 の値を使う'],
      ['Save.Slots() / HasSlot(2) / DeleteSlot(2)', '値の入っているスロットの番号（int[]、小さい順）/ 値が入っているか / そのスロットの値を全部消す'],
    ]],
    ['親子（UE の Attach）', [
      ['子と親', 'ヒエラルキーで行の真ん中にドラッグすると、その子になる。子は親といっしょに動く・回る・伸び縮みする。親を Destroy すると子も消え、親を無効にすると子も止まる'],
      ['Transform.Position / Rotation / Scale', '親がいれば親から見た値（親の中心が (0, 0)、親が回れば軸もいっしょに回る）。親がいなければワールドの値'],
      ['Transform.WorldPosition / WorldRotation / WorldScale', '見た目（ワールド）の位置 / 回転 / 大きさ。WorldPosition と WorldRotation は書きかえもできる。3D の回転は WorldEulerAngles'],
      ['Transform.Parent / Root', '親の Transform（なければ null）/ いちばん上の先祖（親がなければ自分）'],
      ['Transform.SetParent(parent)', 'parent（Transform。null で親なし）の子にする。見た目の位置・回転・大きさはそのまま'],
      ['Transform.SetParent(parent, false)', '親から見た値（Position など）をそのまま使う。持ち上げて頭の上に乗せる: SetParent(Transform, false) してから Position = new Vector2(0, -30)'],
      ['Transform.ChildCount / GetChild(i) / Children', '子の数 / i 番目（0 から）の子 / 子の一覧（Transform[]）'],
      ['Transform.Find("Turret/Barrel")', '名前で子を探す（孫は「/」でつなぐ。なければ null）'],
      ['Transform.TransformPoint(p) / InverseTransformPoint(p)', '自分から見た位置 → ワールドの位置 / その逆。砲口の位置: TransformPoint(new Vector2(0, -12))'],
      ['obj.ActiveInHierarchy', '自分と先祖が全部有効か（Active は自分だけ）'],
      ['プレハブの子', '子のあるオブジェクトをプレハブにすると子も入る。Instantiate で子もいっしょに作られる'],
      ['DontDestroyOnLoad(子)', 'いちばん上の先祖ごと残る'],
    ]],
    ['GameObject とコンポーネント', [
      ['obj.Name / obj.Tag / obj.Active', '名前 / タグ / 有効か（SetActive(false) で止めて隠す）'],
      ['obj.Transform / obj.GetComponent<T>()', 'Transform / コンポーネント'],
      ['Transform.Position / Rotation / Scale', '位置（Vector2）/ 回転（度、時計回り）/ 大きさの倍率'],
      ['Transform.Translate(v)', 'v だけ動かす'],
      ['Shape.Kind / Size / Color / Order / Screen', '形（ShapeKind.Rect・Circle）/ 大きさ / 色 / かく順（大きいほど手前）/ 画面に固定（2D のカメラが動いても動かない）'],
      ['Label.Text / Size / Color / Align / Screen', '文字 / 文字の大きさ / 色 / そろえ（TextAlign.Left・Center）/ 画面に固定'],
      ['Sprite.Image', '画像の名前（コンテンツブラウザにある名前。ない名前を入れるとエラー。"" なら何もかかない）。sprite.Image = "hero2" で絵を取りかえる'],
      ['Sprite.Size / Order / Screen', 'かく大きさ（ピクセル。画像の大きさと違えば伸び縮みする）/ かく順 / 画面に固定'],
      ['Sprite.Color', '絵にかける色（Color.White ならそのまま。Color.Red にすると赤っぽくなる。点滅などに）'],
      ['Sprite.FlipX / FlipY', '左右 / 上下を反転してかく。右向きの絵を左に進むときだけ反転: sprite.FlipX = vx < 0'],
      ['Sprite.Region = new Rect(x, y, w, h)', '画像の中の使う範囲（ピクセル）。1 枚に絵を並べたシートから 1 つを切り出す。new Rect() なら全部'],
      ['Sprite.ImageSize', 'いまの画像の大きさ（Vector2。ピクセル）'],
      ['Flipbook.Play("walk")', 'アニメ（コンテンツブラウザにある名前）を最初から流す。いま流しているのと同じ名前なら何もしない（毎フレーム呼んでよい）。ない名前ならエラー'],
      ['Flipbook.Play() / Pause() / Stop()', 'つづきから流す（くり返さないアニメが終わっていたら最初から）/ いまのコマで止める / 止めて最初のコマに戻す'],
      ['Flipbook.Speed / Current / IsPlaying', '速さの倍率（2 で 2 倍、マイナスで逆再生）/ いまのアニメの名前 / 流れているか（くり返さないアニメは最後のコマで false になる）'],
      ['public override void OnClick()', 'このオブジェクトの Button が押されたとき（押して、ボタンの上で離したとき）'],
      ['Button.Interactable', 'false なら押せない（DisabledColor になる）'],
      ['Button.NormalColor / HoverColor / PressedColor / DisabledColor', 'ふつう / マウスが乗った / 押している / 押せないときの色。同じオブジェクトの Shape（なければ Sprite）の Color をこの色にする'],
      ['Button.IsHovered / IsPressed / WasClicked', 'マウスが乗っているか / 押しているか / このフレームで押されたか'],
      ['Bar.Value', '0〜1（HP なら (float)hp / maxHp。外の値は 0 か 1 になる）'],
      ['Bar.Size / FillColor / BackColor / Direction / Order / Screen', '大きさ / 中の色 / 後ろの色 / 伸びる向き（BarDirection.LeftToRight・RightToLeft・BottomToTop・TopToBottom）/ かく順 / 画面に固定'],
      ['Transform.Anchor = Anchor.TopRight', 'アンカー（親がないときだけ）。Position を画面の右上から測る（Position = new Vector2(-30, 20) なら右上から左に 30・下に 20）。画面の大きさを変えてもついて動く。TopLeft・Top・TopRight・Left・Center・Right・BottomLeft・Bottom・BottomRight。変えても Position はそのまま（インスペクターで変えると見た目の位置を保つ）'],
      ['Transform.Stretch = Stretch.Horizontal', '画面に合わせて横に伸ばす（Vertical・Both も）。Shape・Sprite・Bar の幅は「画面の幅 + Size.X」（-20 なら左右に 10 ずつあける）。伸ばす向きの位置は画面の真ん中から測る'],
      ['Input.MouseOverUI', 'マウスが Button の上にあるか。ボタンで押し始めたあいだは、GetMouseButton などは false になる（ゲームにクリックが抜けない）'],
      ['Flipbook.Frame / FrameCount', 'いまのコマ（0 から。入れるとそのコマに飛ぶ）/ コマの数'],
      ['Tilemap.GetTile(x, y) / SetTile(x, y, i)', 'マス（x 列目・y 行目。左上が 0, 0）のタイルの番号（-1 は空）/ 番号を入れる（-1 で消す）。マップの外は -1 / 何もしない'],
      ['Tilemap.WorldToCell(pos) / CellToWorld(x, y)', 'ワールドの位置が入っているマス（Vector2。X が列、Y が行）/ マスの中心のワールド位置'],
      ['Tilemap.GetTileAt(pos) / SetTileAt(pos, i)', 'ワールドの位置にあるタイルの番号 / そこに番号を入れる（足もとのアイテムを拾う、下から叩いたブロックを壊す、など）'],
      ['Tilemap.Columns / Rows / TileSize', '列の数 / 行の数 / 1 マスの大きさ（ピクセル）'],
      ['Tilemap.Image / Order / Solid / Layer', 'タイルセットの画像の名前 / かく順 / タイルに当たり判定があるか / レイヤーの名前'],
      ['Collider.Kind / Size / IsTrigger / Layer', '当たり判定（ColliderKind.Box・Circle）/ レイヤーの名前。回転は効きません'],
      ['Collider.Friction', '摩擦（0: 氷のようにすべる 〜 1: よく止まる）。2 つのうち大きい方が効く'],
      ['Rigidbody.Velocity / Gravity / Bounciness', '速さ（ピクセル/秒）/ 下向きの加速度 / 跳ね返り（0〜1）'],
      ['Rigidbody.Drag', '空気の抵抗（0 で減らない。2 なら 1 秒でだいぶゆっくりに。落ちる速さにも効く）'],
      ['Physics.GravityScale', '重力の倍率（シーンの設定。全部の Rigidbody にかかる）。0.3 で月のように'],
      ['Physics.KillZEnabled / KillZ', 'Kill Z（シーンの設定）。Rigidbody のあるものが下に落ちすぎたら Destroy（2D は Y が KillZ より大きい、3D は小さい）'],
      ['Rigidbody.Grounded', '下にあるものに乗っているか（ジャンプの判定に）'],
    ]],
    ['3D（新しいプロジェクトで 3D を選んだとき）', [
      ['座標', '右が +X、上が +Y、奥が +Z（2D と上下が反対）。大きさは 1 = 1 メートルくらい'],
      ['Transform.Position / Scale', 'Vector3。2D のスクリプトの Vector2 とも足し引きできる'],
      ['Transform.EulerAngles', '回転（度）。X: 上下を向く / Y: 左右を向く / Z: かたむける（= Rotation）'],
      ['Transform.Rotate(x, y, z) / Translate(v)', '回す / v だけ動かす'],
      ['Transform.Forward / Right / Up', 'いま向いている前 / 右 / 上（長さ 1）。前に進む: Position += Transform.Forward * speed * Time.DeltaTime'],
      ['Transform.LookAt(target)', 'target（Vector3）のほうを向く。追いかけるカメラに'],
      ['Mesh.Kind / Color', '形（MeshKind.Box・Sphere・Plane・Cylinder）/ 色。大きさは Transform.Scale'],
      ['Light.Color / Intensity', '光の色 / 明るさ。向きは Transform（太陽のように、どこでも同じ向き）'],
      ['Camera.Fov / Near / Far', '縦の見える角度（度）/ これより近い・遠いものはかかない。いちばん上の有効なカメラから見る'],
      ['Camera.Orthographic / OrthoWidth', 'true で正投影（遠近なし。遠くても同じ大きさ）/ そのとき画面の横幅に入る長さ。見下ろしや横スクロールの 3D に'],
      ['new Vector3(x, y, z) / Vector3.Up / Forward …', 'Zero One Up Down Left Right Forward Back。Distance Dot Cross Lerp MoveTowards'],
      ['Shape・Label・Sprite のオブジェクト', '3D でも画面に重ねてかく（スコアなど。座標は 2D と同じ左上 (0, 0)）'],
      ['Collider（3D）', 'Kind は ColliderKind.Box（箱）か Sphere（球）。Size（Vector3）× Scale の大きさ。回転は効かない（いつも軸にそろった箱）。箱・球などを置くと自動で付く'],
      ['Rigidbody（3D）', 'Velocity は Vector3（メートル/秒）。Gravity は下（-Y）向き（20 くらいがきびきび）。Grounded は下から押し返されたとき'],
      ['Collision.Normal', 'Vector3。相手から自分へ向かう向き（上に乗ったら (0, 1, 0)）'],
    ]],
    ['入力アクション（UE の Enhanced Input）', [
      ['しくみ', '「Jump」のような名前（アクション）にキーやゲームパッドのボタンを割り当てて、スクリプトは名前だけを見る。割り当ては何も選んでいないときのインスペクターの「入力」で変える（スクリプトは書きかえなくてよい）'],
      ['Input.GetAction("Jump")', '割り当てたキーのどれかを押している間 true'],
      ['Input.GetActionDown("Jump") / GetActionUp("Jump")', '押した瞬間 / 離した瞬間のフレームだけ true（ジャンプは Down で）'],
      ['Input.GetAxis("Horizontal")', '軸のアクションの値（-1〜1）。＋1 のキーで 1、－1 のキーで -1。キーを押していなければスティックの値（倒した分だけ）'],
      ['いつものアクション', '新しいプロジェクトには Horizontal・Vertical（矢印・WASD・十字キー・左スティック）・Jump（Space・Z・パッド A）・Fire（X・Enter・パッド B）'],
      ['ない名前', 'エラーになる（いまあるアクションの名前を教えてくれる）'],
    ]],
    ['入力', [
      ['Input.GetKey(Key.Left)', '押している間 true（Key: Left Right Up Down Space Enter Z X C A S D W Shift Escape、ゲームパッドは PadA PadB PadX PadY PadL PadR PadStart PadSelect PadUp PadDown PadLeft PadRight）'],
      ['Input.GetKeyDown(Key.Space)', '押した瞬間のフレームだけ true'],
      ['Input.Horizontal / Input.Vertical', '←→（A D・十字キー・左スティック）で -1〜1 / ↑↓（W S）で -1〜1（下がプラス）'],
      ['Input.LeftStick', 'ゲームパッドの左スティック（Vector2。-1〜1、上がマイナス。少しだけ倒したときは 0）'],
      ['Input.MousePosition', 'マウス・タッチの位置'],
      ['Input.GetMouseButton() / GetMouseButtonDown()', '押している間 / 押した瞬間'],
    ]],
    ['音（インポートした音・BGM・AudioSource）', [
      ['Audio.Play("jump", 0.8f, 1.2f)', 'インポートした音（コンテンツブラウザの名前）を 1 回鳴らす。音量 0〜1、ピッチは速さ（2 で 1 オクターブ高い）。ない名前ならエラー'],
      ['Audio.PlayAt("coin", other.Transform.Position)', 'その場所で鳴らす。カメラから遠いほど小さく、右にあれば右から聞こえる'],
      ['Audio.PlayMusic("bgm", 0.6f) / Audio.StopMusic(1)', 'BGM をくり返し鳴らす（前の BGM は 0.5 秒で小さくして止める。同じ BGM なら音量だけ変える。シーンを切りかえても続く）/ 1 秒で小さくして止める'],
      ['Audio.Music / Audio.MusicVolume', 'いま鳴っている BGM の名前（なければ ""）/ BGM の音量（書きかえられる）'],
      ['Audio.Length("jump") / Audio.StopAll()', '音の長さ（秒）/ 鳴っている音を全部止める'],
      ['GetComponent<AudioSource>().Play() / Stop() / IsPlaying', 'オブジェクトに付けた音を鳴らす / 止める / 鳴っているか。オブジェクトが無効になる・Destroy されると止まる'],
      ['AudioSource.Clip / Volume / Pitch / Loop / PlayOnStart', '音の名前 / 音量 / ピッチ（鳴っている間も変えられる）/ くり返す / 出てきたときに鳴らす'],
      ['AudioSource.Spatial / MinDistance / MaxDistance', 'true ならカメラから遠いほど小さく、左右にも分かれる（MinDistance まではそのまま、MaxDistance で 0）'],
      ['AudioSource.PlayOneShot("hit", 0.5f)', 'このオブジェクトの場所で別の音を 1 回（Clip の音は止めない）'],
    ]],
    ['時間・音・乱数・そのほか', [
      ['Time.DeltaTime / Time.Elapsed / Time.FrameCount', '前のフレームからの秒数 / 始まってからの秒数 / フレーム数'],
      ['Audio.Play(Sound.Coin)', 'はじめから入っている効果音（Coin Jump Hit Explode Shoot Select）'],
      ['Audio.Beep(freq, seconds)', 'freq Hz の音'],
      ['Rand.Range(lo, hi) / Rand.Int(lo, hi) / Rand.Chance(p)', 'lo〜hi の小数 / lo 以上 hi 以下の整数 / 確率 p で true'],
      ['Rand.Seed(123)', '種を決める。このあとの Rand は毎回同じ並びになる（決めなければ再生するたびに変わる）'],
      ['var r = new RandomStream(123); r.Int(1, 6)', 'ほかの Rand に影響されない、自分だけの並び。Range / Int / Chance / Reset()（はじめから）。ステージを毎回同じ形に作るときなど'],
      ['Screen.Width / Screen.Height', 'ゲーム画面の大きさ（はじめは 480 / 360。プロジェクトの設定の「画面の大きさ」で変える）'],
      ['Debug.Log(x)', 'コンソールに出す'],
      ['Debug.DrawLine(a, b, Color.Red, 1)', '線をかく（ワールドの位置。1 秒残る。秒を省くとそのフレームだけ、色を省くと黄色）'],
      ['Debug.DrawBox(center, size) / DrawText(pos, "文字")', '箱の枠 / 文字をかく（いちばん手前。当たり判定や値の確かめに）'],
      ['Debug.ShowStats = true', 'ゲーム画面の右上に FPS・オブジェクトの数・スクリプトと物理と描画の時間を出す（ゲームタブの「Stat」ボタンと同じ）'],
    ]],
    ['Vector2 と Color', [
      ['new Vector2(x, y) / v.X / v.Y', '2 次元のベクトル。+ - * / が使える'],
      ['Vector2.Zero / One / Up / Down / Left / Right', 'Up は (0, -1)（画面の上）'],
      ['v.Length / v.Normalized', '長さ / 長さ 1 にしたもの'],
      ['Vector2.Distance / Dot / Lerp / MoveTowards / Reflect / FromAngle', '距離 / 内積 / 補間 / 近づける / 反射 / 角度（度）から向き'],
      ['Color.Red など / new Color(r, g, b)', 'Black White Gray DarkGray Red Orange Yellow Green SkyBlue Blue Purple Pink Brown Navy'],
    ]],
  ],
};

const CPP = {
  intro: 'スクリプトは Behaviour を継承したクラスです。ファイル名とクラス名をそろえ、最後に REGISTER_SCRIPT(クラス名, フィールド…) と書きます。そこに書いたフィールドはインスペクターで変えられます。',
  example: `#include "engine.h"

class Player : public Behaviour {
 public:
  float speed = 150;  // REGISTER_SCRIPT に書いたのでインスペクターで変えられる
  Rigidbody* rb = nullptr;

  void start() override { rb = get_component<Rigidbody>(); }

  void update() override {
    rb->velocity.x = Input::horizontal() * speed;
    if (Input::get_key_down(Key::Space) && rb->grounded()) rb->velocity.y = -400;
  }

  void on_trigger(GameObject* other) override {
    if (other->tag == "Coin") { destroy(other); Audio::play(Sound::Coin); }
  }
};
REGISTER_SCRIPT(Player, speed);`,
  groups: [
    ['Behaviour（スクリプト）で書く関数', [
      ['void start() override', '最初の update の前に 1 回'],
      ['void update() override', '毎フレーム（だいたい 1 秒に 60 回）'],
      ['void on_collision(const Collision& c) override', 'ぶつかった瞬間。c.other が相手、c.normal が相手から自分への向き'],
      ['void on_trigger(GameObject* other) override', 'is_trigger の Collider と重なった瞬間（どちらかが Trigger）'],
      ['void on_collision_exit(GameObject* other) override', 'ぶつかっていた相手と離れた瞬間（相手が destroy・無効になったときも）'],
      ['void on_trigger_exit(GameObject* other) override', 'Trigger で重なっていた相手と離れた瞬間（ゾーンから出たときなど）'],
      ['REGISTER_SCRIPT(Player, speed, jump)', 'スクリプトを登録する（必ず書く）。インスペクターに出すフィールドを並べる（float int bool std::string Color Vector2）'],
    ]],
    ['Behaviour の中で使えるもの', [
      ['game_object() / transform()', '自分のオブジェクト / 自分の Transform（どちらも参照）'],
      ['get_component<Rigidbody>()', '同じオブジェクトのコンポーネントのポインタ（なければ nullptr）'],
      ['instantiate("Bullet", pos)', 'プレハブから作る。作った GameObject* が返る'],
      ['destroy(obj)', 'オブジェクトを消す（そのフレームの終わりに）。自分なら destroy(&game_object())'],
      ['find("名前") / find_with_tag("Tag")', 'オブジェクトを探す（なければ nullptr）'],
      ['find_all_with_tag("Enemy")', 'その Tag のオブジェクト全部（std::vector<GameObject*>）。"Enemy.Flying" のような下の階層のタグも当たる'],
      ['obj->has_tag("Enemy") / add_tag / remove_tag / tags()', 'タグを持っているか（"Enemy.Flying" にも当たる）/ 足す / 外す / 一覧。tag は "Enemy,Boss" のように , でいくつも付けられる'],
      ['dont_destroy_on_load(&game_object())', 'シーンを切りかえても消さない（スコアやクリアの記録を持つオブジェクトに）。再生中はヒエラルキーの「DontDestroyOnLoad」に出る'],
    ]],
    ['イベントとインターフェース（UE のイベント ディスパッチャー / インターフェース）', [
      ['Event<int> damaged;', '知らせるイベント（Event<> は引数なし、Event<int, int> のようにいくつでも）。起きた側がメンバーにする'],
      ['player->damaged.add(this, &Hud::on_damaged)', '知りたい側が登録する（ラムダなら add(this, [this](int hp) { … })）。this のオブジェクトが destroy されたら自動で外れる。add(fn) だけだと外れない'],
      ['damaged.invoke(5)', '登録した全員を、登録した順に呼ぶ。途中で足したものは次から、外したものはもう呼ばない'],
      ['int id = add(…); remove(id) / remove_all(this) / clear() / count()', '外す / this の分を全部外す / 全部外す / いま呼ばれる数'],
      ['class IDamageable { public: virtual ~IDamageable() = default; virtual void take_damage(int n) = 0; };', 'インターフェース（純粋仮想関数だけのクラス）。class Enemy : public Behaviour, public IDamageable で実装する。ほかのファイルで使うクラスは #pragma once を書いて #include "IDamageable.cpp"'],
      ['if (auto* d = other->get_component<IDamageable>()) d->take_damage(1);', 'インターフェースでも探せる（dynamic_cast）。相手のクラスを知らなくてよい'],
      ['get_components<IDamageable>() / find_all_of_type<IDamageable>()', 'そのオブジェクトの全部 / シーンの全部（std::vector。destroy されたものは入らない、無効なものは入る）'],
    ]],
    ['タイマー（UE の Set Timer）', [
      ['int t = set_timer(2, [this] { fire(); })', '2 秒たったら fire() を呼ぶ。戻り値はタイマーの番号'],
      ['set_timer(0.5f, [this] { spawn(); }, true)', 'loop を true にすると 0.5 秒ごとに呼ぶ（1 フレームに 1 回まで）'],
      ['clear_timer(t) / is_timer_active(t) / get_timer_remaining(t)', '止める / 動いているか / 次に呼ぶまでの秒数（止まっていれば -1）'],
      ['（止まるとき）', 'タイマーを作ったオブジェクトが destroy されたとき・シーンを切りかえたとき（dont_destroy_on_load したものは続く）。active が false のあいだも時間は進む'],
    ]],
    ['Tween（値を秒数をかけてなめらかに変える）', [
      ['Tween::move(obj, {200, 100, 0}, 0.5f)', 'position（親がいれば親からの位置）を 0.5 秒で (200, 100) まで動かす。変わり方は Ease::OutQuad（終わりがゆっくり）'],
      ['Tween::rotate(obj, 90, 1) / Tween::scale(obj, {2, 2, 1}, 0.3f)', 'rotation（度）/ scale を変える'],
      ['Tween::color(obj, RED, 0.5f)', 'Shape・Sprite・Label の色を変える'],
      ['Tween::value(0, 100, 1, [this](float v) { hp->value = v / 100; })', '0 から 100 まで変わる数を毎フレーム渡す（数の表示やバーをなめらかに）'],
      ['Tween::move(obj, to, 1, Ease::OutBounce)', '変わり方: Linear・InQuad・OutQuad・InOutQuad・InCubic・OutCubic・InOutCubic・InBack・OutBack（行きすぎて戻る）・OutBounce（はねる）・OutElastic（ばね）'],
      ['.delay(0.5f) / .loop() / .loop(3, true) / .on_complete([this] { … })', '続けて書く: 0.5 秒待ってから / ずっとくり返す / 全部で 3 回、行って戻る（yoyo）/ 終わったら呼ぶ'],
      ['TweenHandle h = Tween::move(…); h.cancel(); h.is_active()', 'その Tween を止める（値はそのまま）/ まだ動いて（待って）いるか'],
      ['Tween::cancel(obj) / Tween::evaluate(Ease::OutBack, 0.3f)', 'obj の Tween を全部止める / 0〜1 の t を変わり方で変えた値'],
      ['（決まりごと）', '始まるのは次のフレームから（待ち時間のあとの値から動く）。同じオブジェクトの同じ種類（move どうしなど）を作りなおすと前のものは止まる。obj が destroy されたら止まる（value は呼んだスクリプトのオブジェクトが消えたら）'],
    ]],
    ['当たり判定を調べる（レイキャスト。UE の Line Trace）', [
      ['RaycastHit hit; Physics::raycast(origin, dir, 300, hit)', 'origin から dir の向きに 300 まで線を飛ばし、最初に当たった Collider があれば true'],
      ['hit.game_object / point / normal / distance', '当たったもの / 当たった点 / その面の向き（長さ 1）/ 始点からの距離'],
      ['Physics::raycast(..., hit, {"Ground", "Enemy"})', 'うしろにレイヤーの名前を書くと、そのレイヤーの Collider だけに当たる'],
      ['Physics::linecast(a, b, hit)', 'a から b までの線で調べる（あいだに壁があるか、など）'],
      ['（当たらないもの）', 'Trigger の Collider、無効なもの、始点を中に含む Collider（自分自身から飛ばしても自分には当たらない）'],
      ['（タイルマップ）', '当たり判定のある Tilemap のタイルにも当たる（hit の相手はタイルマップのオブジェクト）。始点が入っているマスには当たらない'],
    ]],
    ['コリジョンのレイヤー（UE の Object Channel / Collision Preset）', [
      ['プロジェクトの設定', '何も選ばないときのインスペクターで、レイヤーを作り、組ごとに ■ ぶつかる / ◩ 重なるだけ / · 無視 を決める'],
      ['collider->layer() / set_layer("Ghost")', 'レイヤーの名前（"Default" など）。インスペクターの Layer で選ぶ'],
      ['重なるだけ', 'Trigger と同じ（押し返さずに on_trigger）。無視なら on_collision も on_trigger も呼ばれない'],
    ]],
    ['カメラ（UE の Spring Arm / Set View Target with Blend）', [
      ['Camera の Follow / Offset / Lag', 'インスペクターで選んだ相手 + offset の位置へ、lag 秒くらいかけて追いかける（0 ならぴったり）。3D は「相手を向く」（look_at_target）も'],
      ['camera->set_target(obj) / target()', 'スクリプトで追いかける相手を変える（nullptr で止める）/ いまの相手'],
      ['Camera::current()', 'いまゲーム画面を映しているカメラ（ふつうはヒエラルキーでいちばん上の有効なカメラ）'],
      ['Camera::switch_to(cam, 1.5f)', 'cam に切りかえる。1.5 秒かけてなめらかに移る（0 ならすぐ）'],
      ['Camera::shake(10, 0.5f)', '画面を揺らす（強さ 10 ピクセルから 0.5 秒で止まる。3D は長さ）。画面に固定したものは揺れない'],
      ['2D のカメラ', 'カメラの位置が画面の真ん中になる（横スクロールなど）。limit_bounds・bounds_min・bounds_max で映す範囲をステージの中に限る。動かしたくない表示は Shape・Label の screen（画面に固定）を true に'],
    ]],
    ['Game Mode とプレイヤースタート', [
      ['設定', '何も選んでいないときのインスペクターで「プレイヤー」と「ルール」のプレハブを選ぶ（プロジェクト全体。シーンごとにも変えられる）。シーンが始まるとき、プレイヤーは PlayerStart の位置と回転で、ルールは 1 つ、自動で作られる（start より前）。PlayerStart のないシーンではプレイヤーは出ない'],
      ['GameMode::player()', 'いまのプレイヤー（いない・destroy されたなら nullptr）'],
      ['GameMode::current()', 'ルールのオブジェクト。スコアや勝ち負けを受け持つスクリプトを付けておいて、GameMode::current()->get_component<Rules>() のように使う'],
      ['GameMode::respawn()', 'プレイヤーを PlayerStart から出しなおす（いまのプレイヤーは消す）。("名前") でどの PlayerStart からかを書ける'],
      ['GameMode::set_start_name("Flag") / start_name()', '次の respawn で使う PlayerStart の名前（チェックポイント）。シーンを切りかえるともどる'],
      ['dont_destroy_on_load したとき', '次のシーンでは、残っているものをそのまま使う（2 つにはならない）。プレイヤーは PlayerStart に動かす'],
    ]],
    ['シーンとセーブ', [
      ['SceneManager::load_scene("Stage2")', 'シーン（コンテンツブラウザのシーン。フォルダに関係なく名前で探す）を切りかえる。そのフレームの終わりに、dont_destroy_on_load したもの以外を消して読み込む'],
      ['SceneManager::load_scene("Cave", "LeftDoor")', 'シーンを切りかえて、LeftDoor という名前の PlayerStart からプレイヤーを始める（扉で部屋を行き来する）'],
      ['SceneManager::load_scene(SceneManager::current_scene())', '同じシーンを読み直す（やりなおし）。current_scene() はいまのシーンの名前'],
      ['Save::set_int("cleared", 2) / Save::get_int("cleared")', '再生を止めても残る値を書く / 読む（なければ 0。get_int("キー", 1) なら 1）。下のパネルの「セーブ」タブで見たり変えたりできる'],
      ['Save::set_float / get_float / set_string / get_string', '小数・文字列で書く / 読む'],
      ['Save::has_key("k") / delete_key("k") / delete_all()', 'あるか / 消す / 全部消す（全部のスロット）'],
      ['Save::set_slot(2) / Save::slot()', 'セーブデータを切りかえる / いまのスロット（0〜99。はじめは 0、再生するたびに 0 にもどる）。そのあとの set_int・get_int などは、スロット 2 の値を使う'],
      ['Save::slots() / has_slot(2) / delete_slot(2)', '値の入っているスロットの番号（std::vector<int>、小さい順）/ 値が入っているか / そのスロットの値を全部消す'],
    ]],
    ['親子（UE の Attach）', [
      ['子と親', 'ヒエラルキーで行の真ん中にドラッグすると、その子になる。子は親といっしょに動く・回る・伸び縮みする。親を destroy すると子も消え、親の active を false にすると子も止まる'],
      ['transform().position / rotation / scale', '親がいれば親から見た値（親の中心が (0, 0)、親が回れば軸もいっしょに回る）。親がいなければワールドの値'],
      ['world_position() / world_rotation() / world_scale()', '見た目（ワールド）の位置 / 回転 / 大きさ。set_world_position(p) / set_world_rotation(r) で書きかえ。3D の回転は world_euler_angles()'],
      ['transform().parent() / root()', '親の Transform*（なければ nullptr）/ いちばん上の先祖（親がなければ自分）'],
      ['transform().set_parent(parent)', 'parent（Transform*。nullptr で親なし）の子にする。見た目の位置・回転・大きさはそのまま'],
      ['transform().set_parent(parent, false)', '親から見た値（position など）をそのまま使う。持ち上げて頭の上に乗せる: set_parent(&transform(), false) してから position = Vector2{0, -30}'],
      ['child_count() / get_child(i) / children()', '子の数 / i 番目（0 から）の子 / 子の一覧（std::vector<Transform*>）'],
      ['transform().find("Turret/Barrel")', '名前で子を探す（孫は「/」でつなぐ。なければ nullptr）'],
      ['transform_point(p) / inverse_transform_point(p)', '自分から見た位置 → ワールドの位置 / その逆。砲口の位置: transform_point(Vector2{0, -12})'],
      ['obj->active_in_hierarchy()', '自分と先祖が全部 active か（active は自分だけ）'],
      ['プレハブの子', '子のあるオブジェクトをプレハブにすると子も入る。instantiate で子もいっしょに作られる'],
      ['dont_destroy_on_load(子)', 'いちばん上の先祖ごと残る'],
    ]],
    ['GameObject とコンポーネント', [
      ['obj->name / obj->tag / obj->active', '名前 / タグ / 有効か（false で止めて隠す）'],
      ['obj->transform() / obj->get_component<T>()', 'Transform / コンポーネント'],
      ['transform().position / rotation / scale', '位置（Vector2）/ 回転（度、時計回り）/ 大きさの倍率'],
      ['shape->kind / size / color / order / screen', '形（ShapeKind::Rect・Circle）/ 大きさ / 色 / かく順（大きいほど手前）/ 画面に固定（2D のカメラが動いても動かない）'],
      ['label->text / size / color / align / screen', '文字 / 文字の大きさ / 色 / そろえ（TextAlign::Left・Center）/ 画面に固定'],
      ['sprite->image() / set_image(name)', '画像の名前（コンテンツブラウザにある名前。ない名前を渡すとエラー。"" なら何もかかない）。set_image("hero2") で絵を取りかえる'],
      ['sprite->size / order / screen', 'かく大きさ（ピクセル。画像の大きさと違えば伸び縮みする）/ かく順 / 画面に固定'],
      ['sprite->color', '絵にかける色（WHITE ならそのまま。RED にすると赤っぽくなる。点滅などに）'],
      ['sprite->flip_x / flip_y', '左右 / 上下を反転してかく。右向きの絵を左に進むときだけ反転: sprite->flip_x = vx < 0'],
      ['sprite->region = Rect{x, y, w, h}', '画像の中の使う範囲（ピクセル）。1 枚に絵を並べたシートから 1 つを切り出す。Rect{} なら全部'],
      ['void on_click() override', 'このオブジェクトの Button が押されたとき（押して、ボタンの上で離したとき）'],
      ['button->interactable', 'false なら押せない（disabled_color になる）'],
      ['button->normal_color / hover_color / pressed_color / disabled_color', 'ふつう / マウスが乗った / 押している / 押せないときの色。同じオブジェクトの Shape（なければ Sprite）の color をこの色にする'],
      ['button->is_hovered() / is_pressed() / was_clicked()', 'マウスが乗っているか / 押しているか / このフレームで押されたか'],
      ['bar->value', '0〜1（HP なら float(hp) / max_hp）'],
      ['bar->size / fill_color / back_color / direction / order / screen', '大きさ / 中の色 / 後ろの色 / 伸びる向き（BarDirection::LeftToRight・RightToLeft・BottomToTop・TopToBottom）/ かく順 / 画面に固定'],
      ['transform().anchor = Anchor::TopRight', 'アンカー（親がないときだけ）。position を画面の右上から測る（{-30, 20} なら右上から左に 30・下に 20）。画面の大きさを変えてもついて動く。TopLeft・Top・TopRight・Left・Center・Right・BottomLeft・Bottom・BottomRight。変えても position はそのまま（インスペクターで変えると見た目の位置を保つ）'],
      ['transform().stretch = Stretch::Horizontal', '画面に合わせて横に伸ばす（Vertical・Both も）。Shape・Sprite・Bar の幅は「画面の幅 + size.x」（-20 なら左右に 10 ずつあける）。伸ばす向きの位置は画面の真ん中から測る'],
      ['Input::mouse_over_ui()', 'マウスが Button の上にあるか。ボタンで押し始めたあいだは、get_mouse_button などは false になる（ゲームにクリックが抜けない）'],
      ['sprite->image_size()', 'いまの画像の大きさ（Vector2。ピクセル）'],
      ['flipbook->play("walk")', 'アニメ（コンテンツブラウザにある名前）を最初から流す。いま流しているのと同じ名前なら何もしない（毎フレーム呼んでよい）。ない名前ならエラー'],
      ['flipbook->play() / pause() / stop()', 'つづきから流す（くり返さないアニメが終わっていたら最初から）/ いまのコマで止める / 止めて最初のコマに戻す'],
      ['flipbook->speed / current() / is_playing()', '速さの倍率（2 で 2 倍、マイナスで逆再生）/ いまのアニメの名前 / 流れているか（くり返さないアニメは最後のコマで false になる）'],
      ['flipbook->frame() / set_frame(i) / frame_count()', 'いまのコマ（0 から）/ そのコマに飛ぶ / コマの数'],
      ['tilemap->get_tile(x, y) / set_tile(x, y, i)', 'マス（x 列目・y 行目。左上が 0, 0）のタイルの番号（-1 は空）/ 番号を入れる（-1 で消す）。マップの外は -1 / 何もしない'],
      ['tilemap->world_to_cell(pos) / cell_to_world(x, y)', 'ワールドの位置が入っているマス（Vector2。x が列、y が行）/ マスの中心のワールド位置'],
      ['tilemap->get_tile_at(pos) / set_tile_at(pos, i)', 'ワールドの位置にあるタイルの番号 / そこに番号を入れる（足もとのアイテムを拾う、下から叩いたブロックを壊す、など）'],
      ['tilemap->columns() / rows() / tile_size', '列の数 / 行の数 / 1 マスの大きさ（ピクセル）'],
      ['tilemap->image() / set_image(name) / order / solid / layer()', 'タイルセットの画像の名前 / 取りかえる / かく順 / タイルに当たり判定があるか / レイヤーの名前'],
      ['collider->kind / size / is_trigger / layer()', '当たり判定（ColliderKind::Box・Circle）/ レイヤーの名前。回転は効きません'],
      ['collider->friction', '摩擦（0: 氷のようにすべる 〜 1: よく止まる）。2 つのうち大きい方が効く'],
      ['rigidbody->velocity / gravity / bounciness', '速さ（ピクセル/秒）/ 下向きの加速度 / 跳ね返り（0〜1）'],
      ['rigidbody->drag', '空気の抵抗（0 で減らない。2 なら 1 秒でだいぶゆっくりに。落ちる速さにも効く）'],
      ['Physics::gravity_scale() / set_gravity_scale(0.3f)', '重力の倍率（シーンの設定。全部の Rigidbody にかかる）'],
      ['Physics::set_kill_z_enabled(true) / set_kill_z(600)', 'Kill Z（シーンの設定）。Rigidbody のあるものが下に落ちすぎたら destroy（2D は y が kill_z より大きい、3D は小さい）'],
      ['rigidbody->grounded()', '下にあるものに乗っているか（ジャンプの判定に）'],
    ]],
    ['3D（新しいプロジェクトで 3D を選んだとき）', [
      ['座標', '右が +x、上が +y、奥が +z（2D と上下が反対）。大きさは 1 = 1 メートルくらい'],
      ['transform().position / scale', 'Vector3。2D のスクリプトの Vector2 とも足し引きできる'],
      ['transform().euler_angles() / set_euler_angles(v)', '回転（度）。x: 上下を向く / y: 左右を向く / z: かたむける（= rotation）'],
      ['transform().rotate(x, y, z) / translate(v)', '回す / v だけ動かす'],
      ['transform().forward() / right() / up()', 'いま向いている前 / 右 / 上（長さ 1）。前に進む: position += transform().forward() * speed * Time::delta_time()'],
      ['transform().look_at(target)', 'target（Vector3）のほうを向く。追いかけるカメラに'],
      ['mesh->kind / color', '形（MeshKind::Box・Sphere・Plane・Cylinder）/ 色。大きさは transform().scale'],
      ['light->color / intensity', '光の色 / 明るさ。向きは transform()（太陽のように、どこでも同じ向き）'],
      ['camera->fov / near / far', '縦の見える角度（度）/ これより近い・遠いものはかかない。いちばん上の有効なカメラから見る'],
      ['camera->orthographic / ortho_width', 'true で正投影（遠近なし。遠くても同じ大きさ）/ そのとき画面の横幅に入る長さ。見下ろしや横スクロールの 3D に'],
      ['Vector3{x, y, z} / Vector3::up() / forward() …', 'zero one up down left right forward back。distance dot cross lerp move_towards'],
      ['Shape・Label・Sprite のオブジェクト', '3D でも画面に重ねてかく（スコアなど。座標は 2D と同じ左上 (0, 0)）'],
      ['collider（3D）', 'kind は ColliderKind::Box（箱）か Sphere（球）。size（Vector3）× scale の大きさ。回転は効かない（いつも軸にそろった箱）。箱・球などを置くと自動で付く'],
      ['rigidbody（3D）', 'velocity は Vector3（メートル/秒）。gravity は下（-y）向き（20 くらいがきびきび）。grounded() は下から押し返されたとき'],
      ['collision.normal', 'Vector3。相手から自分へ向かう向き（上に乗ったら (0, 1, 0)）'],
    ]],
    ['入力アクション（UE の Enhanced Input）', [
      ['しくみ', '「Jump」のような名前（アクション）にキーやゲームパッドのボタンを割り当てて、スクリプトは名前だけを見る。割り当ては何も選んでいないときのインスペクターの「入力」で変える（スクリプトは書きかえなくてよい）'],
      ['Input::get_action("Jump")', '割り当てたキーのどれかを押している間 true'],
      ['Input::get_action_down("Jump") / get_action_up("Jump")', '押した瞬間 / 離した瞬間のフレームだけ true（ジャンプは down で）'],
      ['Input::get_axis("Horizontal")', '軸のアクションの値（-1〜1）。＋1 のキーで 1、－1 のキーで -1。キーを押していなければスティックの値（倒した分だけ）'],
      ['いつものアクション', '新しいプロジェクトには Horizontal・Vertical（矢印・WASD・十字キー・左スティック）・Jump（Space・Z・パッド A）・Fire（X・Enter・パッド B）'],
      ['ない名前', 'エラーになる（いまあるアクションの名前を教えてくれる）'],
    ]],
    ['入力', [
      ['Input::get_key(Key::Left)', '押している間 true（Key: Left Right Up Down Space Enter Z X C A S D W Shift Escape、ゲームパッドは PadA PadB PadX PadY PadL PadR PadStart PadSelect PadUp PadDown PadLeft PadRight）'],
      ['Input::get_key_down(Key::Space)', '押した瞬間のフレームだけ true'],
      ['Input::horizontal() / Input::vertical()', '←→（A D・十字キー・左スティック）で -1〜1 / ↑↓（W S）で -1〜1（下がプラス）'],
      ['Input::left_stick()', 'ゲームパッドの左スティック（Vector2。-1〜1、上がマイナス。少しだけ倒したときは 0）'],
      ['Input::mouse_position()', 'マウス・タッチの位置'],
      ['Input::get_mouse_button() / get_mouse_button_down()', '押している間 / 押した瞬間'],
    ]],
    ['音（インポートした音・BGM・AudioSource）', [
      ['Audio::play("jump", 0.8f, 1.2f)', 'インポートした音（コンテンツブラウザの名前）を 1 回鳴らす。音量 0〜1、ピッチは速さ（2 で 1 オクターブ高い）。ない名前ならエラー'],
      ['Audio::play_at("coin", other->transform().position)', 'その場所で鳴らす。カメラから遠いほど小さく、右にあれば右から聞こえる'],
      ['Audio::play_music("bgm", 0.6f) / Audio::stop_music(1)', 'BGM をくり返し鳴らす（前の BGM は 0.5 秒で小さくして止める。同じ BGM なら音量だけ変える。シーンを切りかえても続く）/ 1 秒で小さくして止める'],
      ['Audio::music() / music_volume() / set_music_volume(v)', 'いま鳴っている BGM の名前（なければ ""）/ BGM の音量 / 変える'],
      ['Audio::length("jump") / Audio::stop_all()', '音の長さ（秒）/ 鳴っている音を全部止める'],
      ['get_component<AudioSource>()->play() / stop() / is_playing()', 'オブジェクトに付けた音を鳴らす / 止める / 鳴っているか。オブジェクトが無効になる・destroy されると止まる'],
      ['AudioSource: clip() / set_clip(n) / volume / pitch / loop / play_on_start', '音の名前 / 変える / 音量 / ピッチ（鳴っている間も変えられる）/ くり返す / 出てきたときに鳴らす'],
      ['AudioSource: spatial / min_distance / max_distance', 'true ならカメラから遠いほど小さく、左右にも分かれる（min_distance まではそのまま、max_distance で 0）'],
      ['AudioSource::play_one_shot("hit", 0.5f)', 'このオブジェクトの場所で別の音を 1 回（clip の音は止めない）'],
    ]],
    ['時間・音・乱数・そのほか', [
      ['Time::delta_time() / elapsed() / frame_count()', '前のフレームからの秒数 / 始まってからの秒数 / フレーム数'],
      ['Audio::play(Sound::Coin)', 'はじめから入っている効果音（Coin Jump Hit Explode Shoot Select）'],
      ['Audio::beep(freq, seconds)', 'freq Hz の音'],
      ['Rand::range(lo, hi) / Rand::integer(lo, hi) / Rand::chance(p)', 'lo〜hi の小数 / lo 以上 hi 以下の整数 / 確率 p で true'],
      ['Rand::seed(123)', '種を決める。このあとの Rand は毎回同じ並びになる（決めなければ再生するたびに変わる）'],
      ['RandomStream r(123); r.integer(1, 6)', 'ほかの Rand に影響されない、自分だけの並び。range / integer / chance / reset()（はじめから）。ステージを毎回同じ形に作るときなど'],
      ['Screen::WIDTH / Screen::HEIGHT', 'ゲーム画面の大きさ（はじめは 480 / 360。プロジェクトの設定の「画面の大きさ」で変える）'],
      ['Debug::log(x)', 'コンソールに出す（文字・数・Vector2）。std::to_string(n) で数を文字に'],
      ['Debug::draw_line(a, b, RED, 1)', '線をかく（ワールドの位置。1 秒残る。秒を省くとそのフレームだけ、色を省くと黄色）'],
      ['Debug::draw_box(center, size) / draw_text(pos, "文字")', '箱の枠 / 文字をかく（いちばん手前。当たり判定や値の確かめに）'],
      ['Debug::set_show_stats(true) / Debug::show_stats()', 'ゲーム画面の右上に FPS・オブジェクトの数・スクリプトと物理と描画の時間を出す（ゲームタブの「Stat」ボタンと同じ）'],
    ]],
    ['Vector2 と Color', [
      ['Vector2{x, y} / v.x / v.y', '2 次元のベクトル。+ - * / が使える'],
      ['Vector2::zero() / one() / up() / down() / left() / right()', 'up() は (0, -1)（画面の上）'],
      ['v.length() / v.normalized()', '長さ / 長さ 1 にしたもの'],
      ['Vector2::distance / dot / lerp / move_towards / reflect / from_angle', '距離 / 内積 / 補間 / 近づける / 反射 / 角度（度）から向き'],
      ['RED など / Color(r, g, b)', 'BLACK WHITE GRAY DARKGRAY RED ORANGE YELLOW GREEN SKYBLUE BLUE PURPLE PINK BROWN NAVY'],
    ]],
  ],
};

export const API = { cpp: CPP, csharp: CS };

const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

export function renderApi(root, lang) {
  if (root.dataset.lang === lang) return;
  root.dataset.lang = lang;
  const a = API[lang];
  root.innerHTML = `
    <p>${esc(a.intro)}</p>
    <h3>しくみ</h3>
    <p>シーンは <b>GameObject</b>（オブジェクト）の集まりです。GameObject に <b>コンポーネント</b>（Shape・Sprite・Flipbook・Tilemap・Label・Button・Bar・AudioSource・Collider・Rigidbody とスクリプト）を付けて、ふるまいを決めます。
    1 フレームの順番は「入力 → Start（初めてのもの）→ Update → タイマー → 物理（Rigidbody が動いて、ほかの Collider やタイルマップのタイルにぶつかったら OnCollision / OnTrigger、離れたら OnCollisionExit / OnTriggerExit）→ カメラが追いかける → アニメのコマを進める → Destroy したものを消す → 音（AudioSource の音量・左右）→ かく」。
    座標は左上が (0, 0)、右が +X、<b>下が +Y</b>、画面は 480 × 360 です（3D のプロジェクトは下の「3D」）。</p>
    <h3>例</h3>
    <pre><code>${esc(a.example)}</code></pre>
    ${a.groups.map(([title, rows]) => `<h3>${esc(title)}</h3><table>${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>`).join('')}
    <h3>エディタの使い方</h3>
    <table>
      <tr><td>▶ / ■（Ctrl + P）</td><td>再生 / 停止。再生中にインスペクターで変えた値は、停止すると元に戻ります（残したいときは下の「変更をシーンに残す」）</td></tr>
      <tr><td>シミュレート（Alt + S）</td><td>ゲームタブに切りかえず、シーンビューのまま動かす。キー・マウス・ゲームパッドはゲームに届かず、物理とスクリプトだけが動く。動いている物をヒエラルキーで選んで、シーンビューのドラッグやインスペクターで動かせる。もう一度押すか ■ で止める</td></tr>
      <tr><td>変更をシーンに残す（K）</td><td>再生中・シミュレート中に選んでいるオブジェクトの、いまの値（Transform・コンポーネント・スクリプトのフィールド・名前）をシーンに書き戻す。停止しても元に戻らない。停止したあと Ctrl + Z で取り消せる。Instantiate で作ったものと、再生中に親が変わったものは残せない。Rigidbody の速さは、インスペクターで変えたときだけ残す</td></tr>
      <tr><td>⏸ / ⏭</td><td>一時停止 / 一時停止中に 1 フレームだけ進める</td></tr>
      <tr><td>Ctrl + S</td><td>スクリプトをコンパイルして、インスペクターのフィールドを更新する</td></tr>
      <tr><td>Ctrl + Z / Ctrl + Y</td><td>シーンの変更を元に戻す / やり直す（コードはエディタの中で）</td></tr>
      <tr><td>Ctrl + D / Delete</td><td>選んでいるオブジェクトを複製 / 削除（子もいっしょ）</td></tr>
      <tr><td>入力（アクション）</td><td>何も選んでいないときのインスペクターの「入力」。＋ アクションで足して、名前・ボタン / 軸を決める。キーの ＋ を押してから、キーボードのキーかゲームパッドのボタンを押すと登録（右クリックで一覧から）。× で外す。軸は ＋1 と －1 のキーと、スティック。Ctrl + Z で戻せる。ゲームパッドは標準の並び（Xbox 型）で、再生中にボタンを押すとつながる</td></tr>
      <tr><td>親子（ヒエラルキー）</td><td>行をドラッグして、別の行の真ん中に落とすとその子に・行の上下のふちに落とすと並べかえ・何もない所に落とすと親から外す（見た目の位置はそのまま）。▸ / ▾ で子を畳む・開く。右クリック →「子オブジェクトを作る」「親から外す」。インスペクターの Transform は親から見た値、シーンビューでは見た目の位置で動かせる</td></tr>
      <tr><td>F</td><td>シーンビューで、選んでいるオブジェクトに寄る</td></tr>
      <tr><td>3D のシーンビュー</td><td>右ドラッグ: 視点を回す / 右ボタン + W A S D（前後左右）・Q E（下・上）: 飛ぶ（Shift で 3 倍、右ボタン + ホイールで速さ） / 中ドラッグ（Shift + 右）: 平行移動 / ホイール: 近づく / 赤緑青の矢印: その向きに動かす / 矢印のあいだのアーチ: 回す / Shift + 矢印: その向きの大きさ / Shift + 中心の四角: 形を保って大きさ / 本体のドラッグ: 床と平行に動かす。画面に重ねる文字などは「# 2D（画面）」タブで編集</td></tr>
      <tr><td>コンテンツブラウザの検索</td><td>type:prefab（種類）/ tag:Enemy（タグ）/ has:Rigidbody（コンポーネント・スクリプト）/ code:LoadScene（コードの中）/ in:Prefabs（フォルダ）/ is:unused（使われていない）。空白: 両方、OR か |: どちらか、頭に -: それ以外。欄の横の ? に例</td></tr>
      <tr><td>インスペクターの項目名</td><td>左右にドラッグすると数が変わる（Shift で 10 倍）</td></tr>
      <tr><td>アニメ（パラパラ）</td><td>コンテンツブラウザの「＋追加 → 新しいアニメ」か、画像を右クリック →「この画像でアニメを作る」。ダブルクリックするとインスペクターで編集できる（画像・fps・くり返すか・マス目で切る・シートのマスをクリックしてコマを足す・コマの並べかえ）。シーンビューへドラッグすると Sprite + Flipbook のオブジェクトができる</td></tr>
      <tr><td>タイルマップ</td><td>コンテンツブラウザでタイルセットの画像を選んでから、ヒエラルキーの「＋ → タイルマップ」。インスペクターのパレットでタイルをクリックして、シーンビューでクリック・ドラッグして塗る（1 回のドラッグが Ctrl + Z 1 回分）。B: ペン / E: 消しゴム / G: 塗りつぶし / I: スポイト / Alt + クリック: そのマスのタイルを拾う / Esc: 塗るのをやめてふつうに選ぶ・動かす。列・行を変えても左上はそのまま。当たる地面と飾りはタイルマップを分けて、飾りの「当たり判定」を外す</td></tr>
      <tr><td>画像（PNG・JPEG など）</td><td>コンテンツブラウザの「＋追加 → 画像をインポート…」か、パソコンのファイルをコンテンツブラウザへドロップ。シーンビューへドラッグすると Sprite のオブジェクトができる。長い辺が 1024 ピクセルより大きい画像は縮めて取りこむ。プロジェクトといっしょにブラウザーに保存されるので、大きな画像をたくさん入れると保存できなくなることがある</td></tr>
    </table>`;
}
