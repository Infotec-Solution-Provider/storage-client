"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const telephony_archive_1 = require("../../generated/telephony-archive");
const config_1 = require("./config");
const filesystem_1 = require("./filesystem");
const indexer_1 = require("./indexer");
async function run() {
    const args = process.argv.slice(2);
    const dryRun = args.includes("--dry-run");
    if (args.length > Number(dryRun))
        throw new Error("Use somente --dry-run.");
    const url = (0, config_1.requiredEnv)("TELEPHONY_ARCHIVE_DATABASE_URL");
    if (!url.startsWith("file:"))
        throw new Error("Catálogo do acervo inválido.");
    const root = await (0, filesystem_1.resolveRoot)((0, config_1.requiredEnv)("TELEPHONY_ARCHIVE_ROOT"));
    const db = new telephony_archive_1.PrismaClient({ datasourceUrl: url });
    try {
        const report = await (0, indexer_1.indexArchive)({ db, root }, dryRun);
        console.log(JSON.stringify(report, null, 2));
        if (report.unavailableDirectories)
            process.exitCode = 1;
    }
    finally {
        await db.$disconnect();
    }
}
run().catch(() => {
    console.error("Inventário do acervo não publicado. Confira a raiz aprovada, a migração do catálogo ou outra reindexação em curso.");
    process.exitCode = 1;
});
