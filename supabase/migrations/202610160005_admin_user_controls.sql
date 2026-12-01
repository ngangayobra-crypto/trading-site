-- Audited administrator controls for paper accounts.
-- Trade rows remain immutable; cash corrections append a transaction linked to the trade.

create or replace function public.admin_update_user_profile(
  p_user_id uuid,
  p_display_name text,
  p_status public.account_status,
  p_role public.app_role
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_id uuid := auth.uid();
  profile_row public.profiles%rowtype;
begin
  if actor_id is null or not public.is_admin() then
    raise exception 'Administrator access required';
  end if;
  if p_display_name is null or length(btrim(p_display_name)) < 1 or length(btrim(p_display_name)) > 80 then
    raise exception 'Display name must contain between 1 and 80 characters';
  end if;

  select profile.* into profile_row
  from public.profiles as profile
  where profile.id = p_user_id
  for update;
  if not found then
    raise exception 'User profile not found';
  end if;
  if p_user_id = actor_id and (p_status <> profile_row.status or p_role <> profile_row.role) then
    raise exception 'You cannot suspend or change the role of your own admin account';
  end if;

  update public.profiles as profile
  set display_name = btrim(p_display_name), status = p_status, role = p_role, updated_at = now()
  where profile.id = p_user_id;

  insert into public.admin_audit_logs (action, actor_id, target_table, target_id, previous_value, new_value)
  values (
    'USER_PROFILE_UPDATED', actor_id, 'profiles', p_user_id::text,
    jsonb_build_object('display_name', profile_row.display_name, 'status', profile_row.status, 'role', profile_row.role),
    jsonb_build_object('display_name', btrim(p_display_name), 'status', p_status, 'role', p_role)
  );

  insert into public.notifications (user_id, title, body)
  values (p_user_id, 'Account profile updated', 'An administrator updated your account profile or access status.');

  return jsonb_build_object('id', p_user_id, 'display_name', btrim(p_display_name), 'status', p_status, 'role', p_role);
end;
$$;

create or replace function public.admin_set_user_cash(p_user_id uuid, p_cash numeric, p_reason text)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_id uuid := auth.uid();
  prior_cash numeric(18, 4);
  cash_delta numeric(18, 4);
begin
  if actor_id is null or not public.is_admin() then
    raise exception 'Administrator access required';
  end if;
  if p_cash is null or p_cash < 0 then
    raise exception 'Virtual cash cannot be negative';
  end if;
  if p_reason is null or length(btrim(p_reason)) < 3 or length(btrim(p_reason)) > 500 then
    raise exception 'Enter a reason between 3 and 500 characters';
  end if;

  select account.cash into prior_cash
  from public.accounts as account
  where account.user_id = p_user_id
  for update;
  if not found then
    raise exception 'Paper account not found';
  end if;

  cash_delta := round(p_cash, 4) - prior_cash;
  update public.accounts as account
  set cash = round(p_cash, 4), updated_at = now()
  where account.user_id = p_user_id;

  if cash_delta <> 0 then
    insert into public.transactions (user_id, type, amount, balance_after)
    values (p_user_id, 'ADMIN_CASH_ADJUSTMENT', cash_delta, round(p_cash, 4));
  end if;

  insert into public.admin_audit_logs (action, actor_id, target_table, target_id, previous_value, new_value)
  values (
    'USER_CASH_SET', actor_id, 'accounts', p_user_id::text,
    jsonb_build_object('cash', prior_cash),
    jsonb_build_object('cash', round(p_cash, 4), 'delta', cash_delta, 'reason', btrim(p_reason))
  );

  insert into public.notifications (user_id, title, body)
  values (p_user_id, 'Paper cash adjusted', 'An administrator adjusted your virtual cash balance. Reason: ' || btrim(p_reason));

  return round(p_cash, 4);
end;
$$;

create or replace function public.admin_set_user_position(
  p_user_id uuid,
  p_market_id uuid,
  p_quantity numeric,
  p_average_price numeric,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_id uuid := auth.uid();
  position_row public.positions%rowtype;
  prior_position jsonb;
  next_position jsonb;
  current_cash numeric(18, 4);
begin
  if actor_id is null or not public.is_admin() then
    raise exception 'Administrator access required';
  end if;
  if p_quantity is null or p_quantity < 0 or p_average_price is null or p_average_price < 0 then
    raise exception 'Quantity and average price cannot be negative';
  end if;
  if p_quantity > 0 and p_average_price <= 0 then
    raise exception 'Average price must be above zero for an open position';
  end if;
  if p_reason is null or length(btrim(p_reason)) < 3 or length(btrim(p_reason)) > 500 then
    raise exception 'Enter a reason between 3 and 500 characters';
  end if;
  if not exists (select 1 from public.profiles as profile where profile.id = p_user_id) then
    raise exception 'User profile not found';
  end if;
  if not exists (select 1 from public.markets as market where market.id = p_market_id) then
    raise exception 'Market not found';
  end if;

  select position.* into position_row
  from public.positions as position
  where position.user_id = p_user_id and position.market_id = p_market_id
  for update;
  if found then
    prior_position := jsonb_build_object(
      'quantity', position_row.quantity, 'average_price', position_row.average_price,
      'realized_pnl', position_row.realized_pnl
    );
  end if;

  if p_quantity = 0 then
    delete from public.positions as position
    where position.user_id = p_user_id and position.market_id = p_market_id;
    next_position := null;
  else
    insert into public.positions (user_id, market_id, quantity, average_price, realized_pnl, updated_at)
    values (p_user_id, p_market_id, p_quantity, p_average_price, coalesce(position_row.realized_pnl, 0), now())
    on conflict (user_id, market_id) do update set
      quantity = excluded.quantity,
      average_price = excluded.average_price,
      updated_at = excluded.updated_at;
    next_position := jsonb_build_object('quantity', p_quantity, 'average_price', p_average_price);
  end if;

  select account.cash into current_cash
  from public.accounts as account
  where account.user_id = p_user_id;

  insert into public.admin_audit_logs (action, actor_id, target_table, target_id, previous_value, new_value)
  values (
    'USER_POSITION_ADJUSTED', actor_id, 'positions', p_user_id::text || ':' || p_market_id::text,
    prior_position,
    jsonb_build_object('position', next_position, 'reason', btrim(p_reason))
  );

  insert into public.notifications (user_id, title, body)
  values (p_user_id, 'Paper position adjusted', 'An administrator adjusted your simulated position. Reason: ' || btrim(p_reason));

  return jsonb_build_object('position', next_position, 'cash', current_cash);
end;
$$;

create or replace function public.admin_cancel_order(p_order_id uuid, p_reason text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_id uuid := auth.uid();
  order_row public.orders%rowtype;
begin
  if actor_id is null or not public.is_admin() then
    raise exception 'Administrator access required';
  end if;
  if p_reason is null or length(btrim(p_reason)) < 3 or length(btrim(p_reason)) > 500 then
    raise exception 'Enter a reason between 3 and 500 characters';
  end if;

  select order_record.* into order_row
  from public.orders as order_record
  where order_record.id = p_order_id
  for update;
  if not found then
    raise exception 'Order not found';
  end if;
  if order_row.status not in ('pending', 'open') then
    raise exception 'Only pending or open orders can be cancelled';
  end if;

  update public.orders as order_record
  set status = 'cancelled'
  where order_record.id = p_order_id;

  insert into public.admin_audit_logs (action, actor_id, target_table, target_id, previous_value, new_value)
  values (
    'ADMIN_ORDER_CANCELLED', actor_id, 'orders', p_order_id::text,
    jsonb_build_object('status', order_row.status),
    jsonb_build_object('status', 'cancelled', 'reason', btrim(p_reason))
  );

  insert into public.notifications (user_id, title, body)
  values (order_row.user_id, 'Paper order cancelled', 'An administrator cancelled this open paper order. Reason: ' || btrim(p_reason));

  return true;
end;
$$;

create or replace function public.admin_correct_trade_cash(p_trade_id uuid, p_amount_delta numeric, p_reason text)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_id uuid := auth.uid();
  trade_row public.trades%rowtype;
  prior_cash numeric(18, 4);
  next_cash numeric(18, 4);
begin
  if actor_id is null or not public.is_admin() then
    raise exception 'Administrator access required';
  end if;
  if p_amount_delta is null or p_amount_delta = 0 then
    raise exception 'Correction amount must be non-zero';
  end if;
  if p_reason is null or length(btrim(p_reason)) < 3 or length(btrim(p_reason)) > 500 then
    raise exception 'Enter a reason between 3 and 500 characters';
  end if;

  select trade.* into trade_row
  from public.trades as trade
  where trade.id = p_trade_id
  for update;
  if not found then
    raise exception 'Trade not found';
  end if;

  select account.cash into prior_cash
  from public.accounts as account
  where account.user_id = trade_row.user_id
  for update;
  if not found then
    raise exception 'Paper account not found';
  end if;

  next_cash := prior_cash + p_amount_delta;
  if next_cash < 0 then
    raise exception 'This correction would make virtual cash negative';
  end if;

  update public.accounts as account
  set cash = next_cash, updated_at = now()
  where account.user_id = trade_row.user_id;

  insert into public.transactions (user_id, trade_id, type, amount, balance_after)
  values (trade_row.user_id, trade_row.id, 'ADMIN_TRADE_CORRECTION', p_amount_delta, next_cash);

  insert into public.admin_audit_logs (action, actor_id, target_table, target_id, previous_value, new_value)
  values (
    'TRADE_CASH_CORRECTED', actor_id, 'trades', trade_row.id::text,
    jsonb_build_object('cash', prior_cash),
    jsonb_build_object('cash', next_cash, 'amount_delta', p_amount_delta, 'reason', btrim(p_reason))
  );

  insert into public.notifications (user_id, title, body)
  values (trade_row.user_id, 'Trade ledger corrected', 'An administrator added a cash correction linked to a past trade. Reason: ' || btrim(p_reason));

  return next_cash;
end;
$$;

revoke all on function public.admin_update_user_profile(uuid, text, public.account_status, public.app_role) from public, anon;
grant execute on function public.admin_update_user_profile(uuid, text, public.account_status, public.app_role) to authenticated;
revoke all on function public.admin_set_user_cash(uuid, numeric, text) from public, anon;
grant execute on function public.admin_set_user_cash(uuid, numeric, text) to authenticated;
revoke all on function public.admin_set_user_position(uuid, uuid, numeric, numeric, text) from public, anon;
grant execute on function public.admin_set_user_position(uuid, uuid, numeric, numeric, text) to authenticated;
revoke all on function public.admin_cancel_order(uuid, text) from public, anon;
grant execute on function public.admin_cancel_order(uuid, text) to authenticated;
revoke all on function public.admin_correct_trade_cash(uuid, numeric, text) from public, anon;
grant execute on function public.admin_correct_trade_cash(uuid, numeric, text) to authenticated;

notify pgrst, 'reload schema';
