/**
 * Script: generate-merkle.ts
 *
 * Usage:
 *   pnpm run generate:tree
 *
 * New requirements:
 * - Run without CLI flags.
 * - Ask CSV input path and output directory via readline.
 * - Default CSV = ./airdrop.csv, default outDir = ./dist when blank input.
 */

import * as fs from 'fs';
import * as path from 'path';
import { keccak256, solidityPacked } from 'ethers';
import { createInterface } from 'readline/promises';
import { stdin as input, stdout as output } from 'node:process';

// Abbreviate long hex/address strings: first 6 chars ... last 4 chars
function shortStr(s: string): string {
  if (typeof s !== 'string') return String(s);
  return s.length > 10 ? `${s.slice(0, 6)}...${s.slice(-4)}` : s;
}

function hashAddressAmount(addr: string, amount: string | bigint | number): string {
  const amtStr = (typeof amount === 'bigint' ? amount : BigInt(amount)).toString();
  const normalized = addr.toLowerCase();
  const packed = solidityPacked(['address', 'uint256'], [normalized, amtStr]);
  return keccak256(packed);
}

// Hash a pair of bytes32 values with pair sorting (lexicographically smaller first)
function hashPair(a: string, b: string): string {
  const aL = a.toLowerCase();
  const bL = b.toLowerCase();
  const [left, right] = aL <= bL ? [aL, bL] : [bL, aL];
  const packed = solidityPacked(['bytes32', 'bytes32'], [left, right]);
  return keccak256(packed);
}

// Build all Merkle levels from an array of leaf hashes (0x-prefixed hex strings).
// - Pair sorting at each combination step
// - If the number of nodes at a level is odd, the last node is duplicated
// Returns levels where levels[0] are the leaves and levels[last][0] is the root
function buildLevels(leaves: string[]): string[][] {
  if (leaves.length === 0) {
    throw new Error('No leaves to build a Merkle tree.');
  }
  const levels: string[][] = [];
  levels.push(leaves.slice());
  while (levels[levels.length - 1].length > 1) {
    const cur = levels[levels.length - 1];
    const next: string[] = [];
    for (let i = 0; i < cur.length; i += 2) {
      const left = cur[i];
      const right = cur[i + 1] ?? cur[i]; // duplicate last if odd
      next.push(hashPair(left, right));
    }
    levels.push(next);
  }
  return levels;
}

// Generate Merkle proof (sibling hashes) for a given leaf index based on built levels
function getMerkleProof(levels: string[][], leafIndex: number): string[] {
  if (leafIndex < 0 || leafIndex >= levels[0].length) {
    throw new Error('bad leaf index');
  }
  const proof: string[] = [];
  let idx = leafIndex;
  for (let level = 0; level < levels.length - 1; level++) {
    const nodes = levels[level];
    const isRight = idx % 2 === 1;
    const pairIdx = isRight ? idx - 1 : idx + 1;
    const sibling = nodes[pairIdx] ?? nodes[idx]; // duplicate last if odd
    proof.push(sibling);
    idx = Math.floor(idx / 2);
  }
  return proof;
}

function loadCsvNonEmptyLines(csvPath: string): string[] {
  const resolved = path.resolve(csvPath);
  if (!fs.existsSync(resolved)) {
    console.error(`Error: CSV file not found -> ${resolved}`);
    process.exit(1);
  }
  let content: string;
  try {
    content = fs.readFileSync(resolved, { encoding: 'utf8' });
  } catch (e) {
    console.error(`Error: Failed to read CSV file -> ${resolved}`);
    if (e instanceof Error) {
      console.error(e.message);
    }
    process.exit(1);
  }
  const lines = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const nonEmptyLines = lines.filter((l) => l.trim().length > 0);
  if (nonEmptyLines.length === 0) {
    console.error('Error: CSV is empty.');
    process.exit(1);
  }
  return nonEmptyLines;
}

function parseHeaderIndices(nonEmptyLines: string[]): { addressIdx: number; amountIdx: number } {
  const header = nonEmptyLines[0].split(',').map((h) => h.trim());
  const addressIdx = header.findIndex((h) => h.toLowerCase() === 'address');
  const amountIdx = header.findIndex((h) => h.toLowerCase() === 'amount');
  if (addressIdx === -1 || amountIdx === -1) {
    console.error('Error: CSV header must include "address" and "amount" columns.');
    process.exit(1);
  }
  return { addressIdx, amountIdx };
}

function countTargetRows(nonEmptyLines: string[], addressIdx: number, amountIdx: number): number {
  let targetRows = 0;
  for (let i = 1; i < nonEmptyLines.length; i++) {
    const row = nonEmptyLines[i];
    if (!row || row.trim().length === 0) continue; // skip blank
    const cols = row.split(',');
    const address = (cols[addressIdx] ?? '').trim();
    const amount = (cols[amountIdx] ?? '').trim();
    if (address === '' && amount === '') continue; // skip rows with no data
    targetRows++;
  }
  return targetRows;
}

function computeLeavesAndAddresses(
  nonEmptyLines: string[],
  addressIdx: number,
  amountIdx: number
): { leaves: string[]; addresses: string[]; amounts: string[] } {
  const leaves: string[] = [];
  const addresses: string[] = [];
  const amounts: string[] = [];
  for (let i = 1; i < nonEmptyLines.length; i++) {
    const row = nonEmptyLines[i];
    if (!row || row.trim().length === 0) continue;
    const cols = row.split(',');
    const address = (cols[addressIdx] ?? '').trim();
    const amount = (cols[amountIdx] ?? '').trim();
    if (address === '' && amount === '') continue;
    try {
      const hash = hashAddressAmount(address, amount);
      leaves.push(hash);
      addresses.push(address);
      amounts.push(amount);
    } catch (e) {
      console.error(`Error: failed to hash row ${i + 1}: address='${address}' amount='${amount}'`);
      if (e instanceof Error) console.error(e.message);
      continue;
    }
  }
  return { leaves, addresses, amounts };
}

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

function writeJson(filePath: string, data: unknown): void {
  const json = JSON.stringify(data, null, 2);
  fs.writeFileSync(filePath, json + '\n', 'utf8');
}

async function askParams(): Promise<{ csvPath: string; outDirArg: string }> {
  const rl = createInterface({ input, output });
  try {
    const inputAnswer = (await rl.question('CSV path (default: ./airdrop.csv): ')).trim();
    const csvPath = inputAnswer === '' ? './airdrop.csv' : inputAnswer;

    const outAnswer = (await rl.question('Output directory (default: ./dist): ')).trim();
    const outDirArg = outAnswer === '' ? './dist' : outAnswer;

    console.log(`✔ Using CSV: ${path.resolve(csvPath)}`);
    console.log(`✔ Output dir: ${path.resolve(outDirArg)}`);
    return { csvPath, outDirArg };
  } finally {
    rl.close();
  }
}

async function main() {
  const { csvPath, outDirArg } = await askParams();

  const nonEmptyLines = loadCsvNonEmptyLines(csvPath);
  const { addressIdx, amountIdx } = parseHeaderIndices(nonEmptyLines);

  const targetRows = countTargetRows(nonEmptyLines, addressIdx, amountIdx);
  console.log(`✔ Read ${targetRows} rows`);

  const { leaves, addresses, amounts } = computeLeavesAndAddresses(nonEmptyLines, addressIdx, amountIdx);

  if (leaves.length === 0) {
    console.error('Error: No valid rows found to build Merkle tree.');
    process.exit(1);
  }

  const levels = buildLevels(leaves);
  const root = levels[levels.length - 1][0];
  console.log(`✔ Merkle root: ${shortStr(root)}`);

  const outDir = path.resolve(outDirArg ?? 'dist');
  ensureDir(outDir);

  const outFile = path.join(outDir, 'root.json');
  try {
    writeJson(outFile, { root });
    const displayBase = outDirArg ?? 'dist';
    const displayPath = path.join(displayBase, 'root.json');
    console.log(`-> ${displayPath}`);
  } catch (e) {
    console.error(`Error: failed to write ${outFile}`);
    if (e instanceof Error) console.error(e.message);
    process.exit(1);
  }

  const proofs = leaves.map((leaf, i) => ({
    address: addresses[i],
    amount: amounts[i],
    leaf,
    proof: getMerkleProof(levels, i),
  }));
  const proofsFile = path.join(outDir, 'proofs.json');
  try {
    writeJson(proofsFile, proofs);
    const displayBase = outDirArg ?? 'dist';
    const displayPath = path.join(displayBase, 'proofs.json');
    console.log(`-> ${displayPath} (${proofs.length} entries)`);
  } catch (e) {
    console.error(`Error: failed to write ${proofsFile}`);
    if (e instanceof Error) console.error(e.message);
    process.exit(1);
  }
}

// Execute only when run directly (after compilation with Node.js)
if (require.main === module) {
  main().catch((err) => {
    console.error('Unhandled error:', err instanceof Error ? err.stack ?? err.message : err);
    process.exit(1);
  });
}
