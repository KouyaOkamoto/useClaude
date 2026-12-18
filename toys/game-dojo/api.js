// 画面下の「使える関数」の表。C++ は cpp/game.h、C# は csharp/src/Api.cs と同じ内容にそろえる
export const API = {
  cpp: {
    intro: '#include "game.h" で使えます。色は RED・SKYBLUE などの名前か rgb(255, 128, 0)。キーは Key::Left・Key::Z など。',
    groups: [
      ['あなたが書く関数', [
        ['void setup()', '最初に 1 回だけ呼ばれる（書かなくてもよい）'],
        ['void update(float dt)', '毎フレーム呼ばれる。dt は前のフレームからの秒数（だいたい 1/60）'],
        ['void draw()', '毎フレーム update のあとに呼ばれる。ここで絵をかく（書かなくてもよい）'],
      ]],
      ['かく', [
        ['clear(color)', '画面全体をぬりつぶす'],
        ['rect(x, y, w, h, color)', '四角（左上が x, y）'],
        ['rect_outline(x, y, w, h, color, width = 1)', '四角のふち'],
        ['circle(x, y, r, color)', '円（中心が x, y）'],
        ['circle_outline(x, y, r, color, width = 1)', '円のふち'],
        ['line(x1, y1, x2, y2, color, width = 1)', '線'],
        ['text(s, x, y, color, size = 16)', '文字（左上が x, y）。数は std::to_string(n) で文字にする'],
      ]],
      ['入力', [
        ['key_down(Key::Left)', '押している間ずっと true'],
        ['key_pressed(Key::Space)', '押した瞬間のフレームだけ true'],
        ['mouse_x() / mouse_y()', 'マウス（タッチ）の位置'],
        ['mouse_down() / mouse_pressed()', '押している間 / 押した瞬間'],
      ]],
      ['音・そのほか', [
        ['play_sound(Sound::Coin)', '効果音（Coin・Jump・Hit・Explode・Shoot・Select）'],
        ['beep(freq, seconds)', 'freq Hz の音を seconds 秒'],
        ['random_float(lo, hi) / random_int(lo, hi)', 'lo 以上 hi 未満の小数 / lo 以上 hi 以下の整数'],
        ['time() / frame_count()', '始まってからの秒数 / フレーム数'],
        ['WIDTH / HEIGHT', '画面の大きさ（480 × 360）'],
        ['printf(...) / std::cout', '画面の下の「出力」に出る（確かめたい値を見るのに便利）'],
      ]],
    ],
  },
  csharp: {
    intro: 'class MyGame : Game { ... } の中で使えます。色は Color.Red・Color.SkyBlue か new Color(255, 128, 0)。キーは Key.Left・Key.Z など。',
    groups: [
      ['あなたが書くメソッド', [
        ['public override void Setup()', '最初に 1 回だけ呼ばれる（書かなくてもよい）'],
        ['public override void Update(float dt)', '毎フレーム呼ばれる。dt は前のフレームからの秒数（だいたい 1/60）'],
        ['public override void Draw()', '毎フレーム Update のあとに呼ばれる。ここで絵をかく（書かなくてもよい）'],
      ]],
      ['かく', [
        ['Clear(color)', '画面全体をぬりつぶす'],
        ['Rect(x, y, w, h, color)', '四角（左上が x, y）'],
        ['RectOutline(x, y, w, h, color, width = 1)', '四角のふち'],
        ['Circle(x, y, r, color)', '円（中心が x, y）'],
        ['CircleOutline(x, y, r, color, width = 1)', '円のふち'],
        ['Line(x1, y1, x2, y2, color, width = 1)', '線'],
        ['Text(s, x, y, color, size = 16)', '文字（左上が x, y）。$"スコア {score}" のように書ける'],
      ]],
      ['入力', [
        ['KeyDown(Key.Left)', '押している間ずっと true'],
        ['KeyPressed(Key.Space)', '押した瞬間のフレームだけ true'],
        ['MouseX / MouseY', 'マウス（タッチ）の位置'],
        ['MouseDown / MousePressed', '押している間 / 押した瞬間'],
      ]],
      ['音・そのほか', [
        ['PlaySound(Sound.Coin)', '効果音（Coin・Jump・Hit・Explode・Shoot・Select）'],
        ['Beep(freq, seconds)', 'freq Hz の音を seconds 秒'],
        ['RandomFloat(lo, hi) / RandomInt(lo, hi)', 'lo 以上 hi 未満の小数 / lo 以上 hi 以下の整数'],
        ['Time / FrameCount', '始まってからの秒数 / フレーム数'],
        ['Width / Height', '画面の大きさ（480 × 360）'],
        ['Console.WriteLine(...)', '画面の下の「出力」に出る（確かめたい値を見るのに便利）'],
      ]],
    ],
  },
};
