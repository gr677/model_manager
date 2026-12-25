/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import 'dotenv/config';
import express, { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { exec, execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import fsp from 'fs/promises';
import os from 'os';
import tls from 'tls';
import https from 'https';
import http from 'http';
import { initialDiagramDocument } from './src/data/seedDiagrams';
import { DiagramDocument, DiagramPage, DiagramVersion, DiagramNode, DiagramEdge, DiagramType } from './src/types/diagram';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const port = parseInt(process.env.PORT || '3000', 10);

app.use(express.json({ limit: '100mb' }));
app.use(express.urlencoded({ limit: '100mb', extended: true }));

// In-memory debug log buffer for inspection and UI display
export interface ServerDebugLogEntry {
  timestamp: string;
  level: 'info' | 'warn' | 'error' | 'success';
  category: string;
  message: string;
  details?: any;
}

const serverDebugLogs: ServerDebugLogEntry[] = [];

export function logDebug(
  level: 'info' | 'warn' | 'error' | 'success',
  category: string,
  message: string,
  details?: any
) {
  const timestamp = new Date().toISOString();
  const entry: ServerDebugLogEntry = { timestamp, level, category, message, details };
  serverDebugLogs.push(entry);
  if (serverDebugLogs.length > 250) serverDebugLogs.shift();

  const prefix = `[${timestamp}] [${category.toUpperCase()}]`;
  if (level === 'error') {
    console.error(`\x1b[31m${prefix} ERROR: ${message}\x1b[0m`, details ? JSON.stringify(details) : '');
  } else if (level === 'warn') {
    console.warn(`\x1b[33m${prefix} WARN: ${message}\x1b[0m`, details ? JSON.stringify(details) : '');
  } else if (level === 'success') {
    console.log(`\x1b[32m${prefix} SUCCESS: ${message}\x1b[0m`, details ? JSON.stringify(details) : '');
  } else {
    console.log(`\x1b[36m${prefix}\x1b[0m ${message}`, details ? JSON.stringify(details) : '');
  }
}

// Global API Request logger middleware
app.use((req, res, next) => {
  if (req.path.startsWith('/api/') && !req.path.includes('/api/debug/logs')) {
    const start = Date.now();
    res.on('finish', () => {
      const duration = Date.now() - start;
      const status = res.statusCode;
      const level = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
      logDebug(level, 'HTTP', `${req.method} ${req.originalUrl} -> ${status} (${duration}ms)`);
    });
  }
  next();
});

// =========================================================================
// SYSTEM CA & CORPORATE PROXY CERTIFICATE SUPPORT FOR GEMINI API
// =========================================================================
let systemCaInitialized = false;
let cachedOsCaCerts: string[] | null = null;
let pendingOsCaPromise: Promise<string[]> | null = null;

function extractPemCerts(pemText: string): string[] {
  const matches = pemText.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
  return matches ? matches.map(m => m.trim()) : [];
}

function readExtraCaFiles(): string[] {
  const certs: string[] = [];
  const candidatePaths = [
    process.env.NODE_EXTRA_CA_CERTS,
    process.env.SSL_CERT_FILE,
    process.env.REQUESTS_CA_BUNDLE,
    ...(process.platform === 'linux'
      ? ['/etc/ssl/certs/ca-certificates.crt', '/etc/pki/tls/certs/ca-bundle.crt', '/etc/ssl/cert.pem']
      : []),
  ].filter((p): p is string => Boolean(p && p.trim()));

  for (const filePath of candidatePaths) {
    try {
      if (fs.existsSync(filePath)) {
        const content = fs.readFileSync(filePath, 'utf-8');
        certs.push(...extractPemCerts(content));
      }
    } catch {
      // Ignore unreadable CA bundle files
    }
  }
  return certs;
}

function initNodeSystemCertificates(): void {
  if (systemCaInitialized) return;
  systemCaInitialized = true;
  try {
    const tlsAny = tls as any;
    if (typeof tlsAny.getCACertificates === 'function' && typeof tlsAny.setDefaultCACertificates === 'function') {
      const merged = new Set<string>([
        ...tlsAny.getCACertificates('default'),
        ...tlsAny.getCACertificates('system'),
        ...tlsAny.getCACertificates('extra'),
        ...readExtraCaFiles(),
      ]);
      tlsAny.setDefaultCACertificates(Array.from(merged));
      logDebug('info', 'TLS', `Initialized Node system CA store (${merged.size} certificates trusted).`);
    }
  } catch (err: any) {
    logDebug('warn', 'TLS', `Could not initialize Node system CA store: ${err?.message || err}`);
  }
}

async function loadOsRootAndIntermediateCAs(): Promise<string[]> {
  if (cachedOsCaCerts) return cachedOsCaCerts;
  if (pendingOsCaPromise) return pendingOsCaPromise;

  pendingOsCaPromise = (async () => {
    const certs = new Set<string>([...tls.rootCertificates, ...readExtraCaFiles()]);
    const tlsAny = tls as any;
    if (typeof tlsAny.getCACertificates === 'function') {
      try {
        for (const c of tlsAny.getCACertificates('default')) certs.add(c);
        for (const c of tlsAny.getCACertificates('system')) certs.add(c);
        for (const c of tlsAny.getCACertificates('extra')) certs.add(c);
      } catch {
        // ignore
      }
    }

    try {
      if (process.platform === 'win32') {
        const psScript = [
          "$stores = @('Cert:\\LocalMachine\\Root','Cert:\\CurrentUser\\Root','Cert:\\LocalMachine\\CA','Cert:\\CurrentUser\\CA');",
          "$ErrorActionPreference = 'SilentlyContinue';",
          'foreach ($s in $stores) {',
          '  Get-ChildItem -Path $s | ForEach-Object {',
          '    if ($_.RawData) {',
          "      $b64 = [Convert]::ToBase64String($_.RawData, 'InsertLineBreaks');",
          '      "-----BEGIN CERTIFICATE-----`n$b64`n-----END CERTIFICATE-----"',
          '    }',
          '  }',
          '}',
        ].join(' ');
        const { stdout } = await execFileAsync(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
          { maxBuffer: 25 * 1024 * 1024, timeout: 12000 }
        );
        for (const pem of extractPemCerts(stdout)) certs.add(pem);
      } else if (process.platform === 'darwin') {
        const keychains = [
          '/System/Library/Keychains/SystemRootCertificates.keychain',
          '/Library/Keychains/System.keychain',
        ];
        for (const kc of keychains) {
          try {
            const { stdout } = await execFileAsync('/usr/bin/security', ['find-certificate', '-a', '-p', kc], {
              maxBuffer: 25 * 1024 * 1024,
              timeout: 12000,
            });
            for (const pem of extractPemCerts(stdout)) certs.add(pem);
          } catch {
            // ignore missing keychain
          }
        }
      }
    } catch (err: any) {
      logDebug('warn', 'TLS', `OS CA export fallback failed: ${err?.message || err}`);
    }

    const list = Array.from(certs);
    cachedOsCaCerts = list;
    if (typeof tlsAny.setDefaultCACertificates === 'function') {
      try {
        tlsAny.setDefaultCACertificates(list);
      } catch {
        // ignore
      }
    }
    logDebug('info', 'TLS', `Loaded ${list.length} OS root & intermediate CA certificates.`);
    return list;
  })();

  try {
    return await pendingOsCaPromise;
  } finally {
    pendingOsCaPromise = null;
  }
}

function createCaAwareFetch(caCerts: string[]): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<globalThis.Response> => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(urlStr);
    const isHttps = url.protocol === 'https:';
    const method = (init?.method || 'GET').toUpperCase();

    const normalizedHeaders: Record<string, string> = {};
    if (init?.headers) {
      if (init.headers instanceof Headers) {
        init.headers.forEach((v, k) => {
          normalizedHeaders[k] = v;
        });
      } else if (Array.isArray(init.headers)) {
        for (const [k, v] of init.headers) {
          normalizedHeaders[k] = v;
        }
      } else {
        for (const [k, v] of Object.entries(init.headers)) {
          if (v !== undefined) normalizedHeaders[k] = String(v);
        }
      }
    }

    let bodyBuffer: Buffer | undefined;
    if (init?.body !== undefined && init?.body !== null) {
      let buf: Buffer;
      if (typeof init.body === 'string') {
        buf = Buffer.from(init.body, 'utf-8');
      } else if (Buffer.isBuffer(init.body)) {
        buf = init.body;
      } else if (init.body instanceof ArrayBuffer) {
        buf = Buffer.from(init.body);
      } else if (ArrayBuffer.isView(init.body)) {
        buf = Buffer.from(init.body.buffer, init.body.byteOffset, init.body.byteLength);
      } else {
        buf = Buffer.from(String(init.body), 'utf-8');
      }
      bodyBuffer = buf;
      if (!normalizedHeaders['content-length'] && !normalizedHeaders['Content-Length']) {
        normalizedHeaders['Content-Length'] = String(buf.byteLength);
      }
    }

    return new Promise<globalThis.Response>((resolve, reject) => {
      const transport = isHttps ? https : http;
      const req = transport.request(
        {
          protocol: url.protocol,
          hostname: url.hostname,
          port: url.port ? Number(url.port) : isHttps ? 443 : 80,
          path: `${url.pathname}${url.search}`,
          method,
          headers: normalizedHeaders,
          ...(isHttps ? { ca: caCerts } : {}),
        },
        res => {
          const chunks: Buffer[] = [];
          res.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
          res.on('end', () => {
            const status = res.statusCode || 200;
            const outHeaders = new Headers();
            for (const [k, v] of Object.entries(res.headers)) {
              if (Array.isArray(v)) {
                v.forEach(item => outHeaders.append(k, item));
              } else if (v !== undefined) {
                outHeaders.set(k, v);
              }
            }
            const rawBody = Buffer.concat(chunks);
            const responseBody = status === 204 || status === 304 || method === 'HEAD' ? null : rawBody;
            resolve(
              new globalThis.Response(responseBody, {
                status,
                statusText: res.statusMessage || '',
                headers: outHeaders,
              })
            );
          });
        }
      );

      if (init?.signal) {
        if (init.signal.aborted) {
          req.destroy(new DOMException('The operation was aborted', 'AbortError'));
          return;
        }
        const onAbort = () => {
          req.destroy(new DOMException('The operation was aborted', 'AbortError'));
        };
        init.signal.addEventListener('abort', onAbort, { once: true });
        req.on('close', () => init.signal?.removeEventListener('abort', onAbort));
      }

      req.on('error', err => {
        reject(new TypeError('fetch failed', { cause: err }));
      });

      if (bodyBuffer) req.write(bodyBuffer);
      req.end();
    });
  };
}

function isTlsCertError(err: any): boolean {
  const code = String(err?.cause?.code || err?.code || '').toUpperCase();
  const msg = `${err?.message || ''} ${err?.cause?.message || ''}`.toUpperCase();
  return [
    'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
    'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    'SELF_SIGNED_CERT_IN_CHAIN',
    'DEPTH_ZERO_SELF_SIGNED_CERT',
    'CERT_UNTRUSTED',
  ].some(c => code.includes(c) || msg.includes(c));
}

function isFastSameModelRetryableError(err: any, elapsedMs: number): boolean {
  if (elapsedMs >= 10000) return false;
  const status = Number(err?.status || err?.code || 0);
  // 503 (high demand / overloaded) and 429 (rate limit) should fail over immediately to the next model
  if (status === 429 || status === 503) return false;
  if (status >= 500) return true;
  const msg = String(err?.message || '').toLowerCase();
  const causeCode = String(err?.cause?.code || '').toUpperCase();
  if (msg.includes('abort') || msg.includes('timeout')) return false;
  return (
    msg.includes('fetch failed') ||
    msg.includes('econnreset') ||
    ['ECONNRESET', 'EAI_AGAIN'].includes(causeCode)
  );
}

function describeGeminiError(err: any): string {
  const msg = String(err?.message || err || 'Unknown Gemini error');
  const causeCode = err?.cause?.code ? String(err.cause.code) : '';
  const causeMsg = err?.cause?.message ? String(err.cause.message) : '';
  if (isTlsCertError(err)) {
    const detail = [causeCode, causeMsg].filter(Boolean).join(': ') || msg;
    return `TLS certificate verification failed (${detail}). If you are behind a corporate SSL proxy, set NODE_EXTRA_CA_CERTS to your proxy root CA .pem file and restart the server.`;
  }
  if (/abort|timeout|etimedout/i.test(msg) || ['UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'ETIMEDOUT'].includes(causeCode.toUpperCase())) {
    return 'Gemini API request timed out due to model latency. Please try again.';
  }
  if (/fetch failed/i.test(msg)) {
    const causeDetail = [causeCode, causeMsg].filter(Boolean).join(': ');
    return causeDetail
      ? `Network request to Gemini API failed (${causeDetail}). Please check internet/proxy connectivity or try again.`
      : 'Network request to Gemini API failed (connection reset or timed out). Please try again.';
  }
  return causeMsg && !msg.includes(causeMsg) ? `${msg} (${causeMsg})` : msg;
}

async function generateWithGeminiFallback(opts: {
  apiKey: string;
  models: Array<{ name: string; useLowThinking?: boolean; timeoutMs?: number }>;
  contents: string;
  config: Record<string, any>;
  contextLabel: string;
  abortSignal?: AbortSignal;
}): Promise<any> {
  initNodeSystemCertificates();
  let activeCaCerts: string[] | null = cachedOsCaCerts;
  const shouldUseCustomCaFetch = () =>
    Boolean(activeCaCerts && typeof (tls as any).setDefaultCACertificates !== 'function');

  const createClient = (timeoutMs: number, forceCustomCa = false) =>
    new GoogleGenAI({
      apiKey: opts.apiKey,
      httpOptions: {
        timeout: timeoutMs,
        ...((forceCustomCa || shouldUseCustomCaFetch()) && activeCaCerts
          ? { fetch: createCaAwareFetch(activeCaCerts) }
          : {}),
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

  let lastError: any = null;
  let attemptedOsCaLoad = false;
  let forceCustomCa = false;

  for (let modelIdx = 0; modelIdx < opts.models.length; modelIdx++) {
    if (opts.abortSignal?.aborted) {
      throw new Error('Request cancelled by client.');
    }

    const modelSpec = opts.models[modelIdx];
    const hasNextModel = modelIdx < opts.models.length - 1;
    const modelTimeoutMs = modelSpec.timeoutMs ?? (hasNextModel ? 24000 : 45000);
    let ai = createClient(modelTimeoutMs, forceCustomCa);

    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (opts.abortSignal?.aborted) {
        throw new Error('Request cancelled by client.');
      }

      const attemptStart = Date.now();
      try {
        logDebug(
          'info',
          'GEMINI_AI',
          `Attempting model ${modelSpec.name} (attempt ${attempt}/${maxAttempts}, timeout ${modelTimeoutMs}ms) for ${opts.contextLabel}...`
        );
        const modelConfig = {
          ...opts.config,
          ...(modelSpec.useLowThinking
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
          ...(opts.abortSignal ? { abortSignal: opts.abortSignal } : {}),
        };
        const response = await ai.models.generateContent({
          model: modelSpec.name,
          contents: opts.contents,
          config: modelConfig,
        });
        if (response && response.text) {
          return response;
        }
      } catch (err: any) {
        lastError = err;
        const elapsedMs = Date.now() - attemptStart;
        logDebug(
          'warn',
          'GEMINI_AI',
          `Model ${modelSpec.name} (attempt ${attempt}/${maxAttempts}, ${elapsedMs}ms) failed for ${opts.contextLabel}: ${describeGeminiError(err)}`
        );

        if (opts.abortSignal?.aborted) {
          throw new Error('Request cancelled by client.');
        }

        if (isTlsCertError(err) && !attemptedOsCaLoad) {
          attemptedOsCaLoad = true;
          logDebug('info', 'TLS', 'Detected TLS issuer cert error; exporting OS root & intermediate CA certificates and retrying...');
          activeCaCerts = await loadOsRootAndIntermediateCAs();
          forceCustomCa = true;
          ai = createClient(modelTimeoutMs, true);
          if (attempt === maxAttempts) {
            try {
              const retryResp = await ai.models.generateContent({
                model: modelSpec.name,
                contents: opts.contents,
                config: {
                  ...opts.config,
                  ...(modelSpec.useLowThinking
                    ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                    : {}),
                  ...(opts.abortSignal ? { abortSignal: opts.abortSignal } : {}),
                },
              });
              if (retryResp && retryResp.text) return retryResp;
            } catch (retryErr: any) {
              lastError = retryErr;
            }
          }
          continue;
        }

        if (attempt < maxAttempts && isFastSameModelRetryableError(err, elapsedMs)) {
          await new Promise(resolve => setTimeout(resolve, 600 * attempt));
          continue;
        }
        // Fail over immediately to next model on 503/429/timeout/slow failure
        break;
      }
    }
  }

  if (lastError) {
    throw new Error(describeGeminiError(lastError));
  }
  throw new Error(`No response from Gemini API models for ${opts.contextLabel}.`);
}

// Server-side physical disk storage configurations
const FALLBACK_STORAGE_DIR = path.join(__dirname, 'storage_data');
const DEFAULT_CONFIGURED_ROOT = 'c:/omnimind';

export interface PersistentSettings {
  rootDir: string;
  theme?: string;
  gridStyle?: string;
  gridSize?: number;
  snapToGrid?: boolean;
  showHoverTooltips?: boolean;
  showCollaborators?: boolean;
  autoSaveInterval?: string;
  defaultConnectorType?: string;
  activeWorkspaceId?: string;
  activeDiagramFilename?: string;
  updatedAt?: string;
  [key: string]: any;
}

// Location 1: User Home profile (~/.mind_suite/config.json or %USERPROFILE%\.mind_suite\config.json)
// CRITICAL: Lives outside the Git repository so git pull/checkout/updates NEVER overwrite it!
function getUserConfigFilePath(): string {
  return path.join(os.homedir(), '.mind_suite', 'config.json');
}

// Location 2: Windows %APPDATA%\mind_suite\config.json (if on Windows)
function getAppDataConfigFilePath(): string | null {
  if (process.env.APPDATA) {
    return path.join(process.env.APPDATA, 'mind_suite', 'config.json');
  }
  return null;
}

// Location 3: Local project untracked fallback (settings.local.json, in .gitignore)
function getLocalConfigFilePath(): string {
  return path.join(__dirname, 'settings.local.json');
}

// Location 4: Legacy text fallback (.storage_root.txt, in .gitignore)
function getLegacyConfigFilePath(): string {
  return path.join(__dirname, '.storage_root.txt');
}

function getPersistentSettings(): PersistentSettings {
  // 1. Environment variable override has highest precedence
  const envRoot = (
    process.env.MIND_SUITE_ROOT_DIR ||
    process.env.STORAGE_ROOT_DIR ||
    process.env.OMNIMIND_ROOT_DIR ||
    ''
  ).trim();

  let loaded: Partial<PersistentSettings> = {};

  // 2. Primary External: User Home profile (~/.mind_suite/config.json) - OUTSIDE GIT REPO
  const userFile = getUserConfigFilePath();
  if (fs.existsSync(userFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(userFile, 'utf-8'));
      if (parsed && typeof parsed === 'object') {
        loaded = { ...loaded, ...parsed };
      }
    } catch (err) {
      console.warn('[PersistentSettings] Error reading user home config:', err);
    }
  }

  // 3. Windows %APPDATA%
  const appDataFile = getAppDataConfigFilePath();
  if (appDataFile && fs.existsSync(appDataFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(appDataFile, 'utf-8'));
      if (parsed && typeof parsed === 'object') {
        loaded = { ...loaded, ...parsed };
      }
    } catch (err) {}
  }

  // 4. Local untracked project config (settings.local.json & .storage_root.txt)
  const localFile = getLocalConfigFilePath();
  if (fs.existsSync(localFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(localFile, 'utf-8'));
      if (parsed && typeof parsed === 'object') {
        loaded = { ...loaded, ...parsed };
      }
    } catch (err) {}
  }

  const legacyFile = getLegacyConfigFilePath();
  if (!loaded.rootDir && fs.existsSync(legacyFile)) {
    try {
      const txt = fs.readFileSync(legacyFile, 'utf-8').trim();
      if (txt) loaded.rootDir = txt;
    } catch (err) {}
  }

  // 5. Data Directory itself (<rootDir>/.mind_suite_settings.json)
  const candidateRoot = envRoot || loaded.rootDir || DEFAULT_CONFIGURED_ROOT;
  try {
    const rootSettingsFile = path.join(candidateRoot, '.mind_suite_settings.json');
    if (fs.existsSync(rootSettingsFile)) {
      const parsed = JSON.parse(fs.readFileSync(rootSettingsFile, 'utf-8'));
      if (parsed && typeof parsed === 'object') {
        loaded = { ...loaded, ...parsed };
      }
    }
  } catch (err) {}

  // Apply environment override if provided
  if (envRoot) {
    loaded.rootDir = envRoot;
  } else if (!loaded.rootDir) {
    loaded.rootDir = DEFAULT_CONFIGURED_ROOT;
  }

  return {
    rootDir: loaded.rootDir || DEFAULT_CONFIGURED_ROOT,
    theme: loaded.theme || 'dark',
    gridStyle: (loaded.gridStyle as any) || 'dots',
    gridSize: loaded.gridSize || 48,
    snapToGrid: loaded.snapToGrid !== false,
    showHoverTooltips: loaded.showHoverTooltips !== false,
    showCollaborators: loaded.showCollaborators === true,
    autoSaveInterval: (loaded.autoSaveInterval as any) || 'instant',
    defaultConnectorType: (loaded.defaultConnectorType as any) || 'orthogonal',
    ...loaded,
  };
}

function savePersistentSettings(updates: Partial<PersistentSettings>): {
  settings: PersistentSettings;
  savedLocations: string[];
} {
  const current = getPersistentSettings();
  const merged: PersistentSettings = {
    ...current,
    ...updates,
    updatedAt: new Date().toISOString(),
  };

  if (merged.rootDir) {
    merged.rootDir = merged.rootDir.trim();
  }

  const savedLocations: string[] = [];

  // 1. Primary: Save to User Home directory (~/.mind_suite/config.json)
  // This is completely OUTSIDE the git repository - SURVIVES GIT PULLS & APP UPDATES!
  try {
    const userDir = path.dirname(getUserConfigFilePath());
    if (!fs.existsSync(userDir)) {
      fs.mkdirSync(userDir, { recursive: true });
    }
    const userFile = getUserConfigFilePath();
    fs.writeFileSync(userFile, JSON.stringify(merged, null, 2), 'utf-8');
    savedLocations.push(userFile);
    logDebug('info', 'PERSISTENCE', `Settings permanently saved outside git in: ${userFile}`);
  } catch (err: any) {
    console.warn('[PersistentSettings] Failed to write user home config:', err.message);
  }

  // 2. Secondary: Windows %APPDATA%
  const appDataFile = getAppDataConfigFilePath();
  if (appDataFile) {
    try {
      const appDataDir = path.dirname(appDataFile);
      if (!fs.existsSync(appDataDir)) {
        fs.mkdirSync(appDataDir, { recursive: true });
      }
      fs.writeFileSync(appDataFile, JSON.stringify(merged, null, 2), 'utf-8');
      savedLocations.push(appDataFile);
    } catch (err: any) {}
  }

  // 3. Tertiary: Save directly inside the configured data storage directory (e.g. C:\omnimind\.mind_suite_settings.json)
  try {
    const dataRoot = getPhysicalStorageDir();
    if (fs.existsSync(dataRoot)) {
      const dataFile = path.join(dataRoot, '.mind_suite_settings.json');
      fs.writeFileSync(dataFile, JSON.stringify(merged, null, 2), 'utf-8');
      savedLocations.push(dataFile);
    }
  } catch (err: any) {}

  // 4. Quaternary: Local project untracked fallbacks (in .gitignore)
  try {
    const localFile = getLocalConfigFilePath();
    fs.writeFileSync(localFile, JSON.stringify(merged, null, 2), 'utf-8');
    savedLocations.push(localFile);
  } catch (err: any) {}

  try {
    const legacyFile = getLegacyConfigFilePath();
    fs.writeFileSync(legacyFile, merged.rootDir, 'utf-8');
    savedLocations.push(legacyFile);
  } catch (err: any) {}

  // Invalidate cached effective directory so next call picks up any changed rootDir
  effectiveStorageDir = null;

  return {
    settings: merged,
    savedLocations,
  };
}

function getConfiguredRootDir(): string {
  try {
    const settings = getPersistentSettings();
    if (settings.rootDir) return settings.rootDir;
  } catch (err) {
    console.warn('[Storage] Error reading persistent config:', err);
  }
  return DEFAULT_CONFIGURED_ROOT;
}

function setConfiguredRootDir(newPath: string): string {
  try {
    const trimmed = (newPath || DEFAULT_CONFIGURED_ROOT).trim();
    savePersistentSettings({ rootDir: trimmed });
    return trimmed;
  } catch (err) {
    console.error('[Storage] Error saving rootDir:', err);
    return DEFAULT_CONFIGURED_ROOT;
  }
}

function normalizeToWindowsPath(inputPath: string): string {
  let p = (inputPath || DEFAULT_CONFIGURED_ROOT).trim().replace(/\/+/g, '\\').replace(/\\+$/, '');
  if (/^[a-z]:\\/i.test(p)) {
    p = p.charAt(0).toUpperCase() + p.slice(1);
  }
  return p;
}

// When running on Windows (e.g. C:\GIT\mind_suite), save DIRECTLY to C:\omnimind!
// When running in a Linux/cloud container, or if Windows non-admin permissions deny C:\, fallback to local storage_data directory
let effectiveStorageDir: string | null = null;

function getPhysicalStorageDir(): string {
  if (effectiveStorageDir) return effectiveStorageDir;
  const configured = getConfiguredRootDir();
  if (process.platform === 'win32') {
    return normalizeToWindowsPath(configured);
  }
  // If configured is a Windows drive letter on non-Windows host:
  if (/^[a-zA-Z]:/i.test(configured)) {
    return FALLBACK_STORAGE_DIR;
  }
  return configured;
}

function sanitizeName(name: string): string {
  return (name || '').replace(/[^a-zA-Z0-9._-]/g, '_');
}

function toWindowsPath(base: string, workspace: string, filename: string): string {
  const normBase = normalizeToWindowsPath(base || DEFAULT_CONFIGURED_ROOT);
  return `${normBase}\\${workspace}\\data\\${filename}`;
}

// Ensure storage directories and default workspace with data/root.json exist on disk
async function initStorageOnDisk() {
  let storageDir = getPhysicalStorageDir();
  try {
    await fsp.mkdir(storageDir, { recursive: true });
    // Verify write permissions with a temporary probe
    const probeFile = path.join(storageDir, '.write_probe');
    await fsp.writeFile(probeFile, 'ok', 'utf-8');
    await fsp.unlink(probeFile).catch(() => {});
  } catch (err: any) {
    if (storageDir !== FALLBACK_STORAGE_DIR) {
      logDebug(
        'warn',
        'STORAGE',
        `Permission or path issue writing to configured root "${storageDir}" (${err.code || err.message}). Gracefully falling back to local "${FALLBACK_STORAGE_DIR}"`
      );
      effectiveStorageDir = FALLBACK_STORAGE_DIR;
      storageDir = FALLBACK_STORAGE_DIR;
      await fsp.mkdir(storageDir, { recursive: true });
    }
  }

  try {
    const entries = await fsp.readdir(storageDir, { withFileTypes: true });
    const existingDirs = entries.filter(e => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('$'));

    // Only initialize default workspace1 if the storage root is completely empty
    if (existingDirs.length === 0) {
      const ws1Dir = path.join(storageDir, 'workspace1');
      const ws1DataDir = path.join(ws1Dir, 'data');
      const ws1ImagesDir = path.join(ws1Dir, 'images');
      await fsp.mkdir(ws1DataDir, { recursive: true });
      await fsp.mkdir(ws1ImagesDir, { recursive: true });
      const rootFileInData = path.join(ws1DataDir, 'root.json');
      await fsp.writeFile(rootFileInData, JSON.stringify(initialDiagramDocument, null, 2), 'utf-8');
      logDebug('success', 'STORAGE', `Initialized default workspace1/data/root.json and workspace1/images in empty root: ${storageDir}`);
    } else {
      // Ensure existing workspaces have their data/ and images/ directory and root.json
      for (const dir of existingDirs) {
        const wsPath = path.join(storageDir, dir.name);
        const dataPath = path.join(wsPath, 'data');
        const imagesPath = path.join(wsPath, 'images');
        await fsp.mkdir(dataPath, { recursive: true });
        await fsp.mkdir(imagesPath, { recursive: true });
        const rootInParent = path.join(wsPath, 'root.json');
        const rootInData = path.join(dataPath, 'root.json');
        if (fs.existsSync(rootInParent) && !fs.existsSync(rootInData)) {
          await fsp.copyFile(rootInParent, rootInData);
        }
      }
    }
  } catch (err: any) {
    logDebug('error', 'STORAGE', `Error initializing disk storage at ${storageDir}: ${err.message}`, err.stack);
  }
}

// In-memory document storage initialized with multi-page diagrams
const documents: Map<string, DiagramDocument> = new Map();
documents.set(initialDiagramDocument.id, JSON.parse(JSON.stringify(initialDiagramDocument)));

// REST API Endpoints

// OpenAPI specification document
app.get('/api/openapi.json', (req: Request, res: Response) => {
  res.json({
    openapi: '3.0.0',
    info: {
      title: 'OmniModel Studio REST API',
      version: '1.0.0',
      description: 'Programmatic REST API for querying, updating, and synchronizing multi-page diagrams (ERD, BPMN, UML, DFD, IDEF0, CEQA, Gantt, PERT).',
    },
    paths: {
      '/api/diagrams': {
        get: { summary: 'List all diagrams' },
        post: { summary: 'Create new diagram' },
      },
      '/api/diagrams/{id}': {
        get: { summary: 'Get complete diagram JSON document' },
        put: { summary: 'Update diagram document' },
      },
      '/api/diagrams/{id}/pages': {
        get: { summary: 'List all pages in diagram' },
        post: { summary: 'Add a new page or sub-process' },
      },
      '/api/diagrams/{id}/pages/{pageId}': {
        get: { summary: 'Get specific page nodes & edges' },
        put: { summary: 'Update specific page nodes & edges' },
        delete: { summary: 'Delete page' },
      },
      '/api/diagrams/{id}/versions': {
        get: { summary: 'Get version history commits' },
        post: { summary: 'Create a named version snapshot' },
      },
      '/api/diagrams/{id}/versions/{versionId}/restore': {
        post: { summary: 'Restore a previous version snapshot' },
      },
      '/api/sync': {
        post: { summary: 'Batch offline synchronization with conflict resolution' },
      },
    },
  });
});

// List all diagrams
app.get('/api/diagrams', (req: Request, res: Response) => {
  const list = Array.from(documents.values()).map(doc => ({
    id: doc.id,
    name: doc.name,
    pageCount: doc.pages.length,
    versionCount: doc.versions.length,
    updatedAt: doc.updatedAt,
    activePageId: doc.activePageId,
  }));
  res.json(list);
});

// Get a single diagram
app.get('/api/diagrams/:id', (req: Request, res: Response) => {
  const doc = documents.get(req.params.id);
  if (!doc) {
    return res.status(404).json({ error: 'Diagram not found' });
  }
  res.json(doc);
});

// Create new diagram
app.post('/api/diagrams', (req: Request, res: Response) => {
  const newDoc: DiagramDocument = {
    id: `doc-${Date.now()}`,
    name: req.body.name || 'Untitled Diagram Suite',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    activePageId: 'page-1',
    settings: {
      gridSnap: true,
      showGrid: true,
      theme: 'dark',
      showMinimap: true,
    },
    versions: [],
    pages: [
      {
        id: 'page-1',
        title: 'Main Flow',
        diagramType: 'generic',
        nodes: [],
        edges: [],
        viewport: { x: 50, y: 50, zoom: 1 },
      },
    ],
    ...req.body,
  };
  documents.set(newDoc.id, newDoc);
  res.status(201).json(newDoc);
});

// Update an entire diagram
app.put('/api/diagrams/:id', (req: Request, res: Response) => {
  const existing = documents.get(req.params.id);
  if (!existing) {
    return res.status(404).json({ error: 'Diagram not found' });
  }

  const updated: DiagramDocument = {
    ...existing,
    ...req.body,
    id: req.params.id,
    updatedAt: new Date().toISOString(),
  };
  documents.set(req.params.id, updated);
  res.json(updated);
});

// Get pages of a diagram
app.get('/api/diagrams/:id/pages', (req: Request, res: Response) => {
  const doc = documents.get(req.params.id);
  if (!doc) return res.status(404).json({ error: 'Diagram not found' });
  res.json(doc.pages);
});

// Get a specific page
app.get('/api/diagrams/:id/pages/:pageId', (req: Request, res: Response) => {
  const doc = documents.get(req.params.id);
  if (!doc) return res.status(404).json({ error: 'Diagram not found' });
  const page = doc.pages.find(p => p.id === req.params.pageId);
  if (!page) return res.status(404).json({ error: 'Page not found' });
  res.json(page);
});

// Create a page
app.post('/api/diagrams/:id/pages', (req: Request, res: Response) => {
  const doc = documents.get(req.params.id);
  if (!doc) return res.status(404).json({ error: 'Diagram not found' });

  const newPage: DiagramPage = {
    id: req.body.id || `page-${Date.now()}`,
    title: req.body.title || 'New Page',
    diagramType: req.body.diagramType || 'flowchart',
    parentId: req.body.parentId,
    description: req.body.description || '',
    nodes: req.body.nodes || [],
    edges: req.body.edges || [],
    viewport: { x: 50, y: 50, zoom: 1 },
  };

  doc.pages.push(newPage);
  doc.updatedAt = new Date().toISOString();
  documents.set(doc.id, doc);
  res.status(201).json(newPage);
});

// Update a specific page
app.put('/api/diagrams/:id/pages/:pageId', (req: Request, res: Response) => {
  const doc = documents.get(req.params.id);
  if (!doc) return res.status(404).json({ error: 'Diagram not found' });

  const pageIndex = doc.pages.findIndex(p => p.id === req.params.pageId);
  if (pageIndex === -1) return res.status(404).json({ error: 'Page not found' });

  doc.pages[pageIndex] = {
    ...doc.pages[pageIndex],
    ...req.body,
    id: req.params.pageId,
  };
  doc.updatedAt = new Date().toISOString();
  documents.set(doc.id, doc);
  res.json(doc.pages[pageIndex]);
});

// Delete a page
app.delete('/api/diagrams/:id/pages/:pageId', (req: Request, res: Response) => {
  const doc = documents.get(req.params.id);
  if (!doc) return res.status(404).json({ error: 'Diagram not found' });

  if (doc.pages.length <= 1) {
    return res.status(400).json({ error: 'Cannot delete the only page in a diagram' });
  }

  doc.pages = doc.pages.filter(p => p.id !== req.params.pageId);
  if (doc.activePageId === req.params.pageId) {
    doc.activePageId = doc.pages[0].id;
  }
  doc.updatedAt = new Date().toISOString();
  documents.set(doc.id, doc);
  res.json({ success: true, activePageId: doc.activePageId });
});

// Get version history
app.get('/api/diagrams/:id/versions', (req: Request, res: Response) => {
  const doc = documents.get(req.params.id);
  if (!doc) return res.status(404).json({ error: 'Diagram not found' });
  res.json(doc.versions);
});

// Commit a new version snapshot
app.post('/api/diagrams/:id/versions', (req: Request, res: Response) => {
  const doc = documents.get(req.params.id);
  if (!doc) return res.status(404).json({ error: 'Diagram not found' });

  const nextVer = (doc.versions.length ? Math.max(...doc.versions.map(v => v.versionNumber)) : 0) + 1;
  const newVersion: DiagramVersion = {
    id: `ver-${Date.now()}`,
    versionNumber: nextVer,
    name: req.body.name || `v${nextVer}.0 Release`,
    description: req.body.description || 'Snapshot commit',
    createdAt: new Date().toISOString(),
    createdBy: req.body.createdBy || 'Admin User',
    changesSummary: req.body.changesSummary || 'Model update committed',
    snapshot: {
      pages: JSON.parse(JSON.stringify(doc.pages)),
      activePageId: doc.activePageId,
    },
  };

  doc.versions.unshift(newVersion);
  doc.updatedAt = new Date().toISOString();
  documents.set(doc.id, doc);
  res.status(201).json(newVersion);
});

// Restore version
app.post('/api/diagrams/:id/versions/:versionId/restore', (req: Request, res: Response) => {
  const doc = documents.get(req.params.id);
  if (!doc) return res.status(404).json({ error: 'Diagram not found' });

  const version = doc.versions.find(v => v.id === req.params.versionId);
  if (!version) return res.status(404).json({ error: 'Version not found' });

  doc.pages = JSON.parse(JSON.stringify(version.snapshot.pages));
  doc.activePageId = version.snapshot.activePageId;
  doc.updatedAt = new Date().toISOString();
  documents.set(doc.id, doc);
  res.json({ success: true, restoredVersion: version.name, doc });
});

// Batch offline sync endpoint
app.post('/api/sync', (req: Request, res: Response) => {
  const { documentId, mutations, clientTimestamp } = req.body;
  const doc = documents.get(documentId);
  if (!doc) {
    return res.status(404).json({ error: 'Document not found for sync' });
  }

  // Apply mutations in order
  let appliedCount = 0;
  if (Array.isArray(mutations)) {
    for (const item of mutations) {
      if (item.action === 'UPDATE_PAGE' && item.payload?.pageId) {
        const pageIdx = doc.pages.findIndex(p => p.id === item.payload.pageId);
        if (pageIdx !== -1) {
          doc.pages[pageIdx] = { ...doc.pages[pageIdx], ...item.payload.data };
          appliedCount++;
        }
      } else if (item.action === 'CREATE_PAGE' && item.payload) {
        doc.pages.push(item.payload);
        appliedCount++;
      }
    }
  }

  doc.updatedAt = new Date().toISOString();
  documents.set(documentId, doc);

  res.json({
    synced: true,
    appliedMutations: appliedCount,
    serverTimestamp: new Date().toISOString(),
    latestDocument: doc,
  });
});

// Export diagram
app.get('/api/export/:id', (req: Request, res: Response) => {
  const doc = documents.get(req.params.id);
  if (!doc) return res.status(404).json({ error: 'Diagram not found' });

  const format = req.query.format || 'json';
  if (format === 'json') {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${doc.name.toLowerCase().replace(/[^a-z0-9]/g, '-')}.json"`);
    return res.json(doc);
  }

  // Fallback json
  res.json(doc);
});

// GitHub Integration Endpoints

// Check git status & commits
app.get('/api/github/status', async (req: Request, res: Response) => {
  try {
    const { stdout: status } = await execAsync('git status -s');
    const { stdout: branch } = await execAsync('git branch --show-current || echo main');
    const { stdout: commits } = await execAsync('git log -n 5 --oneline || echo "Initial commit"');
    const { stdout: remote } = await execAsync('git remote -v || echo ""');

    res.json({
      initialized: true,
      branch: branch.trim(),
      changes: status.trim() ? status.trim().split('\n') : [],
      recentCommits: commits.trim().split('\n'),
      remote: remote.trim(),
      targetRepo: 'https://github.com/gr677/mind_suite.git',
    });
  } catch (err: any) {
    res.json({
      initialized: false,
      error: err.message,
      targetRepo: 'https://github.com/gr677/mind_suite.git',
    });
  }
});

// Push to GitHub using Personal Access Token
app.post('/api/github/push', async (req: Request, res: Response) => {
  const { token, repoUrl = 'https://github.com/gr677/mind_suite.git' } = req.body;
  if (!token) {
    return res.status(400).json({ error: 'GitHub Personal Access Token is required to authenticate push.' });
  }

  try {
    const cleanUrl = repoUrl.replace(/^https:\/\//, '');
    const authUrl = `https://${encodeURIComponent(token.trim())}@${cleanUrl}`;

    // Ensure all changes are staged and committed
    await execAsync('git config user.name "gr677" && git config user.email "gordon.robb@gmail.com"');
    await execAsync('git add .');
    await execAsync('git commit -m "feat: complete Mind Suite enterprise diagramming suite" || true');
    await execAsync('git branch -M main');

    // Run push
    const { stdout, stderr } = await execAsync(`git push -u "${authUrl}" main --force`);

    res.json({
      success: true,
      message: 'Successfully pushed codebase to https://github.com/gr677/mind_suite.git!',
      output: (stdout || stderr || 'Pushed successfully.').replace(new RegExp(token, 'g'), '***'),
    });
  } catch (err: any) {
    const safeError = err.message ? err.message.replace(new RegExp(token, 'g'), '***') : 'Git push error';
    res.status(500).json({
      error: safeError,
      hint: 'Verify that your GitHub token has the "repo" (or Contents: Read and write) scope enabled.',
    });
  }
});

// Pull from public GitHub repository (public repos allow unauthenticated pulls)
app.post('/api/github/pull', async (req: Request, res: Response) => {
  const { repoUrl = 'https://github.com/gr677/mind_suite.git' } = req.body;
  try {
    const { stdout, stderr } = await execAsync(`git pull "${repoUrl}" main --no-rebase || git pull "${repoUrl}" main`);
    res.json({
      success: true,
      message: 'Successfully pulled latest changes from GitHub repository!',
      output: stdout || stderr || 'Already up to date.',
    });
  } catch (err: any) {
    res.status(500).json({
      error: err.message || 'Failed to pull from GitHub repository.',
    });
  }
});

// Download full repository archive as zip file
app.get('/api/github/archive', async (req: Request, res: Response) => {
  try {
    const archivePath = '/tmp/mind_suite_codebase.zip';
    await execAsync(`git archive --format=zip --prefix=mind_suite/ HEAD -o ${archivePath}`);
    res.download(archivePath, 'mind_suite_full_project.zip');
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to create zip archive: ' + err.message });
  }
});

// ==========================================
// WORKSPACE & PHYSICAL DISK STORAGE API
// ==========================================
// PERSISTENT SETTINGS & DISK STORAGE API
// ==========================================

// 0. Persistent Settings & Preferences API (Survives Git Pulls & App Updates)
app.get('/api/settings', (req: Request, res: Response) => {
  const settings = getPersistentSettings();
  res.json({
    success: true,
    settings,
    locations: {
      userHomeConfig: getUserConfigFilePath(),
      appDataConfig: getAppDataConfigFilePath(),
      localConfig: getLocalConfigFilePath(),
      rootDataConfig: path.join(getPhysicalStorageDir(), '.mind_suite_settings.json'),
    },
    isExternalPersisted: true,
  });
});

app.post('/api/settings', (req: Request, res: Response) => {
  const updates = req.body || {};
  const { settings, savedLocations } = savePersistentSettings(updates);
  res.json({
    success: true,
    settings,
    savedLocations,
    message: `Settings saved across ${savedLocations.length} locations (user home profile protected from git pull)`,
  });
});

// 1. Get Root Directory Configuration
app.get('/api/storage/config', (req: Request, res: Response) => {
  const settings = getPersistentSettings();
  const configuredRootDir = settings.rootDir || DEFAULT_CONFIGURED_ROOT;
  res.json({
    configuredRootDir,
    serverDataDir: getPhysicalStorageDir(),
    defaultEntrypoint: 'root.json',
    settings,
    locations: {
      userHomeConfig: getUserConfigFilePath(),
      appDataConfig: getAppDataConfigFilePath(),
      localConfig: getLocalConfigFilePath(),
      rootDataConfig: path.join(getPhysicalStorageDir(), '.mind_suite_settings.json'),
    },
    isExternalPersisted: true,
  });
});

// 0. Server Debug Logs Endpoint for In-App and Diagnostics View
app.get('/api/debug/logs', (req: Request, res: Response) => {
  const storageDir = getPhysicalStorageDir();
  res.json({
    total: serverDebugLogs.length,
    platform: process.platform,
    nodeVersion: process.version,
    serverDataDir: storageDir,
    configuredRootDir: getConfiguredRootDir(),
    logs: serverDebugLogs,
  });
});

// 2. Update Root Directory Configuration
app.post('/api/storage/config', (req: Request, res: Response) => {
  const { rootDir, ...otherSettings } = req.body || {};
  if (!rootDir || typeof rootDir !== 'string') {
    logDebug('warn', 'STORAGE CONFIG', 'Rejected rootDir update: rootDir string is required');
    return res.status(400).json({ error: 'rootDir string is required' });
  }
  const updated = setConfiguredRootDir(rootDir);
  if (Object.keys(otherSettings).length > 0) {
    savePersistentSettings(otherSettings);
  }
  const settings = getPersistentSettings();
  logDebug('info', 'STORAGE CONFIG', `Configured root directory updated to: "${updated}" and persisted outside git`);
  res.json({
    success: true,
    configuredRootDir: updated,
    settings,
    locations: {
      userHomeConfig: getUserConfigFilePath(),
      appDataConfig: getAppDataConfigFilePath(),
    },
    message: `Root directory configured to ${updated} (persisted in user home profile outside git repository)`,
  });
});

const WORKSPACE_META_FILE = '.workspace_meta.json';

async function readWorkspaceMeta(wsPath: string): Promise<{ name?: string; activeDiagramFilename?: string; basePath?: string }> {
  try {
    const metaPath = path.join(wsPath, WORKSPACE_META_FILE);
    if (fs.existsSync(metaPath)) {
      const raw = await fsp.readFile(metaPath, 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // ignore invalid meta
  }
  return {};
}

async function writeWorkspaceMeta(
  wsPath: string,
  meta: { name?: string; activeDiagramFilename?: string; basePath?: string }
): Promise<void> {
  try {
    const metaPath = path.join(wsPath, WORKSPACE_META_FILE);
    await fsp.writeFile(metaPath, JSON.stringify(meta, null, 2), 'utf-8');
  } catch (err: any) {
    logDebug('warn', 'STORAGE WORKSPACE', `Failed to write workspace meta: ${err?.message || err}`);
  }
}

function getMimeTypeFromFilename(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  switch (ext) {
    case '.png': return 'image/png';
    case '.jpg':
    case '.jpeg': return 'image/jpeg';
    case '.gif': return 'image/gif';
    case '.webp': return 'image/webp';
    case '.svg': return 'image/svg+xml';
    case '.bmp': return 'image/bmp';
    case '.ico': return 'image/x-icon';
    default: return 'application/octet-stream';
  }
}

function rewriteWorkspaceImageUrls(value: any, sourceWsId: string, targetWsId: string): any {
  if (!sourceWsId || !targetWsId || sourceWsId === targetWsId) return value;
  const rawToken = `/api/workspaces/${sourceWsId}/images/`;
  const encodedToken = `/api/workspaces/${encodeURIComponent(sourceWsId)}/images/`;
  const replacement = `/api/workspaces/${encodeURIComponent(targetWsId)}/images/`;

  if (typeof value === 'string') {
    let out = value;
    if (out.includes(rawToken)) out = out.split(rawToken).join(replacement);
    if (out.includes(encodedToken)) out = out.split(encodedToken).join(replacement);
    return out;
  }
  if (Array.isArray(value)) {
    return value.map(item => rewriteWorkspaceImageUrls(item, sourceWsId, targetWsId));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = rewriteWorkspaceImageUrls(v, sourceWsId, targetWsId);
    }
    return out;
  }
  return value;
}

function ensureJsonFilename(rawName: string): string {
  const trimmed = String(rawName || '').trim();
  let safe = sanitizeName(trimmed);
  if (!safe || safe === '.' || safe === '..') safe = `diagram_${Date.now()}.json`;
  if (!safe.toLowerCase().endsWith('.json')) safe += '.json';
  return safe;
}

// 3. List all workspaces and their files on server disk (in <workspace>/data/)
app.get('/api/workspaces', async (req: Request, res: Response) => {
  try {
    await initStorageOnDisk();
    const storageDir = getPhysicalStorageDir();
    await fsp.mkdir(storageDir, { recursive: true });
    const entries = await fsp.readdir(storageDir, { withFileTypes: true });
    const workspaceFolders = entries.filter(
      e => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('$')
    );

    const result = await Promise.all(
      workspaceFolders.map(async folder => {
        const wsId = folder.name;
        const wsPath = path.join(storageDir, wsId);
        const dataPath = path.join(wsPath, 'data');
        const imagesPath = path.join(wsPath, 'images');
        const scriptsPath = path.join(wsPath, 'scripts');
        await fsp.mkdir(dataPath, { recursive: true });
        await fsp.mkdir(imagesPath, { recursive: true });
        await fsp.mkdir(scriptsPath, { recursive: true });

        const meta = await readWorkspaceMeta(wsPath);

        // Seed default scripts if not present
        const assetScript = path.join(scriptsPath, 'asset.py');
        const cryptoScript = path.join(scriptsPath, 'crypto_gbp.py');
        const templateAsset = path.join(process.cwd(), 'public', 'assets', 'aistudio', 'asset_9f86d022.py');
        const templateCrypto = path.join(process.cwd(), 'public', 'assets', 'aistudio', 'crypto_gbp_d8ff28cf.py');
        if (!fs.existsSync(assetScript) && fs.existsSync(templateAsset)) {
          try { await fsp.copyFile(templateAsset, assetScript); } catch {}
        }
        if (!fs.existsSync(cryptoScript) && fs.existsSync(templateCrypto)) {
          try { await fsp.copyFile(templateCrypto, cryptoScript); } catch {}
        }

        // Migrate root.json from parent if it was placed there previously
        const rootInParent = path.join(wsPath, 'root.json');
        const rootInData = path.join(dataPath, 'root.json');
        if (fs.existsSync(rootInParent) && !fs.existsSync(rootInData)) {
          await fsp.copyFile(rootInParent, rootInData);
        }

        const fileEntries = await fsp.readdir(dataPath, { withFileTypes: true });
        const jsonFiles = fileEntries.filter(f => f.isFile() && f.name.endsWith('.json'));

        const files = await Promise.all(
          jsonFiles.map(async file => {
            const filePath = path.join(dataPath, file.name);
            const stats = await fsp.stat(filePath);
            let name = file.name.replace('.json', '');
            try {
              const content = await fsp.readFile(filePath, 'utf-8');
              const parsed = JSON.parse(content);
              if (parsed?.name) name = parsed.name;
            } catch {
              // ignore parse errors for preview
            }

            return {
              filename: file.name,
              name,
              isRoot: file.name === 'root.json',
              sizeBytes: stats.size,
              lastModified: stats.mtime.toISOString(),
              physicalPath: filePath,
              configuredPath: toWindowsPath(getConfiguredRootDir(), wsId, file.name),
            };
          })
        );

        return {
          id: wsId,
          name: (typeof meta.name === 'string' && meta.name.trim()) ? meta.name.trim() : wsId,
          basePath: normalizeToWindowsPath(getConfiguredRootDir()),
          defaultEntrypoint: 'root.json',
          activeDiagramFilename: meta.activeDiagramFilename,
          files,
        };
      })
    );

    logDebug('info', 'STORAGE', `Listed ${result.length} workspaces from disk (${storageDir})`);
    res.json(result);
  } catch (err: any) {
    logDebug('error', 'STORAGE', `Failed to list workspaces on disk: ${err.message}`, err.stack);
    res.status(500).json({ error: err.message || 'Failed to list workspaces on server disk' });
  }
});

// 4. Create new workspace on server disk with data/root.json
app.post('/api/workspaces', async (req: Request, res: Response) => {
  try {
    const rawName = String(req.body?.name || `workspace_${Date.now()}`);
    const requestedId = typeof req.body?.id === 'string' ? req.body.id.trim() : '';
    const safeId =
      sanitizeName((requestedId || rawName).trim().toLowerCase()).replace(/^\.+/, '_') ||
      `workspace_${Date.now()}`;
    const storageDir = getPhysicalStorageDir();
    const wsDir = path.resolve(storageDir, safeId);
    if (!wsDir.startsWith(path.resolve(storageDir) + path.sep)) {
      return res.status(400).json({ error: 'Invalid workspace ID' });
    }
    const dataDir = path.join(wsDir, 'data');
    const imagesDir = path.join(wsDir, 'images');
    await fsp.mkdir(dataDir, { recursive: true });
    await fsp.mkdir(imagesDir, { recursive: true });

    const displayName = rawName.trim() || safeId;
    if (displayName !== safeId || req.body?.activeDiagramFilename) {
      await writeWorkspaceMeta(wsDir, {
        name: displayName,
        activeDiagramFilename: req.body?.activeDiagramFilename || 'root.json',
        basePath: getConfiguredRootDir(),
      });
    }

    const rootPath = path.join(dataDir, 'root.json');
    const winPath = toWindowsPath(getConfiguredRootDir(), safeId, 'root.json');

    logDebug('info', 'STORAGE WORKSPACE', `Creating workspace "${safeId}" (${displayName}) at ${dataDir}`);

    // Create empty data/root.json starting point with requested diagramType (default: mindmap)
    if (!fs.existsSync(rootPath)) {
      const requestedType: DiagramType = (req.body.diagramType || 'mindmap') as DiagramType;
      let templateDoc = req.body.templateDoc;
      if (!templateDoc) {
        const emptyStarterPage: DiagramPage = {
          id: `page-${requestedType}-${Date.now()}`,
          title: displayName || 'Main Diagram',
          diagramType: requestedType,
          description: '',
          viewport: { x: 50, y: 50, zoom: 1 },
          nodes: [],
          edges: [],
        };
        templateDoc = {
          id: `doc-${safeId}-root`,
          name: `${displayName} Architecture`,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          activePageId: emptyStarterPage.id,
          settings: {
            gridSnap: true,
            showGrid: true,
            theme: 'dark',
            showMinimap: true,
          },
          versions: [],
          pages: [emptyStarterPage],
        };
      }
      await fsp.writeFile(rootPath, JSON.stringify(templateDoc, null, 2), 'utf-8');
      logDebug('success', 'STORAGE WORKSPACE', `Initialized root.json (${requestedType}) in workspace "${safeId}"`);
    }

    res.status(201).json({
      success: true,
      id: safeId,
      name: displayName,
      basePath: getConfiguredRootDir(),
      entrypoint: 'root.json',
      physicalPath: rootPath,
      configuredPath: winPath,
    });
  } catch (err: any) {
    logDebug('error', 'STORAGE WORKSPACE', `Failed to create workspace "${req.body?.name}": ${err.message}`, err.stack);
    res.status(500).json({ error: err.message || 'Failed to create workspace on server disk' });
  }
});

// 4b. Import an entire workspace bundle atomically onto server disk
app.post('/api/workspaces/import', async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const wsPayload = body.workspace && typeof body.workspace === 'object' ? body.workspace : body;
    const rawDiagrams = wsPayload.diagrams;
    if (!rawDiagrams || typeof rawDiagrams !== 'object' || Object.keys(rawDiagrams).length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Workspace bundle contains no diagram files.',
      });
    }

    const storageDir = path.resolve(getPhysicalStorageDir());
    await fsp.mkdir(storageDir, { recursive: true });
    const existingEntries = await fsp.readdir(storageDir, { withFileTypes: true });
    const existingIds = new Set(
      existingEntries.filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => e.name.toLowerCase())
    );
    const existingNames = new Set<string>();
    for (const entry of existingEntries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      existingNames.add(entry.name.toLowerCase());
      const meta = await readWorkspaceMeta(path.join(storageDir, entry.name));
      if (meta.name) existingNames.add(meta.name.trim().toLowerCase());
    }

    const baseName = String(body.customName || wsPayload.name || body.workspaceName || 'Imported Workspace').trim() || 'Imported Workspace';
    let finalName = baseName;
    if (existingNames.has(finalName.toLowerCase())) {
      finalName = `${baseName} (Imported)`;
      let counter = 2;
      while (existingNames.has(finalName.toLowerCase())) {
        finalName = `${baseName} (Imported ${counter})`;
        counter++;
      }
    }

    const requestedId = typeof body.targetId === 'string' && body.targetId.trim()
      ? sanitizeName(body.targetId.trim().toLowerCase()).replace(/^\.+/, '_')
      : '';
    const baseId = requestedId ||
      sanitizeName(finalName.trim().toLowerCase()).replace(/^\.+/, '_').replace(/[^a-z0-9_-]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') ||
      `workspace_${Date.now()}`;

    let finalId = baseId;
    if (existingIds.has(finalId.toLowerCase())) {
      let suffix = 2;
      while (existingIds.has(`${baseId}_${suffix}`.toLowerCase())) suffix++;
      finalId = `${baseId}_${suffix}`;
    }

    const wsDir = path.resolve(storageDir, finalId);
    if (!wsDir.startsWith(storageDir + path.sep)) {
      return res.status(400).json({ success: false, error: 'Invalid target workspace ID.' });
    }
    const dataDir = path.join(wsDir, 'data');
    const imagesDir = path.join(wsDir, 'images');
    const scriptsDir = path.join(wsDir, 'scripts');
    const snapshotsDir = path.join(wsDir, 'snapshots');
    await fsp.mkdir(dataDir, { recursive: true });
    await fsp.mkdir(imagesDir, { recursive: true });
    await fsp.mkdir(scriptsDir, { recursive: true });
    await fsp.mkdir(snapshotsDir, { recursive: true });

    const sourceWsId = String(body.sourceWorkspaceId || wsPayload.id || '').trim();
    const shouldRewriteImages = Array.isArray(body.imageFiles || wsPayload.imageFiles) && (body.imageFiles || wsPayload.imageFiles).length > 0;

    // 1. Write bundled image files first (if present)
    const imageFiles = Array.isArray(body.imageFiles)
      ? body.imageFiles
      : Array.isArray(wsPayload.imageFiles)
      ? wsPayload.imageFiles
      : [];
    let writtenImageCount = 0;
    for (const img of imageFiles) {
      if (!img || typeof img !== 'object' || !img.filename || typeof img.dataUrl !== 'string') continue;
      const safeImgName = sanitizeName(path.basename(String(img.filename)));
      if (!safeImgName) continue;
      const m = img.dataUrl.match(/^data:[^;]+;base64,(.+)$/s);
      if (!m) continue;
      const destImgPath = path.resolve(imagesDir, safeImgName);
      if (!destImgPath.startsWith(imagesDir + path.sep)) continue;
      try {
        await fsp.writeFile(destImgPath, Buffer.from(m[1], 'base64'));
        writtenImageCount++;
      } catch (err: any) {
        logDebug('warn', 'STORAGE IMPORT', `Skipped image "${safeImgName}": ${err?.message || err}`);
      }
    }

    // 2. Normalize and write all diagram files
    const writtenDiagrams: Record<string, { filename: string; name: string; lastModified: string; document: any }> = {};
    const filesMeta: Array<{ filename: string; name: string; isRoot: boolean; sizeBytes: number; lastModified: string; physicalPath: string; configuredPath: string }> = [];

    for (const [rawKey, rawEntry] of Object.entries<any>(rawDiagrams)) {
      if (!rawEntry || typeof rawEntry !== 'object') continue;
      const docCandidate = rawEntry.document && Array.isArray(rawEntry.document.pages)
        ? rawEntry.document
        : Array.isArray(rawEntry.pages)
        ? rawEntry
        : null;
      if (!docCandidate) continue;

      const safeFile = ensureJsonFilename(rawEntry.filename || rawKey);
      const destPath = path.resolve(dataDir, safeFile);
      if (!destPath.startsWith(dataDir + path.sep)) continue;

      const processedDoc = shouldRewriteImages && sourceWsId
        ? rewriteWorkspaceImageUrls(docCandidate, sourceWsId, finalId)
        : docCandidate;
      const jsonStr = JSON.stringify(processedDoc, null, 2);
      await fsp.writeFile(destPath, jsonStr, 'utf-8');
      const stats = await fsp.stat(destPath);
      const lastModified = String(rawEntry.lastModified || processedDoc.updatedAt || stats.mtime.toISOString());
      const name = String(rawEntry.name || processedDoc.name || safeFile.replace(/\.json$/i, ''));

      writtenDiagrams[safeFile] = { filename: safeFile, name, lastModified, document: processedDoc };
      filesMeta.push({
        filename: safeFile,
        name,
        isRoot: safeFile === 'root.json',
        sizeBytes: stats.size,
        lastModified,
        physicalPath: destPath,
        configuredPath: toWindowsPath(getConfiguredRootDir(), finalId, safeFile),
      });
    }

    const writtenKeys = Object.keys(writtenDiagrams);
    if (writtenKeys.length === 0) {
      await fsp.rm(wsDir, { recursive: true, force: true }).catch(() => {});
      return res.status(400).json({
        success: false,
        error: 'Workspace bundle did not contain any valid diagram documents (missing "pages" array).',
      });
    }

    // Ensure root.json exists as required entrypoint
    const rawActiveFn = wsPayload.activeDiagramFilename ? ensureJsonFilename(wsPayload.activeDiagramFilename) : '';
    const activeFn = rawActiveFn && writtenDiagrams[rawActiveFn]
      ? rawActiveFn
      : writtenDiagrams['root.json']
      ? 'root.json'
      : writtenKeys[0];

    if (!writtenDiagrams['root.json']) {
      const rootDoc = JSON.parse(JSON.stringify(writtenDiagrams[activeFn].document));
      const rootPath = path.join(dataDir, 'root.json');
      const rootJsonStr = JSON.stringify(rootDoc, null, 2);
      await fsp.writeFile(rootPath, rootJsonStr, 'utf-8');
      const st = await fsp.stat(rootPath);
      writtenDiagrams['root.json'] = {
        filename: 'root.json',
        name: writtenDiagrams[activeFn].name,
        lastModified: st.mtime.toISOString(),
        document: rootDoc,
      };
      filesMeta.push({
        filename: 'root.json',
        name: writtenDiagrams[activeFn].name,
        isRoot: true,
        sizeBytes: st.size,
        lastModified: st.mtime.toISOString(),
        physicalPath: rootPath,
        configuredPath: toWindowsPath(getConfiguredRootDir(), finalId, 'root.json'),
      });
    }

    // 3. Write bundled scripts (if present)
    const scriptsObj = body.scripts || wsPayload.scripts;
    let writtenScriptCount = 0;
    if (scriptsObj && typeof scriptsObj === 'object') {
      for (const [rawScript, code] of Object.entries<any>(scriptsObj)) {
        if (typeof code !== 'string') continue;
        const safeScript = sanitizeName(path.basename(rawScript));
        if (!safeScript.toLowerCase().endsWith('.py')) continue;
        const destScript = path.resolve(scriptsDir, safeScript);
        if (!destScript.startsWith(scriptsDir + path.sep)) continue;
        await fsp.writeFile(destScript, code, 'utf-8');
        writtenScriptCount++;
      }
    }

    // 4. Write bundled snapshots (if present)
    const snapshotsList = Array.isArray(body.snapshots)
      ? body.snapshots
      : Array.isArray(wsPayload.snapshots)
      ? wsPayload.snapshots
      : [];
    let writtenSnapshotCount = 0;
    for (const rawSnap of snapshotsList) {
      if (!rawSnap || typeof rawSnap !== 'object') continue;
      const rawSnapId = typeof rawSnap.id === 'string' && rawSnap.id.trim()
        ? rawSnap.id.trim()
        : `snap_imp_${Date.now()}_${writtenSnapshotCount}`;
      const safeSnapId = sanitizeName(rawSnapId) || `snap_imp_${Date.now()}_${writtenSnapshotCount}`;
      const destSnapPath = path.resolve(snapshotsDir, `${safeSnapId}.json`);
      if (!destSnapPath.startsWith(snapshotsDir + path.sep)) continue;
      const snapToSave = {
        ...rawSnap,
        id: safeSnapId,
        workspaceId: finalId,
        ...(rawSnap.diagrams && shouldRewriteImages && sourceWsId
          ? { diagrams: rewriteWorkspaceImageUrls(rawSnap.diagrams, sourceWsId, finalId) }
          : {}),
      };
      await fsp.writeFile(destSnapPath, JSON.stringify(snapToSave, null, 2), 'utf-8');
      writtenSnapshotCount++;
    }

    // 5. Save workspace metadata so friendly display name persists across reloads
    await writeWorkspaceMeta(wsDir, {
      name: finalName,
      activeDiagramFilename: activeFn,
      basePath: getConfiguredRootDir(),
    });

    logDebug(
      'success',
      'STORAGE IMPORT',
      `Imported workspace "${finalName}" as "${finalId}" (${Object.keys(writtenDiagrams).length} diagrams, ${writtenSnapshotCount} snapshots, ${writtenScriptCount} scripts, ${writtenImageCount} images)`
    );

    res.status(201).json({
      success: true,
      workspace: {
        id: finalId,
        name: finalName,
        basePath: normalizeToWindowsPath(getConfiguredRootDir()),
        activeDiagramFilename: activeFn,
        diagrams: writtenDiagrams,
        files: filesMeta,
        snapshotCount: writtenSnapshotCount,
        scriptCount: writtenScriptCount,
        imageCount: writtenImageCount,
      },
    });
  } catch (err: any) {
    logDebug('error', 'STORAGE IMPORT', `Failed to import workspace bundle: ${err?.message || err}`, err?.stack);
    res.status(500).json({ success: false, error: err?.message || 'Failed to import workspace bundle onto server disk' });
  }
});

// 4c. Export an entire workspace bundle (diagrams + full snapshots + scripts + images)
app.get('/api/workspaces/:workspaceId/export', async (req: Request, res: Response) => {
  try {
    const safeWs = sanitizeName(req.params.workspaceId);
    const storageDir = path.resolve(getPhysicalStorageDir());
    const wsDir = path.resolve(storageDir, safeWs);
    if (!wsDir.startsWith(storageDir + path.sep) || !fs.existsSync(wsDir)) {
      return res.status(404).json({ success: false, error: `Workspace "${safeWs}" not found on server disk.` });
    }

    const dataDir = path.join(wsDir, 'data');
    const scriptsDir = path.join(wsDir, 'scripts');
    const snapshotsDir = path.join(wsDir, 'snapshots');
    const imagesDir = path.join(wsDir, 'images');

    const meta = await readWorkspaceMeta(wsDir);
    const diagrams: Record<string, any> = {};
    if (fs.existsSync(dataDir)) {
      const entries = await fsp.readdir(dataDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.json')) continue;
        const filePath = path.resolve(dataDir, entry.name);
        if (!filePath.startsWith(dataDir + path.sep)) continue;
        try {
          const content = await fsp.readFile(filePath, 'utf-8');
          const parsedDoc = JSON.parse(content);
          if (parsedDoc && Array.isArray(parsedDoc.pages)) {
            const stats = await fsp.stat(filePath);
            diagrams[entry.name] = {
              filename: entry.name,
              name: parsedDoc.name || entry.name.replace(/\.json$/i, ''),
              lastModified: stats.mtime.toISOString(),
              document: parsedDoc,
            };
          }
        } catch {
          // ignore unreadable json files
        }
      }
    }

    const scripts: Record<string, string> = {};
    if (fs.existsSync(scriptsDir)) {
      const entries = await fsp.readdir(scriptsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.py')) continue;
        const scriptPath = path.resolve(scriptsDir, entry.name);
        if (!scriptPath.startsWith(scriptsDir + path.sep)) continue;
        try {
          scripts[entry.name] = await fsp.readFile(scriptPath, 'utf-8');
        } catch {
          // ignore
        }
      }
    }

    const snapshots: any[] = [];
    if (fs.existsSync(snapshotsDir)) {
      const entries = await fsp.readdir(snapshotsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.json')) continue;
        const snapPath = path.resolve(snapshotsDir, entry.name);
        if (!snapPath.startsWith(snapshotsDir + path.sep)) continue;
        try {
          const parsedSnap = JSON.parse(await fsp.readFile(snapPath, 'utf-8'));
          if (parsedSnap && typeof parsedSnap.id === 'string') {
            snapshots.push(parsedSnap);
          }
        } catch {
          // ignore
        }
      }
      snapshots.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    }

    const imageFiles: Array<{ filename: string; mimeType: string; dataUrl: string }> = [];
    const MAX_EXPORT_IMAGE_BYTES = 15 * 1024 * 1024;
    if (fs.existsSync(imagesDir)) {
      const entries = await fsp.readdir(imagesDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || entry.name.startsWith('.')) continue;
        const imgPath = path.resolve(imagesDir, entry.name);
        if (!imgPath.startsWith(imagesDir + path.sep)) continue;
        try {
          const st = await fsp.stat(imgPath);
          if (st.size > MAX_EXPORT_IMAGE_BYTES) continue;
          const buf = await fsp.readFile(imgPath);
          const mimeType = getMimeTypeFromFilename(entry.name);
          imageFiles.push({
            filename: entry.name,
            mimeType,
            dataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
          });
        } catch {
          // ignore
        }
      }
    }

    const displayName = (typeof meta.name === 'string' && meta.name.trim()) ? meta.name.trim() : safeWs;
    const diagramKeys = Object.keys(diagrams);
    const activeFn = meta.activeDiagramFilename && diagrams[meta.activeDiagramFilename]
      ? meta.activeDiagramFilename
      : diagrams['root.json']
      ? 'root.json'
      : diagramKeys[0] || 'root.json';

    const bundle = {
      bundleType: 'omnimind_workspace_bundle',
      formatVersion: '1.1',
      exportedAt: new Date().toISOString(),
      workspaceName: displayName,
      diagramCount: diagramKeys.length,
      snapshotCount: snapshots.length,
      scriptCount: Object.keys(scripts).length,
      imageCount: imageFiles.length,
      workspace: {
        id: safeWs,
        name: displayName,
        basePath: normalizeToWindowsPath(getConfiguredRootDir()),
        activeDiagramFilename: activeFn,
        diagrams,
        snapshots,
        scripts,
        imageFiles,
      },
    };

    logDebug(
      'success',
      'STORAGE EXPORT',
      `Exported workspace "${displayName}" (${safeWs}): ${diagramKeys.length} diagrams, ${snapshots.length} snapshots, ${Object.keys(scripts).length} scripts, ${imageFiles.length} images`
    );
    res.json(bundle);
  } catch (err: any) {
    logDebug('error', 'STORAGE EXPORT', `Failed to export workspace "${req.params.workspaceId}": ${err?.message || err}`, err?.stack);
    res.status(500).json({ success: false, error: err?.message || 'Failed to export workspace bundle' });
  }
});

// 5. Delete an entire workspace directory from server disk
app.delete('/api/workspaces/:workspaceId', async (req: Request, res: Response) => {
  try {
    const safeWs = sanitizeName(req.params.workspaceId);
    const storageDir = getPhysicalStorageDir();
    const wsDir = path.join(storageDir, safeWs);

    logDebug('warn', 'STORAGE WORKSPACE', `Deleting workspace directory: "${safeWs}" at ${wsDir}`);

    if (fs.existsSync(wsDir)) {
      await fsp.rm(wsDir, { recursive: true, force: true });
      logDebug('success', 'STORAGE WORKSPACE', `Successfully removed workspace directory: "${safeWs}"`);
      return res.json({
        success: true,
        workspaceId: safeWs,
        message: `Deleted workspace directory ${safeWs} from server disk.`,
      });
    }

    logDebug('warn', 'STORAGE WORKSPACE', `Workspace directory not found for deletion: "${safeWs}"`);
    res.status(404).json({ error: `Workspace directory not found: ${safeWs}` });
  } catch (err: any) {
    logDebug('error', 'STORAGE WORKSPACE', `Failed to delete workspace "${req.params.workspaceId}": ${err.message}`, err.stack);
    res.status(500).json({ error: err.message || 'Failed to delete workspace directory from server disk' });
  }
});

// 6. Get a specific JSON diagram file from server disk (checking <workspace>/data/<filename>)
app.get('/api/workspaces/:workspaceId/files/:filename', async (req: Request, res: Response) => {
  try {
    const safeWs = sanitizeName(req.params.workspaceId);
    let safeFile = sanitizeName(req.params.filename);
    if (!safeFile.endsWith('.json')) safeFile += '.json';

    const storageDir = getPhysicalStorageDir();
    let filePath = path.join(storageDir, safeWs, 'data', safeFile);
    const winPath = toWindowsPath(getConfiguredRootDir(), safeWs, safeFile);

    logDebug('info', 'STORAGE READ', `Request to read diagram file "${safeFile}" from workspace "${safeWs}" (path: ${filePath})`);

    if (!fs.existsSync(filePath)) {
      // Check legacy path without data/
      const legacyPath = path.join(storageDir, safeWs, safeFile);
      if (fs.existsSync(legacyPath)) {
        filePath = legacyPath;
      } else {
        logDebug('warn', 'STORAGE READ', `File not found on server disk: ${filePath} (Windows: ${winPath})`);
        return res.status(404).json({
          error: `File not found on server disk: ${safeFile}`,
          workspaceId: safeWs,
          physicalPath: filePath,
          configuredPath: winPath,
        });
      }
    }

    const content = await fsp.readFile(filePath, 'utf-8');
    const parsed = JSON.parse(content);
    const bytes = Buffer.byteLength(content, 'utf-8');

    logDebug('success', 'STORAGE READ', `Read ${bytes} bytes from ${filePath} for file "${safeFile}"`);
    res.json(parsed);
  } catch (err: any) {
    logDebug('error', 'STORAGE READ', `Failed to read file ${req.params.filename}: ${err.message}`, err.stack);
    res.status(500).json({
      error: err.message || 'Failed to read file from server disk',
      details: String(err?.stack || err),
    });
  }
});

// 7. Save a specific JSON diagram file directly to <workspace>/data/<filename>
app.post('/api/workspaces/:workspaceId/files/:filename', async (req: Request, res: Response) => {
  const startTime = Date.now();
  try {
    const safeWs = sanitizeName(req.params.workspaceId);
    let safeFile = sanitizeName(req.params.filename);
    if (!safeFile.endsWith('.json')) safeFile += '.json';

    // Prevent saving files named "_object_Object_.json" from event serialization errors
    if (safeFile.toLowerCase().includes('object_object') || safeFile === '_.json' || safeFile === '_object_.json') {
      logDebug('warn', 'STORAGE SAVE', `Blocked invalid filename "${safeFile}", defaulting to "root.json"`);
      safeFile = 'root.json';
    }

    const configuredRoot = getConfiguredRootDir();
    const winPath = toWindowsPath(configuredRoot, safeWs, safeFile);
    const storageDir = getPhysicalStorageDir();

    logDebug('info', 'STORAGE SAVE', `>>> Incoming SAVE for workspace="${safeWs}", file="${safeFile}"`);
    logDebug('info', 'STORAGE SAVE', `Target Windows Path: "${winPath}"`);

    // Validate request body
    if (!req.body || typeof req.body !== 'object') {
      logDebug('error', 'STORAGE SAVE', `Rejecting save: Request body is empty or not a JSON object`);
      return res.status(400).json({
        success: false,
        error: 'Invalid diagram payload: Request body must be a valid JSON object',
      });
    }

    const pagesCount = Array.isArray(req.body.pages) ? req.body.pages.length : 0;
    let totalNodes = 0;
    let totalEdges = 0;
    if (Array.isArray(req.body.pages)) {
      req.body.pages.forEach((p: any) => {
        if (Array.isArray(p.nodes)) totalNodes += p.nodes.length;
        if (Array.isArray(p.edges)) totalEdges += p.edges.length;
      });
    }

    logDebug(
      'info',
      'STORAGE SAVE',
      `Payload stats: Name="${req.body.name || safeFile}", Pages=${pagesCount}, Nodes=${totalNodes}, Edges=${totalEdges}`
    );

    const dataDir = path.join(storageDir, safeWs, 'data');
    await fsp.mkdir(dataDir, { recursive: true });

    const filePath = path.join(dataDir, safeFile);
    const jsonStr = JSON.stringify(req.body, null, 2);
    const bytes = Buffer.byteLength(jsonStr, 'utf-8');

    await fsp.writeFile(filePath, jsonStr, 'utf-8');

    // Also update in-memory cache if it matches an active doc
    if (req.body?.id) {
      documents.set(req.body.id, req.body);
    }

    const duration = Date.now() - startTime;
    logDebug(
      'success',
      'STORAGE SAVE',
      `Written ${bytes} bytes directly to ${filePath} (${duration}ms). Windows Path: ${winPath}`
    );

    res.json({
      success: true,
      workspaceId: safeWs,
      filename: safeFile,
      isRoot: safeFile === 'root.json',
      bytes,
      physicalPath: filePath,
      configuredPath: winPath,
      timestamp: new Date().toISOString(),
      durationMs: duration,
      stats: { pages: pagesCount, nodes: totalNodes, edges: totalEdges },
      message: `Successfully written ${safeFile} to disk at ${filePath}`,
    });
  } catch (err: any) {
    logDebug('error', 'STORAGE SAVE', `FAILED to save diagram: ${err.message}`, err.stack);
    res.status(500).json({
      success: false,
      error: err.message || 'Failed to write file to server disk',
      details: String(err?.stack || err),
    });
  }
});

// 8. Delete a diagram file from <workspace>/data/
app.delete('/api/workspaces/:workspaceId/files/:filename', async (req: Request, res: Response) => {
  try {
    const safeWs = sanitizeName(req.params.workspaceId);
    let safeFile = sanitizeName(req.params.filename);
    if (!safeFile.endsWith('.json')) safeFile += '.json';

    if (safeFile.toLowerCase() === 'root.json') {
      logDebug('warn', 'STORAGE DELETE', `Attempted to delete root.json in workspace "${safeWs}" - blocked`);
      return res.status(400).json({
        error: 'Cannot delete root.json: every workspace requires a root.json file in its data directory as its starting entrypoint.',
      });
    }

    const storageDir = getPhysicalStorageDir();
    const wsPath = path.join(storageDir, safeWs);
    const filePath = path.join(wsPath, 'data', safeFile);
    logDebug('warn', 'STORAGE DELETE', `Deleting diagram file "${safeFile}" from workspace "${safeWs}" (path: ${filePath})`);

    if (fs.existsSync(filePath)) {
      await fsp.unlink(filePath);
      const meta = await readWorkspaceMeta(wsPath);
      if (meta.activeDiagramFilename && meta.activeDiagramFilename.toLowerCase() === safeFile.toLowerCase()) {
        await writeWorkspaceMeta(wsPath, { ...meta, activeDiagramFilename: 'root.json' });
      }
      logDebug('success', 'STORAGE DELETE', `Deleted ${safeFile} from disk`);
      return res.json({ success: true, message: `Deleted ${safeFile} from server disk` });
    }

    logDebug('warn', 'STORAGE DELETE', `File does not exist on disk for deletion: ${filePath}`);
    res.status(404).json({ error: 'File does not exist on server disk' });
  } catch (err: any) {
    logDebug('error', 'STORAGE DELETE', `Failed to delete file ${req.params.filename}: ${err.message}`, err.stack);
    res.status(500).json({ error: err.message || 'Failed to delete file from server disk' });
  }
});

// 8b. Upload / Import image into <workspace>/images/ (sibling of data/)
app.post('/api/workspaces/:workspaceId/images', async (req: Request, res: Response) => {
  try {
    const safeWs = sanitizeName(req.params.workspaceId) || 'workspace1';
    let storageDir = getPhysicalStorageDir();
    let imagesDir = path.join(storageDir, safeWs, 'images');
    try {
      await fsp.mkdir(imagesDir, { recursive: true });
    } catch (mkdirErr: any) {
      if (storageDir !== FALLBACK_STORAGE_DIR) {
        logDebug(
          'warn',
          'STORAGE IMAGE',
          `Cannot create images directory in "${storageDir}" (${mkdirErr.code || mkdirErr.message}). Falling back to "${FALLBACK_STORAGE_DIR}"`
        );
        effectiveStorageDir = FALLBACK_STORAGE_DIR;
        storageDir = FALLBACK_STORAGE_DIR;
        imagesDir = path.join(storageDir, safeWs, 'images');
        await fsp.mkdir(imagesDir, { recursive: true });
      } else {
        throw mkdirErr;
      }
    }

    // Accept dataUrl, data, base64, or image field names
    const rawData = req.body?.dataUrl || req.body?.data || req.body?.base64 || req.body?.image;
    if (!rawData || typeof rawData !== 'string') {
      const keys = Object.keys(req.body || {}).join(', ');
      logDebug('warn', 'STORAGE IMAGE', `Rejected image upload: Missing image data string. Body keys: [${keys}]`);
      return res.status(400).json({
        error: 'Missing image data (expected dataUrl, data, or base64) in request body',
        receivedKeys: Object.keys(req.body || {})
      });
    }

    const origFilename = (req.body.filename || req.body.name || req.body.title || 'image.png').trim();
    let ext = path.extname(origFilename).toLowerCase();
    if (!ext) {
      if (rawData.startsWith('data:image/jpeg') || rawData.startsWith('data:image/jpg')) ext = '.jpg';
      else if (rawData.startsWith('data:image/svg')) ext = '.svg';
      else if (rawData.startsWith('data:image/webp')) ext = '.webp';
      else if (rawData.startsWith('data:image/gif')) ext = '.gif';
      else ext = '.png';
    }

    const baseName = sanitizeName(path.basename(origFilename, ext)) || `img_${Date.now()}`;
    let safeFilename = `${baseName}${ext}`;
    let filePath = path.join(imagesDir, safeFilename);

    // If file already exists with same name, add timestamp suffix to avoid overwriting unless intended
    if (fs.existsSync(filePath)) {
      safeFilename = `${baseName}_${Date.now().toString().slice(-4)}${ext}`;
      filePath = path.join(imagesDir, safeFilename);
    }

    // Convert dataUrl (base64) to Buffer and save
    const base64Data = rawData.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
    const buffer = Buffer.from(base64Data, 'base64');
    await fsp.writeFile(filePath, buffer);

    logDebug('success', 'STORAGE IMAGE', `Saved image "${safeFilename}" to ${filePath} (${buffer.length} bytes)`);

    const imageUrl = `/api/workspaces/${safeWs}/images/${safeFilename}`;
    const imgId = `img_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const mime = ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.svg' ? 'image/svg+xml' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : 'image/png';

    res.status(201).json({
      id: imgId,
      success: true,
      filename: safeFilename,
      url: imageUrl,
      size: buffer.length,
      mimeType: mime,
      uploadedAt: new Date().toISOString(),
      title: req.body.title || baseName,
      physicalPath: filePath,
    });
  } catch (err: any) {
    logDebug('error', 'STORAGE IMAGE', `Failed to upload image: ${err.message}`, err.stack);
    res.status(500).json({ error: err.message || 'Failed to upload image to workspace images directory' });
  }
});

// 8c. List all images in <workspace>/images/
app.get('/api/workspaces/:workspaceId/images', async (req: Request, res: Response) => {
  try {
    const safeWs = sanitizeName(req.params.workspaceId);
    const storageDir = getPhysicalStorageDir();
    const imagesDir = path.join(storageDir, safeWs, 'images');
    await fsp.mkdir(imagesDir, { recursive: true });

    const entries = await fsp.readdir(imagesDir, { withFileTypes: true });
    const imageFiles = [];
    const validExtensions = new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif', '.bmp', '.ico']);

    for (const entry of entries) {
      if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (validExtensions.has(ext)) {
          const fullPath = path.join(imagesDir, entry.name);
          const stat = await fsp.stat(fullPath);
          imageFiles.push({
            filename: entry.name,
            title: entry.name.replace(/\.[^/.]+$/, ''),
            url: `/api/workspaces/${safeWs}/images/${entry.name}`,
            size: stat.size,
            lastModified: stat.mtime.toISOString(),
          });
        }
      }
    }

    res.json(imageFiles);
  } catch (err: any) {
    logDebug('error', 'STORAGE IMAGE', `Failed to list images: ${err.message}`, err.stack);
    res.status(500).json({ error: err.message || 'Failed to list images' });
  }
});

// 8d. Serve an image from <workspace>/images/:filename
app.get('/api/workspaces/:workspaceId/images/:filename', async (req: Request, res: Response) => {
  try {
    const safeWs = sanitizeName(req.params.workspaceId);
    const safeFilename = sanitizeName(req.params.filename);
    const storageDir = getPhysicalStorageDir();
    const filePath = path.join(storageDir, safeWs, 'images', safeFilename);

    if (fs.existsSync(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      return res.sendFile(filePath);
    }
    res.status(404).json({ error: 'Image not found' });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to serve image' });
  }
});

// 8e. Delete an image from <workspace>/images/:filename
app.delete('/api/workspaces/:workspaceId/images/:filename', async (req: Request, res: Response) => {
  try {
    const safeWs = sanitizeName(req.params.workspaceId);
    const safeFilename = sanitizeName(req.params.filename);
    const storageDir = getPhysicalStorageDir();
    const filePath = path.join(storageDir, safeWs, 'images', safeFilename);

    if (fs.existsSync(filePath)) {
      await fsp.unlink(filePath);
      logDebug('success', 'STORAGE IMAGE', `Deleted image "${safeFilename}" from ${filePath}`);
      return res.json({ success: true, message: `Deleted ${safeFilename}` });
    }
    res.status(404).json({ error: 'Image not found' });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to delete image' });
  }
});

// 8f. List scripts in <workspace>/scripts
app.get('/api/workspaces/:workspaceId/scripts', async (req: Request, res: Response) => {
  try {
    const safeWs = sanitizeName(req.params.workspaceId);
    const storageDir = getPhysicalStorageDir();
    const scriptsDir = path.join(storageDir, safeWs, 'scripts');
    await fsp.mkdir(scriptsDir, { recursive: true });

    // Seed default scripts if not present
    const assetScript = path.join(scriptsDir, 'asset.py');
    const cryptoScript = path.join(scriptsDir, 'crypto_gbp.py');
    const templateAsset = path.join(process.cwd(), 'public', 'assets', 'aistudio', 'asset_9f86d022.py');
    const templateCrypto = path.join(process.cwd(), 'public', 'assets', 'aistudio', 'crypto_gbp_d8ff28cf.py');
    if (!fs.existsSync(assetScript) && fs.existsSync(templateAsset)) {
      try { await fsp.copyFile(templateAsset, assetScript); } catch {}
    }
    if (!fs.existsSync(cryptoScript) && fs.existsSync(templateCrypto)) {
      try { await fsp.copyFile(templateCrypto, cryptoScript); } catch {}
    }

    const files = await fsp.readdir(scriptsDir);
    const pyFiles = files.filter(f => f.endsWith('.py'));
    res.json({ success: true, workspaceId: safeWs, scripts: pyFiles });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to list workspace scripts' });
  }
});

// Helper to evaluate a script call expression via Python3 (with Node.js fallback)
async function evaluateScriptExpression(workspaceId: string, rawExpression: string): Promise<{ success: boolean; result?: number; formatted?: string; error?: string }> {
  const trimmed = rawExpression.trim();
  const match = trimmed.match(/^([a-zA-Z0-9_-]+)\s*\(([\s\S]*)\)$/);
  if (!match) {
    return { success: false, error: `Invalid script expression: ${rawExpression}` };
  }

  const fnName = match[1];
  const argsRaw = match[2];

  // Parse arguments carefully: support single/double quotes and numbers
  let parsedArgs: any[] = [];
  try {
    // Try wrapping in brackets and parsing with relaxed quotes
    const jsonReady = argsRaw
      .replace(/'([^'\\]*(\\.[^'\\]*)*)'/g, '"$1"')
      .trim();
    parsedArgs = JSON.parse(`[${jsonReady}]`);
  } catch {
    // Regex tokenize fallback
    const tokens = argsRaw.split(',').map(s => {
      const t = s.trim().replace(/^['"]|['"]$/g, '');
      const num = Number(t);
      return !isNaN(num) && t !== '' ? num : t;
    });
    parsedArgs = tokens;
  }

  const storageDir = getPhysicalStorageDir();
  const scriptPath = path.join(storageDir, sanitizeName(workspaceId), 'scripts', `${fnName}.py`);
  
  // Also check fallback in public assets
  let targetScriptPath = scriptPath;
  if (!fs.existsSync(targetScriptPath)) {
    if (fnName === 'asset') {
      targetScriptPath = path.join(process.cwd(), 'public', 'assets', 'aistudio', 'asset_9f86d022.py');
    } else if (fnName === 'crypto_gbp') {
      targetScriptPath = path.join(process.cwd(), 'public', 'assets', 'aistudio', 'crypto_gbp_d8ff28cf.py');
    }
  }

  // 1. Try executing via Python 3 with urllib/requests fallback
  if (fs.existsSync(targetScriptPath)) {
    const pythonCode = `
import sys, json, os, urllib.request, urllib.parse

# Inject requests fallback shim if not installed
if 'requests' not in sys.modules:
    try:
        import requests
    except ImportError:
        class RequestsResponse:
            def __init__(self, data, status_code=200):
                self._data = data
                self.status_code = status_code
            def json(self):
                return json.loads(self._data.decode('utf-8'))
            def raise_for_status(self):
                if self.status_code >= 400:
                    raise Exception(f'HTTP {self.status_code}')
        class RequestsShim:
            @staticmethod
            def get(url, params=None, headers=None, timeout=15):
                if params:
                    url += '?' + urllib.parse.urlencode(params)
                req = urllib.request.Request(url, headers=headers or {'User-Agent': 'Mozilla/5.0'})
                with urllib.request.urlopen(req, timeout=timeout) as resp:
                    return RequestsResponse(resp.read(), resp.status)
        sys.modules['requests'] = RequestsShim()

import importlib.util
script_path = sys.argv[1]
args_json = sys.argv[2]
args = json.loads(args_json)

spec = importlib.util.spec_from_file_location('custom_script', script_path)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

if not hasattr(mod, 'evaluate'):
    raise Exception("Script does not define an evaluate(...) function")

result = mod.evaluate(*args)
print(json.dumps({"success": True, "result": result}))
`;

    try {
      const argsJson = JSON.stringify(parsedArgs);
      // Run Python script safely via execFileAsync (no shell escaping issues)
      const { stdout } = await execFileAsync('python3', ['-c', pythonCode, targetScriptPath, argsJson], {
        timeout: 15000,
      });

      const parsed = JSON.parse(stdout.trim());
      if (parsed.success && (typeof parsed.result === 'number' || !isNaN(parseFloat(parsed.result)))) {
        const num = parseFloat(parsed.result);
        return { success: true, result: Math.round(num * 100) / 100, formatted: `£${(Math.round(num * 100) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` };
      }
    } catch (pyErr: any) {
      logDebug('warn', 'PYTHON SCRIPT', `Python exec failed, trying Node fallback for ${fnName}: ${pyErr.message}`);
    }
  }

  // 2. High-availability Node.js fallback for asset and crypto_gbp
  try {
    if (fnName === 'asset' && parsedArgs.length >= 3) {
      const [ticker, shares, fromCurrency] = parsedArgs;
      const cleanTicker = String(ticker).toUpperCase().trim();
      const numShares = parseFloat(shares);
      const cleanFromCurr = String(fromCurrency).toUpperCase().trim();

      const yfUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${cleanTicker}?interval=1m&range=1d`;
      const yfRes = await fetch(yfUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!yfRes.ok) throw new Error(`Yahoo Finance HTTP ${yfRes.status}`);
      const yfData: any = await yfRes.json();
      const meta = yfData?.chart?.result?.[0]?.meta;
      const priceNative = parseFloat(meta?.regularMarketPrice || meta?.previousClose || meta?.chartPreviousClose || 0);

      let fx = 1.0;
      if (cleanFromCurr === 'GBX') {
        const resVal = Math.round(((priceNative / 100) * numShares) * 100) / 100;
        return { success: true, result: resVal, formatted: `£${resVal.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` };
      }
      if (cleanFromCurr !== 'GBP') {
        const fxRes = await fetch(`https://api.frankfurter.app/latest?from=${cleanFromCurr}&to=GBP`);
        if (fxRes.ok) {
          const fxData: any = await fxRes.json();
          fx = parseFloat(fxData?.rates?.GBP || 1.0);
        }
      }
      const totalGbp = Math.round((priceNative * fx * numShares) * 100) / 100;
      return { success: true, result: totalGbp, formatted: `£${totalGbp.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` };
    }

    if (fnName === 'crypto_gbp' && parsedArgs.length >= 2) {
      const [amount, cryptoSymbol] = parsedArgs;
      const numAmount = parseFloat(amount);
      const cleanSymbol = String(cryptoSymbol).toUpperCase().trim();

      const cbRes = await fetch(`https://api.coinbase.com/v2/exchange-rates?currency=${cleanSymbol}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Cortex-Engine)' },
      });
      if (!cbRes.ok) throw new Error(`Coinbase HTTP ${cbRes.status}`);
      const cbData: any = await cbRes.json();
      const gbpRate = parseFloat(cbData?.data?.rates?.GBP);
      if (!isNaN(gbpRate)) {
        const total = Math.round((numAmount * gbpRate) * 100) / 100;
        return { success: true, result: total, formatted: `£${total.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` };
      }
    }
  } catch (nodeErr: any) {
    logDebug('error', 'SCRIPT EVAL', `Node fallback failed: ${nodeErr.message}`);
  }

  return { success: false, error: `Could not evaluate script expression '${rawExpression}'` };
}

// 8g. Evaluate a single python script expression e.g. asset('TSLA', 1392, 'USD')
app.post('/api/workspaces/:workspaceId/scripts/evaluate', async (req: Request, res: Response) => {
  try {
    const { workspaceId } = req.params;
    const { expression } = req.body;
    if (!expression || typeof expression !== 'string') {
      return res.status(400).json({ success: false, error: 'expression string is required' });
    }

    const evalResult = await evaluateScriptExpression(workspaceId, expression);
    res.json(evalResult);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Evaluation failed' });
  }
});

// 8h. Evaluate batch of script expressions in parallel
app.post('/api/workspaces/:workspaceId/scripts/evaluate-batch', async (req: Request, res: Response) => {
  try {
    const { workspaceId } = req.params;
    const { expressions } = req.body;
    if (!Array.isArray(expressions)) {
      return res.status(400).json({ success: false, error: 'expressions array is required' });
    }

    const results: Record<string, { result: number; formatted: string }> = {};
    const errors: Record<string, string> = {};
    await Promise.all(
      expressions.map(async (expr: string) => {
        if (typeof expr !== 'string' || !expr.trim()) return;
        try {
          const evalRes = await evaluateScriptExpression(workspaceId, expr);
          if (evalRes.success && typeof evalRes.result === 'number') {
            results[expr] = { result: evalRes.result, formatted: evalRes.formatted || `£${evalRes.result.toFixed(2)}` };
          } else {
            errors[expr] = evalRes.error || 'Evaluation failed';
          }
        } catch (err: any) {
          errors[expr] = err?.message || 'Evaluation threw exception';
        }
      })
    );

    res.json({ success: true, results, errors });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Batch evaluation failed' });
  }
});

// ============================================================================
// Workspace Companion Example Files (<workspace>/examples/)
// ============================================================================
const MAX_EXAMPLE_FILES_PER_REQUEST = 5;
const MAX_EXAMPLE_FILE_BYTES = 50 * 1024; // 50 KB per generated text/code file

function sanitizeExampleFilename(raw: unknown, fallbackIndex = 1): string {
  const rawStr = typeof raw === 'string' ? raw.trim() : '';
  const base = path.basename(rawStr.replace(/\\/g, '/'));
  let cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^[._-]+/, '');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    cleaned = `example_${fallbackIndex}.txt`;
  }
  const ext = path.extname(cleaned);
  let stem = ext ? cleaned.slice(0, -ext.length) : cleaned;
  let safeExt = ext.replace(/[^a-zA-Z0-9.]/g, '').toLowerCase();
  if (!stem) stem = `example_${fallbackIndex}`;
  if (!safeExt || safeExt === '.') safeExt = '.txt';
  if (stem.length + safeExt.length > 80) {
    stem = stem.slice(0, Math.max(1, 80 - safeExt.length));
  }
  return `${stem}${safeExt}`;
}

async function ensureWorkspaceExamplesDir(
  workspaceId: string
): Promise<{ safeWs: string; examplesDir: string }> {
  const safeWs = sanitizeName(workspaceId) || 'workspace1';
  let storageDir = getPhysicalStorageDir();
  let examplesDir = path.join(storageDir, safeWs, 'examples');
  try {
    await fsp.mkdir(examplesDir, { recursive: true });
  } catch (mkdirErr: any) {
    if (storageDir !== FALLBACK_STORAGE_DIR) {
      logDebug(
        'warn',
        'STORAGE EXAMPLE',
        `Cannot create examples directory in "${storageDir}" (${mkdirErr.code || mkdirErr.message}). Falling back to "${FALLBACK_STORAGE_DIR}"`
      );
      effectiveStorageDir = FALLBACK_STORAGE_DIR;
      storageDir = FALLBACK_STORAGE_DIR;
      examplesDir = path.join(storageDir, safeWs, 'examples');
      await fsp.mkdir(examplesDir, { recursive: true });
    } else {
      throw mkdirErr;
    }
  }
  return { safeWs, examplesDir };
}

function getWorkspaceExamplesDirReadOnly(
  workspaceId: string
): { safeWs: string; examplesDir: string } {
  const safeWs = sanitizeName(workspaceId) || 'workspace1';
  const examplesDir = path.join(getPhysicalStorageDir(), safeWs, 'examples');
  return { safeWs, examplesDir };
}

function resolveSafeExamplePath(
  examplesDir: string,
  rawFilename: string
): { safeFilename: string; filePath: string } | null {
  if (!rawFilename || typeof rawFilename !== 'string') return null;
  if (rawFilename.includes('..') || rawFilename.includes('/') || rawFilename.includes('\\')) {
    return null;
  }
  const safeFilename = sanitizeExampleFilename(rawFilename);
  const root = path.resolve(examplesDir);
  const resolved = path.resolve(root, safeFilename);
  if (!resolved.startsWith(root + path.sep)) return null;
  return { safeFilename, filePath: resolved };
}

interface PersistedExampleFile {
  filename: string;
  language: string;
  description: string;
  url: string;
  downloadUrl: string;
  sizeBytes: number;
  attachToTitle: string;
}

function unescapeDoubleEscapedWhitespace(raw: string): string {
  const realNewlines = (raw.match(/\n/g) || []).length;
  const literalNewlines = (raw.match(/\\r\\n|\\n/g) || []).length;
  // Only unescape when the file is collapsed onto a single line (<= 1 real newline)
  if (literalNewlines === 0 || realNewlines > 1) {
    return raw;
  }

  let out = raw.replace(
    /\\\\r\\\\n|\\\\n|\\\\r|\\\\t|\\r\\n|\\n|\\r|\\t/g,
    match => {
      if (match === '\\\\r\\\\n') return '\\r\\n';
      if (match === '\\\\n') return '\\n';
      if (match === '\\\\r') return '\\r';
      if (match === '\\\\t') return '\\t';
      if (match === '\\r\\n' || match === '\\n' || match === '\\r') return '\n';
      if (match === '\\t') return '\t';
      return match;
    }
  );

  // If quotes were also double-escaped (every " preceded by \), restore plain quotes
  if (!/(^|[^\\])"/.test(out) && /\\"/.test(out)) {
    out = out.replace(/\\"/g, '"');
  }

  return out;
}

function normalizeGeneratedFileContent(entry: any): string {
  let content = '';
  if (Array.isArray(entry?.lines) && entry.lines.length > 0) {
    content = entry.lines
      .map((line: unknown) => String(line ?? '').replace(/\r/g, ''))
      .join('\n');
  } else if (typeof entry?.content === 'string') {
    content = entry.content;
  }

  content = content.replace(/\r\n?/g, '\n');
  content = unescapeDoubleEscapedWhitespace(content);
  content = content.replace(/\r\n?/g, '\n');

  if (!content.trim()) return '';
  return content.endsWith('\n') ? content : `${content}\n`;
}

async function persistGeneratedExampleFiles(
  workspaceId: string,
  rawFiles: unknown
): Promise<PersistedExampleFile[]> {
  if (!Array.isArray(rawFiles) || rawFiles.length === 0) return [];
  const { safeWs, examplesDir } = await ensureWorkspaceExamplesDir(workspaceId);
  const saved: PersistedExampleFile[] = [];

  for (let i = 0; i < Math.min(rawFiles.length, MAX_EXAMPLE_FILES_PER_REQUEST); i++) {
    const entry = rawFiles[i] as any;
    const content = normalizeGeneratedFileContent(entry);
    if (!content) continue;

    const contentBuffer = Buffer.from(content, 'utf-8');
    if (contentBuffer.length > MAX_EXAMPLE_FILE_BYTES) {
      logDebug(
        'warn',
        'STORAGE EXAMPLE',
        `Skipping oversized generated file "${entry.filename}" (${contentBuffer.length} bytes > ${MAX_EXAMPLE_FILE_BYTES})`
      );
      continue;
    }

    const baseSafeName = sanitizeExampleFilename(entry.filename, i + 1);
    const ext = path.extname(baseSafeName);
    const stem = baseSafeName.slice(0, baseSafeName.length - ext.length);

    let chosenName = baseSafeName;
    let chosenPath = path.join(examplesDir, chosenName);

    // Avoid silently overwriting a different existing file; reuse only if identical
    for (let suffix = 2; suffix <= 99; suffix++) {
      if (!fs.existsSync(chosenPath)) break;
      try {
        const existingContent = await fsp.readFile(chosenPath, 'utf-8');
        if (existingContent.replace(/\r\n/g, '\n') === content) break;
      } catch {
        // Proceed to next suffix
      }
      chosenName = `${stem}_${suffix}${ext}`;
      chosenPath = path.join(examplesDir, chosenName);
    }

    const resolvedCheck = resolveSafeExamplePath(examplesDir, chosenName);
    if (!resolvedCheck) continue;

    await fsp.writeFile(resolvedCheck.filePath, content, 'utf-8');

    const encodedWs = encodeURIComponent(safeWs);
    const encodedFile = encodeURIComponent(resolvedCheck.safeFilename);
    const url = `/api/workspaces/${encodedWs}/examples/${encodedFile}`;

    saved.push({
      filename: resolvedCheck.safeFilename,
      language: typeof entry.language === 'string' ? entry.language.trim().slice(0, 24) : '',
      description: typeof entry.description === 'string' ? entry.description.trim().slice(0, 300) : '',
      url,
      downloadUrl: `${url}?download=1`,
      sizeBytes: contentBuffer.length,
      attachToTitle: typeof entry.attachToTitle === 'string' ? entry.attachToTitle.trim() : '',
    });

    logDebug(
      'success',
      'STORAGE EXAMPLE',
      `Saved example file "${resolvedCheck.safeFilename}" (${contentBuffer.length} bytes) in ${safeWs}/examples/`
    );
  }

  return saved;
}

// 8c. List companion example files in <workspace>/examples/
app.get('/api/workspaces/:workspaceId/examples', async (req: Request, res: Response) => {
  try {
    const { safeWs, examplesDir } = getWorkspaceExamplesDirReadOnly(req.params.workspaceId);
    if (!fs.existsSync(examplesDir)) {
      return res.json({ success: true, workspaceId: safeWs, files: [] });
    }
    const entries = await fsp.readdir(examplesDir, { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
      if (!entry.isFile() || entry.name.startsWith('.')) continue;
      const target = resolveSafeExamplePath(examplesDir, entry.name);
      if (!target) continue;
      const stat = await fsp.stat(target.filePath);
      const url = `/api/workspaces/${encodeURIComponent(safeWs)}/examples/${encodeURIComponent(entry.name)}`;
      files.push({
        filename: entry.name,
        sizeBytes: stat.size,
        lastModified: stat.mtime.toISOString(),
        url,
        downloadUrl: `${url}?download=1`,
      });
    }
    files.sort((a, b) => a.filename.localeCompare(b.filename));
    return res.json({ success: true, workspaceId: safeWs, files });
  } catch (err: any) {
    logDebug('error', 'STORAGE EXAMPLE', `Failed to list example files: ${err.message}`, err.stack);
    return res.status(500).json({ success: false, error: 'Failed to list example files' });
  }
});

// 8d. Read or download a companion example file (always non-executable text/plain + nosniff)
app.get('/api/workspaces/:workspaceId/examples/:filename', async (req: Request, res: Response) => {
  try {
    const { examplesDir } = getWorkspaceExamplesDirReadOnly(req.params.workspaceId);
    const target = resolveSafeExamplePath(examplesDir, req.params.filename);
    if (!target || !fs.existsSync(target.filePath)) {
      return res.status(404).json({ success: false, error: 'Example file not found' });
    }
    const isDownload = req.query.download === '1' || req.query.download === 'true';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    if (isDownload) {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${target.safeFilename}"`);
    } else {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    }
    const content = await fsp.readFile(target.filePath, 'utf-8');
    return res.send(content);
  } catch (err: any) {
    logDebug('error', 'STORAGE EXAMPLE', `Failed to read example file: ${err.message}`, err.stack);
    return res.status(500).json({ success: false, error: 'Failed to read example file' });
  }
});

// 8e. Delete a companion example file from <workspace>/examples/
app.delete('/api/workspaces/:workspaceId/examples/:filename', async (req: Request, res: Response) => {
  try {
    const { examplesDir } = getWorkspaceExamplesDirReadOnly(req.params.workspaceId);
    const target = resolveSafeExamplePath(examplesDir, req.params.filename);
    if (!target || !fs.existsSync(target.filePath)) {
      return res.status(404).json({ success: false, error: 'Example file not found' });
    }
    await fsp.unlink(target.filePath);
    logDebug('info', 'STORAGE EXAMPLE', `Deleted example file "${target.safeFilename}"`);
    return res.json({ success: true, filename: target.safeFilename });
  } catch (err: any) {
    logDebug('error', 'STORAGE EXAMPLE', `Failed to delete example file: ${err.message}`, err.stack);
    return res.status(500).json({ success: false, error: 'Failed to delete example file' });
  }
});

// 9. AI Mind Map Generator using Gemini API (Change 1)
app.post('/api/ai/generate-mindmap', async (req: Request, res: Response) => {
  const startTime = Date.now();
  try {
    const {
      topic,
      extendMode,
      existingNodes,
      existingEdges,
      currentTitle,
      workspaceId,
      includeExampleFiles = true,
    } = req.body;
    const safeWsId = sanitizeName(typeof workspaceId === 'string' && workspaceId.trim() ? workspaceId.trim() : 'workspace1') || 'workspace1';
    const shouldIncludeExampleFiles = includeExampleFiles !== false;
    if (!topic || typeof topic !== 'string' || topic.trim().length < 2) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a valid topic or description for the mind map.',
      });
    }

    let apiKey = (process.env.GEMINI_API_KEY || '').trim();
    // Strip surrounding quotes that often come from Windows set "KEY=..." or set KEY="value"
    apiKey = apiKey.replace(/^["']|["']$/g, '').trim();

    // Secondary fallback: inspect local .env file directly if process.env wasn't hydrated
    if (!apiKey) {
      try {
        const envPath = path.join(process.cwd(), '.env');
        if (fs.existsSync(envPath)) {
          const envContent = fs.readFileSync(envPath, 'utf-8');
          const match = envContent.match(/GEMINI_API_KEY\s*=\s*([^\r\n]+)/);
          if (match && match[1]) {
            apiKey = match[1].trim().replace(/^["']|["']$/g, '').trim();
          }
        }
      } catch (err) {
        logDebug('warn', 'GEMINI_AI', 'Could not read .env fallback', err);
      }
    }

    if (!apiKey) {
      logDebug('warn', 'GEMINI_AI', 'GEMINI_API_KEY is not defined in server environment');
      return res.status(400).json({
        success: false,
        error:
          'GEMINI_API_KEY is not configured on the server. Please add GEMINI_API_KEY=your_key to your .env file or set it in your server startup environment.',
      });
    }

    const mindmapModels: Array<{ name: string; useLowThinking?: boolean }> = [
      { name: 'gemini-3.1-flash-lite', useLowThinking: false },
      { name: 'gemini-4-hydrogen', useLowThinking: true },
    ];

    // Helper to format NodeUrlLink objects (supports external URLs and workspace example file links)
    const formatLinks = (linksArray?: any[]) => {
      if (!Array.isArray(linksArray)) return undefined;
      const valid = linksArray
        .filter(l => {
          if (!l || typeof l.url !== 'string') return false;
          const u = l.url.trim();
          if (!u) return false;
          return !/^(javascript|data|vbscript):/i.test(u);
        })
        .map((l, idx) => ({
          id: `link-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          label: String(l.label || l.title || 'Reference').slice(0, 48),
          url: l.url.trim(),
        }));
      return valid.length > 0 ? valid : undefined;
    };

    const attachExampleFilesToNodes = (
      targetNodes: DiagramNode[],
      files: PersistedExampleFile[],
      fallbackNodeId?: string
    ) => {
      if (files.length === 0 || targetNodes.length === 0) return;

      const normalizeTitle = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const fallbackNode =
        (fallbackNodeId ? targetNodes.find(n => n.id === fallbackNodeId) : undefined) ||
        targetNodes.find(n => n.data?.level === 0) ||
        targetNodes[0];

      files.forEach((file, idx) => {
        const wanted = normalizeTitle(file.attachToTitle || '');
        let matched = wanted
          ? targetNodes.find(n => normalizeTitle(n.label || '') === wanted)
          : undefined;
        if (!matched && wanted) {
          matched = targetNodes.find(n => {
            const labelNorm = normalizeTitle(n.label || '');
            return labelNorm && (labelNorm.includes(wanted) || wanted.includes(labelNorm));
          });
        }
        const destination = matched || fallbackNode;
        if (!destination) return;

        const existingLinks = Array.isArray(destination.links) ? destination.links : [];
        if (!existingLinks.some(l => l.url === file.url)) {
          const linkLabel = `File: ${file.filename}`.slice(0, 48);
          destination.links = [
            ...existingLinks,
            {
              id: `file-link-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
              label: linkLabel,
              url: file.url,
            },
          ];
        }
      });
    };

    // =========================================================================
    // BRANCH A: EXTEND EXISTING MIND MAP (User already has nodes on the canvas)
    // =========================================================================
    if (extendMode === true && Array.isArray(existingNodes) && existingNodes.length > 0) {
      logDebug('info', 'GEMINI_AI', `Extending existing mind map (${existingNodes.length} nodes) for prompt: "${topic.slice(0, 80)}..."`);

      const nodeSummary = existingNodes.slice(0, 40).map((n: any) => ({
        id: String(n.id),
        label: String(n.label || 'Untitled'),
        level: n.data?.level ?? 1,
        x: Math.round(n.x || 0),
        y: Math.round(n.y || 0),
        description: (n.documentation?.description || '').slice(0, 140),
      }));

      const extendPromptText = `You are an expert system architect and knowledge mapper extending an existing mind map.
The current mind map already contains the following existing nodes on the canvas:
${JSON.stringify(nodeSummary, null, 2)}

The user has given this request to expand and add to this mind map:
"${topic.trim()}"

INSTRUCTIONS FOR EXTENDING:
1. Examine the existing nodes and the user prompt.
2. Determine which existing node(s) the new concept(s) should attach to.
   - For each new branch, you MUST provide "parentNodeId" which EXACTLY matches one of the existing node IDs from the list above.
3. Generate 1 to 4 new branch concept(s) that directly build upon and expand the existing mind map according to the user's prompt.
4. For every new node, provide in-depth technical explanations. If the prompt requests a specific description length (e.g. 10 sentences per node, or comprehensive paragraphs), faithfully fulfill that requirement with thorough, informative technical explanations, architectural context, best practices, and trade-offs. If no specific length is specified, provide rich, detailed explanations (3-8 sentences per node) rather than brief snippets.
5. For every node where appropriate, include authoritative, high-quality external reference URL links.
6. Each new branch can also have 1 to 3 subbranches.

Return a JSON object conforming to the schema with:
- newBranches: An array of 1 to 4 new branches to connect to the existing mind map. Each branch must have:
  - parentNodeId: The exact ID of the existing node it connects to.
  - title: Concept name (under 5 words).
  - description: Thorough, deep technical explanation (matching any requested length, e.g. up to 10 sentences if requested).
  - color: Hex color code (e.g. #3b82f6, #10b981, #f59e0b, #ec4899, #8b5cf6, #06b6d4).
  - links: Array of 1 to 2 authoritative external URL links where appropriate.
  - subbranches: An array of 1 to 3 sub-topics under this branch, each with:
    - title: Sub-topic name (under 4 words).
    - description: In-depth technical explanation (matching requested sentence count).
    - links: Array of 1 to 2 authoritative external URL links where appropriate.${
      shouldIncludeExampleFiles
        ? `
- exampleFiles: An array of 0 to 3 runnable companion code/example files ONLY when the prompt requests or clearly benefits from code, programs, scripts, configs, or example files (e.g. a Hello World C++ program -> "hello_world.cpp"). Each item must include:
  - filename: Simple filename with extension and no directories (e.g. "hello_world.cpp", "app.py").
  - language: Short language label (e.g. "cpp", "python", "javascript").
  - description: Brief 1-sentence summary of what the file demonstrates.
  - lines: Array of strings containing the complete, working, well-commented source code, with EXACTLY ONE line of code per array element. Preserve leading indentation spaces and use "" for blank lines. Never collapse multiple lines into one string.
  - attachToTitle: Exact title of the new branch or subbranch node that this file belongs to.
If no example file is appropriate, return an empty exampleFiles array [].`
        : ''
    }`;

      const extendResponse = await generateWithGeminiFallback({
        apiKey,
        models: mindmapModels,
        contents: extendPromptText,
        contextLabel: 'mind map extension',
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              newBranches: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    parentNodeId: { type: Type.STRING },
                    title: { type: Type.STRING },
                    description: { type: Type.STRING },
                    color: { type: Type.STRING },
                    links: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          label: { type: Type.STRING },
                          url: { type: Type.STRING },
                        },
                        required: ['label', 'url'],
                      },
                    },
                    subbranches: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          title: { type: Type.STRING },
                          description: { type: Type.STRING },
                          links: {
                            type: Type.ARRAY,
                            items: {
                              type: Type.OBJECT,
                              properties: {
                                label: { type: Type.STRING },
                                url: { type: Type.STRING },
                              },
                              required: ['label', 'url'],
                            },
                          },
                        },
                        required: ['title', 'description'],
                      },
                    },
                  },
                  required: ['parentNodeId', 'title', 'description'],
                },
              },
              ...(shouldIncludeExampleFiles
                ? {
                    exampleFiles: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          filename: { type: Type.STRING },
                          language: { type: Type.STRING },
                          description: { type: Type.STRING },
                          lines: {
                            type: Type.ARRAY,
                            items: { type: Type.STRING },
                          },
                          attachToTitle: { type: Type.STRING },
                        },
                        required: ['filename', 'lines'],
                      },
                    },
                  }
                : {}),
            },
            required: ['newBranches'],
          },
        },
      });

      const parsed = JSON.parse(extendResponse.text.trim());
      const newBranches = Array.isArray(parsed.newBranches) ? parsed.newBranches : [];

      // Calculate center of existing mind map
      const avgX = existingNodes.reduce((acc: number, n: any) => acc + (n.x || 0), 0) / existingNodes.length || 600;
      const avgY = existingNodes.reduce((acc: number, n: any) => acc + (n.y || 0), 0) / existingNodes.length || 350;

      const occupiedPositions: Array<{ x: number; y: number }> = existingNodes.map((n: any) => ({
        x: n.x || 0,
        y: n.y || 0,
      }));

      const isPositionOccupied = (x: number, y: number, tolerance = 60) => {
        return occupiedPositions.some(p => Math.abs(p.x - x) < tolerance * 1.5 && Math.abs(p.y - y) < tolerance);
      };

      const newGeneratedNodes: DiagramNode[] = [];
      const newGeneratedEdges: DiagramEdge[] = [];
      const defaultColors = ['#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4'];
      const normalizeMindmapHex = (raw: unknown, fallback: string): string => {
        if (typeof raw !== 'string') return fallback;
        const m = raw.trim().match(/^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/);
        if (m) return `#${m[1].toLowerCase()}`;
        const m3 = raw.trim().match(/^#([0-9a-fA-F]{3})[0-9a-fA-F]?$/);
        if (m3) {
          const [r, g, bl] = m3[1].split('');
          return `#${r}${r}${g}${g}${bl}${bl}`.toLowerCase();
        }
        return fallback;
      };
      const mindmapHexToRgba = (hex: string, alpha: number): string => {
        const clean = hex.replace('#', '');
        const r = parseInt(clean.slice(0, 2), 16);
        const g = parseInt(clean.slice(2, 4), 16);
        const bl = parseInt(clean.slice(4, 6), 16);
        return `rgba(${r}, ${g}, ${bl}, ${alpha})`;
      };

      newBranches.forEach((b: any, bIdx: number) => {
        const parent =
          existingNodes.find((n: any) => n.id === b.parentNodeId) ||
          existingNodes.find((n: any) => n.data?.level === 0) ||
          existingNodes[0];

        const parentX = parent?.x ?? avgX;
        const parentY = parent?.y ?? avgY;
        const parentLevel = parent?.data?.level ?? 1;

        const fallbackColor = defaultColors[(existingNodes.length + bIdx) % defaultColors.length];
        const color = normalizeMindmapHex(b.color, fallbackColor);
        const branchOffset = bIdx - (newBranches.length - 1) / 2;
        const outwardLean = parentX < avgX - 40 ? -45 : parentX > avgX + 40 ? 45 : 0;

        let branchX = Math.round(parentX + outwardLean + branchOffset * 210);
        let branchY = Math.round(parentY + 150 + (Math.abs(branchOffset) < 0.25 && newBranches.length >= 3 ? 30 : 0));

        // Avoid overlap with existing nodes (fan downward / outward cleanly)
        let attempts = 0;
        while (isPositionOccupied(branchX, branchY) && attempts < 14) {
          if (attempts % 2 === 0) {
            branchX += (attempts / 2 + 1) * (outwardLean < 0 ? -90 : 90);
          } else {
            branchY += 85;
          }
          attempts++;
        }
        occupiedPositions.push({ x: branchX, y: branchY });

        const branchId = `mm-ext-${Date.now()}-${bIdx}`;
        newGeneratedNodes.push({
          id: branchId,
          type: 'mindmap-oval',
          label: b.title,
          x: branchX,
          y: branchY,
          width: 115,
          height: 55,
          style: {
            fill: mindmapHexToRgba(color, 0.9),
            stroke: color,
            strokeWidth: 2,
            textColor: '#ffffff',
            gradient: true,
          },
          data: { level: parentLevel + 1 },
          documentation: {
            description: b.description,
            status: 'approved',
            tags: ['MindMap', 'Extended'],
          },
          links: formatLinks(b.links),
        });

        const branchDx = branchX - parentX;
        const branchDy = branchY - parentY;
        const parentAnchor =
          branchDy < 95 && Math.abs(branchDx) > 150
            ? branchDx < 0
              ? 'left'
              : 'right'
            : branchDx < -60
            ? 'bottom-left'
            : branchDx > 60
            ? 'bottom-right'
            : 'bottom';
        const childTargetAnchor =
          branchDy < 95 && Math.abs(branchDx) > 150
            ? branchDx < 0
              ? 'right'
              : 'left'
            : 'top';

        // Edge from existing parent to new branch
        newGeneratedEdges.push({
          id: `edge-${parent.id}-${branchId}`,
          sourceNodeId: parent.id,
          targetNodeId: branchId,
          sourceAnchor: parentAnchor,
          targetAnchor: childTargetAnchor,
          type: 'curved',
          lineStyle: 'solid',
          markerStart: 'none',
          markerEnd: 'none',
          color: color,
          strokeWidth: 2.5,
        });

        // Subbranches fanning downward beneath the new branch
        const subbranches = Array.isArray(b.subbranches) ? b.subbranches : [];
        const subCount = subbranches.length;
        if (subCount > 0) {
          const subSpacingX = subCount >= 3 ? 145 : 170;

          subbranches.forEach((sub: any, sIdx: number) => {
            const subId = `mm-ext-sub-${Date.now()}-${bIdx}-${sIdx}`;
            const subOffset = sIdx - (subCount - 1) / 2;
            let subX = Math.round(branchX + outwardLean * 0.5 + subOffset * subSpacingX);
            let subY = Math.round(branchY + 150 + (sIdx % 2 === 1 ? 12 : 0));

            let sAttempts = 0;
            while (isPositionOccupied(subX, subY) && sAttempts < 14) {
              if (sAttempts % 2 === 0) {
                subX += (sAttempts / 2 + 1) * (subOffset < 0 ? -85 : 85);
              } else {
                subY += 80;
              }
              sAttempts++;
            }
            occupiedPositions.push({ x: subX, y: subY });

            newGeneratedNodes.push({
              id: subId,
              type: 'mindmap-oval',
              label: sub.title,
              x: subX,
              y: subY,
              width: 115,
              height: 55,
              style: {
                fill: mindmapHexToRgba(color, 0.7),
                stroke: color,
                strokeWidth: 1.5,
                textColor: '#ffffff',
                gradient: true,
              },
              data: { level: parentLevel + 2 },
              documentation: {
                description: sub.description,
                status: 'approved',
                tags: ['MindMap', 'ExtendedSubtopic'],
              },
              links: formatLinks(sub.links),
            });

            const subDx = subX - branchX;
            const subSourceAnchor =
              subDx < -45 ? 'bottom-left' : subDx > 45 ? 'bottom-right' : 'bottom';
            const subTargetAnchor =
              subDx < -95 ? 'top-right' : subDx > 95 ? 'top-left' : 'top';

            newGeneratedEdges.push({
              id: `edge-${branchId}-${subId}`,
              sourceNodeId: branchId,
              targetNodeId: subId,
              sourceAnchor: subSourceAnchor,
              targetAnchor: subTargetAnchor,
              type: 'curved',
              lineStyle: 'solid',
              markerStart: 'none',
              markerEnd: 'none',
              color: color,
              strokeWidth: 2,
            });
          });
        }
      });

      const createdFiles = shouldIncludeExampleFiles
        ? await persistGeneratedExampleFiles(safeWsId, parsed.exampleFiles)
        : [];
      attachExampleFilesToNodes(newGeneratedNodes, createdFiles, newGeneratedNodes[0]?.id);

      const durationMs = Date.now() - startTime;
      logDebug(
        'success',
        'GEMINI_AI',
        `Extended mind map with ${newGeneratedNodes.length} new nodes, ${newGeneratedEdges.length} new edges, and ${createdFiles.length} example file(s) in ${durationMs}ms`
      );

      return res.json({
        success: true,
        extended: true,
        title: currentTitle || 'Extended Mind Map',
        nodes: [...existingNodes, ...newGeneratedNodes],
        edges: [...(existingEdges || []), ...newGeneratedEdges],
        addedNodes: newGeneratedNodes,
        addedEdges: newGeneratedEdges,
        addedNodeCount: newGeneratedNodes.length,
        addedNodeIds: newGeneratedNodes.map(n => n.id),
        createdFiles,
        durationMs,
      });
    }

    // =========================================================================
    // BRANCH B: GENERATE FRESH MIND MAP FROM SCRATCH
    // =========================================================================
    logDebug('info', 'GEMINI_AI', `Generating fresh mind map for topic: "${topic.slice(0, 80)}..."`);

    const promptText = `You are an expert system architect, researcher, and knowledge mapper.
Create a comprehensive, richly structured mind map for the following topic:
"${topic.trim()}"

INSTRUCTIONS FOR DEPTH, DESCRIPTIONS & URL LINKS:
- Provide comprehensive, in-depth descriptions for the central topic, every branch, and every subbranch.
- If the prompt requests a specific description length (such as 10 sentences per node, or comprehensive paragraphs), faithfully fulfill that requirement with thorough, informative technical explanations, architectural context, best practices, and trade-offs. If no specific length is specified, provide rich, detailed explanations (3-8 sentences per node) rather than brief snippets.
- For every node where appropriate, include authoritative, high-quality external reference URL links (e.g. official documentation, Wikipedia, W3C/IETF/ISO standards, GitHub projects, cloud provider docs, or developer guides).

Return a JSON object conforming to the schema with:
- title: A concise, professional title for this mind map (under 6 words).
- centralTopic: The core theme or main subject (under 5 words).
- centralDescription: Thorough summary of this theme (expand to the requested sentence count, e.g. up to 10 sentences if requested).
- links: Array of 1 to 3 authoritative external URL links for this central topic.
- branches: An array of 4 to 6 main high-level concept branches. Each branch must have:
  - title: Concept name (under 5 words).
  - description: Thorough, deep technical explanation (expand to the requested sentence count, e.g. up to 10 sentences if requested).
  - color: Hex color code for this branch family (e.g. #3b82f6, #10b981, #f59e0b, #ec4899, #8b5cf6, #06b6d4).
  - links: Array of 1 to 3 authoritative external URL links for this concept where appropriate.
  - subbranches: An array of 2 to 3 specific sub-topics/tactics/components under this branch. Each must have:
    - title: Sub-topic name (under 4 words).
    - description: In-depth technical explanation (expand to the requested sentence count, e.g. up to 10 sentences if requested).
    - links: Array of 1 to 2 authoritative external URL links where appropriate.${
      shouldIncludeExampleFiles
        ? `
- exampleFiles: An array of 0 to 3 complete, runnable companion example files ONLY when the prompt requests or clearly benefits from code, programs, scripts, configs, or sample files (for example, a Hello World C++ program should produce "hello_world.cpp" containing the full runnable C++ program). Each item must include:
  - filename: Simple filename with extension and no directories (e.g. "hello_world.cpp", "main.py", "index.html").
  - language: Short language identifier (e.g. "cpp", "python", "javascript").
  - description: Brief 1-sentence summary of what the file demonstrates.
  - lines: Array of strings containing the complete, working, well-commented source code, with EXACTLY ONE line of code per array element. Preserve leading indentation spaces and use "" for blank lines. Never collapse multiple lines into one string.
  - attachToTitle: Exact title of the central topic, branch, or subbranch node that describes or links to this file.
If the topic is purely conceptual and does not call for sample files, return an empty exampleFiles array [].`
        : ''
    }`;

    const response = await generateWithGeminiFallback({
      apiKey,
      models: mindmapModels,
      contents: promptText,
      contextLabel: 'mind map generation',
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            centralTopic: { type: Type.STRING },
            centralDescription: { type: Type.STRING },
            links: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  label: { type: Type.STRING },
                  url: { type: Type.STRING },
                },
                required: ['label', 'url'],
              },
            },
            branches: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  description: { type: Type.STRING },
                  color: { type: Type.STRING },
                  links: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        label: { type: Type.STRING },
                        url: { type: Type.STRING },
                      },
                      required: ['label', 'url'],
                    },
                  },
                  subbranches: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        title: { type: Type.STRING },
                        description: { type: Type.STRING },
                        links: {
                          type: Type.ARRAY,
                          items: {
                            type: Type.OBJECT,
                            properties: {
                              label: { type: Type.STRING },
                              url: { type: Type.STRING },
                            },
                            required: ['label', 'url'],
                          },
                        },
                      },
                      required: ['title', 'description'],
                    },
                  },
                },
                required: ['title', 'description', 'subbranches'],
              },
            },
            ...(shouldIncludeExampleFiles
              ? {
                  exampleFiles: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        filename: { type: Type.STRING },
                        language: { type: Type.STRING },
                        description: { type: Type.STRING },
                        lines: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                        attachToTitle: { type: Type.STRING },
                      },
                      required: ['filename', 'lines'],
                    },
                  },
                }
              : {}),
          },
          required: ['title', 'centralTopic', 'centralDescription', 'branches'],
        },
      },
    });

    const rawJson = (response.text || '{}').trim();
    const data = JSON.parse(rawJson);

    const title = data.title || 'Mind Map';
    const centralTopic = data.centralTopic || topic.trim();
    const centralDescription = data.centralDescription || `Mind map exploration of ${topic.trim()}`;
    const branches = Array.isArray(data.branches) ? data.branches : [];

    // Using formatLinks defined above for Branch A and B

    // Construct diagram nodes & edges as a top-down fanning tree growing downward from root
    const generatedNodes: DiagramNode[] = [];
    const generatedEdges: DiagramEdge[] = [];

    const stamp = Date.now();
    const coreId = `mm-core-${stamp}`;
    const coreWidth = 115;
    const coreHeight = 55;
    const coreX = 620;
    const coreY = 120;

    generatedNodes.push({
      id: coreId,
      type: 'mindmap-oval',
      label: centralTopic,
      x: coreX,
      y: coreY,
      width: coreWidth,
      height: coreHeight,
      style: {
        fill: 'rgba(124, 58, 237, 0.95)',
        stroke: '#c084fc',
        strokeWidth: 3,
        textColor: '#ffffff',
        gradient: true,
      },
      data: { level: 0 },
      documentation: {
        description: centralDescription,
        status: 'approved',
        tags: ['MindMap', 'CentralTopic'],
      },
      links: formatLinks(data.links),
    });

    const defaultColors = ['#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4'];
    const normalizeMindmapHex = (raw: unknown, fallback: string): string => {
      if (typeof raw !== 'string') return fallback;
      const m = raw.trim().match(/^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/);
      if (m) return `#${m[1].toLowerCase()}`;
      const m3 = raw.trim().match(/^#([0-9a-fA-F]{3})[0-9a-fA-F]?$/);
      if (m3) {
        const [r, g, bl] = m3[1].split('');
        return `#${r}${r}${g}${g}${bl}${bl}`.toLowerCase();
      }
      return fallback;
    };
    const mindmapHexToRgba = (hex: string, alpha: number): string => {
      const clean = hex.replace('#', '');
      const r = parseInt(clean.slice(0, 2), 16);
      const g = parseInt(clean.slice(2, 4), 16);
      const bl = parseInt(clean.slice(4, 6), 16);
      return `rgba(${r}, ${g}, ${bl}, ${alpha})`;
    };
    const totalBranches = branches.length;
    const placedBoxes: Array<{ x: number; y: number; w: number; h: number }> = [
      { x: coreX, y: coreY, w: coreWidth, h: coreHeight },
    ];

    const overlapsBox = (x: number, y: number, padX = 28, padY = 22) =>
      placedBoxes.some(
        b =>
          x < b.x + b.w + padX &&
          x + coreWidth + padX > b.x &&
          y < b.y + b.h + padY &&
          y + coreHeight + padY > b.y
      );

    interface PlacedBranchMeta {
      branch: any;
      idx: number;
      branchId: string;
      branchX: number;
      branchY: number;
      offsetFromCenter: number;
      color: string;
    }

    const placedBranches: PlacedBranchMeta[] = [];

    // Pass 1: Place all Level 1 branches in a tiered downward fan from the top root
    branches.forEach((b: any, idx: number) => {
      const half = (totalBranches - 1) / 2;
      const offsetFromCenter = totalBranches > 1 ? idx - half : 0;
      const absNorm = half > 0 ? Math.abs(offsetFromCenter) / half : 0;
      const isLeftOuter = totalBranches >= 3 && idx === 0;
      const isRightOuter = totalBranches >= 3 && idx === totalBranches - 1;

      const branchStepX = totalBranches <= 4 ? 220 : 215;
      const branchX = Math.round(coreX + offsetFromCenter * branchStepX);

      let dy = 145;
      if (isLeftOuter || isRightOuter) {
        dy = 145;
      } else if (totalBranches >= 5 && absNorm >= 0.45) {
        dy = 265;
      } else {
        dy = totalBranches <= 4 ? 285 : 395;
      }
      const branchY = Math.round(coreY + dy);
      const color = normalizeMindmapHex(b.color, defaultColors[idx % defaultColors.length]);
      const branchId = `mm-branch-${idx}-${stamp}`;

      placedBoxes.push({ x: branchX, y: branchY, w: coreWidth, h: coreHeight });
      placedBranches.push({
        branch: b,
        idx,
        branchId,
        branchX,
        branchY,
        offsetFromCenter,
        color,
      });

      generatedNodes.push({
        id: branchId,
        type: 'mindmap-oval',
        label: b.title,
        x: branchX,
        y: branchY,
        width: coreWidth,
        height: coreHeight,
        style: {
          fill: mindmapHexToRgba(color, 0.9),
          stroke: color,
          strokeWidth: 2,
          textColor: '#ffffff',
          gradient: true,
        },
        data: { level: 1 },
        documentation: {
          description: b.description,
          status: 'approved',
          tags: ['MindMap', 'Concept'],
        },
        links: formatLinks(b.links),
      });

      let sourceAnchor: string = 'bottom';
      let targetAnchor: string = 'top';
      if (isLeftOuter) {
        sourceAnchor = 'left';
        targetAnchor = 'right';
      } else if (isRightOuter) {
        sourceAnchor = 'right';
        targetAnchor = 'left';
      } else if (offsetFromCenter < -0.15) {
        sourceAnchor = 'bottom-left';
        targetAnchor = 'top';
      } else if (offsetFromCenter > 0.15) {
        sourceAnchor = 'bottom-right';
        targetAnchor = 'top';
      }

      generatedEdges.push({
        id: `edge-${coreId}-${branchId}`,
        sourceNodeId: coreId,
        targetNodeId: branchId,
        sourceAnchor,
        targetAnchor,
        type: 'curved',
        lineStyle: 'solid',
        markerStart: 'none',
        markerEnd: 'none',
        color,
        strokeWidth: 2.5,
      });
    });

    // Pass 2: Fan out Level 2 sub-branches below/around each Level 1 branch
    placedBranches.forEach(({ branch: b, idx, branchId, branchX, branchY, offsetFromCenter, color }) => {
      const subbranches = Array.isArray(b.subbranches) ? b.subbranches : [];
      const subCount = subbranches.length;
      if (subCount === 0) return;

      const isLeftOuter = totalBranches >= 3 && idx === 0;
      const isRightOuter = totalBranches >= 3 && idx === totalBranches - 1;

      subbranches.forEach((sub: any, sIdx: number) => {
        const subId = `mm-sub-${idx}-${sIdx}-${stamp}`;
        let subX: number;
        let subY: number;
        let sourceAnchor: string;
        let targetAnchor: string;

        if (isLeftOuter) {
          if (sIdx === 0) {
            subX = branchX - 245;
            subY = branchY + 85;
            sourceAnchor = 'left';
            targetAnchor = 'right';
          } else if (sIdx === 1) {
            subX = branchX - 70;
            subY = branchY + 135;
            sourceAnchor = 'bottom';
            targetAnchor = 'top-right';
          } else {
            subX = branchX + 75;
            subY = branchY + 145;
            sourceAnchor = 'bottom-right';
            targetAnchor = 'top-left';
          }
        } else if (isRightOuter) {
          if (sIdx === 0) {
            subX = branchX + 245;
            subY = branchY + 85;
            sourceAnchor = 'right';
            targetAnchor = 'left';
          } else if (sIdx === 1) {
            subX = branchX + 70;
            subY = branchY + 135;
            sourceAnchor = 'bottom';
            targetAnchor = 'top-left';
          } else {
            subX = branchX - 75;
            subY = branchY + 145;
            sourceAnchor = 'bottom-left';
            targetAnchor = 'top-right';
          }
        } else {
          const leanX = offsetFromCenter < -0.15 ? -36 : offsetFromCenter > 0.15 ? 36 : 0;
          const subStepX = subCount >= 3 ? 148 : 168;
          const subOffset = sIdx - (subCount - 1) / 2;
          subX = Math.round(branchX + leanX + subOffset * subStepX);
          subY = Math.round(branchY + 165 + (sIdx % 2 === 1 ? 14 : 0));

          const dx = subX - branchX;
          sourceAnchor = dx < -35 ? 'bottom-left' : dx > 35 ? 'bottom-right' : 'bottom';
          targetAnchor = dx < -95 ? 'top-right' : dx > 95 ? 'top-left' : 'top';
        }

        // Collision safety nudge if neighboring subtrees ever come too close
        let guard = 0;
        while (overlapsBox(subX, subY) && guard < 12) {
          if (guard % 2 === 0) {
            subY += 75;
          } else {
            subX += offsetFromCenter < 0 ? -70 : 70;
          }
          guard++;
        }
        placedBoxes.push({ x: subX, y: subY, w: coreWidth, h: coreHeight });

        generatedNodes.push({
          id: subId,
          type: 'mindmap-oval',
          label: sub.title,
          x: subX,
          y: subY,
          width: coreWidth,
          height: coreHeight,
          style: {
            fill: mindmapHexToRgba(color, 0.7),
            stroke: color,
            strokeWidth: 1.5,
            textColor: '#ffffff',
            gradient: true,
          },
          data: { level: 2 },
          documentation: {
            description: sub.description,
            status: 'approved',
            tags: ['MindMap', 'Subtopic'],
          },
          links: formatLinks(sub.links),
        });

        generatedEdges.push({
          id: `edge-${branchId}-${subId}`,
          sourceNodeId: branchId,
          targetNodeId: subId,
          sourceAnchor,
          targetAnchor,
          type: 'curved',
          lineStyle: 'solid',
          markerStart: 'none',
          markerEnd: 'none',
          color,
          strokeWidth: 2,
        });
      });
    });

    // Normalize coordinates so the entire tree sits cleanly in positive canvas space
    const minNodeX = Math.min(...generatedNodes.map(n => n.x));
    const minNodeY = Math.min(...generatedNodes.map(n => n.y));
    const shiftX = minNodeX < 70 ? 70 - minNodeX : 0;
    const shiftY = minNodeY < 70 ? 70 - minNodeY : 0;
    if (shiftX > 0 || shiftY > 0) {
      generatedNodes.forEach(n => {
        n.x += shiftX;
        n.y += shiftY;
      });
    }

    const createdFiles = shouldIncludeExampleFiles
      ? await persistGeneratedExampleFiles(safeWsId, data.exampleFiles)
      : [];
    attachExampleFilesToNodes(generatedNodes, createdFiles, coreId);

    const durationMs = Date.now() - startTime;
    logDebug(
      'success',
      'GEMINI_AI',
      `Generated mind map "${title}" with ${generatedNodes.length} nodes, ${generatedEdges.length} edges, and ${createdFiles.length} example file(s) in ${durationMs}ms`
    );

    res.json({
      success: true,
      title,
      description: centralDescription,
      nodes: generatedNodes,
      edges: generatedEdges,
      createdFiles,
      durationMs,
    });
  } catch (err: any) {
    const durationMs = Date.now() - startTime;
    logDebug('error', 'GEMINI_AI', `Failed to generate mind map: ${err.message}`, err.stack);
    res.status(500).json({
      success: false,
      error: err.message || 'Failed to generate mind map with Gemini AI',
      details: String(err?.stack || err),
    });
  }
});

// 10. AI Flowchart Generator using Gemini API
app.post('/api/ai/generate-flowchart', async (req: Request, res: Response) => {
  const startTime = Date.now();
  try {
    const {
      topic,
      layout = 'vertical',
      extendMode,
      existingNodes,
      existingEdges,
      currentTitle,
    } = req.body;

    if (!topic || typeof topic !== 'string' || topic.trim().length < 2) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a valid process description for the flowchart.',
      });
    }

    let apiKey = (process.env.GEMINI_API_KEY || '').trim();
    apiKey = apiKey.replace(/^["']|["']$/g, '').trim();

    if (!apiKey) {
      try {
        const envPath = path.join(process.cwd(), '.env');
        if (fs.existsSync(envPath)) {
          const envContent = fs.readFileSync(envPath, 'utf-8');
          const match = envContent.match(/GEMINI_API_KEY\s*=\s*([^\r\n]+)/);
          if (match && match[1]) {
            apiKey = match[1].trim().replace(/^["']|["']$/g, '').trim();
          }
        }
      } catch (err) {
        logDebug('warn', 'GEMINI_AI', 'Could not read .env fallback for flowchart', err);
      }
    }

    if (!apiKey) {
      return res.status(400).json({
        success: false,
        error:
          'GEMINI_API_KEY is not configured on the server. Please set GEMINI_API_KEY in your server environment or Secrets.',
      });
    }

    const modelsToTry: Array<{ name: string; useLowThinking?: boolean; timeoutMs?: number }> = [
      { name: 'gemini-4-hydrogen', useLowThinking: true, timeoutMs: 28000 },
      { name: 'gemini-3.1-flash-lite', useLowThinking: false, timeoutMs: 60000 },
    ];
    const isHorizontal = layout === 'horizontal';

    const FLOWCHART_SYMBOL_SPEC: Record<
      string,
      {
        width: number;
        height: number;
        fill: string;
        stroke: string;
        textColor: string;
        rounded?: number;
      }
    > = {
      'flow-terminator': {
        width: 165,
        height: 60,
        fill: 'rgba(16, 185, 129, 0.25)',
        stroke: '#10b981',
        textColor: '#ecfdf5',
        rounded: 9999,
      },
      'flow-process': {
        width: 185,
        height: 76,
        fill: 'rgba(30, 58, 138, 0.78)',
        stroke: '#3b82f6',
        textColor: '#f8fafc',
        rounded: 8,
      },
      'flow-decision': {
        width: 155,
        height: 102,
        fill: 'rgba(180, 83, 9, 0.78)',
        stroke: '#f59e0b',
        textColor: '#fef3c7',
      },
      'flow-data': {
        width: 185,
        height: 74,
        fill: 'rgba(14, 116, 144, 0.78)',
        stroke: '#06b6d4',
        textColor: '#e0f2fe',
      },
      'flow-document': {
        width: 170,
        height: 82,
        fill: 'rgba(51, 65, 85, 0.85)',
        stroke: '#94a3b8',
        textColor: '#f1f5f9',
      },
      'flow-multi-document': {
        width: 175,
        height: 92,
        fill: 'rgba(51, 65, 85, 0.88)',
        stroke: '#94a3b8',
        textColor: '#f1f5f9',
      },
      'flow-preparation': {
        width: 175,
        height: 76,
        fill: 'rgba(88, 28, 135, 0.78)',
        stroke: '#c084fc',
        textColor: '#faf5ff',
      },
      'flow-manual-input': {
        width: 175,
        height: 76,
        fill: 'rgba(15, 118, 110, 0.78)',
        stroke: '#2dd4bf',
        textColor: '#f0fdfa',
      },
      'flow-database': {
        width: 138,
        height: 102,
        fill: 'rgba(15, 23, 42, 0.92)',
        stroke: '#38bdf8',
        textColor: '#e0f2fe',
      },
      'flow-delay': {
        width: 160,
        height: 74,
        fill: 'rgba(146, 64, 14, 0.78)',
        stroke: '#fbbf24',
        textColor: '#fef3c7',
      },
      'flow-merge': {
        width: 118,
        height: 86,
        fill: 'rgba(49, 46, 129, 0.85)',
        stroke: '#a78bfa',
        textColor: '#f5f3ff',
      },
      'flow-connector': {
        width: 64,
        height: 64,
        fill: 'rgba(15, 23, 42, 0.95)',
        stroke: '#38bdf8',
        textColor: '#e0f2fe',
        rounded: 9999,
      },
      'flow-offpage-connector': {
        width: 105,
        height: 84,
        fill: 'rgba(49, 46, 129, 0.85)',
        stroke: '#818cf8',
        textColor: '#eef2ff',
      },
    };

    const VALID_SYMBOL_TYPES = Object.keys(FLOWCHART_SYMBOL_SPEC);

    const buildFlowchartNode = (
      nodeId: string,
      step: any,
      x: number,
      y: number,
      extraTag?: string
    ): DiagramNode => {
      const symbolType = VALID_SYMBOL_TYPES.includes(step.symbolType)
        ? step.symbolType
        : 'flow-process';
      const spec = FLOWCHART_SYMBOL_SPEC[symbolType];

      let fill = spec.fill;
      let stroke = spec.stroke;
      let textColor = spec.textColor;
      const nodeData: Record<string, any> = {};

      if (symbolType === 'flow-terminator') {
        const isEnd =
          step.terminalKind === 'end' ||
          /\b(end|stop|finish|complete|terminate|done|exit|reject|cancel|fail)\b/i.test(
            step.label || ''
          );
        nodeData.terminalType = isEnd ? 'end' : 'start';
        if (isEnd) {
          fill = 'rgba(190, 18, 60, 0.28)';
          stroke = '#f43f5e';
          textColor = '#ffe4e6';
        }
      } else if (symbolType === 'flow-data') {
        nodeData.ioType = step.ioKind === 'output' ? 'output' : 'input';
      } else if (symbolType === 'flow-connector') {
        nodeData.connectorRef = (step.label || 'A').slice(0, 4);
      } else if (symbolType === 'flow-offpage-connector') {
        nodeData.targetPage = step.label || 'Next Page';
      }

      const validLinks = Array.isArray(step.links)
        ? step.links
            .filter((l: any) => l && l.url && typeof l.url === 'string')
            .map((l: any, idx: number) => ({
              id: `link-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
              label: (l.label || l.title || 'Reference').slice(0, 32),
              url: l.url.trim(),
            }))
        : undefined;

      return {
        id: nodeId,
        type: symbolType,
        label: String(step.label || 'Step').trim().slice(0, 64),
        x: Math.round(x),
        y: Math.round(y),
        width: spec.width,
        height: spec.height,
        style: {
          fill,
          stroke,
          strokeWidth: 2,
          textColor,
          ...(spec.rounded !== undefined ? { rounded: spec.rounded } : {}),
        },
        data: nodeData,
        documentation: {
          description: String(step.description || step.label || '').trim(),
          status: 'approved',
          tags: extraTag ? ['Flowchart', 'GeminiAI', extraTag] : ['Flowchart', 'GeminiAI'],
        },
        links: validLinks && validLinks.length > 0 ? validLinks : undefined,
      };
    };

    const formatLinksInstruction = `Symbol selection rules (choose the exact ANSI/ISO symbolType that best fits each step's role):
- "flow-terminator": Process Start or End/Stop/Complete/Reject states (terminalKind: "start" or "end").
- "flow-preparation": Initialization, setup, authentication check setup, or configuration steps.
- "flow-manual-input": Steps where a human/user manually types, selects, or submits form/order data.
- "flow-data": System Input / Output data payloads, API requests/responses, messages, or file I/O (ioKind: "input" or "output").
- "flow-process": Automated processing, calculation, validation logic, API calls, or transformation actions.
- "flow-decision": Conditional branching point (Yes/No, True/False, Valid/Invalid, Approved/Rejected). Outgoing edges from decisions MUST have short labels like "Yes" and "No" (or "Valid" / "Invalid").
- "flow-database": Reading from or writing/persisting records into a database, store, or ledger.
- "flow-document": Generating or printing a single document, invoice, receipt, PDF, or report.
- "flow-multi-document": Generating multiple documents, batch reports, or multi-file outputs.
- "flow-delay": Waiting period, cooldown, timer, scheduled delay, or async queue wait.
- "flow-merge": Junction where two or more parallel or conditional branches rejoin into one flow.
- "flow-offpage-connector": Continuation to/from another page or external workflow.
- "flow-connector": On-page jump connector (use short label like "A" or "B").`;

    const flowchartResponseSchema = {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        description: { type: Type.STRING },
        steps: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              symbolType: {
                type: Type.STRING,
                enum: VALID_SYMBOL_TYPES,
              },
              label: { type: Type.STRING },
              description: { type: Type.STRING },
              terminalKind: { type: Type.STRING, enum: ['start', 'end'] },
              ioKind: { type: Type.STRING, enum: ['input', 'output'] },
              links: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    label: { type: Type.STRING },
                    url: { type: Type.STRING },
                  },
                  required: ['label', 'url'],
                },
              },
            },
            required: ['id', 'symbolType', 'label', 'description'],
          },
        },
        connections: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              fromStepId: { type: Type.STRING },
              toStepId: { type: Type.STRING },
              label: { type: Type.STRING },
            },
            required: ['fromStepId', 'toStepId'],
          },
        },
      },
      required: ['title', 'description', 'steps', 'connections'],
    };

    const isExtending =
      extendMode === true && Array.isArray(existingNodes) && existingNodes.length > 0;

    let promptText = '';
    if (isExtending) {
      const existingSummary = existingNodes.slice(0, 50).map((n: any) => ({
        id: String(n.id),
        type: String(n.type || 'flow-process'),
        label: String(n.label || 'Untitled'),
        x: Math.round(n.x || 0),
        y: Math.round(n.y || 0),
      }));

      promptText = `You are a process architect extending an existing ANSI/ISO flowchart.
Existing nodes already on the canvas:
${JSON.stringify(existingSummary, null, 2)}

User request to extend this flowchart:
"${topic.trim()}"

${formatLinksInstruction}

INSTRUCTIONS FOR EXTENDING:
1. Suggest 2 to 8 new process steps that expand or continue the existing flowchart according to the user's request.
2. Give each new step a unique short id like "new_1", "new_2", etc. (do not reuse existing node IDs).
3. In "connections", connect at least one existing node ID (from the list above) to your new steps, and connect new steps to each other (and back to existing nodes if rejoining/looping).
4. Include clear labels ("Yes", "No", etc.) on edges coming out of any "flow-decision" node.
5. Keep step labels concise (2-6 words) and write thorough technical descriptions of 6 to 7 sentences per step (covering internal mechanics, data/control flow, error handling, and trade-offs, or matching any explicit length requested by the user).`;
    } else {
      promptText = `You are an expert business analyst and systems architect designing an ANSI/ISO 5807 process flowchart.
Design a complete, realistic, well-structured end-to-end flowchart for the following process or system architecture topic:
"${topic.trim()}"

${formatLinksInstruction}

INSTRUCTIONS:
1. Suggest 7 to 13 clear, logical steps covering the full execution lifecycle or architecture flow from Start ("flow-terminator", terminalKind: "start") through inputs/setup, decisions with branching paths, processing/queues/database/document operations, delays/merges where relevant, and End ("flow-terminator", terminalKind: "end"). If the prompt asks about a technical runtime or deep-dive topic (e.g. Node.js internals), model its concrete execution pipeline (intake, event loop phases, microtask vs macrotask queues, thread pool, async I/O completion, and exit) as a crisp flowchart.
2. Use a diverse, accurate mix of flowchart symbols matching what each step genuinely represents—avoid making everything a plain rectangle when a decision diamond, manual input, data I/O, database cylinder, document, preparation hexagon, delay, or merge junction is appropriate.
3. Give every step a short unique id ("s1", "s2", ...), a crisp label (2-6 words; short question for decisions), and a thorough, expert-level technical description of 6 to 7 sentences per step (explaining internal mechanics, data flow, failure modes, edge cases, and architectural trade-offs, or matching any explicit length requested by the user).
4. In "connections", define all directed flow arrows between step IDs so the graph is fully connected from start to end(s), with branch labels ("Yes", "No", etc.) on every decision branch.`;
    }

    const clientAbortController = new AbortController();
    const onClientClose = () => {
      if (!res.writableFinished) {
        clientAbortController.abort();
      }
    };
    res.on('close', onClientClose);

    let response: any;
    try {
      response = await generateWithGeminiFallback({
        apiKey,
        models: modelsToTry,
        contents: promptText,
        contextLabel: 'flowchart generation',
        abortSignal: clientAbortController.signal,
        config: {
          systemInstruction:
            'You design accurate ANSI/ISO 5807 flowcharts as structured JSON graphs. Keep node labels concise (2-6 words), write thorough 6-7 sentence technical descriptions for each step, and ensure all connection IDs match declared step IDs.',
          responseMimeType: 'application/json',
          responseSchema: flowchartResponseSchema,
        },
      });
    } finally {
      res.off('close', onClientClose);
    }

    const parsed = JSON.parse(response.text.trim());
    const rawSteps = Array.isArray(parsed.steps) ? parsed.steps : [];
    const rawConnections = Array.isArray(parsed.connections) ? parsed.connections : [];

    if (rawSteps.length === 0) {
      throw new Error('Gemini returned no flowchart steps. Please try rephrasing your process prompt.');
    }

    const stamp = Date.now();

    if (isExtending) {
      const existingIdSet = new Set(existingNodes.map((n: any) => String(n.id)));
      const stepIdToNodeId = new Map<string, string>();
      rawSteps.forEach((s: any, idx: number) => {
        const sid = String(s.id || `new_${idx}`);
        stepIdToNodeId.set(sid, `fc-ext-${stamp}-${idx}`);
      });

      // Anchor new steps cleanly below or right of the existing bounding box / connected parent
      const maxX = Math.max(...existingNodes.map((n: any) => (n.x || 0) + (n.width || 180)));
      const maxY = Math.max(...existingNodes.map((n: any) => (n.y || 0) + (n.height || 80)));
      const avgX = existingNodes.reduce((sum: number, n: any) => sum + (n.x || 0), 0) / existingNodes.length;
      const avgY = existingNodes.reduce((sum: number, n: any) => sum + (n.y || 0), 0) / existingNodes.length;

      // Compute rank among new steps from existing anchor connections
      const rankMap = new Map<string, number>();
      const newIds: string[] = rawSteps.map((s: any, idx: number) => String(s.id || `new_${idx}`));
      const newIdSet = new Set<string>(newIds);
      const childrenOf = new Map<string, string[]>();
      const anchorParents = new Map<string, string[]>();

      rawConnections.forEach((c: any) => {
        const fromId = String(c.fromStepId || '');
        const toId = String(c.toStepId || '');
        if (existingIdSet.has(fromId) && newIdSet.has(toId)) {
          const list = anchorParents.get(toId) || [];
          list.push(fromId);
          anchorParents.set(toId, list);
          rankMap.set(toId, 0);
        } else if (newIdSet.has(fromId) && newIdSet.has(toId) && fromId !== toId) {
          const list = childrenOf.get(fromId) || [];
          list.push(toId);
          childrenOf.set(fromId, list);
        }
      });

      const queue: string[] = Array.from(rankMap.keys());
      if (queue.length === 0 && newIds.length > 0) {
        rankMap.set(newIds[0], 0);
        queue.push(newIds[0]);
      }
      const visitedExt = new Set<string>();
      while (queue.length > 0) {
        const cur = queue.shift()!;
        if (visitedExt.has(cur)) continue;
        visitedExt.add(cur);
        const r = rankMap.get(cur) ?? 0;
        for (const nxt of childrenOf.get(cur) || []) {
          if (!rankMap.has(nxt) || (rankMap.get(nxt)! < r + 1 && !visitedExt.has(nxt))) {
            rankMap.set(nxt, r + 1);
            queue.push(nxt);
          }
        }
      }
      newIds.forEach((id: string, i: number) => {
        if (!rankMap.has(id)) rankMap.set(id, i);
      });

      const layers = new Map<number, any[]>();
      rawSteps.forEach((s: any, idx: number) => {
        const sid = String(s.id || `new_${idx}`);
        const r = rankMap.get(sid) ?? 0;
        const arr = layers.get(r) || [];
        arr.push({ ...s, _sid: sid });
        layers.set(r, arr);
      });

      const occupied = existingNodes.map((n: any) => ({
        x: n.x || 0,
        y: n.y || 0,
        w: n.width || 180,
        h: n.height || 80,
      }));

      const overlaps = (x: number, y: number, w: number, h: number) =>
        occupied.some(
          o =>
            x < o.x + o.w + 30 &&
            x + w + 30 > o.x &&
            y < o.y + o.h + 30 &&
            y + h + 30 > o.y
        );

      const addedNodes: DiagramNode[] = [];
      const sortedRanks = Array.from(layers.keys()).sort((a, b) => a - b);

      sortedRanks.forEach(r => {
        const group = layers.get(r) || [];
        group.forEach((step, idxInLayer) => {
          const sid = step._sid;
          const symbolType = VALID_SYMBOL_TYPES.includes(step.symbolType)
            ? step.symbolType
            : 'flow-process';
          const spec = FLOWCHART_SYMBOL_SPEC[symbolType];

          let posX = isHorizontal
            ? maxX + 90 + r * 250
            : avgX + (idxInLayer - (group.length - 1) / 2) * 240;
          let posY = isHorizontal
            ? avgY + (idxInLayer - (group.length - 1) / 2) * 140
            : maxY + 90 + r * 150;

          let guard = 0;
          while (overlaps(posX, posY, spec.width, spec.height) && guard < 15) {
            if (isHorizontal) posY += 130;
            else posX += 220;
            guard++;
          }

          occupied.push({ x: posX, y: posY, w: spec.width, h: spec.height });
          const nodeId = stepIdToNodeId.get(sid)!;
          addedNodes.push(buildFlowchartNode(nodeId, step, posX, posY, 'Extended'));
        });
      });

      const nodeLookup = new Map<string, any>();
      existingNodes.forEach((n: any) => nodeLookup.set(String(n.id), n));
      addedNodes.forEach(n => nodeLookup.set(n.id, n));

      const addedEdges: DiagramEdge[] = [];
      rawConnections.forEach((conn: any, idx: number) => {
        const rawFrom = String(conn.fromStepId || '');
        const rawTo = String(conn.toStepId || '');
        const sourceId = existingIdSet.has(rawFrom) ? rawFrom : stepIdToNodeId.get(rawFrom);
        const targetId = existingIdSet.has(rawTo) ? rawTo : stepIdToNodeId.get(rawTo);
        if (!sourceId || !targetId || sourceId === targetId) return;

        const srcNode = nodeLookup.get(sourceId);
        const tgtNode = nodeLookup.get(targetId);
        let sourceAnchor: any = isHorizontal ? 'right' : 'bottom';
        let targetAnchor: any = isHorizontal ? 'left' : 'top';
        if (srcNode && tgtNode) {
          const dx = tgtNode.x - srcNode.x;
          const dy = tgtNode.y - srcNode.y;
          if (Math.abs(dx) > Math.abs(dy)) {
            sourceAnchor = dx >= 0 ? 'right' : 'left';
            targetAnchor = dx >= 0 ? 'left' : 'right';
          } else {
            sourceAnchor = dy >= 0 ? 'bottom' : 'top';
            targetAnchor = dy >= 0 ? 'top' : 'bottom';
          }
        }

        addedEdges.push({
          id: `fc-ext-e-${stamp}-${idx}`,
          sourceNodeId: sourceId,
          targetNodeId: targetId,
          sourceAnchor,
          targetAnchor,
          type: 'orthogonal',
          lineStyle: 'solid',
          markerStart: 'none',
          markerEnd: 'arrow',
          label: conn.label ? String(conn.label).trim().slice(0, 28) : undefined,
        });
      });

      const durationMs = Date.now() - startTime;
      logDebug(
        'success',
        'GEMINI_AI',
        `Extended flowchart with ${addedNodes.length} steps and ${addedEdges.length} edges in ${durationMs}ms`
      );

      return res.json({
        success: true,
        extended: true,
        title: currentTitle || parsed.title || 'Extended Flowchart',
        description: parsed.description || topic.trim(),
        nodes: [...existingNodes, ...addedNodes],
        edges: [...(existingEdges || []), ...addedEdges],
        addedNodeIds: addedNodes.map(n => n.id),
        durationMs,
      });
    }

    // =========================================================================
    // FRESH FLOWCHART: LAYERED DAG AUTO-LAYOUT
    // =========================================================================
    const stepMap = new Map<string, any>();
    const stepOrder: string[] = [];
    rawSteps.forEach((s: any, idx: number) => {
      const sid = String(s.id || `s${idx + 1}`).trim();
      if (!stepMap.has(sid)) {
        stepMap.set(sid, { ...s, id: sid });
        stepOrder.push(sid);
      }
    });

    const outConns = new Map<string, Array<{ to: string; label?: string }>>();
    const inDegree = new Map<string, number>();
    stepOrder.forEach(id => {
      outConns.set(id, []);
      inDegree.set(id, 0);
    });

    const validConnections: Array<{ fromStepId: string; toStepId: string; label?: string }> = [];
    rawConnections.forEach((c: any) => {
      const fromId = String(c.fromStepId || '').trim();
      const toId = String(c.toStepId || '').trim();
      if (!stepMap.has(fromId) || !stepMap.has(toId) || fromId === toId) return;
      const edgeLabel = c.label ? String(c.label).trim().slice(0, 28) : undefined;
      outConns.get(fromId)!.push({ to: toId, label: edgeLabel });
      inDegree.set(toId, (inDegree.get(toId) || 0) + 1);
      validConnections.push({ fromStepId: fromId, toStepId: toId, label: edgeLabel });
    });

    // Identify start step
    const startId =
      stepOrder.find(id => {
        const s = stepMap.get(id);
        return s.symbolType === 'flow-terminator' && s.terminalKind !== 'end' && (inDegree.get(id) || 0) === 0;
      }) ||
      stepOrder.find(id => (inDegree.get(id) || 0) === 0) ||
      stepOrder[0];

    // BFS spanning tree + DAG rank calculation (back-edges ignored during rank push to handle retry loops)
    const rank = new Map<string, number>();
    const dfsState = new Map<string, number>(); // 0=unvisited, 1=visiting, 2=visited
    const dagOut = new Map<string, string[]>();
    stepOrder.forEach(id => dagOut.set(id, []));

    const markDagEdges = (u: string) => {
      dfsState.set(u, 1);
      for (const edge of outConns.get(u) || []) {
        const state = dfsState.get(edge.to) || 0;
        if (state === 0) {
          dagOut.get(u)!.push(edge.to);
          markDagEdges(edge.to);
        } else if (state === 2) {
          dagOut.get(u)!.push(edge.to);
        }
        // state === 1 is a cycle back-edge -> skip in DAG ranking
      }
      dfsState.set(u, 2);
    };

    markDagEdges(startId);
    stepOrder.forEach(id => {
      if ((dfsState.get(id) || 0) === 0) {
        markDagEdges(id);
      }
    });

    // Longest path rank on DAG
    const dagInDeg = new Map<string, number>();
    stepOrder.forEach(id => dagInDeg.set(id, 0));
    dagOut.forEach(targets => {
      targets.forEach(t => dagInDeg.set(t, (dagInDeg.get(t) || 0) + 1));
    });

    const topoQueue: string[] = stepOrder.filter(id => (dagInDeg.get(id) || 0) === 0);
    topoQueue.forEach(id => rank.set(id, 0));
    while (topoQueue.length > 0) {
      const u = topoQueue.shift()!;
      const rU = rank.get(u) ?? 0;
      for (const v of dagOut.get(u) || []) {
        rank.set(v, Math.max(rank.get(v) ?? 0, rU + 1));
        const rem = (dagInDeg.get(v) || 1) - 1;
        dagInDeg.set(v, rem);
        if (rem === 0) topoQueue.push(v);
      }
    }
    stepOrder.forEach((id, idx) => {
      if (!rank.has(id)) rank.set(id, idx);
    });

    // Group steps by rank and order within each rank
    const layersMap = new Map<number, string[]>();
    stepOrder.forEach(id => {
      const r = rank.get(id) ?? 0;
      const list = layersMap.get(r) || [];
      list.push(id);
      layersMap.set(r, list);
    });

    const maxRank = Math.max(...Array.from(layersMap.keys()), 0);
    const orderedColIndex = new Map<string, number>();

    // Simple barycenter ordering pass
    const dagParents = new Map<string, string[]>();
    stepOrder.forEach(id => dagParents.set(id, []));
    dagOut.forEach((targets, u) => {
      targets.forEach(v => dagParents.get(v)!.push(u));
    });

    for (let r = 0; r <= maxRank; r++) {
      const layer = layersMap.get(r) || [];
      if (r > 0) {
        layer.sort((a, b) => {
          const pa = dagParents.get(a) || [];
          const pb = dagParents.get(b) || [];
          const avgA =
            pa.length > 0
              ? pa.reduce((s, p) => s + (orderedColIndex.get(p) ?? 0), 0) / pa.length
              : 0;
          const avgB =
            pb.length > 0
              ? pb.reduce((s, p) => s + (orderedColIndex.get(p) ?? 0), 0) / pb.length
              : 0;
          return avgA - avgB;
        });
      }
      layer.forEach((id, idx) => orderedColIndex.set(id, idx));
    }

    const generatedNodes: DiagramNode[] = [];
    const stepIdToNodeId = new Map<string, string>();
    const nodeByStepId = new Map<string, DiagramNode>();

    const centerAxis = isHorizontal ? 340 : 620;
    const rankStep = isHorizontal ? 255 : 155;
    const laneStep = isHorizontal ? 145 : 245;
    const startAxis = isHorizontal ? 80 : 70;

    for (let r = 0; r <= maxRank; r++) {
      const layer = layersMap.get(r) || [];
      const count = layer.length;
      layer.forEach((sid, idx) => {
        const step = stepMap.get(sid);
        const symbolType = VALID_SYMBOL_TYPES.includes(step.symbolType)
          ? step.symbolType
          : 'flow-process';
        const spec = FLOWCHART_SYMBOL_SPEC[symbolType];

        const laneOffset = (idx - (count - 1) / 2) * laneStep;
        const centerX = isHorizontal
          ? startAxis + r * rankStep + spec.width / 2
          : centerAxis + laneOffset;
        const centerY = isHorizontal
          ? centerAxis + laneOffset
          : startAxis + r * rankStep + spec.height / 2;

        const x = centerX - spec.width / 2;
        const y = centerY - spec.height / 2;

        const nodeId = `fc-ai-${stamp}-${generatedNodes.length}`;
        const node = buildFlowchartNode(nodeId, step, x, y);
        stepIdToNodeId.set(sid, nodeId);
        nodeByStepId.set(sid, node);
        generatedNodes.push(node);
      });
    }

    const generatedEdges: DiagramEdge[] = validConnections.map((conn, idx) => {
      const srcNode = nodeByStepId.get(conn.fromStepId)!;
      const tgtNode = nodeByStepId.get(conn.toStepId)!;
      const srcRank = rank.get(conn.fromStepId) ?? 0;
      const tgtRank = rank.get(conn.toStepId) ?? 0;

      const isLoopBack = tgtRank <= srcRank;
      let sourceAnchor: any;
      let targetAnchor: any;

      if (isLoopBack) {
        if (isHorizontal) {
          sourceAnchor = 'top';
          targetAnchor = 'top';
        } else {
          sourceAnchor = 'left';
          targetAnchor = 'left';
        }
      } else if (isHorizontal) {
        const dy = tgtNode.y + tgtNode.height / 2 - (srcNode.y + srcNode.height / 2);
        if (Math.abs(dy) > 90 && srcNode.type === 'flow-decision') {
          sourceAnchor = dy > 0 ? 'bottom' : 'top';
        } else {
          sourceAnchor = 'right';
        }
        targetAnchor = 'left';
      } else {
        const dx = tgtNode.x + tgtNode.width / 2 - (srcNode.x + srcNode.width / 2);
        if (Math.abs(dx) > 100 && srcNode.type === 'flow-decision') {
          sourceAnchor = dx > 0 ? 'right' : 'left';
        } else {
          sourceAnchor = 'bottom';
        }
        targetAnchor = 'top';
      }

      return {
        id: `fc-ai-edge-${stamp}-${idx}`,
        sourceNodeId: srcNode.id,
        targetNodeId: tgtNode.id,
        sourceAnchor,
        targetAnchor,
        type: 'orthogonal',
        lineStyle: isLoopBack ? 'dashed' : 'solid',
        markerStart: 'none',
        markerEnd: 'arrow',
        label: conn.label,
        color: isLoopBack ? '#f59e0b' : undefined,
      };
    });

    const title = String(parsed.title || 'AI Process Flowchart').trim();
    const description = String(parsed.description || topic.trim()).trim();
    const durationMs = Date.now() - startTime;

    logDebug(
      'success',
      'GEMINI_AI',
      `Generated flowchart "${title}" with ${generatedNodes.length} steps and ${generatedEdges.length} edges in ${durationMs}ms`
    );

    res.json({
      success: true,
      title,
      description,
      nodes: generatedNodes,
      edges: generatedEdges,
      durationMs,
    });
  } catch (err: any) {
    const rawMsg = String(err?.message || 'Failed to generate flowchart with Gemini AI');
    const causeCode = err?.cause?.code ? String(err.cause.code) : '';
    const causeMsg = err?.cause?.message ? String(err.cause.message) : '';
    const friendlyError = /fetch failed/i.test(rawMsg)
      ? `Network request to Gemini API failed${causeCode || causeMsg ? ` (${[causeCode, causeMsg].filter(Boolean).join(': ')})` : ''}. Please verify server connectivity and try again.`
      : rawMsg;
    logDebug('error', 'GEMINI_AI', `Failed to generate flowchart: ${friendlyError}`, err?.stack);
    res.status(500).json({
      success: false,
      error: friendlyError,
      details: String(err?.stack || err),
    });
  }
});

// 11. AI C4 Architecture + Python Code Generator using Gemini API
app.post('/api/ai/generate-c4-python', async (req: Request, res: Response) => {
  const startTime = Date.now();
  try {
    const { prompt, pythonStack = 'auto', includeLayer4Code = false } = req.body || {};
    if (!prompt || typeof prompt !== 'string' || prompt.trim().length < 3) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a clear description of the Python application you want to design and generate.',
      });
    }

    let apiKey = (process.env.GEMINI_API_KEY || '').trim().replace(/^["']|["']$/g, '').trim();
    if (!apiKey) {
      try {
        const envPath = path.join(process.cwd(), '.env');
        if (fs.existsSync(envPath)) {
          const envContent = fs.readFileSync(envPath, 'utf-8');
          const match = envContent.match(/GEMINI_API_KEY\s*=\s*([^\r\n]+)/);
          if (match && match[1]) {
            apiKey = match[1].trim().replace(/^["']|["']$/g, '').trim();
          }
        }
      } catch (err) {
        logDebug('warn', 'GEMINI_AI', 'Could not read .env fallback for C4+Python generation', err);
      }
    }

    if (!apiKey) {
      return res.status(400).json({
        success: false,
        error:
          'GEMINI_API_KEY is not configured on the server. Please add GEMINI_API_KEY=your_key to your .env file or server environment.',
      });
    }

    const wantL4 = Boolean(includeLayer4Code);
    const stackLabel =
      pythonStack && pythonStack !== 'auto'
        ? String(pythonStack)
        : 'Best-fit modern Python 3.12 stack (FastAPI, Typer CLI, SQLite/SQLAlchemy, or Asyncio worker)';

    const c4Schema: any = {
      type: Type.OBJECT,
      properties: {
        projectName: { type: Type.STRING, description: 'Clear human-readable project name, e.g. Inventory & Orders Service' },
        projectSlug: { type: Type.STRING, description: 'Lowercase snake_case folder slug, e.g. inventory_orders_service' },
        summary: { type: Type.STRING, description: '2-3 sentence architectural summary of the Python application.' },
        entryCommand: { type: Type.STRING, description: 'Command to run the project locally, e.g. uvicorn app.main:app --reload' },
        requirements: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Pip package requirements (e.g. fastapi>=0.115.0, pydantic>=2.9.0, pytest>=8.0.0)',
        },
        mainSystem: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING },
            description: { type: Type.STRING },
          },
          required: ['name', 'description'],
        },
        actors: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              name: { type: Type.STRING },
              role: { type: Type.STRING },
              isExternal: { type: Type.BOOLEAN },
            },
            required: ['id', 'name', 'role'],
          },
        },
        externalSystems: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              name: { type: Type.STRING },
              description: { type: Type.STRING },
              technology: { type: Type.STRING },
            },
            required: ['id', 'name', 'description'],
          },
        },
        contextRelationships: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              fromId: { type: Type.STRING, description: 'Actor id, external id, or "main"' },
              toId: { type: Type.STRING, description: 'Actor id, external id, or "main"' },
              label: { type: Type.STRING },
            },
            required: ['fromId', 'toId', 'label'],
          },
        },
        containers: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              name: { type: Type.STRING },
              kind: { type: Type.STRING, description: 'One of: container, database, queue' },
              technology: { type: Type.STRING },
              description: { type: Type.STRING },
              filePath: { type: Type.STRING },
            },
            required: ['id', 'name', 'kind', 'technology', 'description'],
          },
        },
        containerRelationships: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              fromId: { type: Type.STRING },
              toId: { type: Type.STRING },
              label: { type: Type.STRING },
            },
            required: ['fromId', 'toId', 'label'],
          },
        },
          components: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                name: { type: Type.STRING },
                technology: { type: Type.STRING },
                filePath: { type: Type.STRING, description: 'Relative Python file path like app/routes/orders.py' },
                description: { type: Type.STRING },
                symbols: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: 'Key Python classes/functions defined in this component, e.g. ["class OrderService", "def create_order()"]',
                },
              },
              required: ['id', 'name', 'technology', 'filePath', 'description', 'symbols'],
            },
          },
          componentRelationships: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                fromId: { type: Type.STRING },
                toId: { type: Type.STRING },
                label: { type: Type.STRING },
              },
              required: ['fromId', 'toId', 'label'],
            },
          },
          supportFiles: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                filePath: { type: Type.STRING, description: 'Relative path such as app/main.py, app/__init__.py, tests/test_app.py' },
                purpose: { type: Type.STRING },
              },
              required: ['filePath', 'purpose'],
            },
          },
        },
        required: [
          'projectName',
          'projectSlug',
          'summary',
          'entryCommand',
          'requirements',
          'mainSystem',
          'actors',
          'externalSystems',
          'contextRelationships',
          'containers',
          'containerRelationships',
          'components',
          'componentRelationships',
          'supportFiles',
        ],
      };

    const fullPrompt = `You are a Principal Python Architect specializing in Simon Brown's C4 Model (Context, Container, Component, Code).

Design the C4 architecture and Python module layout matching the user's request below:
- User Request: "${prompt.trim()}"
- Preferred Stack: ${stackLabel}

Strict Rules:
1. L1 Context: 1-3 Actors (actors), 1 mainSystem, and 1-3 External Systems (externalSystems) if appropriate, connected via contextRelationships using "main" for mainSystem.
2. L2 Containers: 2-5 Containers inside the system boundary. Include at least one primary Python runtime container (kind: "container"), plus database (kind: "database") or queue (kind: "queue") containers as appropriate. Connect actors -> containers -> databases/queues/externalSystems in containerRelationships.
3. L3 Components: Break the primary Python container into 3-6 coherent Python modules (components). Every component MUST have:
   - valid relative filePath (e.g. "app/schemas.py", "app/service.py", "app/routes.py", "app/main.py")
   - technology (e.g. "FastAPI Router", "HTTP Client Service", "Pydantic Models")
   - symbols array listing exact classes & functions to implement in that file.
4. Include any extra entrypoints/tests in supportFiles (e.g. app/main.py if not already in components, app/__init__.py, tests/test_app.py).
5. Every third-party pip package needed (fastapi, uvicorn[standard], httpx, pydantic, etc.) MUST be in "requirements". If entryCommand uses uvicorn, use "uvicorn app.main:app --reload --reload-dir app".
6. Output ONLY structured JSON conforming to the schema.`;

    const clientAbortController = new AbortController();
    const onClientClose = () => {
      if (!res.writableFinished) {
        clientAbortController.abort();
      }
    };
    res.on('close', onClientClose);

    let parsed: any;
    const generatedCodeByPath = new Map<string, string>();
    const supportPurposeByPath = new Map<string, string>();

    try {
      // Phase 1: Architecture & C4 Layers JSON
      const phase1Response = await generateWithGeminiFallback({
        apiKey,
        models: [
          { name: 'gemini-4-hydrogen', useLowThinking: false, timeoutMs: 55000 },
          { name: 'gemini-3.1-flash-lite', useLowThinking: false, timeoutMs: 55000 },
        ],
        contents: fullPrompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: c4Schema,
        },
        contextLabel: 'C4 Architecture (Phase 1)',
        abortSignal: clientAbortController.signal,
      });

      const rawJson = (phase1Response.text || '{}').trim();
      parsed = JSON.parse(rawJson);

      const plannedComponents: any[] = Array.isArray(parsed.components) ? parsed.components : [];
      const plannedSupport: any[] = Array.isArray(parsed.supportFiles) ? parsed.supportFiles : [];
      plannedSupport.forEach(sf => {
        const fp = String(sf.filePath || '').replace(/^\/+/, '').replace(/\\/g, '/').trim();
        if (fp) supportPurposeByPath.set(fp, String(sf.purpose || 'Project file'));
      });

      const plannedFilesSpec = [
        ...plannedComponents.map(c => ({
          filePath: String(c.filePath || '').replace(/^\/+/, '').replace(/\\/g, '/').trim(),
          role: `${c.name} (${c.technology}): ${c.description}. Symbols: ${(Array.isArray(c.symbols) ? c.symbols : []).join(', ')}`,
        })),
        ...plannedSupport
          .filter(sf => {
            const fp = String(sf.filePath || '').replace(/^\/+/, '').replace(/\\/g, '/').trim();
            return fp && fp !== 'requirements.txt' && fp !== 'README.md';
          })
          .map(sf => ({
            filePath: String(sf.filePath || '').replace(/^\/+/, '').replace(/\\/g, '/').trim(),
            role: String(sf.purpose || 'Support file'),
          })),
      ].filter(item => item.filePath);

      // Phase 2: Generate clean, properly indented multi-line Python code OUTSIDE JSON escaping
      const codePrompt = `You are a Principal Python 3.12 Engineer.
Write the complete, runnable, PEP-8 formatted multi-line Python source files for this application:
- Project: ${String(parsed.projectName || 'Python App')}
- User Request: "${prompt.trim()}"
- Summary: ${String(parsed.summary || '')}
- Entry Command: ${String(parsed.entryCommand || 'uvicorn app.main:app --reload --reload-dir app')}
- Dependencies: ${(Array.isArray(parsed.requirements) ? parsed.requirements : []).join(', ')}

Required Files to Write:
${plannedFilesSpec.map(f => `- ${f.filePath}: ${f.role}`).join('\n')}

CRITICAL FORMATTING & CODE QUALITY RULES:
1. Write proper multi-line Python 3.12 with standard 4-space indentation and real newlines. NEVER join statements onto one line with semicolons (;).
2. Use consistent package imports matching the file paths above (e.g. "from app.schemas import ..." or relative imports inside app/).
3. Implement real working logic—no TODO stubs or placeholders. If building a web GUI with FastAPI, serve clean self-contained interactive HTML/CSS/JS via HTMLResponse from GET "/" (do NOT rely on missing templates/ or static/ folders on disk unless you also emit those files).
4. Ensure every file compiles cleanly under Python 3.12 and matches the entry command (${String(parsed.entryCommand || 'uvicorn app.main:app')}). If entryCommand uses "uvicorn <module>:<attr>" (for example "uvicorn app.main:app"), that exact file (e.g. app/main.py) MUST be non-empty and define "<attr>" at module top level (e.g. "app = FastAPI(...)" or "app = create_app()"), NEVER only inside a function or __main__ block.
5. Wrap EVERY file strictly using these exact delimiters (no markdown triple backticks around file bodies):

===FILE: path/to/file.py===
# multi-line code here
===ENDFILE===`;

      const phase2Response = await generateWithGeminiFallback({
        apiKey,
        models: [
          { name: 'gemini-4-hydrogen', useLowThinking: false, timeoutMs: 75000 },
          { name: 'gemini-3.1-flash-lite', useLowThinking: false, timeoutMs: 75000 },
        ],
        contents: codePrompt,
        config: {},
        contextLabel: 'Python Source Code (Phase 2)',
        abortSignal: clientAbortController.signal,
      });

      const codeText = String(phase2Response.text || '');
      const fileBlockRegex = /===FILE:\s*([^\r\n=]+?)\s*===\r?\n([\s\S]*?)(?:===ENDFILE===|(?=\r?\n===FILE:\s*[^\r\n=]+?\s*===)|$)/g;
      let match: RegExpExecArray | null;
      while ((match = fileBlockRegex.exec(codeText)) !== null) {
        const fp = match[1].trim().replace(/^\/+/, '').replace(/\\/g, '/');
        const cleanedBody = match[2]
          .replace(/\r?\n?===ENDFILE===\s*$/i, '')
          .trimEnd()
          .replace(/^\s*```(?:python|py|html|txt|md)?\r?\n/i, '')
          .replace(/\r?\n```\s*$/, '');
        if (fp) {
          generatedCodeByPath.set(fp, cleanedBody);
        }
      }
    } finally {
      res.off('close', onClientClose);
    }

    const stamp = Date.now();
    const projectName = String(parsed.projectName || 'Python C4 System').trim();
    const rawSlug = String(parsed.projectSlug || projectName)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    const projectSlug = rawSlug || `c4_python_${stamp}`;
    const summary = String(parsed.summary || prompt.trim()).trim();
    let entryCommand = String(parsed.entryCommand || 'python -m app.main').trim();
    const requirements: string[] = Array.isArray(parsed.requirements)
      ? parsed.requirements.map((r: any) => String(r).trim()).filter(Boolean)
      : [];

    const contextPageId = `c4-l1-${stamp}`;
    const containerPageId = `c4-l2-${stamp}`;
    const componentPageId = `c4-l3-${stamp}`;
    const codePageId = wantL4 ? `c4-l4-${stamp}` : undefined;

    const actors: any[] = Array.isArray(parsed.actors) && parsed.actors.length > 0
      ? parsed.actors
      : [{ id: 'actor_user', name: 'End User', role: 'Interacts with the Python application', isExternal: false }];
    const externalSystems: any[] = Array.isArray(parsed.externalSystems) ? parsed.externalSystems : [];
    const containers: any[] = Array.isArray(parsed.containers) && parsed.containers.length > 0
      ? parsed.containers
      : [{ id: 'cont_api', name: `${projectName} App`, kind: 'container', technology: 'Python 3.12', description: summary }];
    const components: any[] = (Array.isArray(parsed.components) ? parsed.components : []).map((comp: any, idx: number) => {
      const fp = String(comp.filePath || `app/module_${idx + 1}.py`).replace(/^\/+/, '').replace(/\\/g, '/');
      return {
        ...comp,
        filePath: fp,
        pythonCode: generatedCodeByPath.get(fp) || String(comp.pythonCode || ''),
      };
    });

    // -------------------------------------------------------------------------
    // Page 1: C4 Level 1 — System Context
    // -------------------------------------------------------------------------
    const l1Nodes: DiagramNode[] = [];
    const l1Edges: DiagramEdge[] = [];
    const l1IdMap = new Map<string, string>();

    const actorGapY = 185;
    const actorStartY = Math.max(80, 220 - ((actors.length - 1) * actorGapY) / 2);
    actors.forEach((act, idx) => {
      const nid = `c4-l1-act-${stamp}-${idx}`;
      l1IdMap.set(String(act.id), nid);
      const isExt = Boolean(act.isExternal);
      l1Nodes.push({
        id: nid,
        type: 'c4-person',
        label: String(act.name || 'User'),
        x: 70,
        y: actorStartY + idx * actorGapY,
        width: 175,
        height: 155,
        style: {
          fill: isExt ? '#52525b' : '#08427b',
          stroke: isExt ? '#a1a1aa' : '#38bdf8',
          strokeWidth: 2,
          textColor: '#ffffff',
        },
        data: {
          c4Type: 'person',
          c4Level: 'context',
          isExternal: isExt,
          role: String(act.role || ''),
        },
        documentation: {
          description: String(act.role || ''),
          tags: ['c4', 'person'],
          status: 'draft',
        },
      });
    });

    const mainNodeId = `c4-l1-main-${stamp}`;
    l1IdMap.set('main', mainNodeId);
    l1Nodes.push({
      id: mainNodeId,
      type: 'c4-system',
      label: String(parsed.mainSystem?.name || projectName),
      x: 410,
      y: 195,
      width: 260,
      height: 140,
      drilldownPageId: containerPageId,
      style: {
        fill: '#1168bd',
        stroke: '#60a5fa',
        strokeWidth: 2,
        textColor: '#ffffff',
        rounded: 10,
      },
      data: {
        c4Type: 'system',
        c4Level: 'context',
        isExternal: false,
        technology: 'Python 3.12 System',
        description: String(parsed.mainSystem?.description || summary),
        c4Prompt: prompt.trim(),
        c4PythonStack: pythonStack && pythonStack !== 'auto' ? String(pythonStack) : 'auto',
        c4IncludeL4: wantL4,
      },
      documentation: {
        description: String(parsed.mainSystem?.description || summary),
        tags: ['c4', 'system'],
        status: 'draft',
      },
    });

    const extGapY = 155;
    const extStartY = Math.max(80, 210 - ((Math.max(1, externalSystems.length) - 1) * extGapY) / 2);
    externalSystems.forEach((ext, idx) => {
      const nid = `c4-l1-ext-${stamp}-${idx}`;
      l1IdMap.set(String(ext.id), nid);
      l1Nodes.push({
        id: nid,
        type: 'c4-system',
        label: String(ext.name || 'External System'),
        x: 820,
        y: extStartY + idx * extGapY,
        width: 225,
        height: 120,
        style: {
          fill: '#475569',
          stroke: '#94a3b8',
          strokeWidth: 2,
          textColor: '#f8fafc',
          rounded: 10,
        },
        data: {
          c4Type: 'system',
          c4Level: 'context',
          isExternal: true,
          technology: String(ext.technology || 'External System'),
          description: String(ext.description || ''),
        },
        documentation: {
          description: String(ext.description || ''),
          tags: ['c4', 'external'],
          status: 'draft',
        },
      });
    });

    const l1NodeLookup = new Map(l1Nodes.map(n => [n.id, n]));
    (Array.isArray(parsed.contextRelationships) ? parsed.contextRelationships : []).forEach((rel: any, idx: number) => {
      const fromNodeId = l1IdMap.get(String(rel.fromId || ''));
      const toNodeId = l1IdMap.get(String(rel.toId || ''));
      if (!fromNodeId || !toNodeId || fromNodeId === toNodeId) return;
      const src = l1NodeLookup.get(fromNodeId)!;
      const tgt = l1NodeLookup.get(toNodeId)!;
      const dx = tgt.x - src.x;
      l1Edges.push({
        id: `c4-l1-e-${stamp}-${idx}`,
        sourceNodeId: fromNodeId,
        targetNodeId: toNodeId,
        sourceAnchor: Math.abs(dx) > 60 ? (dx >= 0 ? 'right' : 'left') : tgt.y >= src.y ? 'bottom' : 'top',
        targetAnchor: Math.abs(dx) > 60 ? (dx >= 0 ? 'left' : 'right') : tgt.y >= src.y ? 'top' : 'bottom',
        type: 'orthogonal',
        lineStyle: 'solid',
        markerStart: 'none',
        markerEnd: 'arrow',
        label: rel.label ? String(rel.label).slice(0, 42) : undefined,
      });
    });

    // -------------------------------------------------------------------------
    // Page 2: C4 Level 2 — Containers
    // -------------------------------------------------------------------------
    const l2Nodes: DiagramNode[] = [];
    const l2Edges: DiagramEdge[] = [];
    const l2IdMap = new Map<string, string>();

    actors.forEach((act, idx) => {
      const nid = `c4-l2-act-${stamp}-${idx}`;
      l2IdMap.set(String(act.id), nid);
      const isExt = Boolean(act.isExternal);
      l2Nodes.push({
        id: nid,
        type: 'c4-person',
        label: String(act.name || 'User'),
        x: 60,
        y: 120 + idx * 185,
        width: 170,
        height: 150,
        style: {
          fill: isExt ? '#52525b' : '#08427b',
          stroke: isExt ? '#a1a1aa' : '#38bdf8',
          strokeWidth: 2,
          textColor: '#ffffff',
        },
        data: {
          c4Type: 'person',
          c4Level: 'container',
          isExternal: isExt,
          role: String(act.role || ''),
        },
      });
    });

    const appContainers = containers.filter(c => String(c.kind || 'container').toLowerCase() === 'container');
    const dataContainers = containers.filter(c => String(c.kind || '').toLowerCase() !== 'container');
    const primaryAppContainers = appContainers.length > 0 ? appContainers : containers.slice(0, 1);
    const secondaryDataContainers = appContainers.length > 0 ? dataContainers : containers.slice(1);

    const rowsInBoundary = Math.max(primaryAppContainers.length, secondaryDataContainers.length, 1);
    const boundaryX = 310;
    const boundaryY = 65;
    const boundaryW = secondaryDataContainers.length > 0 ? 590 : 340;
    const boundaryH = Math.max(360, rowsInBoundary * 175 + 90);
    const l2BoundaryId = `c4-l2-bnd-${stamp}`;

    l2Nodes.push({
      id: l2BoundaryId,
      type: 'c4-boundary',
      label: `${projectName} (System Boundary)`,
      x: boundaryX,
      y: boundaryY,
      width: boundaryW,
      height: boundaryH,
      isGroup: true,
      style: {
        fill: 'rgba(15, 23, 42, 0.25)',
        stroke: '#64748b',
        strokeWidth: 2,
        strokeDasharray: '6 4',
        textColor: '#cbd5e1',
        rounded: 12,
      },
      data: {
        c4Type: 'boundary',
        c4Level: 'container',
        boundaryKind: 'Software System',
      },
    });

    let primaryContainerAssigned = false;
    primaryAppContainers.forEach((cont, idx) => {
      const nid = `c4-l2-cont-${stamp}-${idx}`;
      l2IdMap.set(String(cont.id), nid);
      const isPrimary = !primaryContainerAssigned;
      if (isPrimary) primaryContainerAssigned = true;

      l2Nodes.push({
        id: nid,
        type: 'c4-container',
        label: String(cont.name || 'Python Service'),
        x: boundaryX + 40,
        y: boundaryY + 60 + idx * 170,
        width: 240,
        height: 130,
        parentId: l2BoundaryId,
        drilldownPageId: isPrimary ? componentPageId : undefined,
        style: {
          fill: '#1d4ed8',
          stroke: '#60a5fa',
          strokeWidth: 2,
          textColor: '#eff6ff',
          rounded: 8,
        },
        data: {
          c4Type: 'container',
          c4Level: 'container',
          technology: String(cont.technology || 'Python 3.12'),
          description: String(cont.description || ''),
          filePath: cont.filePath ? String(cont.filePath) : undefined,
        },
        documentation: {
          description: String(cont.description || ''),
          tags: ['c4', 'container'],
          status: 'draft',
        },
      });
    });

    secondaryDataContainers.forEach((cont, idx) => {
      const kind = String(cont.kind || 'database').toLowerCase();
      const isQueue = kind === 'queue';
      const nid = `c4-l2-data-${stamp}-${idx}`;
      l2IdMap.set(String(cont.id), nid);
      l2Nodes.push({
        id: nid,
        type: isQueue ? 'c4-queue' : 'c4-database',
        label: String(cont.name || (isQueue ? 'Event Queue' : 'Database')),
        x: boundaryX + 345,
        y: boundaryY + 65 + idx * 165,
        width: isQueue ? 210 : 195,
        height: isQueue ? 110 : 125,
        parentId: l2BoundaryId,
        style: isQueue
          ? { fill: '#0f766e', stroke: '#2dd4bf', strokeWidth: 2, textColor: '#f0fdfa' }
          : { fill: '#1e3a8a', stroke: '#38bdf8', strokeWidth: 2, textColor: '#e0f2fe' },
        data: {
          c4Type: isQueue ? 'queue' : 'database',
          c4Level: 'container',
          technology: String(cont.technology || (isQueue ? 'Queue / Broker' : 'SQLite / Postgres')),
          description: String(cont.description || ''),
        },
        documentation: {
          description: String(cont.description || ''),
          tags: ['c4', isQueue ? 'queue' : 'database'],
          status: 'draft',
        },
      });
    });

    externalSystems.forEach((ext, idx) => {
      const nid = `c4-l2-ext-${stamp}-${idx}`;
      l2IdMap.set(String(ext.id), nid);
      l2Nodes.push({
        id: nid,
        type: 'c4-system',
        label: String(ext.name || 'External System'),
        x: boundaryX + boundaryW + 70,
        y: boundaryY + 55 + idx * 155,
        width: 215,
        height: 115,
        style: {
          fill: '#475569',
          stroke: '#94a3b8',
          strokeWidth: 2,
          textColor: '#f8fafc',
          rounded: 10,
        },
        data: {
          c4Type: 'system',
          c4Level: 'container',
          isExternal: true,
          technology: String(ext.technology || 'External System'),
          description: String(ext.description || ''),
        },
      });
    });

    const l2NodeLookup = new Map(l2Nodes.map(n => [n.id, n]));
    (Array.isArray(parsed.containerRelationships) ? parsed.containerRelationships : []).forEach((rel: any, idx: number) => {
      const fromNodeId = l2IdMap.get(String(rel.fromId || ''));
      const toNodeId = l2IdMap.get(String(rel.toId || ''));
      if (!fromNodeId || !toNodeId || fromNodeId === toNodeId) return;
      const src = l2NodeLookup.get(fromNodeId)!;
      const tgt = l2NodeLookup.get(toNodeId)!;
      const dx = tgt.x - src.x;
      const dy = tgt.y - src.y;
      l2Edges.push({
        id: `c4-l2-e-${stamp}-${idx}`,
        sourceNodeId: fromNodeId,
        targetNodeId: toNodeId,
        sourceAnchor: Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'right' : 'left') : dy >= 0 ? 'bottom' : 'top',
        targetAnchor: Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'left' : 'right') : dy >= 0 ? 'top' : 'bottom',
        type: 'orthogonal',
        lineStyle: 'solid',
        markerStart: 'none',
        markerEnd: 'arrow',
        label: rel.label ? String(rel.label).slice(0, 42) : undefined,
      });
    });

    // -------------------------------------------------------------------------
    // Page 3: C4 Level 3 — Components (carrying generated Python modules)
    // -------------------------------------------------------------------------
    const l3Nodes: DiagramNode[] = [];
    const l3Edges: DiagramEdge[] = [];
    const l3IdMap = new Map<string, string>();

    const primaryContainerLabel = primaryAppContainers[0]?.name || `${projectName} App`;
    const compCols = components.length > 2 ? 2 : 1;
    const compRows = Math.max(1, Math.ceil(components.length / compCols));
    const l3BoundaryX = 80;
    const l3BoundaryY = 60;
    const l3BoundaryW = compCols === 2 ? 640 : 340;
    const l3BoundaryH = Math.max(320, compRows * 185 + 90);
    const l3BoundaryId = `c4-l3-bnd-${stamp}`;

    l3Nodes.push({
      id: l3BoundaryId,
      type: 'c4-boundary',
      label: `${primaryContainerLabel} (Container Boundary)`,
      x: l3BoundaryX,
      y: l3BoundaryY,
      width: l3BoundaryW,
      height: l3BoundaryH,
      isGroup: true,
      style: {
        fill: 'rgba(15, 23, 42, 0.25)',
        stroke: '#38bdf8',
        strokeWidth: 2,
        strokeDasharray: '6 4',
        textColor: '#bae6fd',
        rounded: 12,
      },
      data: {
        c4Type: 'boundary',
        c4Level: 'component',
        boundaryKind: 'Python Container',
      },
    });

    components.forEach((comp, idx) => {
      const col = idx % compCols;
      const row = Math.floor(idx / compCols);
      const nid = `c4-l3-comp-${stamp}-${idx}`;
      l3IdMap.set(String(comp.id), nid);
      const symbols: string[] = Array.isArray(comp.symbols) ? comp.symbols.map((s: any) => String(s)) : [];
      const cleanCode = String(comp.pythonCode || '')
        .replace(/^```(?:python|py)?\s*/i, '')
        .replace(/\s*```$/, '')
        .trim();
      const docSummary = [
        String(comp.description || '').trim(),
        comp.filePath ? `File: ${comp.filePath}` : '',
        symbols.length > 0 ? `Symbols: ${symbols.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      l3Nodes.push({
        id: nid,
        type: 'c4-component',
        label: String(comp.name || `Component ${idx + 1}`),
        x: l3BoundaryX + 40 + col * 300,
        y: l3BoundaryY + 60 + row * 180,
        width: 245,
        height: 135,
        parentId: l3BoundaryId,
        drilldownPageId: idx === 0 && codePageId ? codePageId : undefined,
        style: {
          fill: '#0e7490',
          stroke: '#67e8f9',
          strokeWidth: 2,
          textColor: '#ecfeff',
          rounded: 8,
        },
        data: {
          c4Type: 'component',
          c4Level: 'component',
          technology: String(comp.technology || 'Python Module'),
          filePath: String(comp.filePath || `app/module_${idx + 1}.py`),
          description: String(comp.description || ''),
          symbols,
          pythonCode: cleanCode,
        },
        documentation: {
          description: docSummary,
          tags: ['c4', 'component', 'python'],
          status: 'draft',
        },
      });
    });

    // External/data stubs on right of L3 boundary if referenced by componentRelationships
    secondaryDataContainers.forEach((cont, idx) => {
      const kind = String(cont.kind || 'database').toLowerCase();
      const isQueue = kind === 'queue';
      const nid = `c4-l3-extdata-${stamp}-${idx}`;
      l3IdMap.set(String(cont.id), nid);
      l3Nodes.push({
        id: nid,
        type: isQueue ? 'c4-queue' : 'c4-database',
        label: String(cont.name || 'Store'),
        x: l3BoundaryX + l3BoundaryW + 75,
        y: l3BoundaryY + 60 + idx * 165,
        width: isQueue ? 205 : 190,
        height: isQueue ? 105 : 125,
        style: isQueue
          ? { fill: '#0f766e', stroke: '#2dd4bf', strokeWidth: 2, textColor: '#f0fdfa' }
          : { fill: '#1e3a8a', stroke: '#38bdf8', strokeWidth: 2, textColor: '#e0f2fe' },
        data: {
          c4Type: isQueue ? 'queue' : 'database',
          c4Level: 'container',
          technology: String(cont.technology || ''),
          description: String(cont.description || ''),
        },
      });
    });

    const l3NodeLookup = new Map(l3Nodes.map(n => [n.id, n]));
    (Array.isArray(parsed.componentRelationships) ? parsed.componentRelationships : []).forEach((rel: any, idx: number) => {
      const fromNodeId = l3IdMap.get(String(rel.fromId || ''));
      const toNodeId = l3IdMap.get(String(rel.toId || ''));
      if (!fromNodeId || !toNodeId || fromNodeId === toNodeId) return;
      const src = l3NodeLookup.get(fromNodeId)!;
      const tgt = l3NodeLookup.get(toNodeId)!;
      const dx = tgt.x - src.x;
      const dy = tgt.y - src.y;
      l3Edges.push({
        id: `c4-l3-e-${stamp}-${idx}`,
        sourceNodeId: fromNodeId,
        targetNodeId: toNodeId,
        sourceAnchor: Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'right' : 'left') : dy >= 0 ? 'bottom' : 'top',
        targetAnchor: Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'left' : 'right') : dy >= 0 ? 'top' : 'bottom',
        type: 'orthogonal',
        lineStyle: 'solid',
        markerStart: 'none',
        markerEnd: 'arrow',
        label: rel.label ? String(rel.label).slice(0, 42) : undefined,
      });
    });

    // -------------------------------------------------------------------------
    // Optional Page 4: C4 Level 4 — Code Elements
    // -------------------------------------------------------------------------
    const pages: DiagramPage[] = [
      {
        id: contextPageId,
        title: `${projectName} — L1 Context`,
        diagramType: 'c4',
        nodes: l1Nodes,
        edges: l1Edges,
        viewport: { x: 0, y: 0, zoom: 1 },
      },
      {
        id: containerPageId,
        title: `${projectName} — L2 Containers`,
        diagramType: 'c4',
        parentId: contextPageId,
        nodes: l2Nodes,
        edges: l2Edges,
        viewport: { x: 0, y: 0, zoom: 1 },
      },
      {
        id: componentPageId,
        title: `${projectName} — L3 Components`,
        diagramType: 'c4',
        parentId: containerPageId,
        nodes: l3Nodes,
        edges: l3Edges,
        viewport: { x: 0, y: 0, zoom: 1 },
      },
    ];

    if (wantL4 && codePageId) {
      const l4Nodes: DiagramNode[] = [];
      const l4Edges: DiagramEdge[] = [];
      const l4IdMap = new Map<string, string>();
      const cols = components.length > 2 ? 2 : 1;

      components.forEach((comp, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const nid = `c4-l4-code-${stamp}-${idx}`;
        l4IdMap.set(String(comp.id), nid);
        const cleanCode = String(comp.pythonCode || '')
          .replace(/^```(?:python|py)?\s*/i, '')
          .replace(/\s*```$/, '')
          .trim();
        const symbols: string[] = Array.isArray(comp.symbols) ? comp.symbols.map((s: any) => String(s)) : [];
        l4Nodes.push({
          id: nid,
          type: 'c4-code',
          label: symbols[0] || String(comp.name || `Module ${idx + 1}`),
          x: 90 + col * 310,
          y: 75 + row * 195,
          width: 250,
          height: 150,
          style: {
            fill: '#0f172a',
            stroke: '#7dd3fc',
            strokeWidth: 2,
            textColor: '#e0f2fe',
            rounded: 8,
          },
          data: {
            c4Type: 'code',
            c4Level: 'code',
            technology: 'Python 3.12',
            filePath: String(comp.filePath || `app/module_${idx + 1}.py`),
            symbols,
            description: String(comp.description || ''),
            pythonCode: cleanCode,
          },
          documentation: {
            description: String(comp.description || ''),
            tags: ['c4', 'code', 'python'],
            status: 'draft',
          },
        });
      });

      const l4NodeLookup = new Map(l4Nodes.map(n => [n.id, n]));
      (Array.isArray(parsed.componentRelationships) ? parsed.componentRelationships : []).forEach((rel: any, idx: number) => {
        const fromNodeId = l4IdMap.get(String(rel.fromId || ''));
        const toNodeId = l4IdMap.get(String(rel.toId || ''));
        if (!fromNodeId || !toNodeId || fromNodeId === toNodeId) return;
        const src = l4NodeLookup.get(fromNodeId)!;
        const tgt = l4NodeLookup.get(toNodeId)!;
        const dx = tgt.x - src.x;
        const dy = tgt.y - src.y;
        l4Edges.push({
          id: `c4-l4-e-${stamp}-${idx}`,
          sourceNodeId: fromNodeId,
          targetNodeId: toNodeId,
          sourceAnchor: Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'right' : 'left') : dy >= 0 ? 'bottom' : 'top',
          targetAnchor: Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'left' : 'right') : dy >= 0 ? 'top' : 'bottom',
          type: 'orthogonal',
          lineStyle: 'dashed',
          markerStart: 'none',
          markerEnd: 'arrow',
          label: rel.label ? String(rel.label).slice(0, 36) : 'imports',
        });
      });

      pages.push({
        id: codePageId,
        title: `${projectName} — L4 Code`,
        diagramType: 'c4',
        parentId: componentPageId,
        nodes: l4Nodes,
        edges: l4Edges,
        viewport: { x: 0, y: 0, zoom: 1 },
      });
    }

    // -------------------------------------------------------------------------
    // Assemble Deduplicated Generated Python & Project Files
    // -------------------------------------------------------------------------
    const fileMap = new Map<string, { filePath: string; purpose: string; content: string; componentName?: string }>();
    components.forEach((comp: any, idx: number) => {
      const fp = String(comp.filePath || `app/module_${idx + 1}.py`).replace(/^\/+/, '').replace(/\\/g, '/');
      const cleanCode = String(comp.pythonCode || '')
        .replace(/^```(?:python|py)?\s*/i, '')
        .replace(/\s*```$/, '')
        .trim();
      if (fp && cleanCode) {
        fileMap.set(fp, {
          filePath: fp,
          purpose: String(comp.description || comp.name || 'C4 Level 3 Component'),
          content: cleanCode + '\n',
          componentName: String(comp.name || fp),
        });
      }
    });

    (Array.isArray(parsed.supportFiles) ? parsed.supportFiles : []).forEach((sf: any) => {
      const fp = String(sf.filePath || '').replace(/^\/+/, '').replace(/\\/g, '/');
      const rawContent = generatedCodeByPath.get(fp) ?? String(sf.content || '');
      const cleanContent = rawContent
        .replace(/^```[a-zA-Z0-9_-]*\s*/i, '')
        .replace(/\s*```$/, '')
        .trim();
      if (fp && !fileMap.has(fp) && (cleanContent || fp.endsWith('__init__.py'))) {
        fileMap.set(fp, {
          filePath: fp,
          purpose: String(sf.purpose || 'Project file'),
          content: cleanContent ? cleanContent + '\n' : '',
        });
      }
    });

    // Include any additional files produced by Phase 2 that weren't listed in Phase 1
    for (const [fp, content] of generatedCodeByPath.entries()) {
      if (fp && !fileMap.has(fp) && fp !== 'requirements.txt' && fp !== 'README.md') {
        fileMap.set(fp, {
          filePath: fp,
          purpose: supportPurposeByPath.get(fp) || 'Generated Python module',
          content: content.trimEnd() ? content.trimEnd() + '\n' : '',
        });
      }
    }

    // Ensure Uvicorn ASGI entrypoint exists and exposes its module-level app attribute
    const normalizeModuleForFile = (fp: string): string =>
      fp.replace(/\.py$/i, '').replace(/\/__init__$/, '').replace(/\//g, '.');

    const hasTopLevelSymbol = (code: string, sym: string): boolean => {
      const esc = sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return (
        new RegExp(`^${esc}\\s*(?::[^=\\n]+)?=`, 'm').test(code) ||
        new RegExp(`^from\\s+[^\\n]+\\s+import\\s+[^\\n]*\\b${esc}\\b`, 'm').test(code) ||
        new RegExp(`^def\\s+${esc}\\s*\\(`, 'm').test(code)
      );
    };

    const uvicornMatch = entryCommand.match(/\buvicorn\s+([a-zA-Z0-9_.]+):([a-zA-Z0-9_]+)/);
    if (uvicornMatch) {
      const targetModule = uvicornMatch[1];
      const targetAttr = uvicornMatch[2];
      const targetFilePath = `${targetModule.replace(/\./g, '/')}.py`;
      const altInitPath = `${targetModule.replace(/\./g, '/')}/__init__.py`;
      const resolvedPath = fileMap.has(targetFilePath)
        ? targetFilePath
        : fileMap.has(altInitPath)
          ? altInitPath
          : targetFilePath;

      const existingEntry = fileMap.get(resolvedPath);
      const existingCode = existingEntry?.content || '';

      if (!existingCode.trim() || !hasTopLevelSymbol(existingCode, targetAttr)) {
        let repairedCode = existingCode.trimEnd();
        let repaired = false;

        if (repairedCode) {
          const factoryMatch = repairedCode.match(/^def\s+(create_app|build_app|make_app|get_app)\s*\(\s*\)/m);
          if (factoryMatch) {
            repairedCode = `${repairedCode}\n\n${targetAttr} = ${factoryMatch[1]}()\n`;
            repaired = true;
          } else {
            const otherVarMatch = repairedCode.match(
              /^([a-zA-Z_][a-zA-Z0-9_]*)\s*(?::[^=\n]+)?=\s*(?:FastAPI|Starlette|Litestar)\s*\(/m
            );
            if (otherVarMatch && otherVarMatch[1] !== targetAttr) {
              repairedCode = `${repairedCode}\n\n${targetAttr} = ${otherVarMatch[1]}\n`;
              repaired = true;
            }
          }
        }

        if (!repaired) {
          for (const [otherPath, otherFile] of fileMap.entries()) {
            if (!otherPath.endsWith('.py') || otherPath === resolvedPath) continue;
            const code = otherFile.content || '';
            const directMatch = code.match(
              /^([a-zA-Z_][a-zA-Z0-9_]*)\s*(?::[^=\n]+)?=\s*(?:FastAPI|Starlette|Litestar)\s*\(/m
            );
            const otherFactory = code.match(/^def\s+(create_app|build_app|make_app|get_app)\s*\(\s*\)/m);

            if (directMatch) {
              const foundVar = directMatch[1];
              const modName = normalizeModuleForFile(otherPath);
              const importLine =
                foundVar === targetAttr
                  ? `from ${modName} import ${foundVar}`
                  : `from ${modName} import ${foundVar} as ${targetAttr}`;
              repairedCode = repairedCode ? `${repairedCode}\n\n${importLine}\n` : `${importLine}\n`;
              repaired = true;
              break;
            }
            if (otherFactory) {
              const fnName = otherFactory[1];
              const modName = normalizeModuleForFile(otherPath);
              const bridge = `from ${modName} import ${fnName}\n\n${targetAttr} = ${fnName}()\n`;
              repairedCode = repairedCode ? `${repairedCode}\n\n${bridge}` : bridge;
              repaired = true;
              break;
            }
          }
        }

        if (!repaired) {
          const allPyFiles = Array.from(fileMap.entries()).filter(([fp]) => fp.endsWith('.py'));
          const streamlitFile = allPyFiles.find(([, f]) => /^\s*(?:import|from)\s+streamlit\b/m.test(f.content));
          if (streamlitFile) {
            entryCommand = `streamlit run ${streamlitFile[0]}`;
          } else {
            const routerFiles = allPyFiles.filter(([, f]) => /\bAPIRouter\s*\(/.test(f.content));
            if (routerFiles.length > 0) {
              const lines: string[] = ['from fastapi import FastAPI'];
              const includes: string[] = [];
              routerFiles.forEach(([fp, f], idx) => {
                const rMatch = f.content.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*(?::[^=\n]+)?=\s*APIRouter\s*\(/m);
                const rVar = rMatch ? rMatch[1] : 'router';
                const alias = routerFiles.length === 1 ? 'api_router' : `api_router_${idx + 1}`;
                lines.push(`from ${normalizeModuleForFile(fp)} import ${rVar} as ${alias}`);
                includes.push(`${targetAttr}.include_router(${alias})`);
              });
              lines.push('', `${targetAttr} = FastAPI(title=${JSON.stringify(projectName)})`, ...includes, '');
              repairedCode = (repairedCode ? `${repairedCode}\n\n` : '') + lines.join('\n');
              repaired = true;
            } else if (!repairedCode) {
              repairedCode = `from fastapi import FastAPI\n\n${targetAttr} = FastAPI(title=${JSON.stringify(projectName)})\n\n\n@${targetAttr}.get("/")\ndef read_root():\n    return {"app": ${JSON.stringify(projectName)}, "status": "ok"}\n`;
              repaired = true;
            } else if (
              allPyFiles.some(([, f]) => /\btyper\b/.test(f.content)) ||
              /def\s+main\s*\(/.test(repairedCode)
            ) {
              entryCommand = `python -m ${targetModule}`;
            }
          }
        }

        if (repaired) {
          const finalContent = repairedCode.endsWith('\n') ? repairedCode : `${repairedCode}\n`;
          fileMap.set(resolvedPath, {
            filePath: resolvedPath,
            purpose: existingEntry?.purpose || 'FastAPI ASGI application entrypoint',
            content: finalContent,
            componentName: existingEntry?.componentName,
          });
          for (const page of pages) {
            for (const node of page.nodes) {
              if (node.data?.filePath === resolvedPath) {
                node.data.pythonCode = finalContent.trim();
              }
            }
          }
        }
      }
    }

    // Ensure every Python package folder (e.g. app/, app/routes/) has __init__.py
    const pyDirs = new Set<string>();
    for (const fp of fileMap.keys()) {
      if (fp.endsWith('.py') && fp.includes('/')) {
        const parts = fp.split('/');
        parts.pop();
        let accum = '';
        for (const seg of parts) {
          accum = accum ? `${accum}/${seg}` : seg;
          if (accum !== 'tests' && accum !== 'test') {
            pyDirs.add(accum);
          }
        }
      }
    }
    for (const dir of pyDirs) {
      const initPath = `${dir}/__init__.py`;
      if (!fileMap.has(initPath)) {
        fileMap.set(initPath, {
          filePath: initPath,
          purpose: 'Python package marker',
          content: '',
        });
      }
    }

    // Scan generated .py imports to ensure requirements.txt never omits critical runtime packages
    const importToPip: Record<string, string> = {
      fastapi: 'fastapi',
      uvicorn: 'uvicorn[standard]',
      httpx: 'httpx',
      requests: 'requests',
      pydantic: 'pydantic',
      jinja2: 'jinja2',
      sqlalchemy: 'sqlalchemy',
      aiosqlite: 'aiosqlite',
      typer: 'typer',
      streamlit: 'streamlit',
      bs4: 'beautifulsoup4',
      pandas: 'pandas',
      multipart: 'python-multipart',
    };
    const existingReqNames = new Set(
      requirements.map(r => r.split(/[=<>~!\[]/)[0].trim().toLowerCase()).filter(Boolean)
    );
    const allPyText = Array.from(fileMap.values())
      .filter(f => f.filePath.endsWith('.py'))
      .map(f => f.content)
      .join('\n');

    for (const [mod, pkg] of Object.entries(importToPip)) {
      const re = new RegExp(`^\\s*(?:import|from)\\s+${mod}\\b`, 'm');
      const pkgBase = pkg.split('[')[0].toLowerCase();
      if (re.test(allPyText) && !existingReqNames.has(pkgBase)) {
        requirements.push(pkg);
        existingReqNames.add(pkgBase);
      }
    }
    if (/\buvicorn\b/i.test(entryCommand) && !existingReqNames.has('uvicorn')) {
      requirements.push('uvicorn[standard]');
      existingReqNames.add('uvicorn');
    }

    if (requirements.length > 0) {
      const existingReqFile = fileMap.get('requirements.txt');
      if (!existingReqFile) {
        fileMap.set('requirements.txt', {
          filePath: 'requirements.txt',
          purpose: 'Python package dependencies',
          content: requirements.join('\n') + '\n',
        });
      } else {
        const lines = existingReqFile.content.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        const lineBases = new Set(lines.map(l => l.split(/[=<>~!\[]/)[0].trim().toLowerCase()));
        for (const req of requirements) {
          const base = req.split(/[=<>~!\[]/)[0].trim().toLowerCase();
          if (!lineBases.has(base)) {
            lines.push(req);
            lineBases.add(base);
          }
        }
        existingReqFile.content = lines.join('\n') + '\n';
      }
    }

    if (!fileMap.has('README.md')) {
      const readmeLines = [
        `# ${projectName}`,
        '',
        summary,
        '',
        '## Original Prompt',
        `> ${prompt.trim().replace(/\r?\n/g, '\n> ')}`,
        '',
        '## C4 Architecture Layers',
        `- **L1 Context:** ${actors.map((a: any) => a.name).join(', ')} -> **${projectName}**`,
        `- **L2 Containers:** ${containers.map((c: any) => `${c.name} (${c.technology})`).join(', ')}`,
        `- **L3 Components:** ${components.map((c: any) => `${c.name} (\`${c.filePath}\`)`).join(', ')}`,
        '',
        '## Quick Start',
        '```bash',
        'python -m venv .venv',
        'pip install -r requirements.txt',
        entryCommand,
        '```',
      ];
      fileMap.set('README.md', {
        filePath: 'README.md',
        purpose: 'C4 architecture & run instructions',
        content: readmeLines.join('\n') + '\n',
      });
    }

    const files = Array.from(fileMap.values());
    const durationMs = Date.now() - startTime;

    logDebug(
      'success',
      'GEMINI_AI',
      `Generated C4+Python project "${projectName}" (${pages.length} C4 pages, ${files.length} files) in ${durationMs}ms`
    );

    res.json({
      success: true,
      projectName,
      projectSlug,
      prompt: prompt.trim(),
      pythonStack: pythonStack && pythonStack !== 'auto' ? String(pythonStack) : 'auto',
      includeLayer4Code: wantL4,
      summary,
      entryCommand,
      requirements,
      files,
      pages,
      contextPageId,
      containerPageId,
      componentPageId,
      codePageId,
      durationMs,
    });
  } catch (err: any) {
    const rawMsg = String(err?.message || 'Failed to generate C4 & Python project with Gemini AI');
    logDebug('error', 'GEMINI_AI', `Failed C4+Python generation: ${rawMsg}`, err?.stack);
    res.status(500).json({
      success: false,
      error: rawMsg,
    });
  }
});

// 12. Save generated Python files into workspace/scripts/generated_c4/<projectSlug>/
app.post('/api/workspaces/:workspaceId/python-export', async (req: Request, res: Response) => {
  try {
    const { workspaceId } = req.params;
    const { projectSlug, files } = req.body || {};

    if (!Array.isArray(files) || files.length === 0) {
      return res.status(400).json({ success: false, error: 'files array is required' });
    }

    const storageDir = getPhysicalStorageDir();
    const safeWs = sanitizeName(workspaceId) || 'workspace1';
    const safeSlug = sanitizeName(String(projectSlug || `c4_python_${Date.now()}`)) || 'c4_python_app';
    const targetRoot = path.resolve(storageDir, safeWs, 'scripts', 'generated_c4', safeSlug);
    await fsp.mkdir(targetRoot, { recursive: true });

    const savedFiles: string[] = [];
    for (const file of files) {
      if (!file || typeof file.filePath !== 'string') continue;
      const relPosix = file.filePath
        .replace(/\\/g, '/')
        .replace(/^\/+/, '')
        .split('/')
        .filter((seg: string) => seg && seg !== '.' && seg !== '..')
        .join('/');
      if (!relPosix) continue;

      const destPath = path.resolve(targetRoot, relPosix);
      if (!destPath.startsWith(targetRoot + path.sep) && destPath !== targetRoot) {
        continue;
      }

      await fsp.mkdir(path.dirname(destPath), { recursive: true });
      await fsp.writeFile(destPath, String(file.content ?? ''), 'utf-8');
      savedFiles.push(relPosix);
    }

    res.json({
      success: true,
      outputDir: targetRoot,
      savedFiles,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to export Python files' });
  }
});

// ==========================================
// 13. FULL WORKSPACE SNAPSHOTS API (STANDARD & MATERIALIZED)
// ==========================================
function getSafeWorkspaceSnapshotPaths(workspaceId: string, snapshotId?: string): {
  safeWs: string;
  wsDir: string;
  dataDir: string;
  scriptsDir: string;
  snapshotsDir: string;
  safeSnapshotId?: string;
  snapshotFile?: string;
} {
  const storageRoot = path.resolve(getPhysicalStorageDir());
  const rawWs = String(workspaceId || '').trim();
  const safeWs = sanitizeName(rawWs);
  if (!safeWs || safeWs === '.' || safeWs === '..') {
    throw new Error('Invalid workspaceId');
  }
  const wsDir = path.resolve(storageRoot, safeWs);
  if (!wsDir.startsWith(storageRoot + path.sep)) {
    throw new Error('Workspace path escapes configured storage root');
  }
  const dataDir = path.resolve(wsDir, 'data');
  const scriptsDir = path.resolve(wsDir, 'scripts');
  const snapshotsDir = path.resolve(wsDir, 'snapshots');

  if (!dataDir.startsWith(wsDir + path.sep) || !snapshotsDir.startsWith(wsDir + path.sep)) {
    throw new Error('Invalid workspace subdirectory path');
  }

  if (snapshotId !== undefined) {
    const rawId = String(snapshotId || '').trim().replace(/\.json$/i, '');
    const safeSnapshotId = sanitizeName(rawId);
    if (!safeSnapshotId || safeSnapshotId === '.' || safeSnapshotId === '..') {
      throw new Error('Invalid snapshotId');
    }
    const snapshotFile = path.resolve(snapshotsDir, `${safeSnapshotId}.json`);
    if (!snapshotFile.startsWith(snapshotsDir + path.sep)) {
      throw new Error('Snapshot path escapes workspace snapshot directory');
    }
    return { safeWs, wsDir, dataDir, scriptsDir, snapshotsDir, safeSnapshotId, snapshotFile };
  }

  return { safeWs, wsDir, dataDir, scriptsDir, snapshotsDir };
}

function summarizeSnapshotForList(snapshot: any, includeFull: boolean): any {
  if (includeFull) return snapshot;
  const { diagrams, scripts, ...rest } = snapshot || {};
  return rest;
}

// List workspace snapshots (newest first)
app.get('/api/workspaces/:workspaceId/snapshots', async (req: Request, res: Response) => {
  try {
    const paths = getSafeWorkspaceSnapshotPaths(req.params.workspaceId);
    await fsp.mkdir(paths.snapshotsDir, { recursive: true });
    const includeFull = req.query.full === 'true';

    const entries = await fsp.readdir(paths.snapshotsDir, { withFileTypes: true });
    const jsonFiles = entries.filter(e => e.isFile() && e.name.toLowerCase().endsWith('.json'));

    const snapshots: any[] = [];
    for (const file of jsonFiles) {
      const candidatePath = path.resolve(paths.snapshotsDir, file.name);
      if (!candidatePath.startsWith(paths.snapshotsDir + path.sep)) continue;
      try {
        const raw = await fsp.readFile(candidatePath, 'utf-8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.id === 'string') {
          snapshots.push(summarizeSnapshotForList(parsed, includeFull));
        }
      } catch {
        // Ignore corrupted individual snapshot files
      }
    }

    snapshots.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    res.json({ success: true, snapshots });
  } catch (err: any) {
    const status = /Invalid|escapes/.test(err?.message || '') ? 400 : 500;
    res.status(status).json({ success: false, error: err?.message || 'Failed to list snapshots' });
  }
});

// Get single full workspace snapshot (with diagrams & scripts)
app.get('/api/workspaces/:workspaceId/snapshots/:snapshotId', async (req: Request, res: Response) => {
  try {
    const paths = getSafeWorkspaceSnapshotPaths(req.params.workspaceId, req.params.snapshotId);
    if (!paths.snapshotFile || !fs.existsSync(paths.snapshotFile)) {
      return res.status(404).json({ success: false, error: 'Snapshot not found' });
    }
    const raw = await fsp.readFile(paths.snapshotFile, 'utf-8');
    const snapshot = JSON.parse(raw);
    res.json({ success: true, snapshot });
  } catch (err: any) {
    const status = /Invalid|escapes/.test(err?.message || '') ? 400 : 500;
    res.status(status).json({ success: false, error: err?.message || 'Failed to read snapshot' });
  }
});

// Create full workspace snapshot (Standard or Materialized)
app.post('/api/workspaces/:workspaceId/snapshots', async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const requestedId = typeof body.id === 'string' && body.id.trim()
      ? body.id.trim()
      : `snap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const paths = getSafeWorkspaceSnapshotPaths(req.params.workspaceId, requestedId);

    await fsp.mkdir(paths.dataDir, { recursive: true });
    await fsp.mkdir(paths.scriptsDir, { recursive: true });
    await fsp.mkdir(paths.snapshotsDir, { recursive: true });

    const kind = body.kind === 'materialized' ? 'materialized' : 'standard';
    const name = typeof body.name === 'string' && body.name.trim()
      ? body.name.trim().slice(0, 160)
      : `Snapshot ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
    const description = typeof body.description === 'string' ? body.description.trim().slice(0, 1000) : '';
    const changesSummary = typeof body.changesSummary === 'string' ? body.changesSummary.trim().slice(0, 1000) : '';
    const createdBy = typeof body.createdBy === 'string' && body.createdBy.trim() ? body.createdBy.trim().slice(0, 120) : 'Current User';

    // Collect diagrams passed from client and supplement with any .json files on disk not yet in client map
    const diagramsMap: Record<string, any> = {};
    if (body.diagrams && typeof body.diagrams === 'object') {
      for (const [key, val] of Object.entries<any>(body.diagrams)) {
        if (!val || typeof val !== 'object' || !val.document || !Array.isArray(val.document.pages)) continue;
        const safeFile = sanitizeName(String(val.filename || key));
        if (!safeFile || !safeFile.toLowerCase().endsWith('.json')) continue;
        diagramsMap[safeFile] = {
          filename: safeFile,
          name: String(val.name || val.document?.name || safeFile.replace(/\.json$/i, '')),
          lastModified: String(val.lastModified || new Date().toISOString()),
          document: val.document,
        };
      }
    }

    if (fs.existsSync(paths.dataDir)) {
      const diskFiles = await fsp.readdir(paths.dataDir, { withFileTypes: true });
      for (const file of diskFiles) {
        if (!file.isFile() || !file.name.toLowerCase().endsWith('.json')) continue;
        const safeFile = sanitizeName(file.name);
        if (diagramsMap[safeFile]) continue;
        const diskPath = path.resolve(paths.dataDir, file.name);
        if (!diskPath.startsWith(paths.dataDir + path.sep)) continue;
        try {
          const content = await fsp.readFile(diskPath, 'utf-8');
          const parsedDoc = JSON.parse(content);
          if (parsedDoc && Array.isArray(parsedDoc.pages)) {
            const st = await fsp.stat(diskPath);
            diagramsMap[safeFile] = {
              filename: safeFile,
              name: parsedDoc.name || safeFile.replace(/\.json$/i, ''),
              lastModified: st.mtime.toISOString(),
              document: parsedDoc,
            };
          }
        } catch {
          // Ignore unreadable json files
        }
      }
    }

    // Read top-level .py scripts in <ws>/scripts
    const scriptsMap: Record<string, string> = {};
    if (body.scripts && typeof body.scripts === 'object') {
      for (const [sKey, sCode] of Object.entries<any>(body.scripts)) {
        const safeScript = sanitizeName(sKey);
        if (safeScript.toLowerCase().endsWith('.py') && typeof sCode === 'string') {
          scriptsMap[safeScript] = sCode;
        }
      }
    } else if (fs.existsSync(paths.scriptsDir)) {
      const scriptEntries = await fsp.readdir(paths.scriptsDir, { withFileTypes: true });
      for (const entry of scriptEntries) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.py')) continue;
        const scriptPath = path.resolve(paths.scriptsDir, entry.name);
        if (!scriptPath.startsWith(paths.scriptsDir + path.sep)) continue;
        try {
          scriptsMap[entry.name] = await fsp.readFile(scriptPath, 'utf-8');
        } catch {
          // ignore
        }
      }
    }

    // Recompute stats cleanly on server
    let pageCount = 0;
    let nodeCount = 0;
    let edgeCount = 0;
    for (const diag of Object.values(diagramsMap)) {
      const pages = Array.isArray(diag?.document?.pages) ? diag.document.pages : [];
      pageCount += pages.length;
      for (const p of pages) {
        nodeCount += Array.isArray(p?.nodes) ? p.nodes.length : 0;
        edgeCount += Array.isArray(p?.edges) ? p.edges.length : 0;
      }
    }

    const existingSnaps = (await fsp.readdir(paths.snapshotsDir)).filter(f => f.toLowerCase().endsWith('.json'));
    const nextNumber = typeof body.snapshotNumber === 'number' && body.snapshotNumber > 0
      ? body.snapshotNumber
      : existingSnaps.length + 1;

    const materializedAggregations =
      kind === 'materialized' && body.materializedAggregations && typeof body.materializedAggregations === 'object'
        ? body.materializedAggregations
        : undefined;

    const entriesArr = Array.isArray(materializedAggregations?.entries) ? materializedAggregations.entries : [];
    const evaluatedScriptCount = entriesArr.filter((e: any) => e.isScriptEvaluated && e.evaluationStatus === 'ok').length;
    const failedScriptCount = entriesArr.filter((e: any) => e.isScriptEvaluated && e.evaluationStatus === 'error').length;
    const numericTotalGbp = entriesArr
      .filter((e: any) => e.type === 'number' && typeof e.numericValue === 'number')
      .reduce((acc: number, e: any) => acc + e.numericValue, 0);

    const snapshotPayload = {
      id: paths.safeSnapshotId!,
      workspaceId: paths.safeWs,
      snapshotNumber: nextNumber,
      name,
      description,
      changesSummary,
      createdAt: typeof body.createdAt === 'string' && body.createdAt ? body.createdAt : new Date().toISOString(),
      createdBy,
      kind,
      pairedSnapshotId: typeof body.pairedSnapshotId === 'string' ? body.pairedSnapshotId : undefined,
      activeDiagramFilename: typeof body.activeDiagramFilename === 'string' ? body.activeDiagramFilename : 'root.json',
      activePageId: typeof body.activePageId === 'string' ? body.activePageId : '',
      diagrams: diagramsMap,
      scripts: scriptsMap,
      stats: {
        diagramCount: Object.keys(diagramsMap).length,
        pageCount,
        nodeCount,
        edgeCount,
        scriptCount: Object.keys(scriptsMap).length,
        materializedEntryCount: entriesArr.length,
        evaluatedScriptCount,
        failedScriptCount,
        numericTotalGbp: kind === 'materialized' ? Math.round(numericTotalGbp * 100) / 100 : undefined,
      },
      ...(materializedAggregations ? { materializedAggregations } : {}),
    };

    await fsp.writeFile(paths.snapshotFile!, JSON.stringify(snapshotPayload, null, 2), 'utf-8');
    logDebug('success', 'SNAPSHOT', `Saved ${kind} workspace snapshot "${snapshotPayload.id}" for "${paths.safeWs}" (${snapshotPayload.stats.diagramCount} diagrams, ${pageCount} pages)`);
    res.status(201).json({ success: true, snapshot: summarizeSnapshotForList(snapshotPayload, false) });
  } catch (err: any) {
    const status = /Invalid|escapes/.test(err?.message || '') ? 400 : 500;
    res.status(status).json({ success: false, error: err?.message || 'Failed to save workspace snapshot' });
  }
});

// Restore workspace snapshot (restores all diagram files & scripts)
app.post('/api/workspaces/:workspaceId/snapshots/:snapshotId/restore', async (req: Request, res: Response) => {
  try {
    const paths = getSafeWorkspaceSnapshotPaths(req.params.workspaceId, req.params.snapshotId);
    if (!paths.snapshotFile || !fs.existsSync(paths.snapshotFile)) {
      return res.status(404).json({ success: false, error: 'Snapshot not found' });
    }

    const raw = await fsp.readFile(paths.snapshotFile, 'utf-8');
    const snapshot = JSON.parse(raw);
    const diagramsToWrite =
      req.body?.diagramsOverride && typeof req.body.diagramsOverride === 'object'
        ? req.body.diagramsOverride
        : snapshot.diagrams;

    if (!diagramsToWrite || typeof diagramsToWrite !== 'object') {
      return res.status(400).json({ success: false, error: 'Snapshot does not contain diagram files to restore' });
    }

    await fsp.mkdir(paths.dataDir, { recursive: true });
    await fsp.mkdir(paths.scriptsDir, { recursive: true });

    const restoredFiles: string[] = [];
    for (const [rawKey, entry] of Object.entries<any>(diagramsToWrite)) {
      const doc = entry?.document;
      if (!doc || !Array.isArray(doc.pages)) continue;
      let safeFile = sanitizeName(String(entry?.filename || rawKey));
      if (!safeFile.toLowerCase().endsWith('.json')) safeFile += '.json';
      const destPath = path.resolve(paths.dataDir, safeFile);
      if (!destPath.startsWith(paths.dataDir + path.sep)) continue;
      await fsp.writeFile(destPath, JSON.stringify(doc, null, 2), 'utf-8');
      restoredFiles.push(safeFile);
    }

    if (snapshot.scripts && typeof snapshot.scripts === 'object') {
      for (const [rawScript, code] of Object.entries<any>(snapshot.scripts)) {
        if (typeof code !== 'string') continue;
        const safeScript = sanitizeName(rawScript);
        if (!safeScript.toLowerCase().endsWith('.py')) continue;
        const destScript = path.resolve(paths.scriptsDir, safeScript);
        if (!destScript.startsWith(paths.scriptsDir + path.sep)) continue;
        await fsp.writeFile(destScript, code, 'utf-8');
      }
    }

    logDebug('success', 'SNAPSHOT', `Restored snapshot "${paths.safeSnapshotId}" into workspace "${paths.safeWs}" (${restoredFiles.length} diagram files)`);
    res.json({ success: true, restoredFiles, snapshot });
  } catch (err: any) {
    const status = /Invalid|escapes/.test(err?.message || '') ? 400 : 500;
    res.status(status).json({ success: false, error: err?.message || 'Failed to restore workspace snapshot' });
  }
});

// Delete a workspace snapshot
app.delete('/api/workspaces/:workspaceId/snapshots/:snapshotId', async (req: Request, res: Response) => {
  try {
    const paths = getSafeWorkspaceSnapshotPaths(req.params.workspaceId, req.params.snapshotId);
    if (paths.snapshotFile && fs.existsSync(paths.snapshotFile)) {
      await fsp.unlink(paths.snapshotFile);
    }
    res.json({ success: true, deletedId: paths.safeSnapshotId });
  } catch (err: any) {
    const status = /Invalid|escapes/.test(err?.message || '') ? 400 : 500;
    res.status(status).json({ success: false, error: err?.message || 'Failed to delete snapshot' });
  }
});

// Dedicated v1beta Gemini client for Text-to-Speech (gemini-3.8-flash-lite-tts requires v1beta)
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const ALLOWED_TTS_VOICES = new Set(['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir']);
const ttsAudioCache = new Map<string, { audioBase64: string; mimeType: string; voice: string }>();
const TTS_CACHE_MAX_ENTRIES = 24;

// Natural Text-to-Speech endpoint for reading popup descriptions aloud
app.post('/api/tts', async (req: Request, res: Response) => {
  try {
    const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!rawText) {
      return res.status(400).json({ error: 'Text is required for speech synthesis.' });
    }

    const safeText = rawText.length > 4000 ? `${rawText.slice(0, 4000).trim()}...` : rawText;
    const requestedVoice = typeof req.body?.voice === 'string' ? req.body.voice.trim() : '';
    const safeVoice = ALLOWED_TTS_VOICES.has(requestedVoice) ? requestedVoice : 'Kore';

    const cacheKey = `${safeVoice}::${safeText}`;
    const cached = ttsAudioCache.get(cacheKey);
    if (cached) {
      // Refresh LRU ordering
      ttsAudioCache.delete(cacheKey);
      ttsAudioCache.set(cacheKey, cached);
      return res.json({ ...cached, cached: true });
    }

    let apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      try {
        const envPath = path.join(process.cwd(), '.env');
        if (fs.existsSync(envPath)) {
          const envContent = fs.readFileSync(envPath, 'utf-8');
          const match = envContent.match(/GEMINI_API_KEY\s*=\s*([^\r\n]+)/);
          if (match && match[1]) {
            apiKey = match[1].trim().replace(/^["']|["']$/g, '').trim();
          }
        }
      } catch {
        // ignore .env read errors
      }
    }

    if (!apiKey) {
      return res.status(503).json({
        error: 'GEMINI_API_KEY is not configured. Check Settings > Secrets to enable the natural voice.',
      });
    }

    const client =
      process.env.GEMINI_API_KEY?.trim() === apiKey
        ? audioAi
        : new GoogleGenAI({
            apiKey,
            apiVersion: 'v1beta',
            httpOptions: {
              headers: {
                'User-Agent': 'aistudio-build',
              },
            },
          });

    const interaction = await client.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text: safeText,
          annotations: [
            {
              type: 'speech_metadata',
              style: 'Warm, natural, clear, conversational narrator reading documentation aloud',
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [
          {
            voice: safeVoice,
          },
        ],
      },
      store: false,
    });

    const audio = interaction.output_audio;
    if (!audio?.data) {
      return res.status(502).json({ error: 'No audio data returned by speech service.' });
    }

    const payload = {
      audioBase64: audio.data,
      mimeType: audio.mime_type || 'audio/wav',
      voice: safeVoice,
    };

    if (ttsAudioCache.size >= TTS_CACHE_MAX_ENTRIES) {
      const oldestKey = ttsAudioCache.keys().next().value;
      if (oldestKey) ttsAudioCache.delete(oldestKey);
    }
    ttsAudioCache.set(cacheKey, payload);

    res.json({ ...payload, cached: false });
  } catch (err: any) {
    const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
    logDebug('warn', 'TTS', `Speech synthesis failed: ${err?.message || err}`);
    res.status(status).json({
      error: err?.message || 'Failed to synthesize natural speech.',
    });
  }
});

// Dev vs Production Vite Setup
async function startServer() {
  initNodeSystemCertificates();
  if (process.platform === 'win32' || process.platform === 'darwin') {
    void loadOsRootAndIntermediateCAs();
  }
  await initStorageOnDisk();

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        watch: {
          ignored: ['**/storage_data/**', '**/.storage_root.txt**', '**/node_modules/**'],
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    // Serve static files in production
    app.use(express.static(path.join(__dirname, 'dist')));
    app.get('*', (req: Request, res: Response) => {
      res.sendFile(path.join(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`[OmniModel Studio] Server running on http://0.0.0.0:${port}`);
  });
}

startServer();
