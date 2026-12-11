# Account verification setup

The browser app does not review identity evidence itself. A designated administrator must manually review each submission. A webcam still image cannot establish liveness or prove that an image is human-made.

## Database and reviewer access

1. Apply `verification.sql` to the Supabase project.
2. In Supabase Auth, create or identify administrator accounts. Add only their Auth user IDs to `public.verification_admins` using the SQL editor:

   ```sql
   insert into public.verification_admins (user_id)
   values ('ADMIN_AUTH_USER_UUID');
   ```

3. Check `storage.objects` policies in the project. Remove any broad policies that also grant access to the `verification-evidence` bucket; the intended access is upload by the evidence owner and read by designated reviewers only.
4. Sign in to the app with that administrator's normal Supabase Auth email and password. The **Review** screen appears only when the signed-in user is listed in `verification_admins`. It shows pending requests, creates a two-minute private evidence link when opened, and lets the reviewer approve or reject only after opening the evidence. The database records the decision time and schedules evidence deletion 30 days later.

The migration requires approval for accounts created after the migration is applied; existing accounts are grandfathered so their posting behavior is preserved. A database trigger blocks post creation and content edits for new accounts until a designated reviewer approves their evidence. Guest users can browse but cannot publish.

The same schema also adds the `post-photos` public bucket and `photo_path` / `human_attested` post fields for the composer camera and self-attestation. Post photos are public when attached to a post; the checkbox is only the author's claim, not proof that the writing is human-authored.

## Scheduled evidence deletion

Deploy `functions/cleanup-verification-evidence` as a Supabase Edge Function. Configure the `VERIFICATION_CLEANUP_SECRET` function secret with a long random value. Supabase provides `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to Edge Functions; never put the service-role key in browser code.

Schedule a daily `POST` to the deployed function URL with:

- `Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY` (kept in the scheduler's secret configuration)
- `x-cleanup-secret: <VERIFICATION_CLEANUP_SECRET>`
- `Content-Type: application/json`
- Body: `{}`

The function deletes expired objects from private storage before deleting their request rows. A failed deletion returns an error so it can be monitored and retried. Until this function is deployed and scheduled, 30-day deletion is not automatic.
