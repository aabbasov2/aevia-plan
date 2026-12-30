-- Workspace owner guard (wave-3, 30 Dec 2026).
-- CloudSyncProvider snapshots a workspace for the account that owned it
-- at snapshot time; if the browser session switches accounts while the
-- save RPC is in flight, the 2-arg save_aevia_workspace would happily
-- write account A's state under account B's auth.uid(). The 3-arg
-- overload takes the snapshot owner and rejects the call when the live
-- session no longer matches it. The provider falls back to the 2-arg
-- form (with a console warning) until this migration is applied.
create or replace function public.save_aevia_workspace(p_state jsonb, p_expected_revision bigint, p_expected_owner uuid)
returns bigint language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := auth.uid();
begin
  if owner_id is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if p_expected_owner is null or owner_id <> p_expected_owner then
    raise exception 'workspace owner mismatch' using errcode = '42501';
  end if;
  return public.save_aevia_workspace(p_state, p_expected_revision);
end;
$$;

revoke all on function public.save_aevia_workspace(jsonb,bigint,uuid) from public, anon;
grant execute on function public.save_aevia_workspace(jsonb,bigint,uuid) to authenticated;
