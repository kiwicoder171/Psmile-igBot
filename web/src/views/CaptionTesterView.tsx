import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Play,
  SkipForward,
  Sparkles,
  Tag,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { cn } from '../lib/cn';
import { formatSkipReason, formatThb } from '../lib/format';
import { useAppStore } from '../store/useAppStore';
import type { ExtractorTestResponse, GoldenFixture } from '../types';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { NumberStepper } from '../components/ui/NumberStepper';
import { Panel } from '../components/ui/Panel';

const FALLBACK_FIXTURES: GoldenFixture[] = [
  {
    id: 'lunayume-no1-fah',
    label: 'No. 1 — รหัส F #.ฟ้า',
    caption: [
      '𝑵𝒐. 1',
      '𝑷𝒓𝒊𝒄𝒆 : 690.-',
      'Size : W 12 x H 6 cm',
      'รหัส F 🦋 #.ฟ้า',
      'Shipping : 50.-',
      'CF no CC นะคะ',
      '#ceramic #lunayumestudio',
    ].join('\n'),
    commentCount: 0,
    expectedCode: 'ฟ้า',
    expectedIsDropPost: true,
    expectedIsSold: false,
    expectedPriceThb: 690,
  },
  {
    id: 'lunayume-no3-meow',
    label: 'No. 3 — รับน้องพิมพ์ เมี้ยวเมี้ยว',
    caption: [
      '𝑵𝒐. 3',
      '𝑷𝒓𝒊𝒄𝒆 : 790.-',
      'Size : W 11 x H 7 cm',
      '🐾 รับน้องพิมพ์ (^_^) เมี้ยวเมี้ยว',
      'Shipping : 50.-',
      'CF no CC',
      '#handmade #lunayumestudio',
    ].join('\n'),
    commentCount: 1,
    expectedCode: 'เมี้ยวเมี้ยว',
    expectedIsDropPost: true,
    expectedIsSold: false,
    expectedPriceThb: 790,
  },
  {
    id: 'lunayume-no4-daisyy',
    label: 'No. 4 — (°_°)っ —> เดซี่ซี่ 🌷',
    caption: [
      '𝑵𝒐. 4',
      '𝑷𝒓𝒊𝒄𝒆 : 890.-',
      'Size : W 13 x H 6.5 cm',
      'สนใจจองน้องพิมพ์ด้านล่างได้เลยค่ะ',
      '(°_°)っ —> เดซี่ซี่ 🌷',
      'Shipping : 50.-',
      'CF no CC',
    ].join('\n'),
    commentCount: 2,
    expectedCode: 'เดซี่ซี่',
    expectedIsDropPost: true,
    expectedIsSold: false,
    expectedPriceThb: 890,
  },
  {
    id: 'lunayume-no5-daisy-sold',
    label: 'No. 5 — คำจอง @. "เดซี่ " (Sold)',
    caption: [
      '𝑵𝒐. 5',
      '𝑷𝒓𝒊𝒄𝒆 : sold.-',
      'Size : W 12 x H 6 cm',
      'คำจอง 🌼 @. "เดซี่ "',
      'Shipping : 50.-',
      'CF no CC',
    ].join('\n'),
    commentCount: 6,
    expectedCode: 'เดซี่',
    expectedIsDropPost: false,
    expectedIsSold: true,
    expectedPriceThb: null,
  },
  {
    id: 'lunayume-teaser',
    label: 'Teaser — Next drop announcement',
    caption: [
      'Next drop: December 28 at 7 PM',
      'See you soon with our new handmade ceramic bowls!',
      '#lunayumestudio #ceramicdrop',
    ].join('\n'),
    commentCount: 3,
    expectedCode: null,
    expectedIsDropPost: false,
    expectedIsSold: false,
    expectedPriceThb: null,
  },
];

const STAGE_LABELS: Record<string, string> = {
  custom_rule: 'Stage 1 · Shop Custom Rule',
  builtin_rule: 'Stage 1 · Built-in Thai/EN Rule',
  structural_fallback: 'Stage 2 · Structural Line Scorer',
  structural: 'Stage 2 · Structural Line Scorer',
  ollama_fallback: 'Stage 3 · Local Ollama Fallback',
  ollama: 'Stage 3 · Local Ollama Fallback',
  rejected: 'Rejected (Non-Drop / Delay)',
  none: 'No Match',
};

export function CaptionTesterView() {
  const shops = useAppStore((s) => s.shops);
  const selectedGlobalShopId = useAppStore((s) => s.selectedShopId);
  const testerInitialShopId = useAppStore((s) => s.testerInitialShopId);

  const [shopId, setShopId] = useState<string>(
    testerInitialShopId ?? selectedGlobalShopId ?? shops[0]?.id ?? '',
  );
  const [commentCount, setCommentCount] = useState<number>(0);
  const [fixtures, setFixtures] = useState<GoldenFixture[]>(FALLBACK_FIXTURES);
  const [caption, setCaption] = useState<string>(FALLBACK_FIXTURES[0].caption);
  const [activeFixtureId, setActiveFixtureId] = useState<string | null>(
    FALLBACK_FIXTURES[0].id,
  );

  const [result, setResult] = useState<ExtractorTestResponse | null>(null);
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (testerInitialShopId) {
      setShopId(testerInitialShopId);
    } else if (!shopId && shops.length > 0) {
      setShopId(selectedGlobalShopId ?? shops[0].id);
    }
  }, [testerInitialShopId, selectedGlobalShopId, shops, shopId]);

  useEffect(() => {
    let active = true;
    void api
      .getFixtures()
      .then((list) => {
        if (active && list.length > 0) {
          setFixtures(list);
          setCaption(list[0].caption);
          setActiveFixtureId(list[0].id);
        }
      })
      .catch(() => {
        // Keep fallback fixtures if backend offline
      });
    return () => {
      active = false;
    };
  }, []);

  const runTest = useCallback(
    async (text: string, targetShopId: string, simulatedComments: number) => {
      if (!text.trim()) {
        setResult(null);
        setErrorMsg(null);
        return;
      }
      setRunning(true);
      setErrorMsg(null);
      try {
        const res = await api.testCaption({
          caption: text,
          shopId: targetShopId || undefined,
          commentCount: simulatedComments,
        });
        setResult(res);
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : 'Extractor endpoint unavailable',
        );
      } finally {
        setRunning(false);
      }
    },
    [],
  );

  // Debounced live extraction as user edits caption, shop, or comment count
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runTest(caption, shopId, commentCount);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [caption, shopId, commentCount, runTest]);

  const handleSelectFixture = (fixture: GoldenFixture) => {
    setActiveFixtureId(fixture.id);
    setCaption(fixture.caption);
    if (typeof fixture.commentCount === 'number') {
      setCommentCount(fixture.commentCount);
    }
  };

  const handleCopyCode = async () => {
    const code = result?.extraction.code;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      toast.success(`Copied "${code}"`);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Clipboard copy failed');
    }
  };

  const selectedShop = shops.find((s) => s.id === shopId);
  const extraction = result?.extraction;
  const policy = result?.policy;
  const normalizedText =
    result?.normalizedText ??
    result?.normalizedCaption ??
    extraction?.normalizedText ??
    extraction?.normalizedCaption ??
    '';

  return (
    <div className="flex h-full min-h-0 flex-col gap-3.5 p-4 overflow-y-auto lg:overflow-hidden">
      {/* Top Toolbar: Shop Profile + Simulated Comments + @lunayume.studio Preset Pills */}
      <Panel className="shrink-0 p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <label
                htmlFor="tester-shop"
                className="text-[12.5px] font-medium text-[var(--text-secondary)]"
              >
                Shop Profile
              </label>
              <select
                id="tester-shop"
                value={shopId}
                onChange={(e) => setShopId(e.target.value)}
                className="h-8 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12.5px] font-medium text-[var(--text-primary)] focus:border-[var(--accent-armed)] focus:outline-none"
              >
                <option value="">Built-in rules only</option>
                {shops.map((s) => (
                  <option key={s.id} value={s.id}>
                    @{s.handle.replace(/^@/, '')} ({s.displayName})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[12.5px] font-medium text-[var(--text-secondary)]">
                Simulated Comments
              </span>
              <NumberStepper
                value={commentCount}
                onValueChange={setCommentCount}
                min={0}
                max={200}
                ariaLabel="Simulated comment count"
              />
            </div>
          </div>

          <Button
            variant="primary"
            size="sm"
            onClick={() => void runTest(caption, shopId, commentCount)}
            disabled={running}
          >
            <Play className="h-3.5 w-3.5" />
            <span>{running ? 'Running...' : 'Run Trace'}</span>
          </Button>
        </div>

        {/* 1-click @lunayume.studio preset fixture pills */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border-hairline)] pt-2.5">
          <span className="mr-1 inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--text-muted)]">
            <Sparkles className="h-3.5 w-3.5" />
            @lunayume.studio presets:
          </span>
          {fixtures.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => handleSelectFixture(f)}
              className={cn(
                'thai-text rounded-[6px] border px-2.5 py-1 text-[12px] font-medium transition-colors duration-150 cursor-pointer',
                activeFixtureId === f.id
                  ? 'border-[var(--accent-armed-border)] bg-[var(--accent-armed-soft)] text-[var(--accent-armed)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </Panel>

      {/* Main Split: Caption Input vs Live Extraction Trace */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Left: Raw Caption Input */}
        <Panel className="flex flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-2.5">
            <span className="text-[13px] font-semibold text-[var(--text-primary)]">
              Instagram Caption Input (Thai / EN / Stylized Unicode)
            </span>
            <button
              type="button"
              onClick={() => {
                setActiveFixtureId(null);
                setCaption('');
              }}
              className="text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Clear
            </button>
          </div>
          <textarea
            value={caption}
            onChange={(e) => {
              setActiveFixtureId(null);
              setCaption(e.target.value);
            }}
            spellCheck={false}
            placeholder="Paste any Drop Post or Non-Drop Post caption here..."
            className="thai-text flex-1 resize-none bg-[var(--bg-surface)] p-4 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none min-h-[240px]"
          />
          <div className="flex items-center justify-between border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-2 text-[11.5px] font-mono-tabular text-[var(--text-muted)]">
            <span>{caption.length} chars</span>
            <span>Thai SARA AM (ำ / U+0E33) preserved intact</span>
          </div>
        </Panel>

        {/* Right: Live Pipeline Trace Panel */}
        <Panel className="flex flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-2.5">
            <span className="text-[13px] font-semibold text-[var(--text-primary)]">
              Live Pipeline Trace
            </span>
            {extraction ? (
              <span className="font-mono-tabular text-[12px] font-medium text-[var(--accent-armed)]">
                {extraction.durationMs.toFixed(2)} ms
              </span>
            ) : null}
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
            {errorMsg ? (
              <div className="rounded-[8px] border border-[var(--accent-danger-border)] bg-[var(--accent-danger-soft)] px-3.5 py-2.5 text-[12.5px] text-[var(--accent-danger)]">
                {errorMsg}
              </div>
            ) : null}

            {!extraction ? (
              <div className="flex h-full min-h-[220px] items-center justify-center text-[13px] text-[var(--text-muted)]">
                Enter a caption or pick a preset fixture to inspect the trace.
              </div>
            ) : (
              <>
                {/* Verdict Strip */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={extraction.isDropPost ? 'armed' : 'neutral'}>
                      {extraction.isDropPost ? 'Drop Post' : 'Non-Drop Post'}
                    </Badge>
                    {policy ? (
                      policy.eligible ? (
                        <Badge variant="solidArmed">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>CF Policy: Eligible</span>
                        </Badge>
                      ) : (
                        <Badge variant="warn">
                          <SkipForward className="h-3.5 w-3.5" />
                          <span>
                            Skipped:{' '}
                            {formatSkipReason(
                              policy.skipReason ?? policy.reason,
                              selectedShop?.commentCountCutoff,
                            )}
                          </span>
                        </Badge>
                      )
                    ) : null}
                  </div>
                  <span className="font-mono-tabular text-[12px] text-[var(--text-secondary)]">
                    Confidence {Math.round(extraction.confidence * 100)}%
                  </span>
                </div>

                {/* Extracted Reservation Code */}
                <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                      Extracted Reservation Code
                    </span>
                    {extraction.code ? (
                      <Button variant="ghost" size="xs" onClick={() => void handleCopyCode()}>
                        {copied ? (
                          <Check className="h-3.5 w-3.5 text-[var(--accent-armed)]" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        <span>{copied ? 'Copied' : 'Copy'}</span>
                      </Button>
                    ) : null}
                  </div>
                  <div className="mt-1.5">
                    {extraction.code ? (
                      <span className="thai-text inline-flex items-center gap-2 rounded-[6px] border border-[var(--accent-armed-border)] bg-[var(--accent-armed-soft)] px-3 py-1.5 text-[20px] font-semibold text-[var(--accent-armed)]">
                        <Tag className="h-4 w-4 shrink-0" />
                        {extraction.code}
                      </span>
                    ) : (
                      <span className="text-[14px] text-[var(--text-muted)]">
                        No Reservation Code extracted ({extraction.reason})
                      </span>
                    )}
                  </div>
                </div>

                {/* Key Metadata Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-2">
                    <div className="text-[11px] text-[var(--text-muted)]">Parsed Price</div>
                    <div className="mt-0.5 font-mono-tabular text-[13.5px] font-semibold text-[var(--text-primary)]">
                      {formatThb(extraction.priceThb)}
                    </div>
                  </div>
                  <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-2">
                    <div className="text-[11px] text-[var(--text-muted)]">Sold Status</div>
                    <div
                      className={cn(
                        'mt-0.5 text-[13.5px] font-semibold',
                        extraction.isSold
                          ? 'text-[var(--accent-danger)]'
                          : 'text-[var(--accent-armed)]',
                      )}
                    >
                      {extraction.isSold ? 'Sold / Closed' : 'Available'}
                    </div>
                  </div>
                  <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-2">
                    <div className="text-[11px] text-[var(--text-muted)]">Latency</div>
                    <div className="mt-0.5 font-mono-tabular text-[13.5px] font-semibold text-[var(--text-primary)]">
                      {extraction.durationMs.toFixed(2)} ms
                    </div>
                  </div>
                  <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-2">
                    <div className="text-[11px] text-[var(--text-muted)]">Confidence</div>
                    <div className="mt-0.5 font-mono-tabular text-[13.5px] font-semibold text-[var(--text-primary)]">
                      {Math.round(extraction.confidence * 100)}%
                    </div>
                  </div>
                </div>

                {/* Matched Stage & Rule */}
                <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 space-y-1.5 text-[12.5px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--text-muted)]">Pipeline Stage</span>
                    <span className="font-medium text-[var(--text-primary)]">
                      {STAGE_LABELS[extraction.stage] ?? extraction.stage}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--text-muted)]">Matched Rule</span>
                    <span className="font-mono text-[12px] text-[var(--text-primary)]">
                      {extraction.matchedRule || '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--text-muted)]">Extractor Reason</span>
                    <span className="text-right text-[var(--text-secondary)]">
                      {extraction.reason || '—'}
                    </span>
                  </div>
                </div>

                {/* Thai-Safe Normalized Caption */}
                {normalizedText ? (
                  <div className="space-y-1.5">
                    <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                      Thai-Safe Normalized Output
                    </span>
                    <pre className="thai-text whitespace-pre-wrap rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-[12.5px] text-[var(--text-primary)]">
                      {normalizedText}
                    </pre>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </Panel>
      </div>
    </div>
  );
}
