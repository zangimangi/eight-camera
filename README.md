# 8カメラ (eight-camera)

使い切りカメラ風の静的Webアプリ。1ロール8枚、撮り切るまで写真は見れず、撮り切った時点で即現像される。現像完了から1週間だけ閲覧できる。

- 仕様正本: `~/workspace/eight-camera/SPEC.md`
- 実装: `docs/`（GitHub Pages の /docs 配信想定、ビルドなし）
- 保存: IndexedDB（DB名 `eight-camera`）。localStorage は設定のみ
- 表示バージョン: 0.1.0

## ローカル確認

```
cd docs && python3 -m http.server 8791
```

## テストモード

設定シートのバージョン表示を1秒以内に5回タップするとテストモードのトグルが出る。オンにすると閲覧期限が1分になり、1日の撮影カウンタをリセットできる。
