"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.storageHealth = storageHealth;
const node_crypto_1 = require("node:crypto");
const promises_1 = require("node:fs/promises");
const node_path_1 = require("node:path");
const node_url_1 = require("node:url");
const storage_path_1 = require("./storage-path");
const prisma_1 = __importDefault(require("./prisma"));
const deadlineMs = 1800;
const digest = (value) => (0, node_crypto_1.createHash)("sha256").update(value).digest();
function sqlitePath() {
    const url = process.env["DATABASE_URL"]?.split(/[?#]/, 1)[0];
    if (!url || !url.startsWith("file:") || url === "file::memory:")
        throw new Error("SQLite file unavailable");
    if (url.startsWith("file://") || /^file:\/[a-z]:\//i.test(url))
        return (0, node_url_1.fileURLToPath)(url);
    return (0, node_path_1.resolve)(__dirname, "..", "prisma", decodeURIComponent(url.slice("file:".length)));
}
async function checkDatabase() {
    try {
        if (!(await (0, promises_1.stat)(sqlitePath())).isFile())
            return "failed";
        await prisma_1.default.$queryRaw `SELECT 1 FROM files LIMIT 1`;
        return "ok";
    }
    catch {
        return "failed";
    }
}
async function checkDirectory() {
    try {
        const directory = await (0, promises_1.opendir)(storage_path_1.storageBasePath);
        try {
            await directory.read();
        }
        finally {
            await directory.close();
        }
        return "ok";
    }
    catch (error) {
        return error.code === "ENOENT" ? "not_created" : "failed";
    }
}
function withDeadline(work) {
    return new Promise(resolve => {
        const timer = setTimeout(() => resolve("unknown"), deadlineMs);
        void work.then(value => {
            clearTimeout(timer);
            resolve(value);
        });
    });
}
let databaseWork;
let directoryWork;
async function storageHealth(req, res) {
    res.set("Cache-Control", "no-store, private");
    const expected = process.env["STORAGE_HEALTH_AUTHORIZATION"];
    if (!expected) {
        res.sendStatus(404);
        return;
    }
    const supplied = req.get("authorization");
    if (!supplied || !(0, node_crypto_1.timingSafeEqual)(digest(supplied), digest(expected))) {
        res.sendStatus(401);
        return;
    }
    databaseWork ??= checkDatabase().finally(() => { databaseWork = undefined; });
    directoryWork ??= checkDirectory().finally(() => { directoryWork = undefined; });
    const [database, directory] = await Promise.all([withDeadline(databaseWork), withDeadline(directoryWork)]);
    res.status(database === "ok" && directory === "ok" ? 200 : 503)
        .json({ service: "storage-client", version: 1, database, directory });
}
