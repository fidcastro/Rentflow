"use client";

import "./dashboard.css";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, asRecord, collection, stringValue, type JsonRecord } from "@/lib/api";
import { formatDate, formatMoney } from "@/lib/format";
import { Icon } from "@/components/icons";
import { ErrorState, Field, StatusPill, TenantSkeleton } from "@/components/ui";

const DAY = 86_400_000;

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function balanceOf(invoice: JsonRecord): number {
  const direct = invoice.balance ?? invoice.outstanding_amount ?? invoice.amount_due;
  const value = direct !== undefined && direct !== null ? num(direct) : num(invoice.amount) - num(invoice.paid_amount);
  return Math.max(0, value);
}

export function TenantDashboard() {
  const client = useQueryClient();
  const dashboard = useQuery({ queryKey: ["tenant-dashboard"], queryFn: () => api("/dashboard"), staleTime: 60_000 });
  const invoices = useQuery<JsonRecord[]>({ queryKey: ["invoices", undefined], queryFn: async () => collection(await api("/invoices"), "invoices"), staleTime: 60_000 });
  const payments = useQuery<JsonRecord[]>({ queryKey: ["payments", undefined], queryFn: async () => collection(await api("/payments"), "payments"), staleTime: 60_000 });
  const now = useMemo(() => new Date().getTime(), []);
  const [formOpen, setFormOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [phone, setPhone] = useState("");
  const [amount, setAmount] = useState("");
  const [invoiceId, setInvoiceId] = useState("");

  const stk = useMutation({
    mutationFn: () => api("/payments/stk-push", { method: "POST", body: JSON.stringify({ phone, amount: Number(amount), invoice_id: invoiceId }) }),
    onSuccess: async () => {
      setMessage("Payment request sent. Follow the prompt on your phone to complete payment.");
      setFormOpen(false);
      await Promise.all([client.invalidateQueries({ queryKey: ["payments"] }), client.invalidateQueries({ queryKey: ["invoices"] }), client.invalidateQueries({ queryKey: ["tenant-dashboard"] })]);
    },
    onError: error => setMessage((error as Error).message),
  });

  const failed = dashboard.error ?? invoices.error ?? payments.error;
  if (failed) return <ErrorState message={(failed as Error).message || "Could not load your account."} onRetry={() => { dashboard.refetch(); invoices.refetch(); payments.refetch(); }} />;
  if (dashboard.isPending || invoices.isPending || payments.isPending) return <TenantSkeleton />;

  const dash = asRecord(dashboard.data) ?? {};
  const invoiceRows = invoices.data ?? [];
  const paymentRows = payments.data ?? [];
  const payable = invoiceRows.filter(i => balanceOf(i) > 0);
  const outstanding = payable.reduce((sum, i) => sum + balanceOf(i), 0);
  const overdue = payable.filter(i => {
    const due = new Date(stringValue(i.due_date)).getTime();
    return Number.isFinite(due) && due < now;
  });
  const completed = paymentRows.filter(p => stringValue(p.status) === "completed");
  const pendingMaintenance = num(asRecord(dash.maintenance)?.pending);

  const start = new Date(stringValue(dash.lease_start)).getTime();
  const end = new Date(stringValue(dash.lease_end)).getTime();
  const hasLease = Number.isFinite(start) && Number.isFinite(end) && end > start;
  const leasePct = hasLease ? Math.min(100, Math.max(0, Math.round(((now - start) / (end - start)) * 100))) : 0;
  const daysLeft = hasLease ? Math.max(0, Math.ceil((end - now) / DAY)) : 0;
  const c = 2 * Math.PI * 42;

  const hour = new Date().getHours();
  const hello = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const tone = outstanding === 0 ? "good" : overdue.length > 0 ? "bad" : "warm";

  return (
    <div className="dsh-dash">
      <header className="dsh-top">
        <div>
          <p className="dsh-eyebrow">Tenant account</p>
          <h1>{hello}</h1>
          <p className="dsh-muted">Your balance, invoices and payment activity.</p>
        </div>
        <div className="dsh-top-actions">
          <Link className="dsh-btn" href="/maintenance"><Icon name="wrench" size={16} /><span>Maintenance</span></Link>
          <button type="button" className="dsh-btn dsh-btn-primary" onClick={() => { setMessage(""); setFormOpen(open => !open); }} aria-expanded={formOpen}>Pay by M-Pesa</button>
        </div>
      </header>

      {message && <div className={`notice ${stk.isError ? "notice-error" : "notice-success"}`} role="status">{message}</div>}

      {formOpen && (
        <section className="dsh-card" aria-labelledby="t-pay-h">
          <div className="dsh-card-head"><h2 id="t-pay-h">M-Pesa payment request</h2><button className="text-button" onClick={() => setFormOpen(false)}>Close</button></div>
          <form className="inline-form" onSubmit={event => { event.preventDefault(); stk.mutate(); }}>
            <div className="form-grid">
              <Field label="Phone number" hint="Use the phone number registered with M-Pesa."><input type="tel" required autoComplete="tel" placeholder="07… or 2547…" value={phone} onChange={e => setPhone(e.target.value)} /></Field>
              <Field label="Amount (KES)" hint="Whole shillings only. Any overpayment is carried as account credit."><input type="number" required min="1" step="1" value={amount} onChange={e => setAmount(e.target.value)} /></Field>
              <Field label="Invoice">
                <select required value={invoiceId} onChange={e => {
                  setInvoiceId(e.target.value);
                  const picked = payable.find(i => stringValue(i.id) === e.target.value);
                  if (picked && !amount) setAmount(String(Math.round(balanceOf(picked))));
                }}>
                  <option value="">Choose an open invoice</option>
                  {payable.map(i => <option key={stringValue(i.id)} value={stringValue(i.id)}>{stringValue(i.period) || stringValue(i.id)} · {formatMoney(balanceOf(i))} due</option>)}
                </select>
              </Field>
            </div>
            <div className="form-actions"><button className="button button-primary" disabled={stk.isPending || payable.length === 0 || !invoiceId}>{stk.isPending ? "Sending request…" : "Request M-Pesa payment"}</button></div>
          </form>
        </section>
      )}

      <section className="dsh-hero" aria-label="Rent balance">
        <div className="dsh-hero-main">
          <p className="dsh-eyebrow">Outstanding balance</p>
          <p className="dsh-hero-value">{formatMoney(outstanding)}</p>
          <p className="dsh-hero-sub">{outstanding === 0 ? "You are fully paid up. Thank you." : `across ${payable.length} open invoice${payable.length === 1 ? "" : "s"}`}</p>
          <div className="dsh-hero-foot">
            <span className={`dsh-chip dsh-chip-${tone}`}>{outstanding === 0 ? "Paid up" : overdue.length > 0 ? `${overdue.length} overdue` : "Payment due"}</span>
            {dash.rent_amount != null && <span className="dsh-muted">Monthly rent {formatMoney(dash.rent_amount)}</span>}
          </div>
        </div>
        {hasLease && (
          <div className="dsh-hero-side">
            <div className="dsh-donut" role="img" aria-label={`Lease ${leasePct}% elapsed, ${daysLeft} days left`}>
              <svg viewBox="0 0 100 100" aria-hidden="true">
                <circle cx="50" cy="50" r="42" className="dsh-donut-track" />
                <circle cx="50" cy="50" r="42" className="dsh-donut-fill" strokeDasharray={`${(leasePct / 100) * c} ${c}`} transform="rotate(-90 50 50)" />
              </svg>
              <div><strong>{daysLeft}</strong><span>days left</span></div>
            </div>
            <span className="dsh-muted" style={{ color: "rgba(255,255,255,0.75)" }}>Lease ends {formatDate(dash.lease_end)}</span>
          </div>
        )}
      </section>

      <section className="dsh-stats" aria-label="Account summary">
        <div className="dsh-stat"><span className="dsh-stat-icon dsh-tone-info" aria-hidden="true"><Icon name="home" size={18} /></span><span className="dsh-stat-body"><span className="dsh-stat-label">Your home</span><span className="dsh-stat-value">{stringValue(dash.unit_code) || "—"}</span><span className="dsh-muted">{stringValue(dash.property_name) || "No active lease"}</span></span></div>
        <div className="dsh-stat"><span className={`dsh-stat-icon dsh-tone-${overdue.length > 0 ? "bad" : "good"}`} aria-hidden="true"><Icon name="fileText" size={18} /></span><span className="dsh-stat-body"><span className="dsh-stat-label">Open invoices</span><span className="dsh-stat-value">{payable.length}</span><span className="dsh-muted">{overdue.length > 0 ? `${overdue.length} overdue` : "None overdue"}</span></span></div>
        <Link href="/tenant/payments" className="dsh-stat"><span className="dsh-stat-icon dsh-tone-good" aria-hidden="true"><Icon name="checkCircle" size={18} /></span><span className="dsh-stat-body"><span className="dsh-stat-label">Payments made</span><span className="dsh-stat-value">{completed.length}</span><span className="dsh-muted">Completed</span></span></Link>
        <Link href="/maintenance" className="dsh-stat"><span className="dsh-stat-icon dsh-tone-warm" aria-hidden="true"><Icon name="wrench" size={18} /></span><span className="dsh-stat-body"><span className="dsh-stat-label">Maintenance</span><span className="dsh-stat-value">{pendingMaintenance}</span><span className="dsh-muted">Pending requests</span></span></Link>
      </section>

      <div className="dsh-grid">
        <div className="dsh-col">
          <section className="dsh-card" aria-labelledby="t-inv-h">
            <div className="dsh-card-head"><h2 id="t-inv-h">Invoices</h2><span className="dsh-muted">{invoiceRows.length} total</span></div>
            {invoiceRows.length === 0 ? <p className="dsh-empty">Your invoices will appear here once your landlord bills you.</p> : (
              <ul className="dsh-list">
                {invoiceRows.slice(0, 8).map((i, idx) => (
                  <li key={stringValue(i.id) || idx}>
                    <span className="dsh-avatar" aria-hidden="true"><Icon name="receipt" size={16} /></span>
                    <div className="dsh-li-main"><strong>{stringValue(i.period) || "Invoice"}</strong><span className="dsh-muted">Due {formatDate(i.due_date)} · Paid {formatMoney(i.paid_amount ?? 0)} of {formatMoney(i.amount)}</span></div>
                    <div className="dsh-li-end"><span className="dsh-amount-plain">{formatMoney(balanceOf(i))}</span><StatusPill value={i.status} /></div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
        <aside className="dsh-col">
          <section className="dsh-card" aria-labelledby="t-ten-h">
            <div className="dsh-card-head"><h2 id="t-ten-h">Your tenancy</h2></div>
            <dl className="dsh-facts">
              <div><dt>Property</dt><dd>{stringValue(dash.property_name) || "—"}</dd></div>
              <div><dt>Address</dt><dd>{stringValue(dash.property_address) || "—"}</dd></div>
              <div><dt>Unit</dt><dd>{stringValue(dash.unit_code) || "—"}</dd></div>
              <div><dt>Lease</dt><dd>{stringValue(dash.lease_status) || "—"}{dash.lease_end ? ` · ends ${formatDate(dash.lease_end)}` : ""}</dd></div>
            </dl>
          </section>
          <section className="dsh-card" aria-labelledby="t-rec-h">
            <div className="dsh-card-head"><h2 id="t-rec-h">Recent payments</h2><Link className="dsh-link" href="/tenant/payments">View all</Link></div>
            {paymentRows.length === 0 ? <p className="dsh-empty">No payments yet. Receipts appear here after you pay.</p> : (
              <ul className="dsh-list">
                {paymentRows.slice(0, 5).map((p, idx) => (
                  <li key={stringValue(p.id) || idx}>
                    <div className="dsh-li-main"><strong>{formatMoney(p.amount)}</strong><span className="dsh-muted">{[formatDate(p.payment_date), stringValue(p.receipt_number)].filter(Boolean).join(" · ")}</span></div>
                    <StatusPill value={p.status} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
