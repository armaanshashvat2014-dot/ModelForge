-- ModelForge public AI endpoint fair-use controls.
-- This version allows website visitors to use AI without an mle_ key.
-- Limits: 10 requests per network per UTC day and 100 requests total per UTC day.

create table if not exists public.modelforge_public_ai_ip_usage (
  usage_date date not null,
  ip_hash text not null check (length(ip_hash) = 64),
  request_count integer not null default 0 check (request_count >= 0),
  primary key (usage_date, ip_hash)
);

create table if not exists public.modelforge_public_ai_global_usage (
  usage_date date primary key,
  request_count integer not null default 0 check (request_count >= 0)
);

alter table public.modelforge_public_ai_ip_usage enable row level security;
alter table public.modelforge_public_ai_global_usage enable row level security;

revoke all on table public.modelforge_public_ai_ip_usage from public, anon, authenticated;
revoke all on table public.modelforge_public_ai_global_usage from public, anon, authenticated;
grant all on table public.modelforge_public_ai_ip_usage to service_role;
grant all on table public.modelforge_public_ai_global_usage to service_role;

create or replace function public.consume_modelforge_public_ai_request(
  p_ip_hash text,
  p_ip_daily_limit integer,
  p_global_daily_limit integer
)
returns table (
  allowed boolean,
  ip_requests integer,
  global_requests integer,
  reason text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'UTC')::date;
  v_ip_count integer;
  v_global_count integer;
begin
  if p_ip_hash is null or p_ip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'A SHA-256 IP hash is required';
  end if;

  if p_ip_daily_limit is null or p_ip_daily_limit < 1
     or p_global_daily_limit is null or p_global_daily_limit < 1 then
    raise exception 'Daily limits must be positive';
  end if;

  -- Reserve one slot from the global daily allowance first.
  insert into public.modelforge_public_ai_global_usage as current_usage
    (usage_date, request_count)
  values (v_today, 1)
  on conflict (usage_date)
  do update set request_count = current_usage.request_count + 1
    where current_usage.request_count < p_global_daily_limit
  returning request_count into v_global_count;

  if v_global_count is null then
    select coalesce(max(current_usage.request_count), p_global_daily_limit)
      into v_global_count
      from public.modelforge_public_ai_global_usage as current_usage
      where current_usage.usage_date = v_today;

    return query select false, 0, v_global_count, 'global_limit'::text;
    return;
  end if;

  -- Reserve one slot for this network. If it is full, release the global slot.
  insert into public.modelforge_public_ai_ip_usage as current_usage
    (usage_date, ip_hash, request_count)
  values (v_today, p_ip_hash, 1)
  on conflict (usage_date, ip_hash)
  do update set request_count = current_usage.request_count + 1
    where current_usage.request_count < p_ip_daily_limit
  returning request_count into v_ip_count;

  if v_ip_count is null then
    update public.modelforge_public_ai_global_usage as current_usage
      set request_count = greatest(current_usage.request_count - 1, 0)
      where current_usage.usage_date = v_today
      returning request_count into v_global_count;

    select coalesce(max(current_usage.request_count), p_ip_daily_limit)
      into v_ip_count
      from public.modelforge_public_ai_ip_usage as current_usage
      where current_usage.usage_date = v_today
        and current_usage.ip_hash = p_ip_hash;

    return query select false, v_ip_count, v_global_count, 'ip_limit'::text;
    return;
  end if;

  return query select true, v_ip_count, v_global_count, null::text;
end;
$$;

revoke all on function public.consume_modelforge_public_ai_request(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.consume_modelforge_public_ai_request(text, integer, integer)
  to service_role;
