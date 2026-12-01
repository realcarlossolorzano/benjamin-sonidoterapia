// ============================================================================
// Vercel Serverless Function: /api/create-payment-intent
// Genera un PaymentIntent con Stripe soportando montos dinámicos:
// - $30 USD (3000 centavos) · Abono Inicial (Saldo pendiente: $47 USD)
// - $50 USD (5000 centavos) · Abono Parcial (Saldo pendiente: $27 USD)
// - $77 USD (7700 centavos) · Pago Completo Fundador (Saldo: $0 USD)
// Cero dependencias externas (usa native fetch de Node 18+)
// ============================================================================

module.exports = async function handler(req, res) {
  // Encabezados CORS
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
  );

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const { name, email, phone, eventOption, amount, isTest } = req.body || {};

    // Las claves secretas viven solo en las variables de entorno de Vercel (nunca en el código).
    const envKey = isTest ? process.env.STRIPE_TEST_SECRET_KEY : process.env.STRIPE_SECRET_KEY;
    const stripeSecretKey = (envKey && envKey.startsWith(isTest ? 'sk_test_' : 'sk_live_')) ? envKey : null;

    if (!stripeSecretKey) {
      console.error(`Falta la variable ${isTest ? 'STRIPE_TEST_SECRET_KEY' : 'STRIPE_SECRET_KEY'} en Vercel.`);
      return res.status(500).json({
        error: 'El pago con tarjeta no está disponible en este momento. Coordina tu pago por WhatsApp o intenta más tarde.'
      });
    }

    // Determinar total base del evento ($90 USD Precio Regular)
    const baseTotal = 90;

    // Diccionario de montos permitidos para validar seguridad
    const ALLOWED_AMOUNTS = {
      100: { usd: 1, label: 'PAGO DE PRUEBA ($1 USD)', plan: 'prueba_1usd' }, // opción temporal para probar con tarjeta real
      3000: { usd: 30, label: 'Abono Inicial ($30 USD)', plan: 'abono_inicial' },
      5000: { usd: 50, label: 'Abono Parcial ($50 USD)', plan: 'abono_parcial' },
      9000: { usd: 90, label: 'Entrada General ($90 USD)', plan: 'pago_completo' }
    };

    let chargeAmount = baseTotal * 100;
    const requestedNum = parseInt(amount, 10);
    if (ALLOWED_AMOUNTS[requestedNum]) {
      chargeAmount = requestedNum;
    } else if ([1, 30, 50, 90].includes(requestedNum)) {
      chargeAmount = requestedNum * 100;
    }

    const planInfo = ALLOWED_AMOUNTS[chargeAmount] || ALLOWED_AMOUNTS[9000];
    const isOneDollarTest = planInfo.plan === 'prueba_1usd';
    const remainingUsd = isOneDollarTest ? 0 : Math.max(0, baseTotal - planInfo.usd);

    const params = new URLSearchParams();
    params.append('amount', chargeAmount.toString());
    params.append('currency', 'usd');
    params.append('payment_method_types[]', 'card');
    params.append('description', `Terapia de Sonido Grupal - ${planInfo.label} - ${eventOption || 'General'}`);
    if (email) params.append('receipt_email', email);
    
    // Metadatos para trazabilidad en Stripe Dashboard y webhooks
    params.append('metadata[customer_name]', name || '');
    params.append('metadata[customer_email]', email || '');
    params.append('metadata[customer_phone]', phone || '');
    params.append('metadata[event_option]', eventOption || '');
    params.append('metadata[payment_type]', planInfo.plan);
    params.append('metadata[amount_paid_usd]', planInfo.usd.toString());
    params.append('metadata[total_event_price_usd]', baseTotal.toString());
    params.append('metadata[remaining_balance_usd]', remainingUsd.toString());
    params.append('metadata[is_test_mode]', isTest ? 'true' : 'false');
    params.append('metadata[is_live_test_1usd]', isOneDollarTest ? 'true' : 'false');
    params.append('metadata[product_name]', 'Del Ruido a la Presencia - Terapia de sonido grupal');
    params.append('metadata[ghl_location_id]', process.env.GHL_LOCATION_ID || 'pWmoIvATwHwAM1vn0m0x');

    const stripeRes = await fetch('https://api.stripe.com/v1/payment_intents', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${stripeSecretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: params.toString()
    });

    const data = await stripeRes.json();

    if (!stripeRes.ok) {
      console.error('Error de Stripe API:', data);
      return res.status(stripeRes.status).json({
        error: data.error ? data.error.message : 'Error al conectar con Stripe'
      });
    }

    const resolvedPK = isTest
      ? (process.env.STRIPE_TEST_PUBLISHABLE_KEY || 'pk_test_51UEkJyGZ320rgNi1QTOW4nhFEmWQZ2n4zXo4KPP5gSnxpJhljTCwOTZQi1JbjbLEKCJjRL6X3fGTqcqJFmV522Oo00T7nr3CmK')
      : (process.env.STRIPE_PUBLISHABLE_KEY || 'pk_live_51UEkJnKHudjj6mMvAPVzBokwSihk7lvk88EEWtgsl6bGYlAwMEpJPng45ONiuTJkaRcgJSYjsoLRZn2ttiPhX3YL00FD0qNmm7');

    return res.status(200).json({
      clientSecret: data.client_secret,
      chargeAmount: chargeAmount,
      amountUsd: planInfo.usd,
      baseTotalUsd: baseTotal,
      remainingUsd: remainingUsd,
      isTest: Boolean(isTest),
      publishableKey: resolvedPK
    });

  } catch (error) {
    console.error('Error interno en create-payment-intent:', error);
    return res.status(500).json({ error: error.message });
  }
};
