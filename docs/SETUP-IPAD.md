# Go live from your iPad

About 30 minutes, all in Safari. No computer or Terminal needed. You'll set up three free accounts:

| | What it does |
|---|---|
| **Supabase** | Your private database and sign-in |
| **Vercel** | Hosts the app at a web address |
| **GitHub** | Where the code already lives (you have this) |

> **Never paste passwords or keys into a chat**, including with Claude. They only go into the Supabase and Vercel settings screens below.

---

## Part 1 — Supabase (database)

1. In Safari, go to **supabase.com** and tap **Start your project**. Choose **Continue with GitHub**.
2. Tap **New project**:
   - **Name:** `kouture-life-os`
   - **Database password:** tap **Generate a password**, then save it in your iPad **Passwords** app.
   - **Region:** the one closest to you (e.g. *East US*)
   - **Plan:** Free (upgrade to Pro before you rely on it daily; Pro includes daily backups)
   - Tap **Create new project** and wait about 2 minutes.
3. **Copy the setup file.** In a new Safari tab:
   - Open **github.com/briannav704-dev/next-shadcn-dashboard-starter**.
   - Tap the branch menu (it says `main`) and choose the **Kouture** branch (`claude/…`).
   - Open the **supabase** folder, then **setup.sql**.
   - Tap the **Copy raw file** button (two overlapping squares, top-right of the file).
4. **Run it.** Back in Supabase:
   - Left menu → **SQL Editor** → **New query**.
   - Long-press in the editor → **Paste** → tap **Run**.
   - You should see **"Success. No rows returned."** Run it only once.
5. **Turn on the app's data areas.** Left menu → **Project Settings** → **Data API**. Under **Exposed schemas**, add **core**, **life** and **kouture** (keep `public`), then tap **Save**.
6. **Get the two connection values** (Project Settings → **API Keys** / **Data API**):
   - **Project URL** (looks like `https://abcd1234.supabase.co`)
   - **anon / publishable key** (a long string)

   Keep this tab open; you'll copy them into Vercel next. Do **not** use the `service_role` / secret key anywhere.

## Part 2 — Vercel (hosting)

1. Go to **vercel.com** → **Sign Up** → **Continue with GitHub** (Hobby / free plan).
2. Tap **Add New… → Project** and **Import** `next-shadcn-dashboard-starter`.
3. Before deploying, open **Environment Variables** and add these four:

   | Name | Value |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | the Project URL from Supabase |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | the anon / publishable key |
   | `OWNER_EMAIL` | the email you'll sign in with |
   | `NEXT_PUBLIC_SENTRY_DISABLED` | `true` |

   Optional, any time later: `NAILZY_CALENDAR_URL` (your Nailzy bookings). The app's
   **Appointments → Show me how** page walks you through finding it.

4. Tap **Deploy**. When it finishes you'll get an address like `kouture-life-os.vercel.app`.
5. Vercel deploys `main` automatically; every merged update redeploys on its own.

## Part 3 — Connect sign-in

1. In Supabase: **Authentication → URL Configuration**
   - **Site URL:** your Vercel address, e.g. `https://kouture-life-os.vercel.app`
   - **Redirect URLs** → Add: `https://kouture-life-os.vercel.app/auth/callback`
2. **Let the email include a code** (so you can sign in inside the Home Screen app, where
   email links open in Safari instead): Supabase → **Authentication → Emails** (Email
   Templates) → **Magic Link**. In the message body, add a line: `Your code: {{ .Token }}`
   and tap **Save**.
3. Open your Vercel address, enter your owner email, then type the code from the email
   (or tap its link).
4. **After you're in:** Supabase → **Authentication → Sign In / Providers** → turn **off** "Allow new users to sign up". Your account is the only one. The database would refuse a second one anyway; this just closes the door earlier.

## Part 4 — Make it an app

In Safari on your iPad and iPhone, open your Vercel address and tap **Share** → **Add to Home Screen**. It opens full-screen with the Kouture icon.

---

### Updating the database later

`supabase/setup.sql` is for a brand-new project. When an update adds database changes,
paste **`supabase/update.sql`** (everything new since your last update, in one file)
into the SQL Editor and run it once.

### If something goes wrong

| You see | Do this |
|---|---|
| "Almost ready" page | A Vercel environment variable is missing or misspelled. Fix it, then **Redeploy**. |
| The sign-in email never arrives | Check spam. Supabase's free email allows only a few emails per hour, so wait a few minutes. |
| "That sign-in link was invalid or expired" | Request a new link. Make sure the Redirect URL in Part 3 matches your address exactly. |
| Pages say "This page didn't load" | Check step 5 of Part 1 (Exposed schemas: core, life, kouture). |
| The SQL said "already exists" | It was run twice; nothing is broken. |

---

## Optional: the AI brain (Claude)

Off by default and free until you add a key. With it on, your team and Sophie
answer in chat, the team meets in the **Team room**, and drafts follow your
**brand voice**. It uses Claude Haiku, the low-cost model: everyday use is
about $1 a month.

1. **Database:** paste `supabase/update.sql` into Supabase → SQL Editor → **Run**
   (adds the team room and brand voice).
2. Go to **platform.claude.com**, create an account, and open **Billing**: add $5
   of credit and set a **monthly spend limit** (for example $5) so it can never
   cost more.
3. Open **API Keys → Create key**, name it "Kouture", and copy it (it starts
   with `sk-ant-`). You only see it once.
4. In Vercel → Settings → Environment Variables, add `ANTHROPIC_API_KEY` with that
   key and mark it **Sensitive**. Then **Deployments → ⋯ → Redeploy**.
5. Open **The team** in the app: the chat now says "AI brain on". Fill in **Your
   brand voice** so drafts sound like you.

The AI sees your team's daily findings (numbers, first names, what's due), never
client phone numbers, emails, private notes or your journal. It can only talk:
anything outward still waits for your yes in Approvals. The app also stops at
150 messages a day as a safety net. To switch it off, delete the key in Vercel
and redeploy.

## Optional: Instagram & Facebook (Linda, your Social Media Manager)

Free. Linda reads your posts, reach and followers; she can't post or change
anything. About 15 minutes, once.

1. **Database:** paste `supabase/update.sql` into Supabase → SQL Editor → **Run**.
2. **Instagram:** Settings → Account type and tools → switch to a **Professional
   (Business)** account if it isn't one, and link it to your salon's **Facebook
   Page** (Instagram → Edit profile → Page).
3. Go to **developers.facebook.com**, sign in with your Facebook, and tap **Get
   started** (verify your account if asked).
4. **My Apps → Create app.** Name it "Kouture Life OS". When asked for a use
   case pick **Other**, then app type **Business**.
5. In the app, add the product **Facebook Login for Business**:
   - **Settings → Valid OAuth Redirect URIs:**
     `https://next-shadcn-dashboard-starter-kappa.vercel.app/api/social/meta/callback`
   - **Configurations → Create configuration:** token type **User access token**;
     permissions `pages_show_list`, `pages_read_engagement`, `read_insights`,
     `instagram_basic`, `instagram_manage_insights`, `business_management`.
     Copy the **Configuration ID**.
6. **App settings → Basic:** copy the **App ID** and the **App Secret** (tap Show).
7. **Vercel → Settings → Environment Variables:** add `META_APP_ID`,
   `META_APP_SECRET` (mark **Sensitive**) and `META_LOGIN_CONFIG_ID`, then
   **Redeploy**.
8. In the app, open **Social planner → Connect Instagram & Facebook**, pick your
   Page and Instagram account, and allow everything it asks for.

The app stays in Meta's development mode, which is all you need for your own
accounts: no Meta review. The connection is stored encrypted and only the app
server can read it. To stop, tap **Disconnect** on the Social planner.

**Quickest: paste an Instagram token** (no Facebook Page, no extra codes; needs
`META_APP_SECRET` in Vercel from the steps above):

1. In your Meta app: **Instagram → API setup → Generate access tokens → Add
   account** and log in as your salon's Instagram (accept the tester invite in
   Instagram if asked).
2. In **1. Configure your app**, tap **Create new configuration** (keep its
   settings, pick your Instagram account), then select it there.
3. Tap **Generate token** next to your account and copy it.
4. In the app: **Social planner → Instagram token**, paste, **Connect**. If the
   token starts with `EAA`, also paste the Instagram account ID (the number
   under your username on that Meta page).

The app renews the token automatically. If it ever stops, generate and paste a
new one.

**Or connect Instagram with its own login** (alternative):

1. **Database:** paste `supabase/update.sql` into Supabase → SQL Editor → **Run**.
2. In your Meta app (developers.facebook.com → My Apps → Kouture Life OS), tap
   **Add Product → Instagram → Set up**, then open **API setup with Instagram
   business login**.
3. **Generate access tokens → Add account:** log in as your salon's Instagram.
   This gives your account access to the app (you don't need to copy the token).
4. **Set up Instagram business login → Business login settings → OAuth redirect
   URIs:** `https://next-shadcn-dashboard-starter-kappa.vercel.app/api/social/instagram/callback`
   → **Save**.
5. Copy the **Instagram app ID** and **Instagram app secret** shown on that page
   (they're different from the Facebook App ID).
6. **Vercel:** add `INSTAGRAM_APP_ID` and `INSTAGRAM_APP_SECRET` (mark
   **Sensitive**), then **Redeploy**.
7. In the app: **Social planner → Connect Instagram**, log in, and allow access.

The Instagram connection lasts 60 days and the app renews it automatically as
long as the team runs at least once a month.

**Posting to Instagram** (after connecting): run `supabase/update.sql` once more
(it adds private storage for your photos and videos). Then on the Social
planner, open an Instagram post, tap **Add photo/video**, **Write caption**
(with the AI brain on) and **Post now**, or approve Linda's request in
Approvals. Photos are cropped to Instagram's shapes automatically; videos must
be MP4 or MOV, under 50 MB, posted as Reels.

**Scheduled posts:** run `supabase/update.sql` once more (it turns on
Supabase's built-in timer, pg_cron). Then tap **Schedule** on a post with a
photo and caption, pick a time, and it posts within 5 minutes of that time,
even with the app closed. If the app says the timer is off, open Supabase →
**Database → Extensions**, turn on **pg_cron** and **pg_net**, and schedule
again.

**Comments:** the Social planner lists new comments on your recent posts.
Tap **Draft replies with Linda** (AI brain on), edit if you like, and tap
**Reply** to post it, or **Ignore**. Comments you answer in the Instagram app
drop off the list on their own.

TikTok comes later: TikTok reviews every app first (a few days to two weeks).

## Backups

Your data is copied every week automatically (run the latest
`supabase/update.sql` once to turn this on). Tap your name at the bottom of the
menu → **Backups** → **Download backup** about once a month to keep a copy in
Files on your iPad. To restore, keep the file and ask Claude for help.

## Optional, later: automatic texts (Twilio)

Off by default and free until you do this. Costs roughly $20 once (carrier
registration) plus about $3–4/month and about 1¢ per text.

1. Sign up at **twilio.com**, buy a local number, and complete **A2P 10DLC → Sole
   Proprietor** registration (carriers require it for business texts).
2. In Vercel → Settings → Environment Variables, add (mark each **Sensitive**):
   `TWILIO_ACCOUNT_SID` (starts with AC), `TWILIO_AUTH_TOKEN`, and `TWILIO_FROM`
   (your Twilio number as +1…, or the Messaging Service SID starting with MG).
3. Redeploy. Approved text requests then show **Send texts** in Approvals. Texts go
   only to clients who agreed, only 8am–9pm, always with "Reply STOP to opt out";
   anyone who replies STOP is marked opted out automatically.
