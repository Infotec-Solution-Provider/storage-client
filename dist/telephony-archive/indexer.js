"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.indexArchive = indexArchive;
const node_crypto_1 = require("node:crypto");
const promises_1 = require("node:fs/promises");
const node_path_1 = __importDefault(require("node:path"));
const config_1 = require("./config");
const filesystem_1 = require("./filesystem");
const localTime = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Sao_Paulo",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const patterns = {
    wav: /^(.+?)_(\d{2})-(\d{2})-(\d{4})_(\d{2})\.(\d{2})\.(\d{2})\.wav$/i,
    mp3: /^(.+?)_(\d{2})-(\d{2})-(\d{4})-(\d{2})-(\d{2})-(\d{2})\.mp3$/i,
};
function metadata(relativePath, format, modifiedMs) {
    const parts = relativePath.split("/");
    const match = patterns[format].exec(parts.at(-1));
    if (match) {
        const [, prefix, day, month, year, hour, minute, second] = match;
        const localAt = `${year}-${month}-${day} ${hour}:${minute}:${second}`;
        if ((0, config_1.isCivilSecond)(localAt)) {
            const code = Number(prefix);
            return {
                localAt, dateSource: "filename",
                operatorKey: parts.length === 2 ? parts[0].normalize("NFC").trim().toLowerCase() : "",
                customerCode: /^\d+$/.test(prefix) && Number.isInteger(code) && code > 0 && code <= 2_147_483_647 ? code : null,
            };
        }
    }
    return {
        localAt: localTime.format(new Date(modifiedMs)),
        dateSource: "file-mtime", operatorKey: "", customerCode: null,
    };
}
function emptyReport() {
    return {
        directories: 0, unavailableDirectories: 0, candidates: 0, invalidMedia: 0,
        unavailableFiles: 0, skippedLinks: 0, reused: 0, changed: 0, removed: 0,
        indexed: 0, wav: 0, mp3: 0, unknownDate: 0, withoutCustomerCode: 0,
        duplicates: 0, ambiguous: 0, earliest: null, latest: null,
    };
}
async function readCandidate(root, relativePath, mediaFormat, previous, report) {
    report.candidates++;
    try {
        const { file, size, modifiedNs, changedNs } = await (0, filesystem_1.openOriginal)(root, relativePath);
        try {
            if (previous?.byteLength === size && previous.modifiedNs === modifiedNs && previous.changedNs === changedNs) {
                report.reused++;
                return { ...previous };
            }
            if (!await (0, filesystem_1.validateAudio)(file, mediaFormat, size)) {
                report.invalidMedia++;
                return null;
            }
            const hash = (0, node_crypto_1.createHash)("sha256");
            for await (const chunk of file.createReadStream({ start: 0, autoClose: false }))
                hash.update(chunk);
            const after = await file.stat({ bigint: true });
            if (after.size !== size || after.mtimeNs !== modifiedNs || after.ctimeNs !== changedNs) {
                throw new Error("Arquivo em gravação.");
            }
            report.changed++;
            return {
                id: previous?.id ?? (0, node_crypto_1.randomUUID)(), relativePath,
                ...metadata(relativePath, mediaFormat, Number(modifiedNs / 1000000n)), mediaFormat,
                byteLength: size, modifiedNs, changedNs, contentHash: hash.digest("hex"), ambiguous: false,
            };
        }
        finally {
            await file.close();
        }
    }
    catch {
        report.unavailableFiles++;
        return null;
    }
}
async function scan(root, oldRows, report) {
    const rows = [];
    const pending = [""];
    while (pending.length) {
        const relativeDir = pending.pop();
        try {
            const directory = relativeDir ? await (0, filesystem_1.sourcePath)(root, relativeDir) : root.real;
            const entries = await (0, promises_1.opendir)(directory);
            report.directories++;
            for await (const entry of entries) {
                if (entry.isSymbolicLink()) {
                    report.skippedLinks++;
                    continue;
                }
                const relativePath = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
                if (entry.isDirectory()) {
                    pending.push(relativePath);
                    continue;
                }
                if (!entry.isFile())
                    continue;
                const extension = node_path_1.default.extname(entry.name).toLowerCase();
                if (extension === ".wav" || extension === ".mp3") {
                    const row = await readCandidate(root, relativePath, extension === ".wav" ? "wav" : "mp3", oldRows.get(relativePath), report);
                    if (row)
                        rows.push(row);
                }
            }
        }
        catch {
            report.unavailableDirectories++;
        }
    }
    return rows;
}
function logicalKey(row) {
    return row.customerCode && row.operatorKey && row.dateSource === "filename"
        ? JSON.stringify([row.operatorKey, row.customerCode, row.localAt])
        : null;
}
function summarize(rows, report) {
    const firstHash = new Map();
    const ambiguous = new Set();
    const uniqueHashes = new Set();
    for (const row of rows) {
        const key = logicalKey(row);
        if (key) {
            const prior = firstHash.get(key);
            if (prior && prior !== row.contentHash)
                ambiguous.add(key);
            firstHash.set(key, row.contentHash);
        }
        uniqueHashes.add(row.contentHash);
        if (row.mediaFormat === "wav")
            report.wav++;
        else
            report.mp3++;
        if (row.dateSource !== "filename")
            report.unknownDate++;
        if (row.customerCode === null)
            report.withoutCustomerCode++;
        if (report.earliest === null || row.localAt < report.earliest)
            report.earliest = row.localAt;
        if (report.latest === null || row.localAt > report.latest)
            report.latest = row.localAt;
    }
    for (const row of rows) {
        const key = logicalKey(row);
        row.ambiguous = key !== null && ambiguous.has(key);
        if (row.ambiguous)
            report.ambiguous++;
    }
    report.indexed = rows.length;
    report.duplicates = rows.length - uniqueHashes.size;
}
function* batches(values) {
    for (let i = 0; i < values.length; i += 200)
        yield values.slice(i, i + 200);
}
async function indexArchive({ db, root }, dryRun) {
    const catalog = await db.archiveCatalog.findUniqueOrThrow({ where: { id: 1 } });
    if (catalog.rootFingerprint && catalog.rootFingerprint !== root.fingerprint) {
        throw new Error("O catálogo pertence a outra raiz.");
    }
    const oldRows = new Map((await db.archiveRecording.findMany()).map(row => [row.relativePath, row]));
    const report = emptyReport();
    const rows = await scan(root, oldRows, report);
    await (0, filesystem_1.checkRoot)(root);
    summarize(rows, report);
    const changed = [];
    for (const row of rows) {
        const previous = oldRows.get(row.relativePath);
        if (!previous || previous.modifiedNs !== row.modifiedNs || previous.changedNs !== row.changedNs ||
            previous.byteLength !== row.byteLength || previous.ambiguous !== row.ambiguous)
            changed.push(row);
        oldRows.delete(row.relativePath);
    }
    const removed = [...oldRows.values()].map(row => row.id);
    report.removed = removed.length;
    if (dryRun || report.unavailableDirectories > 0)
        return { ...report, dryRun, published: false };
    await db.$transaction(async (tx) => {
        const updated = await tx.archiveCatalog.updateMany({
            where: { id: 1, revision: catalog.revision },
            data: { rootFingerprint: root.fingerprint, revision: { increment: 1 } },
        });
        if (updated.count !== 1)
            throw new Error("Uma reindexação anterior já foi concluída.");
        for (const ids of batches([...removed, ...changed.map(row => row.id)])) {
            await tx.archiveRecording.deleteMany({ where: { id: { in: ids } } });
        }
        for (const batch of batches(changed))
            await tx.archiveRecording.createMany({ data: batch });
    }, { timeout: 60_000 });
    return { ...report, dryRun, published: true };
}
