/**
 * pages/SignUpPage.jsx — Clerk sign-up
 * Served at /sign-up. Sub-paths such as /sign-up/verify-email-address are
 * used by Clerk's multi-step flow, so the router must match by prefix.
 * An optional access code is stored in the user's unsafe_metadata; the backend
 * validates it when provisioning and puts the user in the inviting organisation.
 */

import { useState } from 'react';
import { SignUp } from '@clerk/react';
import AuthLayout from './AuthLayout';
import { CLERK_APPEARANCE } from '../lib/clerkAppearance';

const PLAN_OPTIONS = [
  ['starter',  'Starter',  '$15/mo'],
  ['growth',   'Growth',   '$39/mo'],
  ['business', 'Business', '$99/mo'],
];
const validPlan = (p) => PLAN_OPTIONS.some(([k]) => k === p);

export default function SignUpPage() {
  // The plan picked on the pricing page (?plan=growth) is remembered across Clerk's sign-up steps.
  const [plan, setPlan] = useState(() => {
    try {
      const q = (new URLSearchParams(window.location.search).get('plan') || '').toLowerCase();
      if (validPlan(q)) localStorage.setItem('im_plan', q);
      const s = localStorage.getItem('im_plan');
      return validPlan(s) ? s : 'growth';
    } catch { return 'growth'; }
  });
  const choosePlan = (v) => { setPlan(v); try { localStorage.setItem('im_plan', v); } catch { /* ignore */ } };

  const [code, setCode] = useState(() => {
    try {
      const q = new URLSearchParams(window.location.search).get('code');
      if (q) localStorage.setItem('im_join_code', q.toUpperCase());
      return (q || localStorage.getItem('im_join_code') || '').toUpperCase();
    } catch { return ''; }
  });
  const clean = code.trim();
  const saved = (v) => { try { v ? localStorage.setItem('im_join_code', v) : localStorage.removeItem('im_join_code'); } catch { /* ignore */ } };
  // Only ask on the first step; later steps (verification) keep the stored code.
  const firstStep = window.location.pathname.replace(/\/$/, '') === '/sign-up';

  return (
    <AuthLayout>
      {firstStep && !clean && <div style={{ maxWidth: 400, margin: '0 auto 14px', width: '100%' }}>
        <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
          Start your 14-day free trial on
        </label>
        <div style={{ display: 'flex', gap: 8 }}>
          {PLAN_OPTIONS.map(([k, name, price]) => (
            <button key={k} type="button" onClick={() => choosePlan(k)} aria-pressed={plan === k}
              style={{ flex: 1, padding: '9px 6px', borderRadius: 8, cursor: 'pointer', fontFamily: 'inherit',
                       border: plan === k ? '2px solid #059669' : '1px solid var(--border, #d1d5db)',
                       background: plan === k ? 'rgba(5,150,105,.08)' : 'var(--input-bg, #fff)', color: 'inherit' }}>
              <div style={{ fontWeight: 700, fontSize: 13 }}>{name}</div>
              <div style={{ fontSize: 12, opacity: .7 }}>{price}</div>
            </button>
          ))}
        </div>
        <div style={{ fontSize: 12, opacity: .65, marginTop: 6 }}>No card required. You can change plans later.</div>
      </div>}
      {firstStep && <div style={{ maxWidth: 400, margin: '0 auto 14px', width: '100%' }}>
        <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
          Joining a team? Enter your access code
        </label>
        <input
          value={code}
          onChange={e => { const v = e.target.value.toUpperCase(); setCode(v); saved(v.trim()); }}
          placeholder="Optional, e.g. K7QM-4X2P"
          autoComplete="off"
          style={{ width: '100%', padding: '10px 12px', borderRadius: 8, fontSize: 15, letterSpacing: 1,
                   border: '1px solid var(--border, #d1d5db)', background: 'var(--input-bg, #fff)', color: 'inherit' }}
        />
      </div>}
      <SignUp
        routing="path"
        path="/sign-up"
        signInUrl="/sign-in"
        fallbackRedirectUrl="/app"
        unsafeMetadata={clean ? { join_code: clean } : { plan }}
        appearance={CLERK_APPEARANCE}
      />
    </AuthLayout>
  );
}
