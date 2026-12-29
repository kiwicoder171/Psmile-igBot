import { describe, expect, it, vi } from 'vitest';
import {
  createAlertDispatcher,
  isValidDiscordWebhookUrl,
  isValidHttpsWebhookUrl,
  maskToken,
  maskWebhookUrl,
  type AlertPayload,
} from '../src/index.js';

const basePayload: AlertPayload = {
  type: 'comment_sent',
  title: 'Reservation Comment Sent',
  message: 'Commented "ฟ้า" on @lunayume.studio',
  severity: 'success',
  timestamp: '2026-12-29T12:00:00.000Z',
  shopHandle: 'lunayume.studio',
  postShortcode: 'ABC123',
  code: 'ฟ้า',
  permalink: 'https://www.instagram.com/p/ABC123/',
  latencyMs: 214,
};

const haltPayload: AlertPayload = {
  type: 'safety_halt',
  title: 'Safety Halt Triggered',
  message: 'HTTP 429 rate limit detected. Browser focused for review.',
  severity: 'critical',
  timestamp: '2026-12-29T12:01:00.000Z',
  shopHandle: 'lunayume.studio',
  haltReason: 'rate_limit_429',
};

describe('secret masking & URL validation', () => {
  it('masks Discord and generic webhook URLs without leaking secrets or IDs', () => {
    expect(maskWebhookUrl('')).toBeNull();
    expect(maskWebhookUrl(null)).toBeNull();

    const discordUrl =
      'https://discord.com/api/webhooks/123456789012345678/super-secret-webhook-token-9876';
    const maskedDiscord = maskWebhookUrl(discordUrl);
    expect(maskedDiscord).toBe('https://discord.com/api/webhooks/•••9876');
    expect(maskedDiscord).not.toContain('123456789012345678');
    expect(maskedDiscord).not.toContain('super-secret');

    const genericUrl = 'https://notify.example.com/hooks/private/abcdef1234?key=secret';
    const maskedGeneric = maskWebhookUrl(genericUrl);
    expect(maskedGeneric).toBe('https://notify.example.com/•••1234');
    expect(maskedGeneric).not.toContain('key=secret');
    expect(maskedGeneric).not.toContain('private');
  });

  it('masks tokens safely and never leaks short tokens', () => {
    expect(maskToken('')).toBeNull();
    expect(maskToken(undefined)).toBeNull();
    expect(maskToken('abc123')).toBe('••••••');
    expect(maskToken('line-channel-token-wxyz')).toBe('•••wxyz');
  });

  it('validates Discord HTTPS URLs and blocks SSRF/insecure schemes', () => {
    expect(
      isValidDiscordWebhookUrl(
        'https://discord.com/api/webhooks/111222/secret_token_abc',
      ),
    ).toBe(true);
    expect(
      isValidDiscordWebhookUrl(
        'https://ptb.discord.com/api/v10/webhooks/111222/secret_token_abc',
      ),
    ).toBe(true);
    expect(
      isValidDiscordWebhookUrl('http://discord.com/api/webhooks/111222/token'),
    ).toBe(false);
    expect(
      isValidDiscordWebhookUrl('https://evil.example.com/api/webhooks/111/tok'),
    ).toBe(false);
    expect(isValidDiscordWebhookUrl('https://discord.com/api/channels/123')).toBe(false);

    expect(isValidHttpsWebhookUrl('https://hooks.example.com/line')).toBe(true);
    expect(isValidHttpsWebhookUrl('http://hooks.example.com/line')).toBe(false);
    expect(isValidHttpsWebhookUrl('https://127.0.0.1:4180/api/health')).toBe(false);
    expect(isValidHttpsWebhookUrl('https://localhost/hook')).toBe(false);
    expect(isValidHttpsWebhookUrl('https://192.168.1.5/hook')).toBe(false);
    expect(isValidHttpsWebhookUrl('https://10.0.0.1/hook')).toBe(false);
    expect(isValidHttpsWebhookUrl('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isValidHttpsWebhookUrl('https://user:pass@hooks.example.com/line')).toBe(false);
  });
});

describe('createAlertDispatcher — OS chimes', () => {
  it('plays distinct macOS sounds via afplay for comment_sent vs safety_halt', async () => {
    const execCommand = vi.fn().mockResolvedValue(undefined);
    const dispatcher = createAlertDispatcher({ platform: 'darwin', execCommand });

    const okRes = await dispatcher.dispatch(basePayload, { desktopChimeEnabled: true });
    expect(okRes.chimeOk).toBe(true);
    expect(okRes.errors).toEqual([]);
    expect(execCommand).toHaveBeenCalledTimes(1);
    expect(execCommand).toHaveBeenCalledWith(
      'afplay',
      ['/System/Library/Sounds/Glass.aiff'],
      4000,
    );

    execCommand.mockClear();
    const haltRes = await dispatcher.dispatch(haltPayload, { desktopChimeEnabled: true });
    expect(haltRes.chimeOk).toBe(true);
    expect(execCommand).toHaveBeenCalledTimes(2);
    expect(execCommand).toHaveBeenNthCalledWith(
      1,
      'afplay',
      ['/System/Library/Sounds/Sosumi.aiff'],
      4000,
    );
    expect(execCommand).toHaveBeenNthCalledWith(
      2,
      'afplay',
      ['/System/Library/Sounds/Sosumi.aiff'],
      4000,
    );
  });

  it('plays distinct Windows PowerShell beeps for comment_sent vs safety_halt', async () => {
    const execCommand = vi.fn().mockResolvedValue(undefined);
    const dispatcher = createAlertDispatcher({ platform: 'win32', execCommand });

    await dispatcher.dispatch(basePayload, { desktopChimeEnabled: true });
    expect(execCommand).toHaveBeenCalledTimes(1);
    const normalScript = execCommand.mock.calls[0][1][3] as string;
    expect(normalScript).toContain('659');

    execCommand.mockClear();
    await dispatcher.dispatch(haltPayload, { desktopChimeEnabled: true });
    expect(execCommand).toHaveBeenCalledTimes(1);
    const haltScript = execCommand.mock.calls[0][1][3] as string;
    expect(haltScript).toContain('988');
    expect(haltScript).toContain('Start-Sleep');
  });

  it('skips cleanly on unsupported platforms and when disabled', async () => {
    const execCommand = vi.fn();
    const linuxDispatcher = createAlertDispatcher({ platform: 'linux', execCommand });

    const linuxRes = await linuxDispatcher.dispatch(basePayload, {
      desktopChimeEnabled: true,
    });
    expect(linuxRes.chimeOk).toBe(true);
    expect(linuxRes.chimeSkipped).toBe(true);
    expect(execCommand).not.toHaveBeenCalled();

    const macDispatcher = createAlertDispatcher({ platform: 'darwin', execCommand });
    const disabledRes = await macDispatcher.dispatch(basePayload, {
      desktopChimeEnabled: false,
    });
    expect(disabledRes.chimeOk).toBe(true);
    expect(disabledRes.chimeSkipped).toBe(true);
    expect(execCommand).not.toHaveBeenCalled();
  });
});

describe('createAlertDispatcher — Discord & LINE webhooks', () => {
  it('sends formatted Discord embed and LINE Messaging API push payloads', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl: typeof fetch = async (input, init = {}) => {
      calls.push({ url: String(input), init });
      return new Response('{}', { status: 200 });
    };

    const discordUrl = 'https://discord.com/api/webhooks/123456/discord-token-9999';
    const lineToken = 'line-channel-secret-token-7777';
    const dispatcher = createAlertDispatcher({
      platform: 'linux',
      fetchImpl,
      timeoutMs: 2000,
    });

    const res = await dispatcher.dispatch(basePayload, {
      desktopChimeEnabled: false,
      discordWebhookUrl: discordUrl,
      lineChannelToken: lineToken,
      lineTargetId: 'U1234567890abcdef',
    });

    expect(res.discordOk).toBe(true);
    expect(res.lineOk).toBe(true);
    expect(res.errors).toEqual([]);
    expect(calls).toHaveLength(2);

    const discordCall = calls.find((c) => c.url === discordUrl)!;
    const discordBody = JSON.parse(String(discordCall.init.body));
    expect(discordBody.embeds[0].title).toBe('Reservation Comment Sent');
    expect(discordBody.embeds[0].color).toBe(0x0f766e);
    expect(discordBody.embeds[0].fields).toEqual(
      expect.arrayContaining([
        { name: 'Shop', value: '@lunayume.studio', inline: true },
        { name: 'Reservation Code', value: '`ฟ้า`', inline: true },
      ]),
    );

    const lineCall = calls.find((c) =>
      c.url.includes('api.line.me/v2/bot/message/push'),
    )!;
    expect((lineCall.init.headers as Record<string, string>).authorization).toBe(
      `Bearer ${lineToken}`,
    );
    const lineBody = JSON.parse(String(lineCall.init.body));
    expect(lineBody.to).toBe('U1234567890abcdef');
    expect(lineBody.messages[0].text).toContain('ฟ้า');
  });

  it('supports custom HTTPS LINE webhook URL and isolates failures without leaking secrets', async () => {
    const secretDiscord =
      'https://discord.com/api/webhooks/999888/ultra-secret-discord-token';
    const secretLine = 'https://notify.example.com/hook/ultra-secret-line';
    const secretToken = 'Bearer-secret-token-value-12345';

    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url === secretDiscord) {
        throw new Error(`Network failed calling ${secretDiscord} with ${secretToken}`);
      }
      return new Response('ok', { status: 200 });
    };

    const execCommand = vi.fn().mockRejectedValue(new Error('audio device unavailable'));
    const dispatcher = createAlertDispatcher({
      platform: 'darwin',
      execCommand,
      fetchImpl,
    });

    const res = await dispatcher.dispatch(haltPayload, {
      desktopChimeEnabled: true,
      discordWebhookUrl: secretDiscord,
      lineWebhookUrl: secretLine,
      lineChannelToken: secretToken,
    });

    expect(res.chimeOk).toBe(false);
    expect(res.discordOk).toBe(false);
    expect(res.lineOk).toBe(true);
    expect(res.errors).toHaveLength(2);

    const combinedErrors = res.errors.join(' | ');
    expect(combinedErrors).not.toContain('ultra-secret-discord-token');
    expect(combinedErrors).not.toContain(secretToken);
    expect(combinedErrors).not.toContain('ultra-secret-line');
  });

  it('rejects insecure/SSRF URLs and aborts timed-out webhook calls', async () => {
    const fetchImpl: typeof fetch = async (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new Error('AbortError: timed out'));
        });
      });

    const dispatcher = createAlertDispatcher({
      platform: 'linux',
      fetchImpl,
      timeoutMs: 30,
    });

    const res = await dispatcher.dispatch(basePayload, {
      desktopChimeEnabled: false,
      discordWebhookUrl: 'https://discord.com/api/webhooks/111/secret-timeout-tok',
      lineWebhookUrl: 'https://127.0.0.1:4180/internal-endpoint',
    });

    expect(res.discordOk).toBe(false);
    expect(res.lineOk).toBe(false);
    expect(res.errors.join(' ')).toContain('timed out');
    expect(res.errors.join(' ')).toContain('public HTTPS URL');
    expect(res.errors.join(' ')).not.toContain('secret-timeout-tok');
    expect(res.errors.join(' ')).not.toContain('127.0.0.1');
  });
});
