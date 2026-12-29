import { useEffect, useState } from 'react';
import {
  Bell,
  Cpu,
  Gauge,
  Save,
  Send,
  ShieldCheck,
  Trash2,
  Volume2,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { playCfSentChime, playSafetyHaltChime } from '../lib/audio';
import { useAppStore } from '../store/useAppStore';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { NumberStepper } from '../components/ui/NumberStepper';
import { Panel } from '../components/ui/Panel';
import { StudioSwitch } from '../components/ui/Switch';

export function SettingsAlertsView() {
  const settings = useAppStore((s) => s.settings);
  const saveSettings = useAppStore((s) => s.saveSettings);

  // Polling & Drop Window settings
  const [pollIntervalMs, setPollIntervalMs] = useState(settings.pollIntervalMs);
  const [pollJitterMs, setPollJitterMs] = useState(settings.pollJitterMs);
  const [staggerMinMs, setStaggerMinMs] = useState(settings.staggerMinMs);
  const [staggerMaxMs, setStaggerMaxMs] = useState(settings.staggerMaxMs);
  const [captionEditWatcherEnabled, setCaptionEditWatcherEnabled] = useState(
    settings.captionEditWatcherEnabled,
  );
  const [captionEditWatcherSec, setCaptionEditWatcherSec] = useState(
    settings.captionEditWatcherSec,
  );
  const [defaultWindowDurationMin, setDefaultWindowDurationMin] = useState(
    settings.defaultWindowDurationMin,
  );

  // Optional Local Ollama fallback
  const [ollamaEnabled, setOllamaEnabled] = useState(settings.ollamaEnabled);
  const [ollamaEndpoint, setOllamaEndpoint] = useState(settings.ollamaEndpoint);
  const [ollamaModel, setOllamaModel] = useState(settings.ollamaModel);

  // Alerts & Webhooks (inputs are write-only; saved raw secrets are never exposed)
  const [desktopChimeEnabled, setDesktopChimeEnabled] = useState(
    settings.desktopChimeEnabled,
  );
  const [discordWebhookInput, setDiscordWebhookInput] = useState('');
  const [lineTokenInput, setLineTokenInput] = useState('');
  const [lineTargetInput, setLineTargetInput] = useState('');

  const [saving, setSaving] = useState(false);
  const [testingAlert, setTestingAlert] = useState(false);

  useEffect(() => {
    setPollIntervalMs(settings.pollIntervalMs);
    setPollJitterMs(settings.pollJitterMs);
    setStaggerMinMs(settings.staggerMinMs);
    setStaggerMaxMs(settings.staggerMaxMs);
    setCaptionEditWatcherEnabled(settings.captionEditWatcherEnabled);
    setCaptionEditWatcherSec(settings.captionEditWatcherSec);
    setDefaultWindowDurationMin(settings.defaultWindowDurationMin);
    setOllamaEnabled(settings.ollamaEnabled);
    setOllamaEndpoint(settings.ollamaEndpoint);
    setOllamaModel(settings.ollamaModel);
    setDesktopChimeEnabled(settings.desktopChimeEnabled);
  }, [settings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (staggerMinMs > staggerMaxMs) {
      toast.error('Stagger Min (ms) must be less than or equal to Stagger Max (ms)');
      return;
    }

    setSaving(true);
    try {
      const ok = await saveSettings({
        pollIntervalMs,
        pollJitterMs,
        staggerMinMs,
        staggerMaxMs,
        captionEditWatcherEnabled,
        captionEditWatcherSec,
        defaultWindowDurationMin,
        ollamaEnabled,
        ollamaEndpoint: ollamaEndpoint.trim() || 'http://127.0.0.1:11434',
        ollamaModel: ollamaModel.trim() || 'qwen2.5:3b',
        desktopChimeEnabled,
        ...(discordWebhookInput.trim()
          ? { discordWebhookUrl: discordWebhookInput.trim() }
          : {}),
        ...(lineTokenInput.trim() ? { lineChannelToken: lineTokenInput.trim() } : {}),
        ...(lineTargetInput.trim() ? { lineTargetId: lineTargetInput.trim() } : {}),
      });
      if (ok) {
        setDiscordWebhookInput('');
        setLineTokenInput('');
        setLineTargetInput('');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleClearDiscord = async () => {
    setSaving(true);
    try {
      await saveSettings({ clearDiscordWebhook: true, discordWebhookUrl: null });
    } finally {
      setSaving(false);
    }
  };

  const handleClearLine = async () => {
    setSaving(true);
    try {
      await saveSettings({
        clearLineWebhook: true,
        lineChannelToken: null,
        lineTargetId: null,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSendTestAlert = async () => {
    setTestingAlert(true);
    try {
      if (desktopChimeEnabled) {
        playCfSentChime();
      }
      const res = await api.sendTestAlert('test_alert');
      if (res.ok) {
        toast.success(
          res.message || 'Test alert dispatched (audio chime + configured webhooks)',
        );
      } else {
        toast.warning(res.message || 'Test alert completed with warnings');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send test alert');
    } finally {
      setTestingAlert(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSave(e)}
      className="h-full overflow-y-auto p-3.5"
    >
      <div className="mx-auto max-w-[1040px] space-y-3.5 pb-4">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {/* Card 1: Burst Polling & Stagger Cadence */}
          <Panel className="p-3.5 space-y-3">
            <div className="flex items-center gap-2 border-b border-[var(--border-hairline)] pb-2.5">
              <Gauge className="h-4 w-4 text-[var(--accent-armed)]" />
              <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
                Drop Window &amp; Stagger Cadence
              </h2>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <span className="block text-[12px] font-medium text-[var(--text-secondary)]">
                  Burst Poll Interval
                </span>
                <NumberStepper
                  value={pollIntervalMs}
                  onValueChange={setPollIntervalMs}
                  min={500}
                  max={10000}
                  step={100}
                  suffix="ms"
                  ariaLabel="Burst poll interval in milliseconds"
                />
              </div>

              <div className="space-y-1">
                <span className="block text-[12px] font-medium text-[var(--text-secondary)]">
                  Poll Jitter (±)
                </span>
                <NumberStepper
                  value={pollJitterMs}
                  onValueChange={setPollJitterMs}
                  min={0}
                  max={3000}
                  step={50}
                  suffix="ms"
                  ariaLabel="Poll jitter in milliseconds"
                />
              </div>

              <div className="space-y-1">
                <span className="block text-[12px] font-medium text-[var(--text-secondary)]">
                  Multi-Post Stagger Min
                </span>
                <NumberStepper
                  value={staggerMinMs}
                  onValueChange={setStaggerMinMs}
                  min={100}
                  max={5000}
                  step={50}
                  suffix="ms"
                  ariaLabel="Multi-post stagger minimum in milliseconds"
                />
              </div>

              <div className="space-y-1">
                <span className="block text-[12px] font-medium text-[var(--text-secondary)]">
                  Multi-Post Stagger Max
                </span>
                <NumberStepper
                  value={staggerMaxMs}
                  onValueChange={setStaggerMaxMs}
                  min={100}
                  max={5000}
                  step={50}
                  suffix="ms"
                  ariaLabel="Multi-post stagger maximum in milliseconds"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2.5">
              <div>
                <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                  Default Drop Window Duration
                </div>
                <div className="text-[11.5px] text-[var(--text-secondary)]">
                  Auto-disarms burst polling after this duration
                </div>
              </div>
              <NumberStepper
                value={defaultWindowDurationMin}
                onValueChange={setDefaultWindowDurationMin}
                min={1}
                max={60}
                suffix="min"
                ariaLabel="Default Drop Window duration"
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2.5">
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                  15s Caption-Edit Watcher
                </div>
                <div className="text-[11.5px] text-[var(--text-secondary)]">
                  Re-check new posts with missing codes before marking Non-Drop Post
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {captionEditWatcherEnabled ? (
                  <NumberStepper
                    value={captionEditWatcherSec}
                    onValueChange={setCaptionEditWatcherSec}
                    min={5}
                    max={60}
                    suffix="s"
                    ariaLabel="Caption-edit watcher seconds"
                  />
                ) : null}
                <StudioSwitch
                  checked={captionEditWatcherEnabled}
                  onCheckedChange={setCaptionEditWatcherEnabled}
                  ariaLabel="Enable 15s Caption-Edit Watcher"
                />
              </div>
            </div>
          </Panel>

          {/* Card 2: Optional Local Ollama Fallback */}
          <Panel className="p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2.5">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-[var(--accent-info)]" />
                <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
                  Local Ollama Fallback (Optional)
                </h2>
              </div>
              <Badge variant={ollamaEnabled ? 'info' : 'neutral'}>
                {ollamaEnabled ? 'Enabled' : 'Off by default'}
              </Badge>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2.5">
              <div>
                <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                  Enable Stage 3 Local LLM Fallback
                </div>
                <div className="text-[11.5px] text-[var(--text-secondary)]">
                  Only runs when local &lt;5ms Thai rules &amp; structural scorer have low confidence. Gracefully skipped if Ollama is unreachable.
                </div>
              </div>
              <StudioSwitch
                checked={ollamaEnabled}
                onCheckedChange={setOllamaEnabled}
                ariaLabel="Toggle Local Ollama fallback"
              />
            </div>

            <div className="space-y-3">
              <div className="space-y-1">
                <label
                  htmlFor="ollama-endpoint"
                  className="text-[12px] font-medium text-[var(--text-secondary)]"
                >
                  Ollama Endpoint URL
                </label>
                <input
                  id="ollama-endpoint"
                  type="url"
                  value={ollamaEndpoint}
                  onChange={(e) => setOllamaEndpoint(e.target.value)}
                  disabled={!ollamaEnabled}
                  placeholder="http://127.0.0.1:11434"
                  className="h-8.5 w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 font-mono text-[12.5px] text-[var(--text-primary)] focus:border-[var(--accent-armed)] focus:outline-none disabled:opacity-50"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="ollama-model"
                  className="text-[12px] font-medium text-[var(--text-secondary)]"
                >
                  Model Name
                </label>
                <input
                  id="ollama-model"
                  type="text"
                  value={ollamaModel}
                  onChange={(e) => setOllamaModel(e.target.value)}
                  disabled={!ollamaEnabled}
                  placeholder="qwen2.5:3b"
                  className="h-8.5 w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 font-mono text-[12.5px] text-[var(--text-primary)] focus:border-[var(--accent-armed)] focus:outline-none disabled:opacity-50"
                />
              </div>
            </div>

            <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-[12px] text-[var(--text-secondary)]">
              Zero cloud API keys required. Stage 1–2 Thai-safe local extraction runs in &lt;5ms on macOS and Windows.
            </div>
          </Panel>
        </div>

        {/* Card 3: Desktop/Browser Chimes & LINE / Discord Webhooks */}
        <Panel className="p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-[var(--accent-armed)]" />
              <div>
                <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
                  Audio Chimes &amp; Webhook Alerts
                </h2>
                <p className="text-[12px] text-[var(--text-secondary)]">
                  Notifies on Reservation Comment sent, Drop Window armed, and urgent Safety Halt events. Secrets are write-only and never returned raw.
                </p>
              </div>
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleSendTestAlert()}
              disabled={testingAlert}
            >
              <Send className="h-3.5 w-3.5" />
              <span>{testingAlert ? 'Sending...' : 'Send Test Alert'}</span>
            </Button>
          </div>

          {/* Audio Chime Toggle + Local Sound Preview */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3.5 py-2.5">
            <div className="flex items-center gap-2.5">
              <Volume2 className="h-4 w-4 text-[var(--text-muted)]" />
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  Desktop &amp; Browser Audio Chimes
                </div>
                <div className="text-[11.5px] text-[var(--text-secondary)]">
                  Distinct harmonic chime on CF Sent vs urgent double-tone alarm on Safety Halt
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="xs"
                onClick={() => playCfSentChime()}
              >
                Preview CF Chime
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => playSafetyHaltChime()}
              >
                Preview Halt Alarm
              </Button>
              <StudioSwitch
                checked={desktopChimeEnabled}
                onCheckedChange={setDesktopChimeEnabled}
                ariaLabel="Enable audio chimes"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Discord Webhook */}
            <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                  Discord Webhook
                </span>
                {settings.discordWebhookConfigured ? (
                  <div className="flex items-center gap-1.5">
                    <Badge variant="armed">
                      <ShieldCheck className="h-3 w-3" />
                      <span>Configured</span>
                    </Badge>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => void handleClearDiscord()}
                      title="Remove saved Discord webhook"
                      aria-label="Remove saved Discord webhook"
                      className="h-6 w-6 text-[var(--text-muted)] hover:text-[var(--accent-danger)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ) : (
                  <Badge variant="neutral">Not configured</Badge>
                )}
              </div>

              {settings.discordWebhookConfigured &&
              (settings.discordWebhookMasked ?? settings.discordWebhookPreview) ? (
                <div className="truncate rounded bg-[var(--bg-subtle)] px-2.5 py-1.5 font-mono text-[11.5px] text-[var(--text-secondary)]">
                  Saved: {settings.discordWebhookMasked ?? settings.discordWebhookPreview}
                </div>
              ) : null}

              <div className="space-y-1">
                <label
                  htmlFor="discord-webhook-url"
                  className="text-[11.5px] text-[var(--text-secondary)]"
                >
                  {settings.discordWebhookConfigured
                    ? 'Replace Discord Webhook URL (leave blank to keep current)'
                    : 'Discord Webhook URL'}
                </label>
                <input
                  id="discord-webhook-url"
                  type="password"
                  autoComplete="off"
                  value={discordWebhookInput}
                  onChange={(e) => setDiscordWebhookInput(e.target.value)}
                  placeholder="https://discord.com/api/webhooks/..."
                  className="h-8.5 w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 font-mono text-[12.5px] text-[var(--text-primary)] focus:border-[var(--accent-armed)] focus:outline-none"
                />
              </div>
            </div>

            {/* LINE Messaging / Notify Webhook */}
            <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                  LINE Messaging / Webhook
                </span>
                {settings.lineWebhookConfigured ? (
                  <div className="flex items-center gap-1.5">
                    <Badge variant="armed">
                      <ShieldCheck className="h-3 w-3" />
                      <span>Configured</span>
                    </Badge>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => void handleClearLine()}
                      title="Remove saved LINE token"
                      aria-label="Remove saved LINE token"
                      className="h-6 w-6 text-[var(--text-muted)] hover:text-[var(--accent-danger)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ) : (
                  <Badge variant="neutral">Not configured</Badge>
                )}
              </div>

              {settings.lineWebhookConfigured &&
              (settings.lineWebhookMasked ?? settings.lineWebhookPreview) ? (
                <div className="truncate rounded bg-[var(--bg-subtle)] px-2.5 py-1.5 font-mono text-[11.5px] text-[var(--text-secondary)]">
                  Saved: {settings.lineWebhookMasked ?? settings.lineWebhookPreview}
                </div>
              ) : null}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label
                    htmlFor="line-token"
                    className="text-[11.5px] text-[var(--text-secondary)]"
                  >
                    Channel Access Token / Webhook
                  </label>
                  <input
                    id="line-token"
                    type="password"
                    autoComplete="off"
                    value={lineTokenInput}
                    onChange={(e) => setLineTokenInput(e.target.value)}
                    placeholder={
                      settings.lineWebhookConfigured
                        ? 'Leave blank to keep saved'
                        : 'LINE token or webhook URL'
                    }
                    className="h-8.5 w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 font-mono text-[12.5px] text-[var(--text-primary)] focus:border-[var(--accent-armed)] focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="line-target"
                    className="text-[11.5px] text-[var(--text-secondary)]"
                  >
                    Target User / Group ID (optional)
                  </label>
                  <input
                    id="line-target"
                    type="text"
                    autoComplete="off"
                    value={lineTargetInput}
                    onChange={(e) => setLineTargetInput(e.target.value)}
                    placeholder="Uxxxxxxxx... (LINE ID)"
                    className="h-8.5 w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 font-mono text-[12.5px] text-[var(--text-primary)] focus:border-[var(--accent-armed)] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          </div>
        </Panel>

        {/* Sticky Save Bar */}
        <div className="flex items-center justify-end gap-2">
          <Button type="submit" variant="primary" size="md" disabled={saving}>
            <Save className="h-4 w-4" />
            <span>{saving ? 'Saving...' : 'Save Settings & Alerts'}</span>
          </Button>
        </div>
      </div>
    </form>
  );
}
