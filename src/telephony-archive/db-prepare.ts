import "dotenv/config";
import { PrismaClient } from "../../generated/telephony-archive";
import { requiredEnv } from "./config";

async function prepare() {
  const url = requiredEnv("TELEPHONY_ARCHIVE_DATABASE_URL");
  if (!url.startsWith("file:")) throw new Error("Catálogo do acervo inválido.");
  const db = new PrismaClient({ datasourceUrl: url });
  try {
    // Open the SQLite file before migrate deploy. The Windows schema engine
    // can fail while creating it through its migration wrapper.
    await db.$queryRaw`SELECT 1`;
  } finally {
    await db.$disconnect();
  }
}

prepare().catch(() => {
  console.error("Não foi possível preparar o catálogo SQLite do acervo.");
  process.exitCode = 1;
});
