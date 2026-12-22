// サンプルの一覧。中身は samples/<id>/ の scene.json（シーンとプレハブ。C++・C# で共通）と、スクリプト（<クラス名>.cs / .cpp）。
// C++ 版と C# 版は同じ動きにしてある
export const SAMPLES = [
  { id: 'coin', title: 'はじめの一歩（コイン集め）', note: 'Rigidbody で動かす・Trigger の当たり判定・Label にスコア' },
  { id: 'platformer', title: 'ジャンプアクション', note: '重力・地面に乗っているか（Grounded）・動く足場・ゴール・入力アクション（Move と Jump。ゲームパッドでも）' },
  { id: 'breakout', title: 'ブロック崩し', note: '跳ね返り（Bounciness）・プレハブを並べる・スクリプトどうしの呼び出し' },
  { id: 'shooter', title: 'シューティング', note: 'Instantiate で弾と敵を作る・Destroy・だんだん難しく・入力アクション（Fire）' },
  { id: 'walk3d', title: '3D のはじめの一歩（コイン集め）', note: '3D: 箱・球・板・円柱・カメラ・光。Transform.Forward で前に進む・LookAt で追いかけるカメラ・2D の文字を重ねる' },
  { id: 'jump3d', title: '3D ジャンプアクション（当たり判定と重力）', note: '3D の Collider・Rigidbody: 床に乗る・Grounded でジャンプ・Trigger でコインとゴール・跳ねる球・エレベーター' },
  { id: 'scroll', title: '横スクロール（カメラ・タイマー・レイキャスト）', note: 'カメラの追従と範囲・画面に固定する文字・SetTimer で残り時間・Raycast で敵が引き返す・コリジョンのレイヤー・ゴールでカメラを切りかえ' },
  { id: 'sprites', title: 'スプライト（画像）', note: '画像をかく Sprite・進む向きで反転（FlipX）・色をかけて点滅（Color）・1 枚のシートから切り出す（Region）・画面に固定したライフ' },
  { id: 'flipbook', title: 'パラパラアニメ（フリップブック）', note: 'アニメのアセット（1 枚のシートをマス目で切る）・Flipbook.Play で立ち・歩き・ジャンプを切りかえ・回るコイン・くり返さないアニメが終わったら消す' },
  { id: 'tilemap', title: 'タイルマップ', note: 'タイルセットの画像をマス目に並べた横スクロール・当たる地面と飾りとアイテムでタイルマップを分ける・下から叩くと SetTile でブロックが壊れる・GetTileAt でコインを拾う' },
  { id: 'parent', title: '親子（アタッチ）', note: '子は親といっしょに動く・回る: 太陽と惑星と月・砲台が回る戦車・Transform.Find("a/b") で孫を探す・SetParent で荷物を頭の上に乗せて運ぶ・砲口の WorldPosition から撃つ・子付きのプレハブ' },
  { id: 'ui', title: 'UI（ボタンとバー）', note: 'Button を押すとスクリプトの OnClick・HP の Bar・タイトル画面のスタートボタン・一時停止とゲームオーバーのパネル（Active で出し入れ）・押せないボタン（Interactable）・アンカー（画面の大きさを変えても右上・真ん中・下につく）' },
  { id: 'physics', title: '物理いろいろ（氷・低重力・Kill Z）', note: '床の Friction（氷はすべる）・Drag でふわふわ落ちる葉っぱ・低重力ゾーン（OnTriggerExit で重力をもどす）・Kill Z で落ちたら消える・Camera.Shake・階層タグ（Ground.Ice）・Debug.DrawLine などのデバッグ表示（C キー）' },
  { id: 'stages', title: 'ステージセレクト', note: 'シーンの切りかえ（LoadScene）・DontDestroyOnLoad・Save でクリアを記録して次のステージを開く・セーブデータ 3 つ（Save.Slot）' },
  { id: 'rooms', title: '部屋めぐり（Game Mode とプレイヤースタート）', note: 'プレイヤーもルールもシーンに置かず、Game Mode の設定から自動で出す・扉で LoadScene("部屋", "出る扉")・チェックポイント（GameMode.StartName）・落ちたら GameMode.Respawn' },
  { id: 'sound', title: '音（効果音・BGM・距離）', note: 'インポートした音を Audio.Play("名前", 音量, ピッチ) で鳴らす・PlayAt でその場所から・PlayMusic で BGM をくり返す（Z で止める・X で音量）・AudioSource の Spatial で噴水に近づくほど大きく聞こえる・ベルの AudioSource を Play' },
  { id: 'events', title: 'イベントとインターフェース', note: 'Event でプレイヤーの HP・やられた・敵を倒したを Hud に知らせる（Destroy された登録は自動で外れる）・IDamageable インターフェースをプレイヤー・敵・箱が実装・トゲとボムは FindAllOfType / GetComponent<IDamageable> で相手のクラスを知らずにダメージ' },
];
