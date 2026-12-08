"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requiredEnv = requiredEnv;
exports.isCivilDate = isCivilDate;
exports.isCivilSecond = isCivilSecond;
function requiredEnv(key) {
    const value = process.env[key]?.trim();
    if (!value)
        throw new Error("Configuração do acervo incompleta.");
    return value;
}
function isCivilDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value))
        return false;
    const date = new Date(value + "T00:00:00Z");
    return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}
function isCivilSecond(value) {
    return /^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(value) &&
        isCivilDate(value.slice(0, 10));
}
