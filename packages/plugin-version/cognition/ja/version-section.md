## バージョン管理：すべてのバージョンを保持する

このライブラリでは**バージョン管理**プラグインが有効です。何度も修正し、後で古いバージョンを見返す可能性のある成果物（Web サイト、プラン）は、ライブラリに追加した後でバージョン管理を有効にします。以降は異なる内容を追加するたびにバージョンが 1 つ増え、同じ内容なら増えません。内容が外部で変更されると、`check` が変更後の内容を 1 つのバージョンとして記録し、報告します。エージェントはバージョンの一覧表示、エクスポート、復元ができます。古いバージョンが残るのは、バージョン管理を有効にしたアイテムだけです。

```sh
pneuma-base @{{授权的名字}} say versioned sites/shop "初版"
pneuma-base @{{授权的名字}} put ./shop --to sites/shop --generated --note "配色を変更"   # バージョン 2。--note の説明がこのバージョンの説明にもなります
pneuma-base @{{授权的名字}} say version sites/shop "配色を変更"   # 現在のバージョンに後から説明を追加することもできます
pneuma-base @{{授权的名字}} version list sites/shop
pneuma-base @{{授权的名字}} version export sites/shop --version 1 --to ./shop-v1
pneuma-base @{{授权的名字}} version restore sites/shop --version 1   # 復元した内容は新しいバージョンとして記録され、現在の内容は失われません
```
