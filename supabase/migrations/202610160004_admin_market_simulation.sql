-- Admin-only controls for transparent simulated markets.
-- Market simulation RPCs never operate on LIVE MARKET DATA instruments.

create or replace function public.configure_market_simulation(
  p_market_id uuid,
  p_up_probability numeric,
  p_down_probability numeric,
  p_flat_probability numeric,
  p_volatility numeric,
  p_maximum_move numeric
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_id uuid := auth.uid();
  market_mode public.data_mode;
  previous_settings jsonb;
  next_settings jsonb;
begin
  if actor_id is null or not public.is_admin() then
    raise exception 'Administrator access required';
  end if;

  select market.data_mode into market_mode
  from public.markets as market
  where market.id = p_market_id and not market.is_archived
  for update;

  if not found then
    raise exception 'Market not found or archived';
  end if;
  if market_mode <> 'SIMULATED DATA'::public.data_mode then
    raise exception 'Simulation settings are only available for simulated markets';
  end if;

  if p_up_probability is null or p_down_probability is null or p_flat_probability is null
     or p_up_probability < 0 or p_up_probability > 1
     or p_down_probability < 0 or p_down_probability > 1
     or p_flat_probability < 0 or p_flat_probability > 1
     or abs(p_up_probability + p_down_probability + p_flat_probability - 1) >= 0.00001 then
    raise exception 'Up, down, and flat probabilities must be between 0 and 100 percent and total 100 percent';
  end if;

  if p_volatility is null or p_maximum_move is null
     or p_volatility <= 0 or p_maximum_move <= 0
     or p_volatility > p_maximum_move or p_maximum_move > 0.5 then
    raise exception 'Volatility must be positive and no greater than the maximum move; maximum move cannot exceed 50 percent';
  end if;

  select to_jsonb(setting) into previous_settings
  from public.market_simulation_settings as setting
  where setting.market_id = p_market_id
  for update;

  insert into public.market_simulation_settings (
    market_id, up_probability, down_probability, flat_probability, volatility, maximum_move, updated_at
  ) values (
    p_market_id, p_up_probability, p_down_probability, p_flat_probability, p_volatility, p_maximum_move, now()
  )
  on conflict (market_id) do update set
    up_probability = excluded.up_probability,
    down_probability = excluded.down_probability,
    flat_probability = excluded.flat_probability,
    volatility = excluded.volatility,
    maximum_move = excluded.maximum_move,
    updated_at = excluded.updated_at;

  next_settings := jsonb_build_object(
    'up_probability', p_up_probability,
    'down_probability', p_down_probability,
    'flat_probability', p_flat_probability,
    'volatility', p_volatility,
    'maximum_move', p_maximum_move
  );

  insert into public.admin_audit_logs (action, actor_id, target_table, target_id, previous_value, new_value)
  values ('MARKET_SIMULATION_CONFIGURED', actor_id, 'market_simulation_settings', p_market_id::text, previous_settings, next_settings);

  return next_settings;
end;
$$;

create or replace function public.simulate_market_candle(p_market_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_id uuid := auth.uid();
  market_row public.markets%rowtype;
  simulation_row public.market_simulation_settings%rowtype;
  latest_opened_at timestamptz;
  candle_open numeric(24, 8);
  candle_high numeric(24, 8);
  candle_low numeric(24, 8);
  candle_close numeric(24, 8);
  candle_volume numeric(24, 4);
  candle_opened_at timestamptz;
  direction_roll numeric;
  movement numeric;
  wick_size numeric;
begin
  if actor_id is null or not public.is_admin() then
    raise exception 'Administrator access required';
  end if;

  -- Lock the market row so simultaneous admin clicks cannot create duplicate candles.
  select market.* into market_row
  from public.markets as market
  where market.id = p_market_id and not market.is_archived
  for update;

  if not found then
    raise exception 'Market not found or archived';
  end if;
  if market_row.data_mode <> 'SIMULATED DATA'::public.data_mode then
    raise exception 'Only simulated markets can be advanced';
  end if;

  insert into public.market_simulation_settings (market_id)
  values (p_market_id)
  on conflict (market_id) do nothing;

  select setting.* into simulation_row
  from public.market_simulation_settings as setting
  where setting.market_id = p_market_id;

  select max(candle.opened_at) into latest_opened_at
  from public.market_candles as candle
  where candle.market_id = p_market_id and candle.interval = '1h';

  candle_open := market_row.current_price;
  direction_roll := random()::numeric;

  if direction_roll < simulation_row.up_probability then
    movement := least(simulation_row.volatility, simulation_row.maximum_move) * random()::numeric;
    movement := greatest(movement, 0.0001);
    candle_close := round(candle_open * (1 + movement), 8);
  elsif direction_roll < simulation_row.up_probability + simulation_row.down_probability then
    movement := least(simulation_row.volatility, simulation_row.maximum_move) * random()::numeric;
    movement := greatest(movement, 0.0001);
    candle_close := round(candle_open * (1 - movement), 8);
  else
    candle_close := candle_open;
  end if;

  wick_size := least(simulation_row.volatility, simulation_row.maximum_move) * 0.25;
  candle_high := round(greatest(candle_open, candle_close) * (1 + random()::numeric * wick_size), 8);
  candle_low := greatest(
    0.00000001::numeric,
    round(least(candle_open, candle_close) * (1 - random()::numeric * wick_size), 8)
  );
  candle_volume := round(greatest(1::numeric, market_row.volume * (0.005 + random()::numeric * 0.01)), 4);
  candle_opened_at := coalesce(latest_opened_at + interval '1 hour', date_trunc('hour', now()));

  insert into public.market_candles (market_id, interval, open, high, low, close, volume, opened_at)
  values (p_market_id, '1h', candle_open, candle_high, candle_low, candle_close, candle_volume, candle_opened_at);

  update public.markets as market
  set current_price = candle_close,
      volume = market.volume + candle_volume,
      day_low = least(market.day_low, candle_low),
      day_high = greatest(market.day_high, candle_high),
      year_low = least(market.year_low, candle_low),
      year_high = greatest(market.year_high, candle_high),
      updated_at = now()
  where market.id = p_market_id;

  insert into public.admin_audit_logs (action, actor_id, target_table, target_id, previous_value, new_value)
  values (
    'MARKET_CANDLE_SIMULATED', actor_id, 'markets', p_market_id::text,
    jsonb_build_object('current_price', market_row.current_price),
    jsonb_build_object(
      'interval', '1h', 'opened_at', candle_opened_at,
      'open', candle_open, 'high', candle_high, 'low', candle_low,
      'close', candle_close, 'volume', candle_volume
    )
  );

  return jsonb_build_object(
    'symbol', market_row.symbol, 'interval', '1h', 'opened_at', candle_opened_at,
    'open', candle_open, 'high', candle_high, 'low', candle_low,
    'close', candle_close, 'volume', candle_volume
  );
end;
$$;

revoke all on function public.configure_market_simulation(uuid, numeric, numeric, numeric, numeric, numeric) from public, anon;
grant execute on function public.configure_market_simulation(uuid, numeric, numeric, numeric, numeric, numeric) to authenticated;
revoke all on function public.simulate_market_candle(uuid) from public, anon;
grant execute on function public.simulate_market_candle(uuid) to authenticated;

notify pgrst, 'reload schema';
