import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const PROJECT_ROOT = path.resolve(__dirname, '..');

export interface PersistedCredentials {
  baseUrl?: string;
  token?: string;
  privateToken?: string;
  cookie?: string;
  username?: string;
  updatedAt: string;
}

export interface FitMoodleConfig {
  baseUrl: string;
  token?: string;
  username?: string;
  password?: string;
  cookie?: string;
  downloadDir: string;
  credentialsFile: string;
}

function loadDotEnvIfPresent(): void {
  const envPath = path.join(PROJECT_ROOT, '.env');
  if (!fs.existsSync(envPath)) return;
  try {
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined && val !== '') {
        process.env[key] = val;
      }
    }
  } catch {
    // Ignore .env read errors
  }
}

export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function getCredentialsFilePath(): string {
  return path.join(os.homedir(), '.fit-hcmus-mcp', 'credentials.json');
}

export function readPersistedCredentials(): PersistedCredentials | null {
  const filePath = getCredentialsFilePath();
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as PersistedCredentials;
  } catch {
    return null;
  }
}

export function writePersistedCredentials(creds: PersistedCredentials): void {
  const filePath = getCredentialsFilePath();
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(creds, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
}

export function clearPersistedCredentials(): boolean {
  const filePath = getCredentialsFilePath();
  if (!fs.existsSync(filePath)) return false;
  fs.unlinkSync(filePath);
  return true;
}

export function loadConfig(): FitMoodleConfig {
  loadDotEnvIfPresent();
  const persisted = readPersistedCredentials();

  const baseUrl = normalizeBaseUrl(
    process.env.FIT_MOODLE_URL ||
      persisted?.baseUrl ||
      'https://courses.fit.hcmus.edu.vn'
  );

  const downloadDir = path.resolve(
    process.env.FIT_MOODLE_DOWNLOAD_DIR || path.join(PROJECT_ROOT, 'downloads')
  );

  return {
    baseUrl,
    token: process.env.FIT_MOODLE_TOKEN?.trim() || persisted?.token,
    username: process.env.FIT_MOODLE_USERNAME?.trim(),
    password: process.env.FIT_MOODLE_PASSWORD,
    cookie: process.env.FIT_MOODLE_COOKIE?.trim() || persisted?.cookie,
    downloadDir,
    credentialsFile: getCredentialsFilePath(),
  };
}
