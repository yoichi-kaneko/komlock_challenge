# 概要について

Komlock labの技術課題。Merkle Treeを利用したNFTクレームシステムを作成

# 使用している技術スタック・ツール
- TypeScript
- Foundry
- node
- pnpm

# 初期セットアップ
- Node.js と pnpm をインストールしてください。
- 初回のみ依存関係をインストールします。
```
pnpm install
```

# コンパイルやデータ生成手順

## airdropのアドレス情報からMerkleツリー情報を生成

```
pnpm generate:tree
```

実行すると、対話的に以下を順に入力できます（空欄ならデフォルト適用）:
- CSV path (default: ./airdrop.csv)
- Output directory (default: ./dist)

CSV 要件:
- 先頭行はヘッダ必須。列名は「address」「amount」（大文字小文字は不問）。
- 空行は無視されます。address と amount が両方空の行も無視されます。
- 例:
```
address,amount
0xAbcdefabcdefabcdefabcdefabcdefabcdefabcd,2
0x1234567890abcdef1234567890abcdef12345678,1
```

出力ファイル:
- dist/root.json: { "root": "0x..." }
- dist/proofs.json: 生成された各エントリの配列。フォーマット例:
```
[
  {
    "address": "0x...",
    "amount": "2",
    "leaf": "0x...",
    "proof": ["0x...", "0x..."]
  }
]
```

Merkleツリー仕様の補足:
- 各レベルでノード数が奇数の場合、末尾ノードを複製して次レベルへ結合します（pair duplicate）。
- Proof 生成時も、兄弟ノードが存在しない場合は自身を再利用してproofに含めます。
- ペアは毎回ソートして結合します（sorted pairs）。

# デプロイ手順

- 別のconsoleタブを開き、 `anvil` を実行
- プロジェクト直下に `.env` を用意して、デプロイ先コントラクトが読む環境変数を設定
  - `ROOT` は `dist/root.json` の値を 0x 付き32バイトhexで
  - `FIXED_URI` は固定メタデータのURI（全トークンで同一の固定URI。{id} などのプレースホルダは使用しません）

例 (.env):
```
ROOT=0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
FIXED_URI=https://example.com/metadata/komlock-logo.json
```

- 下記コマンドを実行すると、毎回 PRIVATE_KEY を対話入力で求められます（入力は * でマスクされます）

```console
pnpm deploy:KomlockLogoAirdrop
```

- デフォルトRPCは `http://127.0.0.1:8545` です。別ネットワークに向ける場合は環境変数で上書きできます。

```bash
RPC_URL=$SEPOLIA_RPC_URL pnpm deploy:KomlockLogoAirdrop
```

備考:
- 実装では `forge` に `--private-key <値>` をコマンド引数で渡します。実行環境によってはプロセス一覧から値が見える可能性があるため、共有端末等では十分に注意してください（将来的には `--private-key-env` への移行を検討）。
- `forge` は PATH にインストールされている必要があります（未導入の場合は `foundryup` を利用）。
- anvil 以外（例: Sepolia/Mainnet）にデプロイする場合は RPC プロバイダ、チェーンID、ガス設定、`--broadcast` の挙動に留意してください。

# デプロイ後、Claimの実行手順

- 次のコマンドで対話的に Claim を実行できます。入力順は「Contract Address → Sender Address → Private Key」です（PKはマスク表示）。

```console
pnpm claim:KomlockLogoAirdrop
```

- デフォルト値は `.env` を参照します。必要な回だけ CLI フラグで上書き可能です。
  - `.env` 推奨項目（例）
    - `RPC_URL=http://127.0.0.1:8545`
    - `AIRDROP_CONTRACT=0xDeployedAddress`（空なら起動時に入力）
    - `PROOFS_PATH=./dist/proofs.json`

- 一時的に切り替える例（Sepoliaに切替、別のコントラクト/プローフを指定）

```bash
pnpm claim:KomlockLogoAirdrop \
  --rpc https://sepolia.infura.io/v3/xxxx \
  --contract 0xDeployedAddress \
  --proofs ./dist/proofs-alt.json
```

セキュリティ注意:
- Private Key は極力対話入力を使用し、`.env` やシェル履歴・引数に平文で残さないことを推奨します。
- 入力した「送信者アドレス」と、プライベートキーから導出された署名者アドレスが一致しない場合、実行は中止されます（安全対策）。

# 仕様

## Leafのハッシュ仕様

Leafのハッシュ仕様は以下のものを採用した。address 20バイトとuint256 32バイトで固定長型のため、<br>
この組み合わせである事をルール上統一する限り境界が明白で、衝突は発生しない。

```solidity
keccak256(abi.encodePacked(address, uint256(amount)))
```

```typescript
import { keccak256, solidityPacked } from 'ethers';

function hashAddressAmount(addr: string, amount: string | bigint | number): string {
    // Convert amount to BigInt then to decimal string to avoid precision loss
    const amtStr = (typeof amount === 'bigint' ? amount : BigInt(amount)).toString();

    // Normalize address to lowercase to avoid checksum validation errors (EIP-55)
    const normalized = addr.toLowerCase();

    // ethers v6 equivalent of keccak256(abi.encodePacked(address,uint256))
    const packed = solidityPacked(['address', 'uint256'], [normalized, amtStr]);
    return keccak256(packed);
}
```

## sorted pairsについて

この課題では、Merkleツリー生成に当たりsorted pairsを採用している。<br>
これは、Proof中に前後の方向情報を保持しない事により、証明のロジックを簡略化するためである。

また、OpenZeppelinのverifyもsorted pairsに基づいたアルゴリズムとなっているため、標準ライブラリの仕様に合わせるという理由もある（OZ MerkleProof はソート前提）。

## amount=2に対する対応

コントラクトのカスタマイズを行い、<br>
「対応するアドレスにつき1件」ではなく、「対応するアドレスのamountの件数分だけclaim」を受け付けるよう修正した。<br>
そのため、amount=2のアドレスに対してはclaimを2回まで受け付けるようになった。

## 環境変数と優先順位
- ROOT, FIXED_URI, RPC_URL, AIRDROP_CONTRACT, PROOFS_PATH, PRIVATE_KEY, SENDER_ADDRESS
- 優先順位: CLI 引数 > .env / 環境変数 > デフォルト値

## よくあるエラーと対処
- CSV にヘッダがない、または address/amount 列が見つからない → ヘッダ行を追加し列名を正しく設定してください。
- 空の CSV / 有効行が0 → 入力データを確認してください。
- proofs.json に対象アドレスがない → 正しい CSV から再生成するか、アドレスの表記（小文字/大文字）を確認。
- 入力アドレスとPK由来のアドレス不一致 → 正しい鍵を使用してください。
- RPC エラー（接続不可/チェーン不一致） → RPC_URL を確認、anvil を起動、あるいはネットワーク設定を見直し。

## 使用するツール

スマートコントラクト開発ツールとしてFoundryを採用した。<br>
これは、テストもSolidityで記述可能なため、テストを含めてSolidityの習熟に有効との判断による。
