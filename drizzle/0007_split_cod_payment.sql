ALTER TABLE orders ADD COLUMN prepaid_inr integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN cod_due_inr integer NOT NULL DEFAULT 0;
--> statement-breakpoint
UPDATE orders SET prepaid_inr = CASE
  WHEN payment_method = 'razorpay' THEN total_inr
  WHEN payment_method = 'cod_deposit' AND payment_status = 'partially_paid' THEN ceil(total_inr::numeric / 2)::integer
  ELSE 0 END,
cod_due_inr = CASE
  WHEN payment_method = 'cod' THEN total_inr
  WHEN payment_method = 'cod_deposit' AND payment_status = 'partially_paid' THEN total_inr - ceil(total_inr::numeric / 2)::integer
  ELSE 0 END;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION finalize_shop_order(p_order_id uuid, p_prepaid boolean) RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  shop_order orders%ROWTYPE;
  cart_token text;
  delivery_id uuid;
  stock_short boolean := false;
  line record;
BEGIN
  SELECT * INTO STRICT shop_order FROM orders WHERE id = p_order_id;
  FOR line IN
    SELECT variant_id, sum(quantity)::integer AS quantity FROM order_items
    WHERE order_id = p_order_id AND variant_id IS NOT NULL GROUP BY variant_id ORDER BY variant_id
  LOOP
    PERFORM 1 FROM product_variants WHERE id = line.variant_id AND inventory_quantity >= line.quantity FOR UPDATE;
    IF NOT FOUND THEN stock_short := true; END IF;
  END LOOP;
  IF stock_short AND NOT p_prepaid THEN
    RAISE EXCEPTION 'An item is no longer in stock. Please update your bag.';
  END IF;

  IF NOT stock_short THEN
    UPDATE product_variants v SET inventory_quantity = v.inventory_quantity - lines.quantity, updated_at = now()
    FROM (SELECT variant_id, sum(quantity)::integer AS quantity FROM order_items
      WHERE order_id = p_order_id AND variant_id IS NOT NULL GROUP BY variant_id) lines
    WHERE v.id = lines.variant_id;
    INSERT INTO inventory_movements(variant_id,quantity_delta,reason,reference_type,reference_id,note)
    SELECT variant_id,-sum(quantity)::integer,'order','order',p_order_id::text,shop_order.order_number
    FROM order_items WHERE order_id = p_order_id AND variant_id IS NOT NULL GROUP BY variant_id;
  END IF;

  SELECT id INTO delivery_id FROM fulfillments WHERE order_id = p_order_id ORDER BY created_at LIMIT 1;
  IF delivery_id IS NULL THEN
    INSERT INTO fulfillments(order_id,status) VALUES (p_order_id,CASE WHEN stock_short THEN 'unfulfilled' ELSE 'processing' END)
    RETURNING id INTO delivery_id;
  END IF;
  UPDATE orders SET fulfillment_status = CASE WHEN stock_short THEN 'unfulfilled' ELSE 'processing' END,
    status = 'confirmed', payment_status = CASE WHEN p_prepaid AND shop_order.payment_method = 'cod_deposit' THEN 'partially_paid' WHEN p_prepaid THEN 'paid' ELSE payment_status END, confirmed_at = coalesce(confirmed_at,now()), updated_at = now() WHERE id = p_order_id;
  INSERT INTO tracking_events(fulfillment_id,status,message) VALUES (
    delivery_id, CASE WHEN stock_short THEN 'unfulfilled' ELSE 'confirmed' END,
    CASE WHEN stock_short THEN 'Payment received. Stock needs review before this order can be packed.'
      ELSE 'Your order has been confirmed and is being prepared.' END
  );
  IF shop_order.cart_id IS NOT NULL THEN
    UPDATE carts SET status = 'converted', checkout_step = 'completed', last_activity_at = now(), updated_at = now()
    WHERE id = shop_order.cart_id RETURNING anonymous_token INTO cart_token;
  END IF;
  INSERT INTO commerce_events(anonymous_id,event_name,path,order_id,metadata)
  VALUES (cart_token,'purchase','/checkout',p_order_id,jsonb_build_object(
    'totalInr',shop_order.total_inr,'paymentMethod',shop_order.payment_method,'orderNumber',shop_order.order_number,
    'stockNeedsReview',stock_short));
  IF shop_order.coupon_code IS NOT NULL THEN
    UPDATE promotions SET usage_count = usage_count + 1, updated_at = now() WHERE code = shop_order.coupon_code;
  END IF;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION create_shop_order(
  p_token text, p_checkout_key text, p_order_number text, p_order jsonb, p_profile jsonb, p_items jsonb,
  p_attribution jsonb, p_revision bigint
) RETURNS jsonb LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  cart carts%ROWTYPE;
  shop_order orders%ROWTYPE;
  shipping_id uuid;
  prepaid boolean := p_order->>'payment_method' IN ('razorpay','cod_deposit');
BEGIN
  IF p_token IS NOT NULL THEN
    INSERT INTO carts(anonymous_token) VALUES (p_token) ON CONFLICT (anonymous_token) DO NOTHING;
    SELECT * INTO STRICT cart FROM carts WHERE anonymous_token = p_token FOR UPDATE;
    SELECT * INTO shop_order FROM orders WHERE checkout_key = p_checkout_key;
    IF FOUND THEN
      IF shop_order.status = 'cancelled' THEN RAISE EXCEPTION 'This checkout was cancelled. Refresh your bag to start again.'; END IF;
      RETURN jsonb_build_object('order',to_jsonb(shop_order),'created',false);
    END IF;
    IF cart.status = 'converted' THEN RAISE EXCEPTION 'This bag has already been checked out.'; END IF;

    IF cart.checkout_step IS NULL THEN
      INSERT INTO commerce_events(anonymous_id,event_name,path,metadata)
      VALUES (p_token,'checkout_started','/checkout',jsonb_build_object('cartId',cart.id));
    END IF;
    UPDATE carts SET full_name = p_profile->>'full_name', email = p_profile->>'email', phone = p_profile->>'phone',
      line1 = p_profile->>'line1', line2 = p_profile->>'line2', city = p_profile->>'city', state = p_profile->>'state',
      postal_code = p_profile->>'postal_code', country = p_profile->>'country', payment_method = p_order->>'payment_method',
      checkout_step = 'payment', status = CASE WHEN status IN ('active','empty') THEN 'checkout' ELSE status END,
      updated_at = now(), last_activity_at = now(), expires_at = now() + interval '183 days',
      lead_revision = greatest(lead_revision,p_revision), cart_revision = greatest(cart_revision,p_revision),
      source = coalesce(source,p_attribution->>'source'), medium = coalesce(medium,p_attribution->>'medium'),
      campaign = coalesce(campaign,p_attribution->>'campaign'), landing_page = coalesce(landing_page,p_attribution->>'landing_page'),
      referrer = coalesce(referrer,p_attribution->>'referrer'), device = coalesce(device,p_attribution->>'device')
    WHERE id = cart.id;
    IF p_revision >= cart.cart_revision OR cart.cart_revision = 0 THEN
      DELETE FROM cart_items WHERE cart_id = cart.id;
      INSERT INTO cart_items(cart_id,product_id,variant_id,quantity)
      SELECT cart.id,i.product_id,i.variant_id,i.quantity FROM jsonb_to_recordset(p_items) AS i(product_id uuid,variant_id uuid,quantity integer);
    END IF;
  END IF;

  INSERT INTO addresses(full_name,email,phone,line1,line2,city,state,postal_code,country)
  VALUES (p_profile->>'full_name',p_profile->>'email',p_profile->>'phone',p_profile->>'line1',p_profile->>'line2',
    p_profile->>'city',p_profile->>'state',p_profile->>'postal_code',p_profile->>'country') RETURNING id INTO shipping_id;
  INSERT INTO orders(order_number,cart_id,checkout_key,email,phone,status,payment_status,payment_method,subtotal_inr,
    shipping_inr,discount_inr,total_inr,prepaid_inr,cod_due_inr,shipping_address_id,coupon_code,customer_note)
  VALUES (p_order_number,cart.id,p_checkout_key,p_profile->>'email',p_profile->>'phone',
    CASE WHEN prepaid THEN 'pending_payment' ELSE 'confirmed' END,CASE WHEN prepaid THEN 'payment_pending' ELSE 'pending' END,
    p_order->>'payment_method',(p_order->>'subtotal_inr')::integer,(p_order->>'shipping_inr')::integer,
    (p_order->>'discount_inr')::integer,(p_order->>'total_inr')::integer,
    coalesce((p_order->>'prepaid_inr')::integer,CASE WHEN p_order->>'payment_method' = 'razorpay' THEN (p_order->>'total_inr')::integer ELSE 0 END),
    coalesce((p_order->>'cod_due_inr')::integer,CASE WHEN p_order->>'payment_method' = 'cod' THEN (p_order->>'total_inr')::integer ELSE 0 END),
    shipping_id,p_order->>'coupon_code',p_order->>'customer_note')
  RETURNING * INTO shop_order;
  INSERT INTO order_items(order_id,product_id,variant_id,product_name,variant_title,sku,image_url,quantity,unit_price_inr,total_inr)
  SELECT shop_order.id,i.product_id,i.variant_id,i.product_name,i.variant_title,i.sku,i.image_url,i.quantity,i.unit_price_inr,i.total_inr
  FROM jsonb_to_recordset(p_items) AS i(product_id uuid,variant_id uuid,product_name text,variant_title text,sku text,image_url text,
    quantity integer,unit_price_inr integer,total_inr integer);
  INSERT INTO commerce_events(anonymous_id,event_name,path,order_id,metadata)
  VALUES (p_token,'order_created','/checkout',shop_order.id,jsonb_build_object('paymentMethod',shop_order.payment_method,'orderNumber',p_order_number));
  IF NOT prepaid THEN PERFORM finalize_shop_order(shop_order.id,false); END IF;
  SELECT * INTO STRICT shop_order FROM orders WHERE id = shop_order.id;
  RETURN jsonb_build_object('order',to_jsonb(shop_order),'created',true);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION record_shop_payment(
  p_order_id uuid, p_provider_order_id text, p_status text, p_payment_id text DEFAULT NULL, p_payload jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  shop_order orders%ROWTYPE;
  payment_row payments%ROWTYPE;
  cart_token text;
  confirmed boolean := false;
  attempt_changed boolean;
  next_payment_status text;
BEGIN
  SELECT * INTO STRICT shop_order FROM orders WHERE id = p_order_id FOR UPDATE;
  IF shop_order.payment_method NOT IN ('razorpay','cod_deposit') OR p_status NOT IN ('pending','failed','authorized','paid') THEN
    RAISE EXCEPTION 'Invalid payment transition.';
  END IF;
  IF shop_order.payment_provider_order_id IS DISTINCT FROM p_provider_order_id AND
    (shop_order.payment_provider_order_id IS NOT NULL OR p_status <> 'pending' OR shop_order.status <> 'pending_payment') THEN
    RAISE EXCEPTION 'Payment order does not match the checkout.';
  END IF;
  IF shop_order.payment_status IN ('paid','partially_paid','refunded') OR (p_status = 'pending' AND shop_order.payment_provider_order_id IS NOT NULL) THEN
    RETURN jsonb_build_object('order',to_jsonb(shop_order),'confirmed',false);
  END IF;

  SELECT * INTO payment_row FROM payments WHERE order_id = p_order_id AND provider_order_id = p_provider_order_id
    AND (provider_payment_id IS NOT DISTINCT FROM p_payment_id OR provider_payment_id IS NULL)
    ORDER BY (provider_payment_id IS NOT DISTINCT FROM p_payment_id) DESC, created_at DESC LIMIT 1;
  attempt_changed := payment_row.status IS DISTINCT FROM p_status;
  IF payment_row.status = 'failed' AND p_status = 'authorized' THEN
    RETURN jsonb_build_object('order',to_jsonb(shop_order),'confirmed',false);
  END IF;
  IF FOUND THEN
    UPDATE payments SET status = p_status, provider_payment_id = coalesce(p_payment_id,provider_payment_id),
      raw_payload = coalesce(p_payload,raw_payload), updated_at = now() WHERE id = payment_row.id;
  ELSE
    INSERT INTO payments(order_id,provider,provider_order_id,provider_payment_id,status,amount_inr,raw_payload)
    VALUES (p_order_id,'razorpay',p_provider_order_id,p_payment_id,p_status,shop_order.prepaid_inr,p_payload);
  END IF;
  next_payment_status := CASE
    WHEN p_status = 'pending' THEN 'payment_pending'
    WHEN p_status = 'failed' AND EXISTS (SELECT 1 FROM payments WHERE order_id = p_order_id AND status = 'authorized') THEN 'authorized'
    WHEN p_status = 'paid' AND shop_order.payment_method = 'cod_deposit' THEN 'partially_paid'
    ELSE p_status END;
  UPDATE orders SET payment_provider_order_id = p_provider_order_id, payment_status = next_payment_status, updated_at = now()
  WHERE id = p_order_id;
  SELECT anonymous_token INTO cart_token FROM carts WHERE id = shop_order.cart_id;
  IF p_status = 'paid' THEN
    IF shop_order.status <> 'cancelled' THEN
      IF shop_order.cart_id IS NOT NULL THEN
        PERFORM 1 FROM carts WHERE id = shop_order.cart_id FOR UPDATE;
      END IF;
      IF shop_order.cart_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM orders WHERE cart_id = shop_order.cart_id AND id <> p_order_id
          AND status IN ('confirmed','completed') AND (payment_method = 'cod' OR payment_status IN ('paid','partially_paid'))
          AND checkout_key IS NOT NULL
      ) THEN
        PERFORM finalize_shop_order(p_order_id,true);
        confirmed := true;
      ELSE
        UPDATE orders SET status = 'cancelled' WHERE id = p_order_id;
      END IF;
    END IF;
    IF NOT confirmed THEN
      INSERT INTO commerce_events(anonymous_id,event_name,path,order_id,metadata)
      VALUES (cart_token,'payment_requires_review','/checkout',p_order_id,jsonb_build_object('paymentId',p_payment_id,'reason','Payment received for a cancelled or already converted checkout'));
    END IF;
  ELSIF p_status <> 'pending' AND attempt_changed THEN
    INSERT INTO commerce_events(anonymous_id,event_name,path,order_id,metadata)
    VALUES (cart_token,'payment_' || p_status,'/checkout',p_order_id,jsonb_build_object('paymentId',p_payment_id));
  END IF;
  SELECT * INTO STRICT shop_order FROM orders WHERE id = p_order_id;
  RETURN jsonb_build_object('order',to_jsonb(shop_order),'confirmed',confirmed);
END $$;
--> statement-breakpoint
CREATE FUNCTION admin_collect_cod_balance(p_id uuid) RETURNS boolean
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE shop_order orders%ROWTYPE;
BEGIN
  SELECT * INTO shop_order FROM orders WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF shop_order.payment_method <> 'cod_deposit' OR shop_order.payment_status <> 'partially_paid'
    OR shop_order.cod_due_inr < 1 OR shop_order.status NOT IN ('confirmed','completed') THEN
    RAISE EXCEPTION 'This order has no COD balance to collect.';
  END IF;
  INSERT INTO payments(order_id,provider,status,amount_inr,raw_payload)
    VALUES (p_id,'cash_on_delivery','paid',shop_order.cod_due_inr,jsonb_build_object('collectedAt',now(),'source','admin'));
  UPDATE orders SET payment_status='paid',updated_at=now() WHERE id=p_id;
  INSERT INTO commerce_events(event_name,path,order_id,metadata)
    VALUES ('cod_balance_collected','/admin/orders',p_id,jsonb_build_object('amountInr',shop_order.cod_due_inr,'orderNumber',shop_order.order_number));
  RETURN true;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION admin_collect_cod_balance(uuid) FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION admin_collect_cod_balance(uuid) TO service_role;
