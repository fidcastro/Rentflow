"use client";

import "./dashboard.css";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, asRecord } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { Icon } from "@/components/icons";
import { ErrorState, PlatformSkeleton } from "@/components/ui";

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

const STATUSES = [
  { key: "active", label: "Active", color: "#174d3d" },
  { key: "trialing", label: "Trialing", color: "#3a7bd5" },
  { key: "past_due", label: "Past due", color: "#a06a21" },
  { key: "suspended", label: "Suspended", color: "#aa5b3b" },
  { key: "cancelled", label: "Cancelled", color: "#9aa39b" },
] as const;

function downloadCsv(filename: string, rows: (string | number)[][]) {
  const blob = new Blob([rows.map(r => r.join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function PlatformDashboard() {
  const query = useQuery({ queryKey: ["platform-overview"], queryFn: () => api<unknown>("/platform/overview"), staleTime: 60_000, refetchInterval: 120_000 });
  const [refreshing, setRefreshing] = useState(false);

  if (query.isPending) return <PlatformSkeleton />;
  if (query.isError) return <ErrorState message={(query.error as Error)?.message || "Could not load the platform overview."} onRetry={() => query.refetch()} />;

  const data = asRecord(query.data) ?? {};
  const subs = asRecord(data.subscriptions) ?? {};
  const accounts = num(data.total_accounts);
  const properties = num(data.total_properties);
  const units = num(data.total_units);
  const tenants = num(data.total_tenants);
  const revenue = num(data.subscription_revenue);
  const counts = STATUSES.map(s => ({ ...s, count: num(subs[s.key]) }));
  const totalSubs = counts.reduce((sum, c) => sum + c.count, 0);
  const active = counts[0].count;
  const activeShare = totalSubs > 0 ? Math.round((active / totalSubs) * 100) : 0;
  const pastDue = counts[2].count;
  const suspended = counts[3].count;
  const trialing = counts[1].count;

  const attention = [
    pastDue > 0 && { tone: "warm", icon: "alert", title: `${pastDue} subscription${pastDue === 1 ? "" : "s"} past due`, detail: "Payment is overdue on these accounts", href: "/platform/subscriptions", cta: "Review" },
    suspended > 0 && { tone: "bad", icon: "lock", title: `${suspended} suspended account${suspended === 1 ? "" : "s"}`, detail: "Access is blocked until resolved", href: "/platform/subscriptions", cta: "Review" },
    trialing > 0 && { tone: "neutral", icon: "clock", title: `${trialing} account${trialing === 1 ? "" : "s"} on trial`, detail: "Potential conversions", href: "/platform/subscriptions", cta: "View" },
  ].filter(Boolean) as { tone: string; icon: string; title: string; detail: string; href: string; cta: string }[];

  const refresh = async () => { setRefreshing(true); await query.refetch(); setRefreshing(false); };
  const exportCsv = () => downloadCsv(`rentflow-platform-${new Date().toISOString().slice(0, 10)}.csv`, [
    ["Metric", "Value"], ["Accounts", accounts], ["Properties", properties], ["Units", units], ["Tenants", tenants],
    ["Subscription revenue (KES)", revenue], ...counts.map(c => [`Subscriptions: ${c.label}`, c.count]),
  ]);

  const hour = new Date().getHours();
  const hello = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const date = new Intl.DateTimeFormat("en-KE", { weekday: "long", day: "numeric", month: "long" }).format(new Date());

  return (
    <div className="dsh-dash">
      <header className="dsh-top">
        <div>
          <p className="dsh-eyebrow">{date} · Platform</p>
          <h1>{hello}</h1>
          <p className="dsh-muted">Here is how the RentFlow platform is doing.</p>
        </div>
        <div className="dsh-top-actions">
          <button type="button" className="dsh-btn" onClick={refresh} disabled={refreshing} aria-label="Refresh overview"><Icon name="refresh" size={16} className={refreshing ? "dsh-spin" : ""} /><span>Refresh</span></button>
          <button type="button" className="dsh-btn" onClick={exportCsv}><Icon name="download" size={16} /><span>Export CSV</span></button>
          <Link className="dsh-btn dsh-btn-primary" href="/platform/accounts">Manage accounts</Link>
        </div>
      </header>

      <section className="dsh-hero" aria-label="Subscription revenue">
        <div className="dsh-hero-main">
          <p className="dsh-eyebrow">Subscription revenue · all time</p>
          <p className="dsh-hero-value">{formatMoney(revenue)}</p>
          <p className="dsh-hero-sub">from completed subscription payments across {accounts} account{accounts === 1 ? "" : "s"}</p>
          <div className="dsh-hero-foot">
            <span className="dsh-chip dsh-chip-good">{active} active subscription{active === 1 ? "" : "s"}</span>
            <Link className="dsh-hero-link" href="/platform/revenue">View revenue →</Link>
          </div>
        </div>
        <div className="dsh-hero-side">
          <div className="dsh-donut" role="img" aria-label={`${activeShare}% of subscriptions active`}>
            <svg viewBox="0 0 100 100" aria-hidden="true">
              <circle cx="50" cy="50" r="42" className="dsh-donut-track" />
              <circle cx="50" cy="50" r="42" className="dsh-donut-fill" strokeDasharray={`${(activeShare / 100) * 2 * Math.PI * 42} ${2 * Math.PI * 42}`} transform="rotate(-90 50 50)" />
            </svg>
            <div><strong>{activeShare}%</strong><span>Active</span></div>
          </div>
        </div>
      </section>

      <section className="dsh-stats" aria-label="Platform totals">
        <Link href="/platform/accounts" className="dsh-stat"><span className="dsh-stat-icon dsh-tone-info" aria-hidden="true"><Icon name="building2" size={18} /></span><span className="dsh-stat-body"><span className="dsh-stat-label">Accounts</span><span className="dsh-stat-value">{accounts}</span><span className="dsh-muted">Landlord accounts</span></span></Link>
        <div className="dsh-stat"><span className="dsh-stat-icon dsh-tone-good" aria-hidden="true"><Icon name="home" size={18} /></span><span className="dsh-stat-body"><span className="dsh-stat-label">Properties</span><span className="dsh-stat-value">{properties}</span><span className="dsh-muted">{accounts > 0 ? `${(properties / accounts).toFixed(1)} per account` : "No accounts yet"}</span></span></div>
        <div className="dsh-stat"><span className="dsh-stat-icon dsh-tone-good" aria-hidden="true"><Icon name="door" size={18} /></span><span className="dsh-stat-body"><span className="dsh-stat-label">Units</span><span className="dsh-stat-value">{units}</span><span className="dsh-muted">Across all properties</span></span></div>
        <div className="dsh-stat"><span className="dsh-stat-icon dsh-tone-info" aria-hidden="true"><Icon name="users" size={18} /></span><span className="dsh-stat-body"><span className="dsh-stat-label">Tenants</span><span className="dsh-stat-value">{tenants}</span><span className="dsh-muted">On the platform</span></span></div>
      </section>

      <div className="dsh-grid">
        <div className="dsh-col">
          <section className="dsh-card" aria-labelledby="pl-subs-h">
            <div className="dsh-card-head">
              <div><h2 id="pl-subs-h">Subscription health</h2><p className="dsh-muted">{totalSubs} subscription{totalSubs === 1 ? "" : "s"} by status</p></div>
              <Link className="dsh-link" href="/platform/subscriptions">View all</Link>
            </div>
            {totalSubs === 0 ? <p className="dsh-empty">No subscriptions yet.</p> : (
              <>
                <div className="dsh-stack" role="img" aria-label={counts.map(c => `${c.label} ${c.count}`).join(", ")}>
                  {counts.filter(c => c.count > 0).map(c => <span key={c.key} style={{ width: `${(c.count / totalSubs) * 100}%`, background: c.color }} title={`${c.label}: ${c.count}`} />)}
                </div>
                <ul className="dsh-legend">
                  {counts.map(c => (
                    <li key={c.key}><span className="dsh-dot" style={{ background: c.color }} aria-hidden="true" /><span>{c.label}</span><strong>{c.count}</strong><span className="dsh-muted">{totalSubs > 0 ? `${Math.round((c.count / totalSubs) * 100)}%` : "0%"}</span></li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </div>

        <aside className="dsh-col">
          <section className="dsh-card" aria-labelledby="pl-attn-h">
            <div className="dsh-card-head"><h2 id="pl-attn-h">Needs attention</h2>{attention.length > 0 && <span className="dsh-badge">{attention.length}</span>}</div>
            {attention.length === 0 ? (
              <div className="dsh-allclear"><Icon name="checkCircle" size={22} /><div><strong>All clear</strong><span className="dsh-muted">No overdue or suspended subscriptions.</span></div></div>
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
          <section className="dsh-card" aria-labelledby="pl-qa-h">
            <div className="dsh-card-head"><h2 id="pl-qa-h">Platform tools</h2></div>
            <div className="dsh-actions">
              <Link href="/platform/accounts" className="dsh-action"><span aria-hidden="true"><Icon name="building2" size={18} /></span>Accounts</Link>
              <Link href="/platform/subscriptions" className="dsh-action"><span aria-hidden="true"><Icon name="fileText" size={18} /></span>Subscriptions</Link>
              <Link href="/platform/payments" className="dsh-action"><span aria-hidden="true"><Icon name="creditCard" size={18} /></span>Payments</Link>
              <Link href="/platform/revenue" className="dsh-action"><span aria-hidden="true"><Icon name="barChart" size={18} /></span>Revenue</Link>
              <Link href="/platform/audit" className="dsh-action"><span aria-hidden="true"><Icon name="activity" size={18} /></span>Audit log</Link>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
