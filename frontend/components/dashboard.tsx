"use client";

import "./dashboard.css";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, collection, firstValue, stringValue, type JsonRecord } from "@/lib/api";
import { formatDate, formatMoney } from "@/lib/format";
import { useAccountContext } from "@/components/account-context";
import { Icon } from "@/components/icons";
import { DashboardSkeleton, ErrorState } from "@/components/ui";

const DAY = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

type TrendPoint = { key: string; label: string; collected: number; count: number };

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** Compact money for tight spaces: 1.2M, 340K. */
function compactMoney(value: number): string {
  return `KES ${new Intl.NumberFormat("en-KE", { notation: "compact", maximumFractionDigits: 1 }).format(value)}`;
}

function greeting(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/** Builds a collected-per-month series from completed payments (real data, no estimates). */
function buildTrend(payments: JsonRecord[], months: number, today: Date): TrendPoint[] {
  const points: TrendPoint[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
    points.push({ key: `${d.getFullYear()}-${d.getMonth()}`, label: MONTHS[d.getMonth()], collected: 0, count: 0 });
  }
  const index = new Map(points.map((p, i) => [p.key, i]));
  for (const p of payments) {
    if (stringValue(p.status) !== "completed") continue;
    const when = new Date(stringValue(p.payment_date));
    if (Number.isNaN(when.valueOf())) continue;
    const slot = index.get(`${when.getFullYear()}-${when.getMonth()}`);
    if (slot === undefined) continue;
    points[slot].collected += num(p.amount);
    points[slot].count += 1;
  }
  return points;
}

function downloadCsv(filename: string, rows: (string | number)[][]) {
  const escape = (cell: string | number) => {
    const text = String(cell);
    // Neutralise spreadsheet formula injection from tenant-controlled text.
    const safe = /^[=+\-@\t\r]/.test(text) && Number.isNaN(Number(text)) ? `'${text}` : text;
    return /[",\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  const blob = new Blob([rows.map(r => r.map(escape).join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function useDashboardData(accountId?: string) {
  const opts = { staleTime: 60_000, refetchInterval: 120_000 } as const;
  const summary = useQuery<JsonRecord>({ queryKey: ["dashboard", accountId], queryFn: () => api<JsonRecord>("/dashboard", {}, accountId), ...opts });
  // Secondary feeds are optional: the dashboard still renders if one fails.
  const payments = useQuery<JsonRecord[]>({ queryKey: ["payments", accountId], queryFn: async () => collection(await api("/payments", {}, accountId), "payments"), ...opts });
  const leases = useQuery<JsonRecord[]>({ queryKey: ["leases", accountId], queryFn: async () => collection(await api("/leases", {}, accountId), "leases"), ...opts });
  const maintenance = useQuery<JsonRecord[]>({ queryKey: ["maintenance-requests", accountId], queryFn: async () => collection(await api("/maintenance/requests", {}, accountId), "requests"), ...opts });
  const unmatched = useQuery<JsonRecord[]>({ queryKey: ["unmatched", accountId], queryFn: async () => collection(await api("/payments/unmatched", {}, accountId), "payments"), ...opts });
  return { summary, payments, leases, maintenance, unmatched };
}

export function ModernDashboard({ variant = "landlord" }: { variant?: "landlord" | "agent" }) {
  const { managedAccount } = useAccountContext();
  const accountId = managedAccount?.id;
  const { summary, payments, leases, maintenance, unmatched } = useDashboardData(accountId);
  const [range, setRange] = useState<6 | 12>(6);
  const [active, setActive] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const today = useMemo(() => new Date(), []);

  const data = summary.data ?? {};
  const paymentRows = useMemo(() => payments.data ?? [], [payments.data]);
  const trend = useMemo(() => buildTrend(paymentRows, range, today), [paymentRows, range, today]);

  if (summary.isPending) return <><PageTop variant={variant} /><DashboardSkeleton /></>;
  if (summary.isError) return <><PageTop variant={variant} /><ErrorState message={(summary.error as Error)?.message || "The API could not return the dashboard."} onRetry={() => summary.refetch()} /></>;

  const expected = num(firstValue(data, ["expected_this_month"]));
  const collected = num(firstValue(data, ["collected_this_month"]));
  const arrears = num(firstValue(data, ["arrears_total"]));
  const rate = expected > 0 ? Math.min((collected / expected) * 100, 100) : 0;
  const outstanding = Math.max(expected - collected, 0);
  const units = num(firstValue(data, ["units", "total_units"]));
  const occupied = num(firstValue(data, ["occupied_units"]));
  const vacant = num(firstValue(data, ["vacant_units"]));
  const properties = num(firstValue(data, ["properties", "total_properties"]));
  const tenants = num(firstValue(data, ["tenants", "active_tenants"]));
  const occupancy = units > 0 ? Math.round((occupied / units) * 100) : 0;
  const recent = collection(firstValue(data, ["recent_payments"]), "payments").slice(0, 6);

  const expiring = (leases.data ?? [])
    .filter(l => stringValue(l.status) === "active" && stringValue(l.end_date))
    .map(l => ({ lease: l, days: Math.ceil((new Date(stringValue(l.end_date)).getTime() - today.getTime()) / DAY) }))
    .filter(x => x.days >= 0 && x.days <= 60)
    .sort((a, b) => a.days - b.days);
  const openRequests = (maintenance.data ?? []).filter(m => ["submitted", "under_review"].includes(stringValue(m.status)));
  const unmatchedCount = (unmatched.data ?? []).length;

  const attention = [
    arrears > 0 && { tone: "bad", icon: "alert", title: `${formatMoney(arrears)} in arrears`, detail: "Overdue invoices need follow-up", href: "/ledger", cta: "Open ledger" },
    unmatchedCount > 0 && { tone: "warm", icon: "receipt", title: `${unmatchedCount} unmatched payment${unmatchedCount === 1 ? "" : "s"}`, detail: "Assign them to a unit to reconcile", href: "/payments/review", cta: "Review" },
    expiring.length > 0 && { tone: "warm", icon: "calendar", title: `${expiring.length} lease${expiring.length === 1 ? "" : "s"} ending within 60 days`, detail: `Next: ${stringValue(expiring[0].lease.tenant_name) || "tenant"} · ${stringValue(expiring[0].lease.unit_code) || "unit"} in ${expiring[0].days} days`, href: "/leases", cta: "View leases" },
    openRequests.length > 0 && { tone: "warm", icon: "wrench", title: `${openRequests.length} open maintenance request${openRequests.length === 1 ? "" : "s"}`, detail: "Awaiting review or assignment", href: "/maintenance/manage", cta: "Manage" },
    vacant > 0 && { tone: "neutral", icon: "door", title: `${vacant} vacant unit${vacant === 1 ? "" : "s"}`, detail: "Not earning rent right now", href: "/units", cta: "View units" },
  ].filter(Boolean) as { tone: string; icon: string; title: string; detail: string; href: string; cta: string }[];

  const refresh = async () => {
    setRefreshing(true);
    await Promise.allSettled([summary.refetch(), payments.refetch(), leases.refetch(), maintenance.refetch(), unmatched.refetch()]);
    setRefreshing(false);
  };

  const exportCsv = () => {
    const stamp = today.toISOString().slice(0, 10);
    downloadCsv(`rentflow-dashboard-${stamp}.csv`, [
      ["Metric", "Value"],
      ["Expected this month (KES)", expected], ["Collected this month (KES)", collected],
      ["Collection rate (%)", Math.round(rate)], ["Arrears (KES)", arrears],
      ["Properties", properties], ["Units", units], ["Occupied units", occupied], ["Vacant units", vacant], ["Tenants", tenants],
      [],
      ["Month", "Collected (KES)", "Payments"],
      ...trend.map(t => [t.label, t.collected, t.count]),
    ]);
  };

  const rateTone = rate >= 90 ? "good" : rate >= 60 ? "warm" : "bad";
  const trendHasData = trend.some(t => t.collected > 0);

  return (
    <div className="dsh-dash">
      <PageTop variant={variant} onRefresh={refresh} refreshing={refreshing} onExport={exportCsv} unmatched={unmatchedCount} updatedAt={summary.dataUpdatedAt} />

      <section className="dsh-hero" aria-label="This month's collection">
        <div className="dsh-hero-main">
          <p className="dsh-eyebrow">{MONTHS[today.getMonth()]} {today.getFullYear()} · rent collected</p>
          <p className="dsh-hero-value">{formatMoney(collected)}</p>
          <p className="dsh-hero-sub">of {formatMoney(expected)} expected from active leases</p>
          <div className="dsh-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(rate)} aria-label="Collection rate">
            <span style={{ width: `${rate}%` }} />
          </div>
          <div className="dsh-hero-foot">
            <span className={`dsh-chip dsh-chip-${rateTone}`}>{Math.round(rate)}% collected</span>
            <span className="dsh-muted">{outstanding > 0 ? `${formatMoney(outstanding)} still to come in` : expected > 0 ? "Fully collected this month" : "No active leases billed yet"}</span>
          </div>
        </div>
        <div className="dsh-hero-side">
          <Donut value={occupancy} label="Occupancy" />
          <dl className="dsh-mini">
            <div><dt>Occupied</dt><dd>{occupied}</dd></div>
            <div><dt>Vacant</dt><dd>{vacant}</dd></div>
            <div><dt>Units</dt><dd>{units}</dd></div>
          </dl>
        </div>
      </section>

      <section className="dsh-stats" aria-label="Portfolio summary">
        <Stat icon="alert" tone={arrears > 0 ? "bad" : "good"} label="Arrears" value={formatMoney(arrears)} hint={arrears > 0 ? "Overdue and unpaid" : "Nothing overdue"} href="/ledger" />
        <Stat icon="users" tone="info" label="Tenants" value={String(tenants)} hint="On file" href="/tenants" />
        <Stat icon="building2" tone="info" label="Properties" value={String(properties)} hint={`${units} unit${units === 1 ? "" : "s"} total`} href="/properties" />
        <Stat icon="trendingUp" tone={rateTone} label="Collection rate" value={`${Math.round(rate)}%`} hint={rate >= 90 ? "On target" : rate >= 60 ? "Keep an eye on it" : "Below target"} href="/reports" />
      </section>

      <div className="dsh-grid">
        <div className="dsh-col">
          <section className="dsh-card" aria-labelledby="dsh-trend-h">
            <div className="dsh-card-head">
              <div>
                <h2 id="dsh-trend-h">Collections trend</h2>
                <p className="dsh-muted">Completed payments received per month</p>
              </div>
              <div className="dsh-seg" role="group" aria-label="Chart range">
                {([6, 12] as const).map(r => (
                  <button key={r} type="button" className={range === r ? "on" : ""} aria-pressed={range === r} onClick={() => { setRange(r); setActive(null); }}>{r}M</button>
                ))}
              </div>
            </div>
            {payments.isPending ? <div className="dsh-chart-empty">Loading payments…</div>
              : payments.isError ? <div className="dsh-chart-empty">Could not load payment history. <button className="text-button" onClick={() => payments.refetch()}>Try again</button></div>
              : !trendHasData ? <div className="dsh-chart-empty">No completed payments in the last {range} months yet.</div>
              : <TrendChart points={trend} target={expected} active={active} setActive={setActive} />}
          </section>

          <section className="dsh-card" aria-labelledby="dsh-recent-h">
            <div className="dsh-card-head">
              <h2 id="dsh-recent-h">Recent payments</h2>
              <Link className="dsh-link" href="/payments">View all</Link>
            </div>
            {recent.length === 0 ? <p className="dsh-empty">No payments recorded yet. They appear here as soon as M-Pesa or manual payments land.</p> : (
              <ul className="dsh-list">
                {recent.map((p, i) => {
                  const name = stringValue(p.tenant_name) || "Unknown payer";
                  return (
                    <li key={stringValue(p.id) || i}>
                      <span className="dsh-avatar" aria-hidden="true">{name.trim().charAt(0).toUpperCase()}</span>
                      <div className="dsh-li-main">
                        <strong>{name}</strong>
                        <span className="dsh-muted">{[stringValue(p.unit_code), stringValue(p.method), formatDate(p.payment_date)].filter(Boolean).join(" · ")}</span>
                      </div>
                      <span className="dsh-amount">+{formatMoney(p.amount)}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        <aside className="dsh-col">
          <section className="dsh-card" aria-labelledby="dsh-attn-h">
            <div className="dsh-card-head">
              <h2 id="dsh-attn-h">Needs attention</h2>
              {attention.length > 0 && <span className="dsh-badge">{attention.length}</span>}
            </div>
            {attention.length === 0 ? (
              <div className="dsh-allclear"><Icon name="checkCircle" size={22} /><div><strong>All clear</strong><span className="dsh-muted">No arrears, reviews or open requests.</span></div></div>
            ) : (
              <ul className="dsh-attn">
                {attention.map(item => (
                  <li key={item.title}>
                    <Link href={item.href} className={`dsh-attn-item dsh-tone-${item.tone}`}>
                      <span className="dsh-attn-icon" aria-hidden="true"><Icon name={item.icon} size={18} /></span>
                      <span className="dsh-li-main"><strong>{item.title}</strong><span className="dsh-muted">{item.detail}</span></span>
                      <span className="dsh-attn-cta">{item.cta}<Icon name="chevronRight" size={14} /></span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="dsh-card" aria-labelledby="dsh-qa-h">
            <div className="dsh-card-head"><h2 id="dsh-qa-h">Quick actions</h2></div>
            <div className="dsh-actions">
              <QuickAction href="/payments" icon="creditCard" label="Record payment" />
              <QuickAction href="/tenants" icon="users" label={variant === "agent" ? "Tenants" : "Add tenant"} />
              <QuickAction href="/leases" icon="filePlus" label={variant === "agent" ? "Leases" : "New lease"} />
              {variant === "agent" ? <QuickAction href="/maintenance/manage" icon="wrench" label="Maintenance" /> : <QuickAction href="/units" icon="door" label="Add unit" />}
              {variant !== "agent" && <QuickAction href="/properties" icon="building2" label="Add property" />}
              <QuickAction href="/reports" icon="fileText" label="Reports" />
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}

function PageTop({ variant = "landlord", onRefresh, refreshing, onExport, unmatched = 0, updatedAt }: { variant?: "landlord" | "agent"; onRefresh?: () => void; refreshing?: boolean; onExport?: () => void; unmatched?: number; updatedAt?: number }) {
  const hour = new Date().getHours();
  const date = new Intl.DateTimeFormat("en-KE", { weekday: "long", day: "numeric", month: "long" }).format(new Date());
  return (
    <header className="dsh-top">
      <div>
        <p className="dsh-eyebrow">{date}</p>
        <h1>{greeting(hour)}</h1>
        <p className="dsh-muted">{variant === "agent" ? "Here is how the properties assigned to you are doing." : "Here is how your rentals are doing."}{updatedAt ? ` Updated ${new Intl.DateTimeFormat("en-KE", { hour: "2-digit", minute: "2-digit" }).format(updatedAt)}.` : ""}</p>
      </div>
      {onRefresh && (
        <div className="dsh-top-actions">
          <button type="button" className="dsh-btn" onClick={onRefresh} disabled={refreshing} aria-label="Refresh dashboard">
            <Icon name="refresh" size={16} className={refreshing ? "dsh-spin" : ""} /><span>Refresh</span>
          </button>
          <button type="button" className="dsh-btn" onClick={onExport}><Icon name="download" size={16} /><span>Export CSV</span></button>
          <Link className="dsh-btn dsh-btn-primary" href="/payments/review">Review unmatched{unmatched > 0 && <span className="dsh-count">{unmatched}</span>}</Link>
        </div>
      )}
    </header>
  );
}

function Stat({ icon, tone, label, value, hint, href }: { icon: string; tone: string; label: string; value: string; hint: string; href: string }) {
  return (
    <Link href={href} className="dsh-stat">
      <span className={`dsh-stat-icon dsh-tone-${tone}`} aria-hidden="true"><Icon name={icon} size={18} /></span>
      <span className="dsh-stat-body"><span className="dsh-stat-label">{label}</span><span className="dsh-stat-value">{value}</span><span className="dsh-muted">{hint}</span></span>
    </Link>
  );
}

function QuickAction({ href, icon, label }: { href: string; icon: string; label: string }) {
  return <Link href={href} className="dsh-action"><span aria-hidden="true"><Icon name={icon} size={18} /></span>{label}</Link>;
}

function Donut({ value, label }: { value: number; label: string }) {
  const r = 42;
  const c = 2 * Math.PI * r;
  return (
    <div className="dsh-donut" role="img" aria-label={`${label} ${value}%`}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r={r} className="dsh-donut-track" />
        <circle cx="50" cy="50" r={r} className="dsh-donut-fill" strokeDasharray={`${(value / 100) * c} ${c}`} transform="rotate(-90 50 50)" />
      </svg>
      <div><strong>{value}%</strong><span>{label}</span></div>
    </div>
  );
}

function TrendChart({ points, target, active, setActive }: { points: TrendPoint[]; target: number; active: number | null; setActive: (i: number | null) => void }) {
  const W = 640, H = 260, pad = { t: 16, r: 12, b: 28, l: 48 };
  const innerW = W - pad.l - pad.r, innerH = H - pad.t - pad.b;
  const max = Math.max(...points.map(p => p.collected), target, 1) * 1.1;
  const slot = innerW / points.length;
  const bar = Math.min(slot * 0.6, 44);
  const y = (v: number) => pad.t + innerH - (v / max) * innerH;
  const ticks = [0, 0.5, 1].map(f => max * f);
  const last = points.length - 1;
  const focus = active ?? last;
  const fp = points[focus];

  return (
    <div className="dsh-chart">
      <div className="dsh-chart-readout" aria-live="polite">
        <strong>{formatMoney(fp.collected)}</strong>
        <span className="dsh-muted">{fp.label} · {fp.count} payment{fp.count === 1 ? "" : "s"}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label="Collected rent per month" onMouseLeave={() => setActive(null)}>
        {ticks.map(t => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="dsh-grid-line" />
            <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" className="dsh-axis">{t === 0 ? "0" : compactMoney(t).replace("KES ", "")}</text>
          </g>
        ))}
        {target > 0 && (
          <g>
            <line x1={pad.l} x2={W - pad.r} y1={y(target)} y2={y(target)} className="dsh-target" />
            <text x={W - pad.r} y={y(target) - 6} textAnchor="end" className="dsh-axis">This month&apos;s expected</text>
          </g>
        )}
        {points.map((p, i) => {
          const x = pad.l + slot * i + (slot - bar) / 2;
          const h = Math.max(innerH - (y(p.collected) - pad.t), p.collected > 0 ? 2 : 0);
          return (
            <g key={p.key} onMouseEnter={() => setActive(i)}>
              <rect x={pad.l + slot * i} y={pad.t} width={slot} height={innerH} fill="transparent" />
              <rect x={x} y={pad.t + innerH - h} width={bar} height={h} rx="5" className={i === focus ? "dsh-bar on" : "dsh-bar"}
                tabIndex={0} role="img" aria-label={`${p.label}: ${formatMoney(p.collected)} from ${p.count} payments`}
                onFocus={() => setActive(i)} onBlur={() => setActive(null)} />
              <text x={x + bar / 2} y={H - 8} textAnchor="middle" className={i === focus ? "dsh-axis dsh-axis-on" : "dsh-axis"}>{p.label}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
