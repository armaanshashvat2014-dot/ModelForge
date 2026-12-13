-- ModelForge AI daily usage limit.
-- Run this once in Supabase SQL Editor for project raujzsawwpmixwlcgcgs.

create table if not exists public.modelforge_ai_daily_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  usage_date date not null,
  request_count integer not null default 0 check (request_count >= 0),
  primary key (user_id, usage_date)
);

alter table public.modelforge_ai_daily_usage enable row level security;

-- Browser users must not read or modify the counter table directly.
revoke all on table public.modelforge_ai_daily_usage from anon, authenticated;
grant all on table public.modelforge_ai_daily_usage to service_role;

create or replace function public.consume_modelforge_ai_request(
  p_user_id uuid,
  p_daily_limit integer
)
returns table (allowed boolean, requests_used integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
  v_today date := (now() at time zone 'UTC')::date;
begin
  if p_user_id is null then
    raise exception 'p_user_id is required';
  end if;

  if p_daily_limit is null or p_daily_limit < 1 then
    raise exception 'p_daily_limit must be positive';
  end if;

  insert into public.modelforge_ai_daily_usage as usage (
    user_id, usage_date, request_count
  )
  values (p_user_id, v_today, 1)
  on conflict (user_id, usage_date)
  do update
    set request_count = usage.request_count + 1
    where usage.request_count < p_daily_limit
  returning request_count into v_count;

  if v_count is null then
    select coalesce(max(usage.request_count), 0)
      into v_count
      from public.modelforge_ai_daily_usage as usage
      where usage.user_id = p_user_id
        and usage.usage_date = v_today;

    return query select false, v_count;
    return;
  end if;

  return query select true, v_count;
end;
$$;

-- Only the Edge Function's service-role client can consume a request.
revoke all on function public.consume_modelforge_ai_request(uuid, integer) from public, anon, authenticated;
grant execute on function public.consume_modelforge_ai_request(uuid, integer) to service_role;
