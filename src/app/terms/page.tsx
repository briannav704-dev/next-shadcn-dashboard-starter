import type { Metadata } from 'next';

import { LegalPage } from '@/components/legal/legal-page';
import { BUSINESS } from '@/config/business';

export const metadata: Metadata = { title: 'Terms of service' };

export default function TermsPage() {
  return (
    <LegalPage title='Terms of service' updated='November 30, 2026'>
      <p>
        Kouture Life OS is a private tool operated by {BUSINESS.name} for its own use. Only the
        salon’s owner can sign in. By connecting a social account, the owner allows the app to read
        that account’s statistics and comments and to publish the posts she chooses.
      </p>
      <h2>Use</h2>
      <ul>
        <li>The app acts only on the owner’s own accounts and only on her instruction.</li>
        <li>
          Posts and replies are published only when the owner taps Post, Reply or schedules a post.
        </li>
        <li>Use must follow the rules of each connected platform.</li>
      </ul>
      <h2>No warranty</h2>
      <p>
        The app is provided as is. Statistics come from the connected platforms and may be delayed
        or incomplete.
      </p>
      <h2>Contact</h2>
      <p>Questions: message {BUSINESS.name} through its booking page or Instagram.</p>
    </LegalPage>
  );
}
