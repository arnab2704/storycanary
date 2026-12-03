import Link from 'next/link';
import type { Metadata } from 'next';
import { ownerReport } from '@storecanary/scanner/view';
import { loadExampleReport } from '@/lib/example';
import { countView } from '@/lib/visits';
import { ReportView } from '../r/report-view';

export const dynamic = 'force-dynamic'; // counts views; the report itself is a fixed file, never a new scan
export const metadata: Metadata = { title: 'Example report · StoreCanary' };

export default async function ExampleReportPage() {
  await countView('example', '/example');
  const r = ownerReport(await loadExampleReport(), { unlocked: true });
  return (
    <>
      <div className="alert example-note">
        <strong>This is an example report</strong> for a made-up shop, so you can see what you&apos;ll get.{' '}
        <Link href="/" prefetch={false}>Check your own store</Link>
      </div>
      <ReportView r={r} shots="/example/shots" />
    </>
  );
}
