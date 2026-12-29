import { useEffect, useState } from 'react';
import {
  AlertCircle,
  FlaskConical,
  Plus,
  Save,
  Store,
  Trash2,
  Wand2,
} from 'lucide-react';
import { toast } from 'sonner';
import { api, ApiError } from '../lib/api';
import { cn } from '../lib/cn';
import { formatThb } from '../lib/format';
import { useAppStore } from '../store/useAppStore';
import type { Shop, ShopRule } from '../types';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { NumberStepper } from '../components/ui/NumberStepper';
import { Panel } from '../components/ui/Panel';
import { StudioSwitch } from '../components/ui/Switch';

function parseKeywords(raw: string): string[] {
  return raw
    .split(/[,|\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function ShopsRulesView() {
  const shops = useAppStore((s) => s.shops);
  const refreshShops = useAppStore((s) => s.refreshShops);
  const openTesterForShop = useAppStore((s) => s.openTesterForShop);

  const [activeShopId, setActiveShopId] = useState<string | null>(shops[0]?.id ?? null);
  const [creatingNew, setCreatingNew] = useState(false);

  // Shop form state
  const [handle, setHandle] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [defaultMaxItemCap, setDefaultMaxItemCap] = useState(2);
  const [commentCountCutoff, setCommentCountCutoff] = useState(5);
  const [maxPriceInput, setMaxPriceInput] = useState('');
  const [includeKeywordsInput, setIncludeKeywordsInput] = useState('');
  const [excludeKeywordsInput, setExcludeKeywordsInput] = useState('');
  const [savingShop, setSavingShop] = useState(false);
  const [shopError, setShopError] = useState<string | null>(null);

  // Rules state
  const [rules, setRules] = useState<ShopRule[]>([]);
  const [loadingRules, setLoadingRules] = useState(false);
  const [ruleName, setRuleName] = useState('');
  const [ruleKind, setRuleKind] = useState<'regex' | 'delimiter'>('regex');
  const [rulePattern, setRulePattern] = useState('');
  const [rulePriority, setRulePriority] = useState(10);
  const [ruleEnabled, setRuleEnabled] = useState(true);
  const [savingRule, setSavingRule] = useState(false);
  const [ruleError, setRuleError] = useState<string | null>(null);

  const selectedShop: Shop | null =
    !creatingNew && activeShopId
      ? shops.find((s) => s.id === activeShopId) ?? null
      : null;

  useEffect(() => {
    if (!creatingNew && !activeShopId && shops.length > 0) {
      setActiveShopId(shops[0].id);
    }
  }, [shops, activeShopId, creatingNew]);

  useEffect(() => {
    if (creatingNew) {
      setHandle('');
      setDisplayName('');
      setDefaultMaxItemCap(2);
      setCommentCountCutoff(5);
      setMaxPriceInput('');
      setIncludeKeywordsInput('');
      setExcludeKeywordsInput('');
      setShopError(null);
      setRules([]);
      return;
    }

    if (selectedShop) {
      setHandle(selectedShop.handle.replace(/^@/, ''));
      setDisplayName(selectedShop.displayName);
      setDefaultMaxItemCap(selectedShop.defaultMaxItemCap);
      setCommentCountCutoff(selectedShop.commentCountCutoff);
      setMaxPriceInput(
        selectedShop.maxPriceThb != null ? String(selectedShop.maxPriceThb) : '',
      );
      setIncludeKeywordsInput((selectedShop.includeKeywords ?? []).join(', '));
      setExcludeKeywordsInput((selectedShop.excludeKeywords ?? []).join(', '));
      setShopError(null);

      setLoadingRules(true);
      void api
        .listShopRules(selectedShop.id)
        .then((list) => setRules(list))
        .catch(() => setRules(selectedShop.rules ?? []))
        .finally(() => setLoadingRules(false));
    }
  }, [selectedShop, creatingNew]);

  const handleSaveShop = async (e: React.FormEvent) => {
    e.preventDefault();
    setShopError(null);
    const cleanedHandle = handle.trim().replace(/^@/, '');
    if (!cleanedHandle) {
      setShopError('Instagram Shop handle is required (e.g. lunayume.studio)');
      return;
    }
    const parsedMaxPrice =
      maxPriceInput.trim() === '' ? null : Number(maxPriceInput.trim());
    if (parsedMaxPrice !== null && (Number.isNaN(parsedMaxPrice) || parsedMaxPrice <= 0)) {
      setShopError('Max price ceiling must be a positive THB amount or left blank');
      return;
    }

    const payload = {
      handle: cleanedHandle,
      displayName: displayName.trim() || cleanedHandle,
      defaultMaxItemCap,
      commentCountCutoff,
      maxPriceThb: parsedMaxPrice,
      includeKeywords: parseKeywords(includeKeywordsInput),
      excludeKeywords: parseKeywords(excludeKeywordsInput),
    };

    setSavingShop(true);
    try {
      if (creatingNew) {
        const created = await api.createShop(payload);
        await refreshShops();
        setCreatingNew(false);
        setActiveShopId(created.id);
        toast.success(`Shop @${created.handle.replace(/^@/, '')} created`);
      } else if (selectedShop) {
        await api.updateShop(selectedShop.id, payload);
        await refreshShops();
        toast.success(`Shop @${cleanedHandle} updated`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save Shop';
      setShopError(msg);
      toast.error(msg);
    } finally {
      setSavingShop(false);
    }
  };

  const handleDeleteShop = async () => {
    if (!selectedShop) return;
    if (shops.length <= 1) {
      toast.warning('Keep at least one Shop profile configured');
      return;
    }
    setSavingShop(true);
    try {
      await api.deleteShop(selectedShop.id);
      const remaining = shops.filter((s) => s.id !== selectedShop.id);
      setActiveShopId(remaining[0]?.id ?? null);
      await refreshShops();
      toast.success(`Removed @${selectedShop.handle.replace(/^@/, '')}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete Shop');
    } finally {
      setSavingShop(false);
    }
  };

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedShop) return;
    setRuleError(null);

    if (!ruleName.trim() || !rulePattern.trim()) {
      setRuleError('Rule name and pattern are required');
      return;
    }

    setSavingRule(true);
    try {
      const created = await api.createShopRule(selectedShop.id, {
        name: ruleName.trim(),
        type: ruleKind,
        kind: ruleKind,
        pattern: rulePattern.trim(),
        priority: rulePriority,
        enabled: ruleEnabled,
      });
      setRules((prev) => [...prev, created].sort((a, b) => a.priority - b.priority));
      setRuleName('');
      setRulePattern('');
      toast.success(`Custom rule "${created.name}" added`);
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Invalid custom pattern rule';
      setRuleError(msg);
    } finally {
      setSavingRule(false);
    }
  };

  const handleToggleRule = async (rule: ShopRule, nextEnabled: boolean) => {
    if (!selectedShop) return;
    try {
      const updated = await api.updateShopRule(selectedShop.id, rule.id, {
        enabled: nextEnabled,
      });
      setRules((prev) => prev.map((r) => (r.id === rule.id ? updated : r)));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to toggle rule');
    }
  };

  const handleDeleteRule = async (rule: ShopRule) => {
    if (!selectedShop) return;
    try {
      await api.deleteShopRule(selectedShop.id, rule.id);
      setRules((prev) => prev.filter((r) => r.id !== rule.id));
      toast.success(`Deleted rule "${rule.name}"`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete rule');
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col lg:flex-row gap-3.5 p-3.5 overflow-y-auto lg:overflow-hidden">
      {/* LEFT: Multi-Shop Registry List */}
      <Panel className="flex w-full lg:w-[290px] shrink-0 flex-col overflow-hidden">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-3.5 py-3">
          <div className="flex items-center gap-2">
            <Store className="h-4 w-4 text-[var(--text-muted)]" />
            <h2 className="text-[13.5px] font-semibold text-[var(--text-primary)]">
              Shop Registry
            </h2>
          </div>
          <Button
            variant="primary"
            size="xs"
            onClick={() => setCreatingNew(true)}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Shop</span>
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {shops.length === 0 ? (
            <div className="px-3 py-8 text-center text-[12.5px] text-[var(--text-muted)]">
              No Shops configured yet.
            </div>
          ) : (
            shops.map((shop) => {
              const selected = !creatingNew && activeShopId === shop.id;
              return (
                <button
                  key={shop.id}
                  type="button"
                  onClick={() => {
                    setCreatingNew(false);
                    setActiveShopId(shop.id);
                  }}
                  className={cn(
                    'flex w-full flex-col gap-1 rounded-[6px] border px-3 py-2.5 text-left transition-colors duration-150 cursor-pointer',
                    selected
                      ? 'border-[var(--accent-armed-border)] bg-[var(--accent-armed-soft)]'
                      : 'border-transparent hover:bg-[var(--bg-subtle)]',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={cn(
                        'truncate font-mono text-[13px] font-semibold',
                        selected
                          ? 'text-[var(--accent-armed)]'
                          : 'text-[var(--text-primary)]',
                      )}
                    >
                      @{shop.handle.replace(/^@/, '')}
                    </span>
                    <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                      Cap {shop.defaultMaxItemCap}
                    </span>
                  </div>
                  <div className="truncate text-[12px] text-[var(--text-secondary)]">
                    {shop.displayName}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono-tabular text-[var(--text-muted)]">
                    <span>Cutoff &ge;{shop.commentCountCutoff}</span>
                    {shop.maxPriceThb ? (
                      <span>· Max {formatThb(shop.maxPriceThb)}</span>
                    ) : null}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </Panel>

      {/* RIGHT: Shop Editor & Custom Extraction Pattern Builder */}
      <div className="flex flex-1 flex-col gap-3.5 lg:overflow-y-auto pr-0.5">
        {/* Shop Profile & CF Policy Guards */}
        <Panel className="p-3.5">
          <form onSubmit={(e) => void handleSaveShop(e)} className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
              <div>
                <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
                  {creatingNew
                    ? 'Register New Instagram Shop'
                    : `Shop Profile & CF Policy Guards`}
                </h2>
                <p className="text-[12px] text-[var(--text-secondary)]">
                  Per-Shop defaults applied when evaluating Drop Posts during a Drop Window.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {selectedShop ? (
                  <>
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => openTesterForShop(selectedShop.id)}
                    >
                      <FlaskConical className="h-3.5 w-3.5" />
                      <span>Test in Caption Tester</span>
                    </Button>
                    <Button
                      variant="dangerSoft"
                      size="xs"
                      onClick={() => void handleDeleteShop()}
                      disabled={savingShop}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Delete</span>
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => setCreatingNew(false)}
                  >
                    Cancel
                  </Button>
                )}
              </div>
            </div>

            {shopError ? (
              <div className="flex items-center gap-2 rounded-[6px] border border-[var(--accent-danger-border)] bg-[var(--accent-danger-soft)] px-3 py-2 text-[12.5px] text-[var(--accent-danger)]">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{shopError}</span>
              </div>
            ) : null}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <div className="space-y-1">
                <label
                  htmlFor="shop-handle"
                  className="text-[12px] font-medium text-[var(--text-secondary)]"
                >
                  Instagram Handle
                </label>
                <div className="flex items-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] focus-within:border-[var(--accent-armed)]">
                  <span className="pl-2.5 pr-1 font-mono text-[13px] text-[var(--text-muted)]">
                    @
                  </span>
                  <input
                    id="shop-handle"
                    type="text"
                    value={handle}
                    onChange={(e) => setHandle(e.target.value)}
                    placeholder="lunayume.studio"
                    className="h-8.5 w-full bg-transparent pr-2.5 font-mono text-[13px] text-[var(--text-primary)] focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="shop-display-name"
                  className="text-[12px] font-medium text-[var(--text-secondary)]"
                >
                  Display Name
                </label>
                <input
                  id="shop-display-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Lunayume Studio"
                  className="h-8.5 w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[13px] text-[var(--text-primary)] focus:border-[var(--accent-armed)] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div className="space-y-1">
                <span className="block text-[12px] font-medium text-[var(--text-secondary)]">
                  Default Max Item Cap
                </span>
                <NumberStepper
                  value={defaultMaxItemCap}
                  onValueChange={setDefaultMaxItemCap}
                  min={1}
                  max={50}
                  ariaLabel="Default Max Item Cap"
                />
              </div>

              <div className="space-y-1">
                <span className="block text-[12px] font-medium text-[var(--text-secondary)]">
                  Comment Count Cutoff (&ge; N)
                </span>
                <NumberStepper
                  value={commentCountCutoff}
                  onValueChange={setCommentCountCutoff}
                  min={1}
                  max={500}
                  ariaLabel="Comment count cutoff"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="shop-max-price"
                  className="block text-[12px] font-medium text-[var(--text-secondary)]"
                >
                  Max Price Ceiling (THB, optional)
                </label>
                <input
                  id="shop-max-price"
                  type="number"
                  min={1}
                  value={maxPriceInput}
                  onChange={(e) => setMaxPriceInput(e.target.value)}
                  placeholder="No ceiling"
                  className="h-8 w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 font-mono-tabular text-[13px] text-[var(--text-primary)] focus:border-[var(--accent-armed)] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <div className="space-y-1">
                <label
                  htmlFor="shop-include-kw"
                  className="text-[12px] font-medium text-[var(--text-secondary)]"
                >
                  Include Keywords (optional, comma-separated)
                </label>
                <input
                  id="shop-include-kw"
                  type="text"
                  value={includeKeywordsInput}
                  onChange={(e) => setIncludeKeywordsInput(e.target.value)}
                  placeholder="e.g. ถ้วย, mug, bowl"
                  className="thai-text h-8.5 w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[13px] text-[var(--text-primary)] focus:border-[var(--accent-armed)] focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="shop-exclude-kw"
                  className="text-[12px] font-medium text-[var(--text-secondary)]"
                >
                  Exclude Keywords (optional, comma-separated)
                </label>
                <input
                  id="shop-exclude-kw"
                  type="text"
                  value={excludeKeywordsInput}
                  onChange={(e) => setExcludeKeywordsInput(e.target.value)}
                  placeholder="e.g. ตำหนิ, defect, sticker"
                  className="thai-text h-8.5 w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[13px] text-[var(--text-primary)] focus:border-[var(--accent-armed)] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <Button type="submit" variant="primary" size="sm" disabled={savingShop}>
                <Save className="h-3.5 w-3.5" />
                <span>{creatingNew ? 'Create Shop' : 'Save Shop Settings'}</span>
              </Button>
            </div>
          </form>
        </Panel>

        {/* Per-Shop Custom Extraction Rules */}
        {!creatingNew && selectedShop ? (
          <Panel className="p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <Wand2 className="h-4 w-4 text-[var(--accent-armed)]" />
                  <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                    Custom Reservation Code Rules
                  </h3>
                </div>
                <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                  Evaluated before built-in Thai/EN rules in priority order. Regex patterns are validated against catastrophic backtracking.
                </p>
              </div>
              <Badge variant="neutral">{rules.length} custom</Badge>
            </div>

            {/* Add Rule Form */}
            <form
              onSubmit={(e) => void handleAddRule(e)}
              className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 space-y-3"
            >
              {ruleError ? (
                <div className="flex items-center gap-2 rounded-[6px] border border-[var(--accent-danger-border)] bg-[var(--accent-danger-soft)] px-3 py-2 text-[12px] text-[var(--accent-danger)]">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{ruleError}</span>
                </div>
              ) : null}

              <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                <div className="md:col-span-3 space-y-1">
                  <label
                    htmlFor="rule-name"
                    className="text-[11.5px] font-medium text-[var(--text-secondary)]"
                  >
                    Rule Name
                  </label>
                  <input
                    id="rule-name"
                    type="text"
                    value={ruleName}
                    onChange={(e) => setRuleName(e.target.value)}
                    placeholder="e.g. Arrow prefix"
                    className="h-8 w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12.5px] text-[var(--text-primary)] focus:border-[var(--accent-armed)] focus:outline-none"
                  />
                </div>

                <div className="md:col-span-2 space-y-1">
                  <label
                    htmlFor="rule-kind"
                    className="text-[11.5px] font-medium text-[var(--text-secondary)]"
                  >
                    Type
                  </label>
                  <select
                    id="rule-kind"
                    value={ruleKind}
                    onChange={(e) => setRuleKind(e.target.value as 'regex' | 'delimiter')}
                    className="h-8 w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[12.5px] text-[var(--text-primary)] focus:border-[var(--accent-armed)] focus:outline-none"
                  >
                    <option value="regex">Regex</option>
                    <option value="delimiter">Delimiter</option>
                  </select>
                </div>

                <div className="md:col-span-5 space-y-1">
                  <label
                    htmlFor="rule-pattern"
                    className="text-[11.5px] font-medium text-[var(--text-secondary)]"
                  >
                    {ruleKind === 'regex'
                      ? 'Regex Pattern (capture group 1 = code)'
                      : 'Delimiter Prefix (e.g. รหัสจอง:)'}
                  </label>
                  <input
                    id="rule-pattern"
                    type="text"
                    value={rulePattern}
                    onChange={(e) => setRulePattern(e.target.value)}
                    placeholder={
                      ruleKind === 'regex'
                        ? 'รหัสจอง\\s*[:：]\\s*([^\\s]+)'
                        : 'รหัสจอง:'
                    }
                    className="h-8 w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 font-mono text-[12.5px] text-[var(--text-primary)] focus:border-[var(--accent-armed)] focus:outline-none"
                  />
                </div>

                <div className="md:col-span-2 space-y-1">
                  <span className="block text-[11.5px] font-medium text-[var(--text-secondary)]">
                    Priority
                  </span>
                  <NumberStepper
                    value={rulePriority}
                    onValueChange={setRulePriority}
                    min={1}
                    max={999}
                    ariaLabel="Rule priority"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-0.5">
                <label className="inline-flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
                  <StudioSwitch
                    checked={ruleEnabled}
                    onCheckedChange={setRuleEnabled}
                    ariaLabel="Enable new rule"
                  />
                  <span>Enabled immediately</span>
                </label>

                <Button type="submit" variant="secondary" size="xs" disabled={savingRule}>
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Custom Rule</span>
                </Button>
              </div>
            </form>

            {/* Rules List */}
            {loadingRules ? (
              <div className="py-4 text-center text-[12.5px] text-[var(--text-muted)]">
                Loading custom rules...
              </div>
            ) : rules.length === 0 ? (
              <div className="rounded-[8px] border border-dashed border-[var(--border-strong)] py-6 text-center text-[12.5px] text-[var(--text-muted)]">
                No custom rules for @{selectedShop.handle.replace(/^@/, '')}. Built-in Thai/EN pattern rules &amp; structural scorer remain active.
              </div>
            ) : (
              <div className="space-y-2">
                {rules.map((rule) => (
                  <div
                    key={rule.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2.5"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-medium text-[var(--text-primary)]">
                          {rule.name}
                        </span>
                        <Badge variant={rule.type === 'regex' ? 'info' : 'neutral'}>
                          {rule.type}
                        </Badge>
                        <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                          P{rule.priority}
                        </span>
                      </div>
                      <code className="block truncate rounded bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[12px] text-[var(--text-secondary)]">
                        {rule.pattern}
                      </code>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <StudioSwitch
                        checked={rule.enabled}
                        onCheckedChange={(next) => void handleToggleRule(rule, next)}
                        ariaLabel={`Toggle rule ${rule.name}`}
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => void handleDeleteRule(rule)}
                        aria-label={`Delete rule ${rule.name}`}
                        className="h-7 w-7 text-[var(--text-muted)] hover:text-[var(--accent-danger)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        ) : null}
      </div>
    </div>
  );
}
