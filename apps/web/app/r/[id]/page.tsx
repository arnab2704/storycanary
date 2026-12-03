import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { ownerReport } from '@storecanary/scanner/view';
import { PRIVACY_NOTICE, WAITLIST_OFFER } from '@/lib/config';
import { loadReport } from '@/lib/report';
import { emailedCookie, services, unlockCookie, waitlistCookie } from '@/lib/server';
import { countView } from '@/lib/visits';
import { ReportView } from '../report-view';
import { EmailForm } from './email-form';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Your store report · StoreCanary', robots: { index: false } };

/** What happened to the report email, in the words shown under the report. */
const EMAILED: Record<string, string> = {
  sent: "We've emailed you a copy of this report. If it isn't there in a few minutes, check your spam folder.",
  limited: "We couldn't email a copy this time, because we limit how many emails go to one address each day. Your full report is below.",
  'stopped-all': "We couldn't email a copy to this address. Your full report is below.",
  failed: "We couldn't send the email just now. Your full report is below.",
};

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const rec = services().store.get(id);
  if (!rec) notFound();
  if (rec.status !== 'done') redirect(`/scan/${id}`);
  const result = await loadReport(id);
  if (!result) notFound();
  await countView('report', `/r/${id}`);

  const jar = await cookies();
  const token = jar.get(unlockCookie(id))?.value;
  const answer = jar.get(waitlistCookie(id))?.value;
  const emailed = EMAILED[jar.get(emailedCookie(id))?.value ?? ''] ?? "Thanks, we've saved your email address.";
  const answered = answer === 'joined' || answer === 'declined' ? answer : undefined;
  // Built on the server: when locked, the other findings are never sent to the browser at all.
  const unlocked = services().scans.unlocked(id, token);
  const r = ownerReport(result, { unlocked });
  const emailForm = <EmailForm scanId={id} notice={PRIVACY_NOTICE} offer={WAITLIST_OFFER} declined={answered === 'declined'} />;

  const gate = (
    <div className="gate">
      <div className="ghost" aria-hidden="true">
        <div className="line" style={{ width: '40%' }} />
        <div className="line" style={{ width: '90%' }} />
        <div className="line" style={{ width: '75%' }} />
      </div>
      <h3>
        {r.lockedFindings} more {r.lockedFindings === 1 ? 'fix' : 'fixes'} in your full report
      </h3>
      <p style={{ margin: 0 }}>Enter your email to see every fix now, most important first, and get a copy by email.</p>
      {emailForm}
    </div>
  );

  const emailBlock = unlocked ? (
    <div className="good-news">
      {emailed}
      {answered === 'joined' && " You're also on the early-access list for daily checks."}
    </div>
  ) : (
    <div className="gate">
      <h3>Get this report by email</h3>
      <p style={{ margin: 0 }}>Keep a copy, or forward it to whoever looks after your store.</p>
      {emailForm}
    </div>
  );

  return <ReportView r={r} shots={`/r/${id}/shots`} gate={gate} emailBlock={emailBlock} />;
}
