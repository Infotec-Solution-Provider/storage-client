"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveRoot = resolveRoot;
exports.checkRoot = checkRoot;
exports.sourcePath = sourcePath;
exports.openOriginal = openOriginal;
exports.validateAudio = validateAudio;
const node_crypto_1 = require("node:crypto");
const promises_1 = require("node:fs/promises");
const node_path_1 = __importDefault(require("node:path"));
const samePath = (a, b) => process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
async function resolveRoot(configured) {
    if (!node_path_1.default.isAbsolute(configured))
        throw new Error("A raiz do acervo deve ser absoluta.");
    const normalized = node_path_1.default.resolve(configured);
    const resolved = await (0, promises_1.realpath)(normalized);
    const stat = await (0, promises_1.lstat)(normalized);
    if (!stat.isDirectory() || stat.isSymbolicLink())
        throw new Error("Raiz do acervo inválida.");
    const rootKey = process.platform === "win32" ? resolved.toLowerCase() : resolved;
    return { configured: normalized, real: resolved, fingerprint: (0, node_crypto_1.createHash)("sha256").update(rootKey).digest("hex") };
}
async function checkRoot(root) {
    const current = await resolveRoot(root.configured);
    if (!samePath(root.real, current.real))
        throw new Error("A raiz do acervo mudou.");
}
async function sourcePath(root, relativePath) {
    const parts = relativePath.split("/");
    if (parts.some(part => !part || part === "." || part === ".." || /[\\:\0]/.test(part))) {
        throw new Error("Referência inválida.");
    }
    const candidate = node_path_1.default.join(root.real, ...parts);
    const resolved = await (0, promises_1.realpath)(candidate);
    if (!samePath(resolved, candidate))
        throw new Error("Referência fora do acervo.");
    return resolved;
}
async function openOriginal(root, relativePath) {
    const source = await sourcePath(root, relativePath);
    const expected = await (0, promises_1.lstat)(source, { bigint: true });
    if (!expected.isFile() || expected.isSymbolicLink())
        throw new Error("Gravação indisponível.");
    const file = await (0, promises_1.open)(source, "r");
    try {
        const actual = await file.stat({ bigint: true });
        if (!actual.isFile() || actual.dev !== expected.dev || actual.ino !== expected.ino ||
            actual.size !== expected.size || actual.mtimeNs !== expected.mtimeNs ||
            !samePath(source, await (0, promises_1.realpath)(source))) {
            throw new Error("A gravação mudou durante a leitura.");
        }
        return {
            file,
            size: actual.size,
            modifiedNs: actual.mtimeNs,
            changedNs: actual.ctimeNs,
        };
    }
    catch (err) {
        await file.close();
        throw err;
    }
}
async function bytesAt(file, length, position) {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await file.read(buffer, 0, length, position);
    return buffer.subarray(0, bytesRead);
}
async function validWave(file, head, size) {
    if (head.length < 12 || head.toString("ascii", 0, 4) !== "RIFF" ||
        head.toString("ascii", 8, 12) !== "WAVE")
        return false;
    const end = head.readUInt32LE(4) + 8;
    if (end > size)
        return false;
    let hasFormat = false;
    let hasAudio = false;
    let position = 12;
    for (let chunks = 0; chunks < 1024 && position + 8 <= end; chunks++) {
        const chunk = await bytesAt(file, 8, position);
        if (chunk.length < 8)
            return false;
        const type = chunk.toString("ascii", 0, 4);
        const length = chunk.readUInt32LE(4);
        if (position + 8 + length > end)
            return false;
        if (type === "fmt " && length >= 16)
            hasFormat = true;
        if (type === "data" && length > 0)
            hasAudio = true;
        if (hasFormat && hasAudio)
            return true;
        position += 8 + length + (length % 2);
    }
    return false;
}
async function validMp3(file, head, size) {
    let position = 0;
    if (head.toString("ascii", 0, 3) === "ID3") {
        const tagSize = head.subarray(6, 10);
        if (tagSize.length !== 4 || tagSize.some(byte => byte > 127))
            return false;
        position = 10 + tagSize.reduce((total, byte) => total * 128 + byte, 0);
        if (head[3] === 4 && (head[5] & 16))
            position += 10;
    }
    const frame = position === 0 ? head : await bytesAt(file, 4, position);
    if (frame.length < 4)
        return false;
    const second = frame[1];
    const third = frame[2];
    const version = (second >> 3) & 3;
    const rate = third >> 4;
    const frequency = (third >> 2) & 3;
    if (frame[0] !== 255 || (second & 224) !== 224 || version === 1 || (second & 6) !== 2 ||
        rate === 0 || rate === 15 || frequency === 3)
        return false;
    const bitRates = version === 3
        ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
        : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
    const sampleRate = [44100, 48000, 32000][frequency] / (version === 3 ? 1 : version === 2 ? 2 : 4);
    const frameLength = Math.floor((version === 3 ? 144_000 : 72_000) * bitRates[rate] / sampleRate) +
        ((third >> 1) & 1);
    return position + frameLength <= size;
}
async function validateAudio(file, format, size) {
    if (size <= 0 || size > BigInt(Number.MAX_SAFE_INTEGER))
        return false;
    const head = await bytesAt(file, 12, 0);
    return format === "wav"
        ? validWave(file, head, Number(size))
        : validMp3(file, head, Number(size));
}
