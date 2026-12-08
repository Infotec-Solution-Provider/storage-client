"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createArchiveApp = createArchiveApp;
const node_crypto_1 = require("node:crypto");
const promises_1 = require("node:stream/promises");
const express_1 = __importDefault(require("express"));
const config_1 = require("./config");
const filesystem_1 = require("./filesystem");
const opaqueId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function publicItem(row) {
    return {
        id: row.id, localAt: row.localAt, dateSource: row.dateSource, operatorKey: row.operatorKey,
        customerCode: row.customerCode, size: Number(row.byteLength), format: row.mediaFormat, ambiguous: row.ambiguous,
    };
}
function readBoundary(localAt, id) {
    if (typeof localAt !== "string" || typeof id !== "string" ||
        !(0, config_1.isCivilSecond)(localAt) || !opaqueId.test(id))
        return null;
    return { localAt, id };
}
function decodeCursor(cursor) {
    if (typeof cursor !== "string" || !/^[\w-]{1,100}$/.test(cursor))
        return null;
    const decoded = Buffer.from(cursor, "base64url").toString("ascii");
    const [localAt, id, extra] = decoded.split("|");
    return extra === undefined ? readBoundary(localAt, id) : null;
}
function parseRange(header, total) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(header);
    if (!match || (!match[1] && !match[2]))
        return null;
    const start = match[1] ? Number(match[1]) : Math.max(0, total - Number(match[2]));
    const end = match[1] && match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
        start < 0 || start >= total || end < start)
        return null;
    return { start, end };
}
async function media(root, row, res, method, rangeHeader) {
    let source;
    try {
        source = await (0, filesystem_1.openOriginal)(root, row.relativePath);
    }
    catch {
        res.sendStatus(404);
        return;
    }
    try {
        if (source.size !== row.byteLength || source.modifiedNs !== row.modifiedNs || source.changedNs !== row.changedNs) {
            res.sendStatus(404);
            return;
        }
        const size = Number(source.size);
        const range = rangeHeader ? parseRange(rangeHeader, size) : null;
        if (rangeHeader && !range) {
            res.set("Content-Range", `bytes */${size}`);
            res.sendStatus(416);
            return;
        }
        res.set({
            "Content-Type": row.mediaFormat === "wav" ? "audio/wav" : "audio/mpeg",
            "Accept-Ranges": "bytes",
            "Content-Length": String(range ? range.end - range.start + 1 : size),
        });
        if (range) {
            res.set("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
            res.status(206);
        }
        if (method === "HEAD") {
            res.end();
            return;
        }
        await (0, promises_1.pipeline)(source.file.createReadStream({ start: range?.start ?? 0,
            end: range?.end ?? size - 1, autoClose: false }), res);
    }
    finally {
        await source.file.close();
    }
}
function createArchiveApp({ db, root }, token) {
    const app = (0, express_1.default)();
    const expected = Buffer.from("Bearer " + token);
    app.disable("x-powered-by");
    const archive = express_1.default.Router();
    app.use("/api/telephony-archive", archive);
    archive.use(async (req, res, next) => {
        res.set({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
        const authorization = Buffer.from(req.get("authorization") ?? "");
        if (authorization.length !== expected.length || !(0, node_crypto_1.timingSafeEqual)(authorization, expected)) {
            res.sendStatus(401);
            return;
        }
        try {
            await (0, filesystem_1.checkRoot)(root);
            const catalog = await db.archiveCatalog.findUnique({ where: { id: 1 } });
            if (!catalog || catalog.revision === 0 || catalog.rootFingerprint !== root.fingerprint) {
                res.sendStatus(503);
                return;
            }
        }
        catch {
            res.sendStatus(503);
            return;
        }
        next();
    });
    archive.get("/inventory", async (req, res) => {
        const { from, to, limit, cursor, beforeLocalAt, beforeId } = req.query;
        const pageSize = limit === undefined ? 100 : Number(limit);
        const explicitBoundary = beforeLocalAt !== undefined || beforeId !== undefined;
        const boundary = cursor === undefined ? readBoundary(beforeLocalAt, beforeId) : decodeCursor(cursor);
        if (typeof from !== "string" || typeof to !== "string" || !(0, config_1.isCivilDate)(from) || !(0, config_1.isCivilDate)(to) ||
            from >= to || (limit !== undefined && (typeof limit !== "string" || !/^\d+$/.test(limit))) ||
            !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1000 ||
            ((cursor !== undefined || explicitBoundary) && !boundary) || (cursor !== undefined && explicitBoundary)) {
            res.sendStatus(400);
            return;
        }
        const rows = await db.archiveRecording.findMany({
            where: {
                localAt: { gte: from + " 00:00:00", lt: to + " 00:00:00" },
                ...(boundary ? { OR: [
                        { localAt: { lt: boundary.localAt } },
                        { localAt: boundary.localAt, id: { lt: boundary.id } },
                    ] } : {}),
            },
            orderBy: [{ localAt: "desc" }, { id: "desc" }],
            take: pageSize + 1,
        });
        const items = rows.slice(0, pageSize).map(publicItem);
        const last = items.at(-1);
        res.json({
            items,
            nextCursor: last && rows.length > pageSize
                ? Buffer.from(last.localAt + "|" + last.id).toString("base64url") : null,
        });
    });
    archive.get("/files/:id/meta", async (req, res) => {
        const id = req.params.id ?? "";
        const row = opaqueId.test(id) ? await db.archiveRecording.findUnique({ where: { id } }) : null;
        if (!row) {
            res.sendStatus(404);
            return;
        }
        res.json(publicItem(row));
    });
    archive.get("/files/:id", async (req, res) => {
        const id = req.params.id ?? "";
        const row = opaqueId.test(id) ? await db.archiveRecording.findUnique({ where: { id } }) : null;
        if (!row) {
            res.sendStatus(404);
            return;
        }
        await media(root, row, res, req.method, req.get("range"));
    });
    app.use((_, _req, res, _next) => {
        if (res.headersSent)
            res.destroy();
        else
            res.sendStatus(503);
    });
    return app;
}
