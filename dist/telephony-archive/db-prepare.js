"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const telephony_archive_1 = require("../../generated/telephony-archive");
const config_1 = require("./config");
async function prepare() {
    const url = (0, config_1.requiredEnv)("TELEPHONY_ARCHIVE_DATABASE_URL");
    if (!url.startsWith("file:"))
        throw new Error("Catálogo do acervo inválido.");
    const db = new telephony_archive_1.PrismaClient({ datasourceUrl: url });
    try {
        await db.$queryRaw `SELECT 1`;
    }
    finally {
        await db.$disconnect();
    }
}
prepare().catch(() => {
    console.error("Não foi possível preparar o catálogo SQLite do acervo.");
    process.exitCode = 1;
});
