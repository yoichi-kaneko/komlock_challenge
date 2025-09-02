// script/deploy-KomlockLogoAirdrop.ts
// Prompt for PRIVATE_KEY each run and pass it to Foundry via --private-key-env

import { createInterface } from 'readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { spawn } from 'child_process';

async function askPrivateKeyMasked(prompt = 'PRIVATE_KEY (will not be echoed): '): Promise<string> {
  const rl: any = createInterface({ input, output });

  const origWriteToOutput = rl._writeToOutput;
  rl._writeToOutput = function (_stringToWrite: string) {
    // Mask input with '*'
    const masked = '*'.repeat(rl.line?.length ?? 0);
    output.write('\r' + prompt + masked);
  };

  try {
    const answer = (await rl.question(prompt)).trim();
    return answer;
  } finally {
    rl._writeToOutput = origWriteToOutput;
    rl.close();
    output.write('\n');
  }
}

async function main() {
  const rpcUrl = process.env.RPC_URL ?? 'http://127.0.0.1:8545';

  const pk = await askPrivateKeyMasked();
  if (!pk) {
    console.error('Error: PRIVATE_KEY is empty. Aborting.');
    process.exit(1);
  }

  const env = { ...process.env, PRIVATE_KEY: pk };

  const args = [
    'script',
    'script/KomlockLogoAirdrop.s.sol:KomlockLogoAirdropScript',
    '--rpc-url', rpcUrl,
    '--private-key', env.PRIVATE_KEY,
    '--broadcast',
  ];

  console.log(`Running: forge ${args.join(' ')}`);
  const child = spawn('forge', args, { stdio: 'inherit', env });

  child.on('close', (code) => process.exit(code ?? 0));
  child.on('error', (err) => {
    console.error('Failed to spawn forge:', err);
    process.exit(1);
  });
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
