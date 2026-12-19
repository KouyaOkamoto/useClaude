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
    ]],
    ['Behaviour の中で使えるもの', [
      ['GameObject / Transform', '自分のオブジェクト / 自分の Transform'],
      ['GetComponent<Rigidbody>()', '同じオブジェクトのコンポーネント（なければ null）。Shape・Label・Collider・ほかのスクリプトも'],
      ['Instantiate("Bullet", pos)', 'プレハブから作る。作った GameObject が返る'],
      ['Destroy(obj)', 'オブジェクトを消す（そのフレームの終わりに）。自分なら Destroy(GameObject)'],
      ['Find("名前") / FindWithTag("Tag")', 'オブジェクトを探す（なければ null）'],
      ['FindAllWithTag("Enemy")', 'その Tag のオブジェクト全部（List）'],
      ['DontDestroyOnLoad(GameObject)', 'シーンを切りかえても消さない（スコアやクリアの記録を持つオブジェクトに）。再生中はヒエラルキーの「DontDestroyOnLoad」に出る'],
    ]],
    ['シーンとセーブ', [
      ['SceneManager.LoadScene("Stage2")', 'シーン（コンテンツブラウザのシーン。フォルダに関係なく名前で探す）を切りかえる。そのフレームの終わりに、DontDestroyOnLoad したもの以外を消して読み込む'],
      ['SceneManager.LoadScene(SceneManager.CurrentScene)', '同じシーンを読み直す（やりなおし）。CurrentScene はいまのシーンの名前'],
      ['Save.SetInt("cleared", 2) / Save.GetInt("cleared")', '再生を止めても残る値を書く / 読む（なければ 0。GetInt("キー", 1) なら 1）。下のパネルの「セーブ」タブで見たり変えたりできる'],
      ['Save.SetFloat / GetFloat / SetString / GetString', '小数・文字列で書く / 読む'],
      ['Save.HasKey("k") / DeleteKey("k") / DeleteAll()', 'あるか / 消す / 全部消す'],
    ]],
    ['GameObject とコンポーネント', [
      ['obj.Name / obj.Tag / obj.Active', '名前 / タグ / 有効か（SetActive(false) で止めて隠す）'],
      ['obj.Transform / obj.GetComponent<T>()', 'Transform / コンポーネント'],
      ['Transform.Position / Rotation / Scale', '位置（Vector2）/ 回転（度、時計回り）/ 大きさの倍率'],
      ['Transform.Translate(v)', 'v だけ動かす'],
      ['Shape.Kind / Size / Color / Order', '形（ShapeKind.Rect・Circle）/ 大きさ / 色 / かく順（大きいほど手前）'],
      ['Label.Text / Size / Color / Align', '文字 / 文字の大きさ / 色 / そろえ（TextAlign.Left・Center）'],
      ['Collider.Kind / Size / IsTrigger', '当たり判定（ColliderKind.Box・Circle）。回転は効きません'],
      ['Rigidbody.Velocity / Gravity / Bounciness', '速さ（ピクセル/秒）/ 下向きの加速度 / 跳ね返り（0〜1）'],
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
      ['new Vector3(x, y, z) / Vector3.Up / Forward …', 'Zero One Up Down Left Right Forward Back。Distance Dot Cross Lerp MoveTowards'],
      ['Shape・Label のオブジェクト', '3D でも画面に重ねてかく（スコアなど。座標は 2D と同じ左上 (0, 0)）'],
      ['Collider（3D）', 'Kind は ColliderKind.Box（箱）か Sphere（球）。Size（Vector3）× Scale の大きさ。回転は効かない（いつも軸にそろった箱）。箱・球などを置くと自動で付く'],
      ['Rigidbody（3D）', 'Velocity は Vector3（メートル/秒）。Gravity は下（-Y）向き（20 くらいがきびきび）。Grounded は下から押し返されたとき'],
      ['Collision.Normal', 'Vector3。相手から自分へ向かう向き（上に乗ったら (0, 1, 0)）'],
    ]],
    ['入力', [
      ['Input.GetKey(Key.Left)', '押している間 true（Key: Left Right Up Down Space Enter Z X C A S D W Shift Escape）'],
      ['Input.GetKeyDown(Key.Space)', '押した瞬間のフレームだけ true'],
      ['Input.Horizontal / Input.Vertical', '←→（A D）で -1〜1 / ↑↓（W S）で -1〜1（下がプラス）'],
      ['Input.MousePosition', 'マウス・タッチの位置'],
      ['Input.GetMouseButton() / GetMouseButtonDown()', '押している間 / 押した瞬間'],
    ]],
    ['時間・音・乱数・そのほか', [
      ['Time.DeltaTime / Time.Elapsed / Time.FrameCount', '前のフレームからの秒数 / 始まってからの秒数 / フレーム数'],
      ['Audio.Play(Sound.Coin)', '効果音（Coin Jump Hit Explode Shoot Select）'],
      ['Audio.Beep(freq, seconds)', 'freq Hz の音'],
      ['Rand.Range(lo, hi) / Rand.Int(lo, hi) / Rand.Chance(p)', 'lo〜hi の小数 / lo 以上 hi 以下の整数 / 確率 p で true'],
      ['Screen.Width / Screen.Height', '480 / 360'],
      ['Debug.Log(x)', 'コンソールに出す'],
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
      ['REGISTER_SCRIPT(Player, speed, jump)', 'スクリプトを登録する（必ず書く）。インスペクターに出すフィールドを並べる（float int bool std::string Color Vector2）'],
    ]],
    ['Behaviour の中で使えるもの', [
      ['game_object() / transform()', '自分のオブジェクト / 自分の Transform（どちらも参照）'],
      ['get_component<Rigidbody>()', '同じオブジェクトのコンポーネントのポインタ（なければ nullptr）'],
      ['instantiate("Bullet", pos)', 'プレハブから作る。作った GameObject* が返る'],
      ['destroy(obj)', 'オブジェクトを消す（そのフレームの終わりに）。自分なら destroy(&game_object())'],
      ['find("名前") / find_with_tag("Tag")', 'オブジェクトを探す（なければ nullptr）'],
      ['find_all_with_tag("Enemy")', 'その Tag のオブジェクト全部（std::vector<GameObject*>）'],
      ['dont_destroy_on_load(&game_object())', 'シーンを切りかえても消さない（スコアやクリアの記録を持つオブジェクトに）。再生中はヒエラルキーの「DontDestroyOnLoad」に出る'],
    ]],
    ['シーンとセーブ', [
      ['SceneManager::load_scene("Stage2")', 'シーン（コンテンツブラウザのシーン。フォルダに関係なく名前で探す）を切りかえる。そのフレームの終わりに、dont_destroy_on_load したもの以外を消して読み込む'],
      ['SceneManager::load_scene(SceneManager::current_scene())', '同じシーンを読み直す（やりなおし）。current_scene() はいまのシーンの名前'],
      ['Save::set_int("cleared", 2) / Save::get_int("cleared")', '再生を止めても残る値を書く / 読む（なければ 0。get_int("キー", 1) なら 1）。下のパネルの「セーブ」タブで見たり変えたりできる'],
      ['Save::set_float / get_float / set_string / get_string', '小数・文字列で書く / 読む'],
      ['Save::has_key("k") / delete_key("k") / delete_all()', 'あるか / 消す / 全部消す'],
    ]],
    ['GameObject とコンポーネント', [
      ['obj->name / obj->tag / obj->active', '名前 / タグ / 有効か（false で止めて隠す）'],
      ['obj->transform() / obj->get_component<T>()', 'Transform / コンポーネント'],
      ['transform().position / rotation / scale', '位置（Vector2）/ 回転（度、時計回り）/ 大きさの倍率'],
      ['shape->kind / size / color / order', '形（ShapeKind::Rect・Circle）/ 大きさ / 色 / かく順（大きいほど手前）'],
      ['label->text / size / color / align', '文字 / 文字の大きさ / 色 / そろえ（TextAlign::Left・Center）'],
      ['collider->kind / size / is_trigger', '当たり判定（ColliderKind::Box・Circle）。回転は効きません'],
      ['rigidbody->velocity / gravity / bounciness', '速さ（ピクセル/秒）/ 下向きの加速度 / 跳ね返り（0〜1）'],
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
      ['Vector3{x, y, z} / Vector3::up() / forward() …', 'zero one up down left right forward back。distance dot cross lerp move_towards'],
      ['Shape・Label のオブジェクト', '3D でも画面に重ねてかく（スコアなど。座標は 2D と同じ左上 (0, 0)）'],
      ['collider（3D）', 'kind は ColliderKind::Box（箱）か Sphere（球）。size（Vector3）× scale の大きさ。回転は効かない（いつも軸にそろった箱）。箱・球などを置くと自動で付く'],
      ['rigidbody（3D）', 'velocity は Vector3（メートル/秒）。gravity は下（-y）向き（20 くらいがきびきび）。grounded() は下から押し返されたとき'],
      ['collision.normal', 'Vector3。相手から自分へ向かう向き（上に乗ったら (0, 1, 0)）'],
    ]],
    ['入力', [
      ['Input::get_key(Key::Left)', '押している間 true（Key: Left Right Up Down Space Enter Z X C A S D W Shift Escape）'],
      ['Input::get_key_down(Key::Space)', '押した瞬間のフレームだけ true'],
      ['Input::horizontal() / Input::vertical()', '←→（A D）で -1〜1 / ↑↓（W S）で -1〜1（下がプラス）'],
      ['Input::mouse_position()', 'マウス・タッチの位置'],
      ['Input::get_mouse_button() / get_mouse_button_down()', '押している間 / 押した瞬間'],
    ]],
    ['時間・音・乱数・そのほか', [
      ['Time::delta_time() / elapsed() / frame_count()', '前のフレームからの秒数 / 始まってからの秒数 / フレーム数'],
      ['Audio::play(Sound::Coin)', '効果音（Coin Jump Hit Explode Shoot Select）'],
      ['Audio::beep(freq, seconds)', 'freq Hz の音'],
      ['Rand::range(lo, hi) / Rand::integer(lo, hi) / Rand::chance(p)', 'lo〜hi の小数 / lo 以上 hi 以下の整数 / 確率 p で true'],
      ['Screen::WIDTH / Screen::HEIGHT', '480 / 360'],
      ['Debug::log(x)', 'コンソールに出す（文字・数・Vector2）。std::to_string(n) で数を文字に'],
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
    <p>シーンは <b>GameObject</b>（オブジェクト）の集まりです。GameObject に <b>コンポーネント</b>（Shape・Label・Collider・Rigidbody とスクリプト）を付けて、ふるまいを決めます。
    1 フレームの順番は「入力 → Start（初めてのもの）→ Update → 物理（Rigidbody が動いて、ぶつかったら OnCollision / OnTrigger）→ Destroy したものを消す → かく」。
    座標は左上が (0, 0)、右が +X、<b>下が +Y</b>、画面は 480 × 360 です（3D のプロジェクトは下の「3D」）。</p>
    <h3>例</h3>
    <pre><code>${esc(a.example)}</code></pre>
    ${a.groups.map(([title, rows]) => `<h3>${esc(title)}</h3><table>${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>`).join('')}
    <h3>エディタの使い方</h3>
    <table>
      <tr><td>▶ / ■（Ctrl + P）</td><td>再生 / 停止。再生中にインスペクターで変えた値は、停止すると元に戻ります</td></tr>
      <tr><td>⏸ / ⏭</td><td>一時停止 / 一時停止中に 1 フレームだけ進める</td></tr>
      <tr><td>Ctrl + S</td><td>スクリプトをコンパイルして、インスペクターのフィールドを更新する</td></tr>
      <tr><td>Ctrl + Z / Ctrl + Y</td><td>シーンの変更を元に戻す / やり直す（コードはエディタの中で）</td></tr>
      <tr><td>Ctrl + D / Delete</td><td>選んでいるオブジェクトを複製 / 削除</td></tr>
      <tr><td>F</td><td>シーンビューで、選んでいるオブジェクトに寄る</td></tr>
      <tr><td>3D のシーンビュー</td><td>右ドラッグ: 視点を回す / 中ドラッグ（Shift + 右）: 平行移動 / ホイール: 近づく / 赤緑青の矢印: その向きに動かす / 矢印のあいだのアーチ: 回す / Shift + 矢印: その向きの大きさ / Shift + 中心の四角: 形を保って大きさ / 本体のドラッグ: 床と平行に動かす。画面に重ねる文字などは「# 2D（画面）」タブで編集</td></tr>
      <tr><td>インスペクターの項目名</td><td>左右にドラッグすると数が変わる（Shift で 10 倍）</td></tr>
    </table>`;
}
