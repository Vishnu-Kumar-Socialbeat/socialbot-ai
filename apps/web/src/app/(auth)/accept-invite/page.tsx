import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AcceptForm } from './accept-form';

export const metadata: Metadata = { title: 'Join your team' };
export default function Page() {
  return (
    <Suspense>
      <AcceptForm />
    </Suspense>
  );
}
