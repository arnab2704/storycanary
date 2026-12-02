import { notFound, redirect } from 'next/navigation';
import { services } from '@/lib/server';
import { LiveProgress } from './live-progress';

export const dynamic = 'force-dynamic';

export default async function ScanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const status = services().scans.status(id);
  if (!status) notFound();
  if (status.status === 'done') redirect(`/r/${id}`);
  return <LiveProgress initial={status} />;
}
