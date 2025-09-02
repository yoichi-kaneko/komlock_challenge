// Claim.ts (interactive)
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { Contract, JsonRpcProvider, Wallet } from 'ethers';
import dotenv from 'dotenv';
import readline from 'readline';

dotenv.config();

// 簡易な引数パーサ
function getArg(flag: string, fallback?: string): string | undefined {
    const i = process.argv.indexOf(flag);
    if (i >= 0 && i + 1 < process.argv.length) return process.argv[i + 1];
    return fallback;
}

function createInterface() {
    return readline.createInterface({ input: process.stdin, output: process.stdout });
}

function question(rl: readline.Interface, q: string): Promise<string> {
    return new Promise((resolve) => rl.question(q, resolve));
}

// マスク入力（プライベートキー用）
async function questionHidden(prompt: string): Promise<string> {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    return await new Promise<string>((resolve) => {
        const onData = (char: Buffer) => {
            const charStr = char.toString();
            if (charStr === '\n' || charStr === '\r' || charStr === '\u0004') {
                process.stdout.write('\n');
                process.stdin.off('data', onData);
                rl.pause();
                resolve(input);
            } else if (charStr === '\u0003') { // Ctrl+C
                process.stdin.off('data', onData);
                rl.pause();
                process.exit(1);
            } else {
                input += charStr;
                const masked = '*'.repeat(input.replace(/\r|\n/g, '').length);
                readline.clearLine(process.stdout, 0);
                readline.cursorTo(process.stdout, 0);
                process.stdout.write(prompt + masked);
            }
        };

        let input = '';
        process.stdout.write(prompt);
        process.stdin.on('data', onData);
    });
}

(async () => {
    try {
        // 1) CLI / ENV / デフォルトの順で初期値
        const initial = {
            userAddress: getArg('--address') || getArg('-a') || process.env.SENDER_ADDRESS,
            privateKey: getArg('--pk') || getArg('--privateKey') || getArg('-k') || process.env.PRIVATE_KEY,
            rpcUrl: getArg('--rpc') || process.env.RPC_URL || 'http://127.0.0.1:8545',
            contractAddress: getArg('--contract') || process.env.AIRDROP_CONTRACT,
            proofsPath: getArg('--proofs') || process.env.PROOFS_PATH || resolve('./dist/proofs.json'),
        };

        // 2) 足りない値を対話入力（順: contract → address → pk）
        const rl = createInterface();

        let { contractAddress, userAddress, privateKey, rpcUrl, proofsPath } = initial;

        if (!contractAddress) {
            const input = (await question(rl, 'Contract address (0x...): ')).trim();
            contractAddress = input || contractAddress;
        } else {
            const input = (await question(rl, `Contract address (default: ${contractAddress}): `)).trim();
            contractAddress = input || contractAddress;
        }

        if (!userAddress) {
            const input = (await question(rl, 'Sender address (0x...): ')).trim();
            userAddress = input || userAddress;
        } else {
            const input = (await question(rl, `Sender address (default: ${userAddress}): `)).trim();
            userAddress = input || userAddress;
        }

        if (!privateKey) {
            const input = (await questionHidden('Private key (will be masked): ')).trim();
            privateKey = input || privateKey;
        } else {
            const input = (await questionHidden('Private key: ')).trim();
            privateKey = input || privateKey;
        }

        rl.close();

        // 3) 最終チェック
        if (!userAddress) throw new Error('Sender address is required');
        if (!privateKey) throw new Error('Private key is required');
        if (!rpcUrl) throw new Error('Missing RPC_URL');
        if (!contractAddress) throw new Error('Contract address is required');

        // 4) proofs.json を読み込み
        const raw = readFileSync(proofsPath, 'utf8');
        const entries: Array<{ address: string; amount: string; proof: string[] }>
            = JSON.parse(raw);

        const addrLower = userAddress.toLowerCase();
        const entry = entries.find((e) => e.address.toLowerCase() === addrLower);
        if (!entry) {
            throw new Error(`Address not found in proofs.json: ${userAddress}`);
        }

        // 5) 署名者の準備
        const provider = new JsonRpcProvider(rpcUrl);
        const wallet = new Wallet(privateKey, provider);

        const signerAddress = await wallet.getAddress();
        if (signerAddress.toLowerCase() !== addrLower) {
            throw new Error(`Private key does not match the provided address. signer=${signerAddress} arg=${userAddress}`);
        }

        // 6) ABI & 実行
        const abi = [
            'function claim(uint256 amount, bytes32[] proof)',
            'function tokenURI(uint256 tokenId) view returns (string)',
            'event Claimed(address indexed to, uint256 firstTokenId, uint256 amount)'
        ];

        const contract = new Contract(contractAddress, abi, wallet);

        const amount = BigInt(entry.amount);
        const proof = entry.proof;

        console.log('Calling claim with:', {
            contract: contractAddress,
            address: signerAddress,
            amount: amount.toString(),
            proofCount: proof.length,
            rpc: rpcUrl,
            proofsPath,
        });

        const tx = await contract.claim(amount, proof);
        console.log('Submitted tx:', tx.hash);
        const receipt = await tx.wait();
        console.log('Confirmed in block:', receipt?.blockNumber);

        let printed = false;
        for (const log of receipt.logs ?? []) {
            if (log.address?.toLowerCase?.() !== contractAddress.toLowerCase()) continue;

            try {
                const parsed = contract.interface.parseLog(log);
                if (parsed?.name === 'Claimed') {
                    const to = parsed.args.to as string;
                    const firstTokenId = parsed.args.firstTokenId as bigint;
                    const amt = parsed.args.amount as bigint;

                    if (amt === 1n) {
                        console.log(`Claimed tokenId: ${firstTokenId.toString()} (to=${to})`);
                    } else {
                        const lastTokenId = firstTokenId + amt - 1n;
                        console.log(`Claimed tokenIds: ${firstTokenId.toString()}..${lastTokenId.toString()} (amount=${amt}, to=${to})`);
                    }

                    const ids: bigint[] = Array.from({ length: Number(amt) }, (_, i) => firstTokenId + BigInt(i));
                    for (const id of ids) {
                        const uri: string = await contract.tokenURI(id);
                        console.log(`tokenURI(${id.toString()}): ${uri}`);
                    }

                    printed = true;
                    break;
                }
            } catch {}
        }

        if (!printed) {
            console.warn('No Claimed event found in receipt logs. Check ABI/event topics.');
        }
    } catch (err: any) {
        console.error('Error:', err?.message || err);
        process.exit(1);
    }
})();
