import { createHash, timingSafeEqual } from "node:crypto";
import { opendir, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Request, Response } from "express";
import { storageBasePath } from "./storage-path";
import prisma from "./prisma";

type DatabaseState = "ok" | "failed" | "unknown";
type DirectoryState = DatabaseState | "not_created";
const deadlineMs = 1800;
const digest = (value: string) => createHash("sha256").update(value).digest();

function sqlitePath(): string {
    const url = process.env["DATABASE_URL"]?.split(/[?#]/, 1)[0];
    if (!url || !url.startsWith("file:") || url === "file::memory:") throw new Error("SQLite file unavailable");
    if (url.startsWith("file://") || /^file:\/[a-z]:\//i.test(url)) return fileURLToPath(url);
    return resolve(__dirname, "..", "prisma", decodeURIComponent(url.slice("file:".length)));
}

async function checkDatabase(): Promise<DatabaseState> {
    try {
        if (!(await stat(sqlitePath())).isFile()) return "failed";
        await prisma.$queryRaw`SELECT 1 FROM files LIMIT 1`;
        return "ok";
    } catch {
        return "failed";
    }
}

async function checkDirectory(): Promise<DirectoryState> {
    try {
        const directory = await opendir(storageBasePath);
        try {
            await directory.read();
        } finally {
            await directory.close();
        }
        return "ok";
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === "ENOENT" ? "not_created" : "failed";
    }
}

function withDeadline<T>(work: Promise<T>): Promise<T | "unknown"> {
    return new Promise(resolve => {
        const timer = setTimeout(() => resolve("unknown"), deadlineMs);
        void work.then(value => {
            clearTimeout(timer);
            resolve(value);
        });
    });
}

let databaseWork: Promise<DatabaseState> | undefined;
let directoryWork: Promise<DirectoryState> | undefined;

export async function storageHealth(req: Request, res: Response): Promise<void> {
    res.set("Cache-Control", "no-store, private");
    const expected = process.env["STORAGE_HEALTH_AUTHORIZATION"];
    if (!expected) {
        res.sendStatus(404);
        return;
    }
    const supplied = req.get("authorization");
    if (!supplied || !timingSafeEqual(digest(supplied), digest(expected))) {
        res.sendStatus(401);
        return;
    }

    databaseWork ??= checkDatabase().finally(() => { databaseWork = undefined; });
    directoryWork ??= checkDirectory().finally(() => { directoryWork = undefined; });
    const [database, directory] = await Promise.all([withDeadline(databaseWork), withDeadline(directoryWork)]);
    res.status(database === "ok" && directory === "ok" ? 200 : 503)
        .json({ service: "storage-client", version: 1, database, directory });
}
