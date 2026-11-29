import type { Metadata } from 'next';
import { Providers } from '@/components/Providers';
import './globals.css';

export const metadata: Metadata = {
  title: 'WorkSphere | Multi-Tenant Project & Workflow Automation',
  description:
    'Enterprise multi-tenant SaaS platform for project planning, optimistic task concurrency, workflow rules, and delivery analytics.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
