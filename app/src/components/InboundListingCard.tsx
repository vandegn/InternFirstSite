'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import CompanyMark from '@/components/CompanyMark';
import { INBOUND_LISTING_LABEL, listingPath } from '@/lib/outbound-recruitment';

type Loaded = {
  listingId: string;
  title: string;
  companyName: string;
  iconUrl: string | null;
  logoUrl: string | null;
};

const one = <T,>(v: unknown): T => (Array.isArray(v) ? v[0] : v) as T;

// An employer sent this listing to the student (Outbound recruitment). Shown in
// the thread in place of the text bubble, like offers and availability
// requests; the message body is the plain-text fallback.
export default function InboundListingCard({ sendId, fallback, isMine }: { sendId: string; fallback: string; isMine: boolean }) {
  const [data, setData] = useState<Loaded | null | 'missing'>(null);

  useEffect(() => {
    let cancelled = false;
    supabase
      .from('outbound_sends')
      .select('listing_id, internship_listings(title, employers(company_name, icon_url, logo_url))')
      .eq('id', sendId)
      .maybeSingle()
      .then(({ data: row }) => {
        if (cancelled) return;
        const listing = one<{ title?: string; employers?: unknown } | null>(row?.internship_listings);
        const employer = one<{ company_name?: string; icon_url?: string | null; logo_url?: string | null } | null>(listing?.employers);
        if (!row || !listing?.title) { setData('missing'); return; }
        setData({
          listingId: row.listing_id,
          title: listing.title,
          companyName: employer?.company_name ?? 'An employer',
          iconUrl: employer?.icon_url ?? null,
          logoUrl: employer?.logo_url ?? null,
        });
      });
    return () => { cancelled = true; };
  }, [sendId]);

  const shell: React.CSSProperties = {
    width: 'min(360px, 85%)', border: '1px solid var(--border)', borderRadius: 14, background: 'var(--surface)',
    padding: 16, boxShadow: '0 1px 2px rgba(0,0,0,0.04)',
  };

  if (data === 'missing') {
    return <div style={{ ...shell, fontSize: '0.88rem', color: 'var(--text-secondary)' }}>{fallback}</div>;
  }

  return (
    <div style={shell} aria-busy={data === null}>
      <span style={{
        display: 'inline-block', fontSize: '0.7rem', fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase',
        color: 'var(--primary)', background: 'var(--primary-light)', padding: '3px 8px', borderRadius: 999, marginBottom: 10,
      }}>
        {INBOUND_LISTING_LABEL}
      </span>
      {data ? (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <CompanyMark name={data.companyName} iconUrl={data.iconUrl} logoUrl={data.logoUrl} size={36} radius={8} fontSize="0.95rem" />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: '0.95rem', color: 'var(--text)' }}>{data.title}</div>
              <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>{data.companyName}</div>
            </div>
          </div>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: '10px 0 12px', lineHeight: 1.5 }}>
            {isMine
              ? 'You sent this internship to the student.'
              : `${data.companyName} found you in their matches and invited you to apply.`}
          </p>
          {!isMine && (
            <Link href={listingPath(data.listingId)} className="btn-primary" style={{ display: 'inline-block', padding: '8px 16px', fontSize: '0.85rem', textDecoration: 'none' }}>
              View internship
            </Link>
          )}
        </>
      ) : (
        <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>Loading…</div>
      )}
    </div>
  );
}
