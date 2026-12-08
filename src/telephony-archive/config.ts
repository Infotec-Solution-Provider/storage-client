import type { PrismaClient } from "../../generated/telephony-archive";
import type { ArchiveRoot } from "./filesystem";

export type ArchiveConfig = {
  db: PrismaClient;
  root: ArchiveRoot;
};

export function requiredEnv(key: string) {
  const value = process.env[key]?.trim();
  if (!value) throw new Error("Configuração do acervo incompleta.");
  return value;
}

export function isCivilDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

export function isCivilSecond(value: string) {
  return /^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(value) &&
    isCivilDate(value.slice(0, 10));
}
