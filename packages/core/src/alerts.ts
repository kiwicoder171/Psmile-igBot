import type { AlertPayload } from './types.js';

const DEFAULT_ALERT_TIMEOUT_MS = 4000;
const LINE_PUSH_API_URL = 'https://api.line.me/v2/bot/message/push';

const DISCORD_WEBHOOK_HOSTS = new Set([
  'discord.com',
  'ptb.discord.com',
  'canary.discord.com',
  'discordapp.com',
]);

const DISCORD_WEBHOOK_PATH_RE = /^\/api\/(?:v\d+\/)?webhooks\/[^/]+\/[^/]+\/?$/i;

export interface AlertDispatcherDeps {
  execCommand?: (file: string, args: string[], timeoutMs: number) => Promise<void>;
  fetchImpl?: typeof fetch;
  platform?: NodeJS.Platform;
  timeoutMs?: number;
}

export interface AlertDispatchConfig {
  desktopChimeEnabled: boolean;
  discordWebhookUrl?: string | null;
  lineWebhookUrl?: string | null;
  lineChannelToken?: string | null;
  lineTargetId?: string | null;
}

export interface AlertDispatchResult {
  chimeOk: boolean;
  chimeSkipped?: boolean;
  discordOk?: boolean;
  lineOk?: boolean;
  errors: string[];
}

export interface AlertDispatcher {
  dispatch(payload: AlertPayload, config: AlertDispatchConfig): Promise<AlertDispatchResult>;
}

/**
 * Masks a webhook URL for safe display/logging while preserving only the host
 * and a 4-character tail hint. Returns null for empty values.
 */
export function maskWebhookUrl(url: string | null | undefined): string | null {
  const trimmed = (url ?? '').trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const lastSeg = segments[segments.length - 1] ?? '';
    const tail = lastSeg.length >= 6 ? lastSeg.slice(-4) : '';

    if (
      DISCORD_WEBHOOK_HOSTS.has(parsed.hostname.toLowerCase()) &&
      DISCORD_WEBHOOK_PATH_RE.test(parsed.pathname)
    ) {
      return `${parsed.protocol}//${parsed.host}/api/webhooks/•••${tail}`;
    }

    return `${parsed.protocol}//${parsed.host}/•••${tail}`;
  } catch {
    const tail = trimmed.length > 8 ? trimmed.slice(-4) : '';
    return `•••${tail}`;
  }
}

/**
 * Masks a secret token or credential for safe display/logging.
 * Returns null for empty values and never leaks short tokens.
 */
export function maskToken(token: string | null | undefined): string | null {
  const trimmed = (token ?? '').trim();
  if (!trimmed) return null;
  if (trimmed.length <= 6) return '••••••';
  return `•••${trimmed.slice(-4)}`;
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  // IPv4 private / loopback / link-local ranges
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }

  return false;
}

export function isValidDiscordWebhookUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (!DISCORD_WEBHOOK_HOSTS.has(parsed.hostname.toLowerCase())) return false;
    return DISCORD_WEBHOOK_PATH_RE.test(parsed.pathname);
  } catch {
    return false;
  }
}

export function isValidHttpsWebhookUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (isPrivateOrLocalHostname(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

function sanitizeErrorMessage(
  err: unknown,
  secrets: Array<string | null | undefined>,
): string {
  let msg = err instanceof Error ? err.message : String(err);

  for (const secret of secrets) {
    const trimmed = (secret ?? '').trim();
    if (trimmed.length >= 4 && msg.includes(trimmed)) {
      msg = msg.split(trimmed).join('[REDACTED]');
    }
  }

  msg = msg
    .replace(/https?:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/[^\s"']+/gi, '[REDACTED_WEBHOOK]')
    .replace(/Bearer\s+[A-Za-z0-9._+/=-]+/gi, 'Bearer [REDACTED]');

  return msg.slice(0, 180);
}

async function defaultExecCommand(
  file: string,
  args: string[],
  timeoutMs: number,
): Promise<void> {
  const { execFile } = await import('node:child_process');
  await new Promise<void>((resolve, reject) => {
    execFile(file, args, { timeout: timeoutMs, windowsHide: true }, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

function discordColorForSeverity(severity: AlertPayload['severity']): number {
  switch (severity) {
    case 'critical':
      return 0xdc2626;
    case 'warning':
      return 0xd97706;
    case 'success':
      return 0x0f766e;
    case 'info':
    default:
      return 0x0284c7;
  }
}

function buildDiscordPayload(payload: AlertPayload): Record<string, unknown> {
  const fields: Array<{ name: string; value: string; inline: boolean }> = [];

  if (payload.shopHandle) {
    fields.push({ name: 'Shop', value: `@${payload.shopHandle}`, inline: true });
  }
  if (payload.code) {
    fields.push({ name: 'Reservation Code', value: `\`${payload.code}\``, inline: true });
  }
  if (payload.latencyMs !== null && payload.latencyMs !== undefined) {
    fields.push({ name: 'Latency', value: `${Math.round(payload.latencyMs)} ms`, inline: true });
  }
  if (payload.haltReason) {
    fields.push({ name: 'Halt Reason', value: payload.haltReason, inline: true });
  }
  if (payload.permalink) {
    fields.push({ name: 'Post', value: payload.permalink, inline: false });
  }

  return {
    embeds: [
      {
        title: payload.title,
        description: payload.message,
        color: discordColorForSeverity(payload.severity),
        timestamp: payload.timestamp,
        ...(fields.length > 0 ? { fields } : {}),
        footer: { text: 'Psmile IG CF Drop Bot' },
      },
    ],
  };
}

function buildLineText(payload: AlertPayload): string {
  const lines = [`[${payload.severity.toUpperCase()}] ${payload.title}`, payload.message];
  if (payload.shopHandle) lines.push(`Shop: @${payload.shopHandle}`);
  if (payload.code) lines.push(`Code: ${payload.code}`);
  if (payload.latencyMs !== null && payload.latencyMs !== undefined) {
    lines.push(`Latency: ${Math.round(payload.latencyMs)} ms`);
  }
  if (payload.haltReason) lines.push(`Halt Reason: ${payload.haltReason}`);
  if (payload.permalink) lines.push(payload.permalink);
  return lines.join('\n');
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function triggerOsChime(
  payload: AlertPayload,
  platform: NodeJS.Platform,
  execCommand: (file: string, args: string[], timeoutMs: number) => Promise<void>,
  timeoutMs: number,
): Promise<{ ok: boolean; skipped?: boolean; error?: string }> {
  const isUrgent = payload.type === 'safety_halt' || payload.severity === 'critical';

  try {
    if (platform === 'darwin') {
      if (isUrgent) {
        await execCommand('afplay', ['/System/Library/Sounds/Sosumi.aiff'], timeoutMs);
        await execCommand('afplay', ['/System/Library/Sounds/Sosumi.aiff'], timeoutMs);
      } else {
        await execCommand('afplay', ['/System/Library/Sounds/Glass.aiff'], timeoutMs);
      }
      return { ok: true };
    }

    if (platform === 'win32') {
      const script = isUrgent
        ? '[console]::beep(988,180); Start-Sleep -Milliseconds 80; [console]::beep(988,260)'
        : '[console]::beep(659,160)';
      await execCommand(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', script],
        timeoutMs,
      );
      return { ok: true };
    }

    return { ok: true, skipped: true };
  } catch (err) {
    return {
      ok: false,
      error: `Desktop chime failed: ${sanitizeErrorMessage(err, [])}`,
    };
  }
}

/**
 * Creates a cross-platform alert dispatcher supporting OS chimes (macOS/Windows),
 * Discord Webhooks, and LINE Messaging API push / custom HTTPS webhooks.
 * All delivery errors are isolated so callers are never blocked or thrown at.
 */
export function createAlertDispatcher(deps: AlertDispatcherDeps = {}): AlertDispatcher {
  const execCommand = deps.execCommand ?? defaultExecCommand;
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const platform = deps.platform ?? process.platform;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_ALERT_TIMEOUT_MS;

  return {
    async dispatch(
      payload: AlertPayload,
      config: AlertDispatchConfig,
    ): Promise<AlertDispatchResult> {
      const result: AlertDispatchResult = {
        chimeOk: true,
        errors: [],
      };

      const secrets = [
        config.discordWebhookUrl,
        config.lineWebhookUrl,
        config.lineChannelToken,
      ];

      const tasks: Promise<void>[] = [];

      // 1. OS desktop chime
      if (config.desktopChimeEnabled) {
        tasks.push(
          triggerOsChime(payload, platform, execCommand, timeoutMs).then((res) => {
            result.chimeOk = res.ok;
            if (res.skipped) result.chimeSkipped = true;
            if (res.error) result.errors.push(res.error);
          }),
        );
      } else {
        result.chimeSkipped = true;
      }

      // 2. Discord webhook
      const discordUrl = (config.discordWebhookUrl ?? '').trim();
      if (discordUrl) {
        tasks.push(
          (async () => {
            if (!isValidDiscordWebhookUrl(discordUrl)) {
              result.discordOk = false;
              result.errors.push(
                'Discord webhook rejected: must be a valid HTTPS Discord webhook URL',
              );
              return;
            }
            try {
              const res = await fetchWithTimeout(
                fetchImpl,
                discordUrl,
                {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify(buildDiscordPayload(payload)),
                },
                timeoutMs,
              );
              if (!res.ok) {
                result.discordOk = false;
                result.errors.push(`Discord webhook failed with HTTP ${res.status}`);
                return;
              }
              result.discordOk = true;
            } catch (err) {
              result.discordOk = false;
              result.errors.push(
                `Discord webhook failed: ${sanitizeErrorMessage(err, secrets)}`,
              );
            }
          })(),
        );
      }

      // 3. LINE Messaging API push OR custom HTTPS webhook
      const lineUrl = (config.lineWebhookUrl ?? '').trim();
      const lineToken = (config.lineChannelToken ?? '').trim();
      const lineTargetId = (config.lineTargetId ?? '').trim();

      if (lineUrl || (lineToken && lineTargetId)) {
        tasks.push(
          (async () => {
            try {
              const text = buildLineText(payload);

              if (lineUrl) {
                if (!isValidHttpsWebhookUrl(lineUrl)) {
                  result.lineOk = false;
                  result.errors.push(
                    'LINE webhook rejected: must be a public HTTPS URL',
                  );
                  return;
                }

                const headers: Record<string, string> = {
                  'content-type': 'application/json',
                };
                if (lineToken) {
                  headers.authorization = `Bearer ${lineToken}`;
                }

                const res = await fetchWithTimeout(
                  fetchImpl,
                  lineUrl,
                  {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                      text,
                      ...payload,
                    }),
                  },
                  timeoutMs,
                );
                if (!res.ok) {
                  result.lineOk = false;
                  result.errors.push(`LINE webhook failed with HTTP ${res.status}`);
                  return;
                }
                result.lineOk = true;
                return;
              }

              // Standard LINE Messaging API push
              const res = await fetchWithTimeout(
                fetchImpl,
                LINE_PUSH_API_URL,
                {
                  method: 'POST',
                  headers: {
                    'content-type': 'application/json',
                    authorization: `Bearer ${lineToken}`,
                  },
                  body: JSON.stringify({
                    to: lineTargetId,
                    messages: [{ type: 'text', text }],
                  }),
                },
                timeoutMs,
              );
              if (!res.ok) {
                result.lineOk = false;
                result.errors.push(`LINE push API failed with HTTP ${res.status}`);
                return;
              }
              result.lineOk = true;
            } catch (err) {
              result.lineOk = false;
              result.errors.push(
                `LINE alert failed: ${sanitizeErrorMessage(err, secrets)}`,
              );
            }
          })(),
        );
      }

      await Promise.allSettled(tasks);
      return result;
    },
  };
}
