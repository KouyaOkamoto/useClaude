// サンプルの一覧。中身は samples/<id>/ の scene.json（シーンとプレハブ。C++・C# で共通）と、スクリプト（<クラス名>.cs / .cpp）。
// C++ 版と C# 版は同じ動きにしてある
export const SAMPLES = [
  { id: 'coin', title: 'はじめの一歩（コイン集め）', note: 'Rigidbody で動かす・Trigger の当たり判定・Label にスコア' },
  { id: 'platformer', title: 'ジャンプアクション', note: '重力・地面に乗っているか（Grounded）・動く足場・ゴール' },
  { id: 'breakout', title: 'ブロック崩し', note: '跳ね返り（Bounciness）・プレハブを並べる・スクリプトどうしの呼び出し' },
  { id: 'shooter', title: 'シューティング', note: 'Instantiate で弾と敵を作る・Destroy・だんだん難しく' },
  { id: 'stages', title: 'ステージセレクト', note: 'シーンの切りかえ（LoadScene）・DontDestroyOnLoad・Save でクリアを記録して次のステージを開く' },
];
