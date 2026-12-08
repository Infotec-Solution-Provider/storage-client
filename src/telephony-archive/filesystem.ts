import { createHash } from "node:crypto";
import { lstat, open, realpath, type FileHandle } from "node:fs/promises";
import path from "node:path";

const samePath = (a: string, b: string) =>
  process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;

export type ArchiveRoot = { configured: string; real: string; fingerprint: string };

export async function resolveRoot(configured: string): Promise<ArchiveRoot> {
  if (!path.isAbsolute(configured)) throw new Error("A raiz do acervo deve ser absoluta.");
  const normalized = path.resolve(configured);
  const resolved = await realpath(normalized);
  const stat = await lstat(normalized);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Raiz do acervo inválida.");
  const rootKey = process.platform === "win32" ? resolved.toLowerCase() : resolved;
  return { configured: normalized, real: resolved, fingerprint: createHash("sha256").update(rootKey).digest("hex") };
}

export async function checkRoot(root: ArchiveRoot) {
  const current = await resolveRoot(root.configured);
  if (!samePath(root.real, current.real)) throw new Error("A raiz do acervo mudou.");
}

export async function sourcePath(root: ArchiveRoot, relativePath: string) {
  const parts = relativePath.split("/");
  if (parts.some(part => !part || part === "." || part === ".." || /[\\:\0]/.test(part))) {
    throw new Error("Referência inválida.");
  }
  const candidate = path.join(root.real, ...parts);
  const resolved = await realpath(candidate);
  if (!samePath(resolved, candidate)) throw new Error("Referência fora do acervo.");
  return resolved;
}

export async function openOriginal(root: ArchiveRoot, relativePath: string) {
  const source = await sourcePath(root, relativePath);
  const expected = await lstat(source, { bigint: true });
  if (!expected.isFile() || expected.isSymbolicLink()) throw new Error("Gravação indisponível.");
  const file = await open(source, "r");
  try {
    const actual = await file.stat({ bigint: true });
    if (!actual.isFile() || actual.dev !== expected.dev || actual.ino !== expected.ino ||
        actual.size !== expected.size || actual.mtimeNs !== expected.mtimeNs ||
        !samePath(source, await realpath(source))) {
      throw new Error("A gravação mudou durante a leitura.");
    }
    return {
      file,
      size: actual.size,
      modifiedNs: actual.mtimeNs,
      changedNs: actual.ctimeNs,
    };
  } catch (err) {
    await file.close();
    throw err;
  }
}

export type AudioFormat = "wav" | "mp3";

async function bytesAt(file: FileHandle, length: number, position: number) {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await file.read(buffer, 0, length, position);
  return buffer.subarray(0, bytesRead);
}

async function validWave(file: FileHandle, head: Buffer, size: number) {
  if (head.length < 12 || head.toString("ascii", 0, 4) !== "RIFF" ||
      head.toString("ascii", 8, 12) !== "WAVE") return false;
  const end = head.readUInt32LE(4) + 8;
  if (end > size) return false;
  let hasFormat = false;
  let hasAudio = false;
  let position = 12;
  for (let chunks = 0; chunks < 1024 && position + 8 <= end; chunks++) {
    const chunk = await bytesAt(file, 8, position);
    if (chunk.length < 8) return false;
    const type = chunk.toString("ascii", 0, 4);
    const length = chunk.readUInt32LE(4);
    if (position + 8 + length > end) return false;
    if (type === "fmt " && length >= 16) hasFormat = true;
    if (type === "data" && length > 0) hasAudio = true;
    if (hasFormat && hasAudio) return true;
    position += 8 + length + (length % 2);
  }
  return false;
}

async function validMp3(file: FileHandle, head: Buffer, size: number) {
  let position = 0;
  if (head.toString("ascii", 0, 3) === "ID3") {
    const tagSize = head.subarray(6, 10);
    if (tagSize.length !== 4 || tagSize.some(byte => byte > 127)) return false;
    position = 10 + tagSize.reduce((total, byte) => total * 128 + byte, 0);
    if (head[3] === 4 && (head[5]! & 16)) position += 10;
  }
  const frame = position === 0 ? head : await bytesAt(file, 4, position);
  if (frame.length < 4) return false;
  const second = frame[1]!;
  const third = frame[2]!;
  const version = (second >> 3) & 3;
  const rate = third >> 4;
  const frequency = (third >> 2) & 3;
  if (frame[0] !== 255 || (second & 224) !== 224 || version === 1 || (second & 6) !== 2 ||
      rate === 0 || rate === 15 || frequency === 3) return false;
  const bitRates = version === 3
    ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
    : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
  const sampleRate = [44100, 48000, 32000][frequency]! / (version === 3 ? 1 : version === 2 ? 2 : 4);
  const frameLength = Math.floor((version === 3 ? 144_000 : 72_000) * bitRates[rate]! / sampleRate) +
    ((third >> 1) & 1);
  return position + frameLength <= size;
}

export async function validateAudio(file: FileHandle, format: AudioFormat, size: bigint) {
  if (size <= 0 || size > BigInt(Number.MAX_SAFE_INTEGER)) return false;
  const head = await bytesAt(file, 12, 0);
  return format === "wav"
    ? validWave(file, head, Number(size))
    : validMp3(file, head, Number(size));
}
