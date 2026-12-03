import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { BRAND_NAME } from '@/lib/config';
import './globals.css';

export const metadata: Metadata = {
  title: `${BRAND_NAME}: can customers and AI assistants buy from your store?`,
  description: 'A free check that walks through your online store like a shopper, up to checkout, and explains any problems in plain English.',
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#fafbfc' };

/** A simple drawn mark (no images): a small bird in a circle. */
function Mark() {
  return (
    <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="15" fill="#1c1f24" />
      <path d="M9 19c0-4.4 3.1-8 7.4-8 2.6 0 4.6 1.3 5.6 3.2l3-1-1.9 2.6c.1.4.1.8.1 1.2 0 4.1-3.4 6.5-7.4 6.5-2.4 0-4.3-.8-5.6-2l-2.2.6.9-2.2c0-.3 0-.6.1-.9z" fill="#f4c542" />
      <circle cx="19.2" cy="14.6" r="1.1" fill="#1c1f24" />
    </svg>
  );
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <div className="wrap">
            <Link href="/" className="brand" prefetch={false}>
              <Mark />
              {BRAND_NAME}
            </Link>
            <nav aria-label="Main" className="site-nav">
              <span className="tag">Free store check</span>
              <Link href="/about" prefetch={false}>About</Link>
            </nav>
          </div>
        </header>
        <main className="wrap">{children}</main>
        <footer className="site-footer">
          <div className="wrap">
            <p>{BRAND_NAME} never pays, never enters personal details and never creates accounts. It stops on the checkout page.</p>
            <nav aria-label="Footer" className="footer-links">
              <Link href="/about">About</Link>
              <Link href="/privacy">Privacy policy</Link>
              <Link href="/terms">Terms of use</Link>
            </nav>
          </div>
        </footer>
      </body>
    </html>
  );
}
