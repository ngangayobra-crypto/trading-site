-- Avoid collisions between RPC output/local names and table columns in place_paper_order.
-- CREATE OR REPLACE preserves the existing execute grants and security-definer settings.

create or replace function public.place_paper_order(
  p_market_id uuid,
  p_side public.order_side,
  p_order_type public.order_type,
  p_quantity numeric,
  p_limit_price numeric default null
)
returns table (order_id uuid, status public.order_status, message text)
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_id uuid := auth.uid();
  market_row public.markets%rowtype;
  trading_config jsonb;
  account_cash numeric(18, 4);
  position_quantity numeric(24, 8) := 0;
  position_average_price numeric(24, 8) := 0;
  position_realized_pnl numeric(18, 4) := 0;
  has_position boolean := false;
  fee_rate numeric(10, 8);
  slippage_rate numeric(10, 8);
  minimum_order_value numeric(18, 4);
  maximum_order_value numeric(18, 4);
  maximum_position_value numeric(18, 4);
  execution_price numeric(24, 8);
  order_value numeric(18, 4);
  fee numeric(18, 4);
  total_cost numeric(18, 4);
  trade_realized_pnl numeric(18, 4) := 0;
  remaining_quantity numeric(24, 8);
  generated_order_id uuid := gen_random_uuid();
  now_at timestamptz := now();
begin
  if actor_id is null then
    raise exception 'Authentication required';
  end if;

  if not exists (select 1 from public.profiles as profile where profile.id = actor_id and profile.status = 'active') then
    raise exception 'Active account required';
  end if;

  select * into market_row
  from public.markets
  where id = p_market_id and is_tradable and not is_archived
  for share;

  if not found then
    raise exception 'Market unavailable';
  end if;

  if p_quantity is null or p_quantity <= 0 then
    insert into public.orders (id, user_id, market_id, side, order_type, quantity, limit_price, status, rejection_reason, created_at)
    values (generated_order_id, actor_id, p_market_id, p_side, p_order_type, coalesce(p_quantity, 0.00000001), p_limit_price, 'rejected', 'Invalid quantity', now_at);
    return query select generated_order_id, 'rejected'::public.order_status, 'Invalid quantity'::text;
    return;
  end if;

  if p_order_type = 'limit' and (p_limit_price is null or p_limit_price <= 0) then
    insert into public.orders (id, user_id, market_id, side, order_type, quantity, limit_price, status, rejection_reason, created_at)
    values (generated_order_id, actor_id, p_market_id, p_side, p_order_type, p_quantity, p_limit_price, 'rejected', 'Invalid limit price', now_at);
    return query select generated_order_id, 'rejected'::public.order_status, 'Invalid limit price'::text;
    return;
  end if;

  select coalesce((select value from public.platform_settings where key = 'trading'), '{}'::jsonb) into trading_config;
  fee_rate := coalesce(market_row.trading_fee_rate, (trading_config ->> 'tradingFeeRate')::numeric, 0.0005);
  slippage_rate := coalesce(market_row.slippage_rate, (trading_config ->> 'slippageRate')::numeric, 0.0008);
  minimum_order_value := coalesce(market_row.min_order_value, (trading_config ->> 'minimumOrderValue')::numeric, 10);
  maximum_order_value := coalesce(market_row.max_order_value, (trading_config ->> 'maximumOrderValue')::numeric, 50000);
  maximum_position_value := coalesce((trading_config ->> 'maximumPositionValue')::numeric, 75000);
  execution_price := round(market_row.current_price * case when p_side = 'buy' then 1 + slippage_rate else 1 - slippage_rate end, 8);
  order_value := round(execution_price * p_quantity, 4);
  fee := round(order_value * fee_rate, 4);

  if order_value < minimum_order_value then
    insert into public.orders (id, user_id, market_id, side, order_type, quantity, limit_price, status, rejection_reason, created_at)
    values (generated_order_id, actor_id, p_market_id, p_side, p_order_type, p_quantity, p_limit_price, 'rejected', 'Order rejected: below minimum order value', now_at);
    return query select generated_order_id, 'rejected'::public.order_status, 'Order rejected: below minimum order value'::text;
    return;
  end if;

  if order_value > maximum_order_value then
    insert into public.orders (id, user_id, market_id, side, order_type, quantity, limit_price, status, rejection_reason, created_at)
    values (generated_order_id, actor_id, p_market_id, p_side, p_order_type, p_quantity, p_limit_price, 'rejected', 'Order rejected: above maximum order value', now_at);
    return query select generated_order_id, 'rejected'::public.order_status, 'Order rejected: above maximum order value'::text;
    return;
  end if;

  if p_order_type = 'limit' and ((p_side = 'buy' and market_row.current_price > p_limit_price) or (p_side = 'sell' and market_row.current_price < p_limit_price)) then
    insert into public.orders (id, user_id, market_id, side, order_type, quantity, limit_price, status, created_at)
    values (generated_order_id, actor_id, p_market_id, p_side, p_order_type, p_quantity, p_limit_price, 'open', now_at);
    return query select generated_order_id, 'open'::public.order_status, 'Limit order opened'::text;
    return;
  end if;

  select cash into account_cash from public.accounts where user_id = actor_id for update;
  if not found then
    raise exception 'Paper account not found';
  end if;

  select position.quantity, position.average_price, position.realized_pnl
  into position_quantity, position_average_price, position_realized_pnl
  from public.positions as position
  where position.user_id = actor_id and position.market_id = p_market_id
  for update;
  has_position := found;

  if not has_position then
    position_quantity := 0;
    position_average_price := 0;
    position_realized_pnl := 0;
  end if;

  if p_side = 'buy' then
    total_cost := order_value + fee;
    if account_cash < total_cost then
      insert into public.orders (id, user_id, market_id, side, order_type, quantity, limit_price, status, rejection_reason, created_at)
      values (generated_order_id, actor_id, p_market_id, p_side, p_order_type, p_quantity, p_limit_price, 'rejected', 'Insufficient buying power', now_at);
      return query select generated_order_id, 'rejected'::public.order_status, 'Insufficient buying power'::text;
      return;
    end if;

    if (position_quantity * market_row.current_price) + order_value > maximum_position_value then
      insert into public.orders (id, user_id, market_id, side, order_type, quantity, limit_price, status, rejection_reason, created_at)
      values (generated_order_id, actor_id, p_market_id, p_side, p_order_type, p_quantity, p_limit_price, 'rejected', 'Position limit exceeded', now_at);
      return query select generated_order_id, 'rejected'::public.order_status, 'Position limit exceeded'::text;
      return;
    end if;

    if has_position then
      update public.positions
      set quantity = round(position_quantity + p_quantity, 8),
          average_price = round(((position_quantity * position_average_price) + order_value) / (position_quantity + p_quantity), 8),
          updated_at = now_at
      where user_id = actor_id and market_id = p_market_id;
    else
      insert into public.positions (user_id, market_id, quantity, average_price, realized_pnl, updated_at)
      values (actor_id, p_market_id, p_quantity, execution_price, 0, now_at);
    end if;

    account_cash := account_cash - total_cost;
  else
    if not has_position or position_quantity < p_quantity then
      insert into public.orders (id, user_id, market_id, side, order_type, quantity, limit_price, status, rejection_reason, created_at)
      values (generated_order_id, actor_id, p_market_id, p_side, p_order_type, p_quantity, p_limit_price, 'rejected', 'Insufficient position', now_at);
      return query select generated_order_id, 'rejected'::public.order_status, 'Insufficient position'::text;
      return;
    end if;

    trade_realized_pnl := round((execution_price - position_average_price) * p_quantity - fee, 4);
    remaining_quantity := round(position_quantity - p_quantity, 8);

    if remaining_quantity = 0 then
      delete from public.positions where user_id = actor_id and market_id = p_market_id;
    else
      update public.positions
      set quantity = remaining_quantity,
          realized_pnl = position_realized_pnl + trade_realized_pnl,
          updated_at = now_at
      where user_id = actor_id and market_id = p_market_id;
    end if;

    account_cash := account_cash + order_value - fee;
  end if;

  update public.accounts set cash = round(account_cash, 4), updated_at = now_at where user_id = actor_id;

  insert into public.orders (id, user_id, market_id, side, order_type, quantity, limit_price, status, created_at, filled_at, average_fill_price)
  values (generated_order_id, actor_id, p_market_id, p_side, p_order_type, p_quantity, p_limit_price, 'filled', now_at, now_at, execution_price);

  insert into public.trades (id, order_id, user_id, market_id, side, quantity, execution_price, total_value, realized_pnl, created_at)
  values (gen_random_uuid(), generated_order_id, actor_id, p_market_id, p_side, p_quantity, execution_price, order_value, trade_realized_pnl, now_at);

  insert into public.transactions (user_id, trade_id, type, amount, balance_after, created_at)
  select actor_id, id, case when p_side = 'buy' then 'PAPER_BUY' else 'PAPER_SELL' end,
    case when p_side = 'buy' then -(order_value + fee) else order_value - fee end,
    round(account_cash, 4), now_at
  from public.trades as trade where trade.order_id = generated_order_id;

  insert into public.notifications (user_id, title, body, created_at)
  values (actor_id, 'Order filled', market_row.symbol || ' ' || upper(p_side::text) || ' order filled with virtual funds.', now_at);

  insert into public.admin_audit_logs (action, actor_id, target_table, target_id, new_value, created_at)
  values ('TRADE_EXECUTED', actor_id, 'orders', generated_order_id::text, jsonb_build_object('side', p_side, 'quantity', p_quantity, 'execution_price', execution_price), now_at);

  return query select generated_order_id, 'filled'::public.order_status, 'Order filled with virtual funds'::text;
end;
$$;

notify pgrst, 'reload schema';
