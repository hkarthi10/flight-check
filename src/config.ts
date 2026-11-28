import { readFile as fsReadFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type ConfigSource = "flag" | "env" | ".env" | "flight-check.json" | "none";

export interface DoctorConfig {
  apiUrl?: string;
  eventsUrl?: string;
  envKey?: string;
  sources: { apiUrl: ConfigSource; eventsUrl: ConfigSource; envKey: ConfigSource };
}

interface FieldNames {
  flag: string;
  env: string;
  json: string;
}

const FIELDS: Record<keyof DoctorConfig["sources"], FieldNames> = {
  apiUrl: { flag: "api-url", env: "FLAGSMITH_API_URL", json: "apiUrl" },
  eventsUrl: { flag: "events-url", env: "FLAGSMITH_EVENTS_URL", json: "eventsUrl" },
  envKey: { flag: "env-key", env: "FLAGSMITH_ENV_KEY", json: "envKey" },
};

type ReadFile = (path: string, encoding: "utf8") => Promise<string>;

export interface LoadConfigOptions {
  flags?: Record<string, string | boolean>;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  readFile?: ReadFile;
}

function usable(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed && trimmed !== "true" ? trimmed : undefined;
}

export function readDotEnv(cwd: string): Record<string, string> {
  const path = join(cwd, ".env");
  if (!existsSync(path)) return {};
  const names = Object.values(FIELDS).map((f) => f.env);
  if (typeof process.loadEnvFile === "function") {
    const before = new Map(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined));
    let loaded = false;
    try {
      process.loadEnvFile(path);
      loaded = true;
    } catch {
      loaded = false;
    }
    const added: Record<string, string> = {};
    if (loaded) {
      for (const [key, value] of Object.entries(process.env)) {
        if (value !== undefined && !before.has(key) && names.includes(key)) added[key] = value;
      }
    }
    for (const [key, value] of before) process.env[key] = value;
    for (const key of Object.keys(process.env)) if (!before.has(key)) delete process.env[key];
    return loaded ? added : parseDotEnv(readFileSyncFallback(path), names);
  }
  return parseDotEnv(readFileSyncFallback(path), names);
}

function readFileSyncFallback(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

function parseDotEnv(text: string, names: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim().replace(/^export\s+/, "");
    if (!names.includes(key)) continue;
    const value = trimmed
      .slice(eq + 1)
      .trim()
      .replace(/^(['"])(.*)\1$/, "$2");
    if (value) out[key] = value;
  }
  return out;
}

async function readJsonConfig(cwd: string, readFile: ReadFile): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = JSON.parse(await readFile(join(cwd, "flight-check.json"), "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function loadDoctorConfig(opts: LoadConfigOptions = {}): Promise<DoctorConfig> {
  const cwd = opts.cwd ?? process.cwd();
  const env = opts.env ?? process.env;
  const flags = opts.flags ?? {};
  const readFile = opts.readFile ?? fsReadFile;
  const dotenv = readDotEnv(cwd);
  const json = await readJsonConfig(cwd, readFile);
  const config: DoctorConfig = { sources: { apiUrl: "none", eventsUrl: "none", envKey: "none" } };

  for (const key of Object.keys(FIELDS) as (keyof DoctorConfig["sources"])[]) {
    const names = FIELDS[key];
    const candidates: [string | undefined, ConfigSource][] = [
      [usable(flags[names.flag]), "flag"],
      [usable(env[names.env]), "env"],
      [usable(dotenv[names.env]), ".env"],
      [usable(json[names.json]), "flight-check.json"],
    ];
    const found = candidates.find(([value]) => value !== undefined);
    if (found) {
      config[key] = found[0];
      config.sources[key] = found[1];
    }
  }
  return config;
}

export function maskEnvKey(key: string | undefined): string | undefined {
  return key ? `${key.slice(0, 4)}…` : undefined;
}
