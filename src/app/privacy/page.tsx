import type { Metadata } from 'next';

import { LegalPage } from '@/components/legal/legal-page';
import { BUSINESS } from '@/config/business';

export const metadata: Metadata = { title: 'Privacy policy' };

export default function PrivacyPage() {
  return (
    <LegalPage title='Privacy policy' updated='November 30, 2026'>
      <p>
        Kouture Life OS is a private business tool used only by the owner of {BUSINESS.name} to run
        the salon and plan its social media. It has no public sign-up and no other users.
      </p>
      <h2>What it uses from connected social accounts</h2>
      <ul>
        <li>
          The salon’s own account profile and statistics (followers, posts, views, likes, comments,
          saves and shares), to show the owner how her content performs.
        </li>
        <li>
          Comments on the salon’s own posts, so the owner can read and answer them. Commenters’
          usernames and comment text are kept only for that purpose.
        </li>
        <li>
          Photos, videos and captions the owner chooses to publish to the salon’s own account, only
          when she taps Post or schedules a post.
        </li>
      </ul>
      <h2>How it’s kept</h2>
      <ul>
        <li>
          Data is stored in a private database that only the owner’s signed-in account can read.
          Access tokens are encrypted before they are stored.
        </li>
        <li>Nothing is sold, shared with advertisers, or used to build profiles of anyone.</li>
        <li>
          Text may be sent to an AI service (Anthropic’s Claude API) to draft captions and replies
          for the owner to review. That service doesn’t use it to train its models.
        </li>
      </ul>
      <h2>Removing data</h2>
      <p>
        Disconnecting an account on the Social planner deletes the stored connection. To ask for any
        comment or other information about you to be deleted, message {BUSINESS.name} through its
        booking page or Instagram, and it will be removed within 30 days.
      </p>
    </LegalPage>
  );
}
