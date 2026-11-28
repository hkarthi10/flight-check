import { writeFile } from "node:fs/promises";

export function parseRateMap(input = "") {
  return Object.fromEntries(
    String(input || "")
      .split(",")
      .filter(Boolean)
      .map((part) => {
        const [name, value] = part.split("=");
        return [String(name ?? "").trim(), Number(value)];
      })
      .filter(([name]) => name.length > 0),
  );
}

export function rateForArm(rates, arm) {
  const key = Object.keys(rates).find((k) => k.toLowerCase() === String(arm).toLowerCase());
  return key === undefined ? undefined : rates[key];
}

export function unmatchedRateKeys(rates, arms) {
  const seen = new Set(arms.map((arm) => String(arm).toLowerCase()));
  return Object.keys(rates).filter((key) => !seen.has(key.toLowerCase()));
}

export function initFailureMessage(api, error) {
  const detail = error instanceof Error ? error.message : String(error);
  return `Cannot reach Flagsmith at ${api} (${detail}). Check \`docker ps\`, start Flagsmith, then rerun.`;
}

export function authFailureMessage(status) {
  return `HTTP ${status}: the environment key was rejected. Check FLAGSMITH_ENV_KEY (client-side key), then rerun with --env-key.`;
}

export function buildTallyPayload(flag, event, arms, generatedAt = new Date().toISOString()) {
  return { flag, event, arms, generatedAt };
}

export async function writeTallyJson(path, payload) {
  await writeFile(path, JSON.stringify(payload, null, 2) + "\n", "utf8");
}

export function makeRng(seed) {
  if (seed === undefined) return Math.random;
  let state = Number(seed) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}
