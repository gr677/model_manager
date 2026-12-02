/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface EvaluatedScriptResult {
  expression: string;
  result: number;
  formatted: string;
  timestamp: number;
}

const STORAGE_CACHE_KEY = 'omnimind_script_eval_cache_v1';
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes cache

class ScriptEvaluationService {
  private cache: Map<string, EvaluatedScriptResult> = new Map();
  private inFlightRequests: Set<string> = new Set();
  private listeners: (() => void)[] = [];

  constructor() {
    this.loadFromStorage();
  }

  private loadFromStorage(): void {
    try {
      const raw = localStorage.getItem(STORAGE_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed === 'object' && parsed !== null) {
          Object.entries(parsed).forEach(([key, val]: [string, any]) => {
            if (val && typeof val.result === 'number') {
              this.cache.set(key, val);
            }
          });
        }
      }
    } catch {
      // ignore
    }
  }

  private saveToStorage(): void {
    try {
      const obj: Record<string, EvaluatedScriptResult> = {};
      this.cache.forEach((val, key) => {
        obj[key] = val;
      });
      localStorage.setItem(STORAGE_CACHE_KEY, JSON.stringify(obj));
    } catch {
      // ignore
    }
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter(l => l !== listener);
    };
  }

  private notify(): void {
    this.listeners.forEach(l => l());
  }

  private makeKey(workspaceId: string, expression: string): string {
    return `${workspaceId || 'workspace1'}:${expression.trim()}`;
  }

  public isScriptExpression(text: string): boolean {
    if (!text || typeof text !== 'string') return false;
    const trimmed = text.trim();
    return /^[a-zA-Z0-9_-]+\s*\([\s\S]*\)$/.test(trimmed);
  }

  public getEvaluatedNumber(
    workspaceId: string,
    expression: string,
    triggerAsync: boolean = false
  ): number | null {
    const key = this.makeKey(workspaceId, expression);
    const entry = this.cache.get(key);
    if (entry && typeof entry.result === 'number') {
      return entry.result;
    }
    if (triggerAsync) {
      this.evaluateAsync(workspaceId, expression).catch(() => {});
    }
    return null;
  }

  public getFormattedResult(workspaceId: string, expression: string): string | null {
    const key = this.makeKey(workspaceId, expression);
    const entry = this.cache.get(key);
    if (entry && entry.formatted) {
      return entry.formatted;
    }
    return null;
  }

  public async evaluateAsync(workspaceId: string, expression: string): Promise<number | null> {
    const key = this.makeKey(workspaceId, expression);
    if (this.inFlightRequests.has(key)) return null;

    const entry = this.cache.get(key);
    if (entry && Date.now() - entry.timestamp < CACHE_TTL_MS) {
      return entry.result;
    }

    this.inFlightRequests.add(key);
    try {
      const resp = await fetch(`/api/workspaces/${workspaceId || 'workspace1'}/scripts/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expression }),
      });

      if (resp.ok) {
        const data = await resp.json();
        if (data.success && typeof data.result === 'number') {
          const evalResult: EvaluatedScriptResult = {
            expression,
            result: data.result,
            formatted: data.formatted || `£${data.result.toFixed(2)}`,
            timestamp: Date.now(),
          };
          this.cache.set(key, evalResult);
          this.saveToStorage();
          this.notify();
          return data.result;
        }
      }
    } catch (e) {
      console.warn('[ScriptEvaluationService] Failed to evaluate script:', expression, e);
    } finally {
      this.inFlightRequests.delete(key);
    }
    return null;
  }

  public async evaluateBatch(workspaceId: string, expressions: string[]): Promise<void> {
    const unique = Array.from(new Set(expressions.filter(e => this.isScriptExpression(e))));
    const needed = unique.filter(e => {
      const key = this.makeKey(workspaceId, e);
      const entry = this.cache.get(key);
      return !entry || Date.now() - entry.timestamp > CACHE_TTL_MS;
    });

    if (needed.length === 0) return;

    try {
      const resp = await fetch(`/api/workspaces/${workspaceId || 'workspace1'}/scripts/evaluate-batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expressions: needed }),
      });

      if (resp.ok) {
        const data = await resp.json();
        if (data.results) {
          let updated = false;
          Object.entries(data.results).forEach(([expr, resObj]: [string, any]) => {
            if (typeof resObj?.result === 'number') {
              const key = this.makeKey(workspaceId, expr);
              this.cache.set(key, {
                expression: expr,
                result: resObj.result,
                formatted: resObj.formatted || `£${resObj.result.toFixed(2)}`,
                timestamp: Date.now(),
              });
              updated = true;
            }
          });
          if (updated) {
            this.saveToStorage();
            this.notify();
          }
        }
      }
    } catch (e) {
      console.warn('[ScriptEvaluationService] Batch evaluation failed:', e);
    }
  }

  public parseScriptCall(text: string): {
    isScript: boolean;
    functionName?: string;
    parameters?: Array<string | number | boolean>;
    parametersRaw?: string;
  } {
    if (!text || typeof text !== 'string') return { isScript: false };
    const trimmed = text.trim();
    const match = trimmed.match(/^([a-zA-Z0-9_-]+)\s*\(([\s\S]*)\)$/);
    if (!match) return { isScript: false };

    const functionName = match[1];
    const parametersRaw = match[2].trim();
    const parameters: Array<string | number | boolean> = [];

    if (parametersRaw.length > 0) {
      let current = '';
      let inQuote: string | null = null;
      let escaped = false;

      const pushToken = (rawToken: string) => {
        const token = rawToken.trim();
        if (!token) return;
        if (
          (token.startsWith('"') && token.endsWith('"')) ||
          (token.startsWith("'") && token.endsWith("'"))
        ) {
          parameters.push(token.slice(1, -1));
        } else if (token.toLowerCase() === 'true') {
          parameters.push(true);
        } else if (token.toLowerCase() === 'false') {
          parameters.push(false);
        } else if (/^-?\d+(\.\d+)?$/.test(token)) {
          parameters.push(parseFloat(token));
        } else {
          parameters.push(token);
        }
      };

      for (let i = 0; i < parametersRaw.length; i++) {
        const ch = parametersRaw[i];
        if (escaped) {
          current += ch;
          escaped = false;
          continue;
        }
        if (ch === '\\') {
          current += ch;
          escaped = true;
          continue;
        }
        if (inQuote) {
          current += ch;
          if (ch === inQuote) {
            inQuote = null;
          }
          continue;
        }
        if (ch === '"' || ch === "'") {
          inQuote = ch;
          current += ch;
          continue;
        }
        if (ch === ',') {
          pushToken(current);
          current = '';
          continue;
        }
        current += ch;
      }
      if (current.trim()) {
        pushToken(current);
      }
    }

    return {
      isScript: true,
      functionName,
      parameters,
      parametersRaw,
    };
  }

  public async evaluateExpressionsFresh(
    workspaceId: string,
    expressions: string[]
  ): Promise<Record<string, { success: boolean; result?: number; formatted?: string; error?: string }>> {
    const wsId = workspaceId || 'workspace1';
    const unique = Array.from(new Set(expressions.map(e => e.trim()).filter(e => this.isScriptExpression(e))));
    const out: Record<string, { success: boolean; result?: number; formatted?: string; error?: string }> = {};
    if (unique.length === 0) return out;

    try {
      const resp = await fetch(`/api/workspaces/${encodeURIComponent(wsId)}/scripts/evaluate-batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expressions: unique }),
      });

      if (!resp.ok) {
        const errBody = await resp.json().catch(() => ({}));
        const errMsg = errBody?.error || `HTTP ${resp.status}`;
        unique.forEach(expr => {
          out[expr] = { success: false, error: errMsg };
        });
        return out;
      }

      const data = await resp.json();
      const resultsMap = (data?.results && typeof data.results === 'object') ? data.results : {};
      const errorsMap = (data?.errors && typeof data.errors === 'object') ? data.errors : {};
      let updated = false;

      for (const expr of unique) {
        const resObj = resultsMap[expr];
        if (resObj && typeof resObj.result === 'number' && !Number.isNaN(resObj.result)) {
          const formatted = resObj.formatted || `£${resObj.result.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
          out[expr] = {
            success: true,
            result: resObj.result,
            formatted,
          };
          const key = this.makeKey(wsId, expr);
          this.cache.set(key, {
            expression: expr,
            result: resObj.result,
            formatted,
            timestamp: Date.now(),
          });
          updated = true;
        } else {
          out[expr] = {
            success: false,
            error: errorsMap[expr] || 'Script returned no numeric result',
          };
        }
      }

      if (updated) {
        this.saveToStorage();
        this.notify();
      }
    } catch (e: any) {
      const errMsg = e?.message || 'Batch evaluation request failed';
      unique.forEach(expr => {
        out[expr] = { success: false, error: errMsg };
      });
    }

    return out;
  }

  public async refreshAllRates(workspaceId: string, extraExpressions: string[] = []): Promise<void> {
    const wsId = workspaceId || 'workspace1';
    // Clear in-memory cache and re-fetch all cached + discovered script expressions
    const keysToRefresh = Array.from(this.cache.keys()).filter(k => k.startsWith(`${wsId}:`));
    const cachedExpressions = keysToRefresh.map(k => this.cache.get(k)!.expression);
    const expressionsToRefresh = Array.from(
      new Set([
        ...cachedExpressions,
        ...extraExpressions.filter(expr => this.isScriptExpression(expr)),
      ])
    );
    keysToRefresh.forEach(k => this.cache.delete(k));
    this.saveToStorage();
    this.notify();
    if (expressionsToRefresh.length > 0) {
      await this.evaluateBatch(wsId, expressionsToRefresh);
    }
  }
}

export const scriptEvaluationService = new ScriptEvaluationService();
