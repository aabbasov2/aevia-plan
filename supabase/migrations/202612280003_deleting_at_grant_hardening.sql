-- deleting_at is service-role only. Authenticated users get SELECT on
-- user_preferences (writes go through save_aevia_workspace, which refuses
-- while deleting_at is set); make that explicit so a future grant change
-- cannot silently let a user clear their own deletion tombstone.
revoke insert, update, delete on public.user_preferences from authenticated, anon, public;
grant select on public.user_preferences to authenticated;
