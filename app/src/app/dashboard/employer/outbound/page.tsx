'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import DialogShell from '@/components/DialogShell';
import Avatar from '@/components/Avatar';
import {
  CLASS_YEARS,
  MATCH_SCORE_FILTERS,
  filterAndSortMatches,
  formatCents,
  SEND_OUTCOME_MESSAGES,
  type ClassYear,
  type OutboundMatch,
  type SendQuote,
} from '@/lib/outbound-recruitment';
import type { OutboundListingSummary } from '@/lib/outbound-recruitment-service';
import { matchBandColors } from '@/lib/matching-settings';

// Outbound recruitment. Pick an outbound-enabled listing, see eligible matched
// students (opted in, with a résumé, not yet applied) by match score, and send
// the listing to one student at a time behind a confirmation. Everything is
// re-checked server-side on every load, View Resume and send.

type MatchesResponse = { sendable: boolean; used: number; quote: SendQuote; matches: OutboundMatch[] };

type Confirm = {
  match: OutboundMatch;
  quote: Extract<SendQuote, { allowed: true }>;
  idempotencyKey: string;
  note?: string;
};

const CLASS_YEAR_LABEL = Object.fromEntries(CLASS_YEARS.map((c) => [c.value, c.label])) as Record<ClassYear, string>;

export default function OutboundPage() {
  const [listings, setListings] = useState<OutboundListingSummary[] | null>(null);
  const [listingsError, setListingsError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [data, setData] = useState<MatchesResponse | null>(null);
  const [loadingMatches, setLoadingMatches] = useState(false);
  const [matchesError, setMatchesError] = useState('');

  const [location, setLocation] = useState('');
  const [minScore, setMinScore] = useState(0);
  const [classYear, setClassYear] = useState<ClassYear | ''>('');

  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [toast, setToast] = useState('');

  const loadListings = useCallback(async () => {
    const res = await fetch('/api/outbound/listings');
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { setListingsError(body.error ?? 'Could not load listings.'); setListings([]); return; }
    setListings(body.listings);
    setSelectedId((cur) => cur ?? body.listings.find((l: OutboundListingSummary) => l.sendable)?.id ?? body.listings[0]?.id ?? null);
  }, []);

  const loadMatches = useCallback(async (listingId: string) => {
    setLoadingMatches(true);
    setMatchesError('');
    const res = await fetch(`/api/outbound/matches?listing=${encodeURIComponent(listingId)}`);
    const body = await res.json().catch(() => ({}));
    if (res.ok) setData(body); else { setData(null); setMatchesError(body.error ?? 'Could not load matches.'); }
    setLoadingMatches(false);
  }, []);

  useEffect(() => { loadListings(); }, [loadListings]);
  useEffect(() => { if (selectedId) loadMatches(selectedId); }, [selectedId, loadMatches]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 4000); return () => clearTimeout(t); }, [toast]);

  const locations = useMemo(
    () => [...new Set((data?.matches ?? []).map((m) => m.location).filter(Boolean) as string[])].sort(),
    [data],
  );
  const rows = useMemo(
    () => filterAndSortMatches(data?.matches ?? [], { location, minScore, classYear }),
    [data, location, minScore, classYear],
  );
  const selected = listings?.find((l) => l.id === selectedId) ?? null;

  function openConfirm(match: OutboundMatch) {
    if (!data?.quote.allowed) return;
    setSendError('');
    setConfirm({ match, quote: data.quote, idempotencyKey: crypto.randomUUID() });
  }

  async function send() {
    if (!confirm || !selectedId) return;
    setSending(true);
    setSendError('');
    try {
      const res = await fetch('/api/outbound/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          listingId: selectedId,
          studentId: confirm.match.studentId,
          idempotencyKey: confirm.idempotencyKey,
          quotedPriceCents: confirm.quote.priceCents,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (body.outcome === 'price_changed') {
        // Someone else's send moved this one past the free sends. Re-quote and
        // ask again with a fresh key.
        await loadMatches(selectedId);
        setConfirm((c) => c && {
          ...c,
          idempotencyKey: crypto.randomUUID(),
          quote: { ...c.quote, priceCents: body.price_cents ?? c.quote.priceCents, sendNumber: body.send_number ?? c.quote.sendNumber, isFree: false },
          note: SEND_OUTCOME_MESSAGES.price_changed,
        });
        return;
      }
      if (!res.ok) { setSendError(body.error ?? 'Could not send the listing.'); return; }
      setConfirm(null);
      setToast(body.outcome === 'duplicate'
        ? `${confirm.match.name} already has this listing.`
        : `Sent to ${confirm.match.name}.${body.emailed ? '' : ' The email will retry if you send again.'}`);
      await Promise.all([loadMatches(selectedId), loadListings()]);
    } catch {
      setSendError('Network error. Try again — it won’t send twice.');
    } finally {
      setSending(false);
    }
  }

  const select: React.CSSProperties = { padding: '8px 10px', borderRadius: 8, border: '1.5px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: '0.85rem' };

  return (
    <div className="dash-main" style={{ padding: 32, maxWidth: 1200, margin: '0 auto' }}>
      <h1 style={{ fontSize: '1.5rem', fontWeight: 700, margin: '0 0 6px' }}>Outbound</h1>
      <p style={{ color: 'var(--text-secondary)', margin: '0 0 24px', maxWidth: 680 }}>
        Send a listing to students who match it. Only students who turned on recruiter invitations and uploaded a
        résumé appear here. Each one you send to gets an &ldquo;Inbound Listing&rdquo; message and an email.
      </p>

      {listingsError && <div className="auth-error" style={{ display: 'block', marginBottom: 16 }}>{listingsError}</div>}

      {listingsError ? null : listings === null ? (
        <p style={{ color: 'var(--text-secondary)' }}>Loading…</p>
      ) : listings.length === 0 ? (
        <div className="profile-card" style={{ padding: 28, textAlign: 'center' }}>
          <p style={{ margin: '0 0 14px', color: 'var(--text-secondary)' }}>
            None of your listings have Outbound Recruitment turned on.
          </p>
          <Link href="/dashboard/employer/posted-jobs" className="btn-primary" style={{ textDecoration: 'none', padding: '10px 18px', display: 'inline-block' }}>
            Turn it on in Posted Jobs → Edit
          </Link>
        </div>
      ) : (
        <div className="outbound-layout">
          <nav aria-label="Outbound listings" className="profile-card" style={{ padding: 8 }}>
            {listings.map((l) => {
              const active = l.id === selectedId;
              return (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setSelectedId(l.id)}
                  aria-current={active ? 'true' : undefined}
                  style={{
                    display: 'block', width: '100%', textAlign: 'left', padding: '10px 12px', borderRadius: 8, border: 'none', cursor: 'pointer',
                    background: active ? 'var(--primary-light)' : 'transparent', color: active ? 'var(--primary)' : 'var(--text)',
                  }}
                >
                  <span style={{ display: 'block', fontWeight: 600, fontSize: '0.9rem' }}>{l.title}</span>
                  <span style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                    {l.sendable ? `${l.used} of ${l.used + (l.quote.allowed ? l.quote.totalRemaining : 0)} sends used` : `Not live (${l.status})`}
                  </span>
                </button>
              );
            })}
          </nav>

          <section className="profile-card" style={{ padding: 20, minWidth: 0 }}>
            {selected && (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
                <h2 style={{ fontSize: '1.1rem', fontWeight: 600, margin: 0 }}>{selected.title}</h2>
                {data && (
                  <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                    {data.quote.allowed
                      ? `${data.quote.totalRemaining} sends left · free during the pilot`
                      : 'All sends used for this listing'}
                  </span>
                )}
              </div>
            )}

            {data && !data.sendable && (
              <div style={{ padding: '10px 14px', borderRadius: 8, background: 'var(--warning-bg, #fff7e6)', color: 'var(--chip-amber-ink)', fontSize: '0.85rem', marginBottom: 14 }}>
                This listing isn&apos;t live, so it can&apos;t be sent. Publish it from Posted Jobs to start sending.
              </div>
            )}

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
              <select aria-label="Filter by location" value={location} onChange={(e) => setLocation(e.target.value)} style={select}>
                <option value="">All locations</option>
                {locations.map((l) => <option key={l} value={l}>{l}</option>)}
              </select>
              <select aria-label="Filter by match score" value={minScore} onChange={(e) => setMinScore(Number(e.target.value))} style={select}>
                {MATCH_SCORE_FILTERS.map((f) => <option key={f.min} value={f.min}>{f.label}</option>)}
              </select>
              <select aria-label="Filter by class year" value={classYear} onChange={(e) => setClassYear(e.target.value as ClassYear | '')} style={select}>
                <option value="">All class years</option>
                {CLASS_YEARS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </div>

            {matchesError && <div className="auth-error" style={{ display: 'block', marginBottom: 12 }}>{matchesError}</div>}

            {loadingMatches && !data ? (
              <p style={{ color: 'var(--text-secondary)' }}>Finding matches…</p>
            ) : rows.length === 0 ? (
              <p style={{ color: 'var(--text-secondary)', padding: '24px 0', textAlign: 'center' }}>
                {(data?.matches.length ?? 0) === 0
                  ? 'No eligible students yet. Students appear here once they turn on recruiter invitations and upload a résumé.'
                  : 'No students match these filters.'}
              </p>
            ) : (
              <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {rows.map((m) => (
                  <li key={m.studentId} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '12px 0', borderTop: '1px solid var(--border)', flexWrap: 'wrap' }}>
                    <Avatar name={m.name} src={m.avatarUrl} size={40} />
                    <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>{m.name}</div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                        {[m.major, m.schoolName, m.classYear && CLASS_YEAR_LABEL[m.classYear], m.location].filter(Boolean).join(' · ') || '—'}
                      </div>
                    </div>
                    <span
                      title="Match score"
                      style={{
                        fontWeight: 700, fontSize: '0.85rem', padding: '4px 10px', borderRadius: 999,
                        background: matchBandColors(m.matchScore).bg,
                        color: matchBandColors(m.matchScore).color,
                      }}
                    >
                      {m.matchScore}%
                    </span>
                    <a
                      href={`/api/outbound/resume?listing=${encodeURIComponent(selectedId ?? '')}&student=${encodeURIComponent(m.studentId)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-secondary"
                      style={{ padding: '7px 14px', fontSize: '0.82rem', textDecoration: 'none' }}
                    >
                      View Resume
                    </a>
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={m.alreadySent || !data?.sendable || !data?.quote.allowed}
                      onClick={() => openConfirm(m)}
                      style={{ padding: '7px 14px', fontSize: '0.82rem', opacity: m.alreadySent || !data?.sendable || !data?.quote.allowed ? 0.55 : 1 }}
                    >
                      {m.alreadySent ? 'Sent' : 'Send Listing'}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      <DialogShell
        open={!!confirm}
        onClose={() => setConfirm(null)}
        busy={sending}
        width={460}
        title="Send this listing?"
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn-secondary" onClick={() => setConfirm(null)} disabled={sending}>Cancel</button>
            <button type="button" className="btn-primary" onClick={send} disabled={sending}>
              {sending ? 'Sending…' : `Send for ${formatCents(confirm?.quote.priceCents ?? 0)}`}
            </button>
          </div>
        }
      >
        {confirm && (
          <div style={{ fontSize: '0.9rem', lineHeight: 1.6 }}>
            {confirm.note && <div role="alert" style={{ padding: '8px 12px', borderRadius: 8, background: 'var(--bg-light)', marginBottom: 12, fontWeight: 600 }}>{confirm.note}</div>}
            <dl style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 14px', margin: 0 }}>
              <dt style={{ color: 'var(--text-secondary)' }}>Student</dt><dd style={{ margin: 0, fontWeight: 600 }}>{confirm.match.name}</dd>
              <dt style={{ color: 'var(--text-secondary)' }}>Listing</dt><dd style={{ margin: 0, fontWeight: 600 }}>{selected?.title}</dd>
              <dt style={{ color: 'var(--text-secondary)' }}>Price</dt><dd style={{ margin: 0, fontWeight: 600 }}>{formatCents(confirm.quote.priceCents)}</dd>
            </dl>
            <p style={{ margin: '12px 0 0', color: 'var(--text-secondary)' }}>
              {confirm.quote.isFree
                ? `Free send ${confirm.quote.sendNumber} of 3. ${confirm.quote.freeRemaining - 1} free ${confirm.quote.freeRemaining - 1 === 1 ? 'send' : 'sends'} left after this.`
                : 'Free during the pilot.'}{' '}
              {confirm.quote.totalRemaining - 1} {confirm.quote.totalRemaining - 1 === 1 ? 'send' : 'sends'} left on this listing after this one.
            </p>
            <p style={{ margin: '8px 0 0', color: 'var(--text-secondary)' }}>
              {confirm.match.name.split(' ')[0]} gets an &ldquo;Inbound Listing&rdquo; message and an email with a link to the posting.
            </p>
            {sendError && <div className="auth-error" style={{ display: 'block', marginTop: 12 }}>{sendError}</div>}
          </div>
        )}
      </DialogShell>

      {toast && (
        <div role="status" style={{ position: 'fixed', bottom: 24, left: '50%', transform: 'translateX(-50%)', background: 'var(--text)', color: 'var(--surface)', padding: '10px 18px', borderRadius: 10, fontSize: '0.9rem', zIndex: 10000 }}>
          {toast}
        </div>
      )}
    </div>
  );
}
