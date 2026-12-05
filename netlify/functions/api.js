// ========================================================
// BOYDEGUSTA - NETLIFY FUNCTION (API SERVER-SIDE)
// Todas as chamadas ao Supabase passam por aqui.
// As credenciais NUNCA chegam ao browser.
// ========================================================

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;

// Configuração da Promoção Relâmpago (Black do Boy)
const BLACK_PROMO = {
  enabled: true,
  exclusiveMode: false,
  eventDate: '2026-12-04', // YYYY-MM-DD (horário de Brasília -03:00)
  startHour: 18,
  startMinute: 0,
  storeId: 'lote92',
  productId: 'prod-black-boy-4-burguer',
  productName: 'BLACK DO BOY COMBO 4 BURGUER',
  maxPerPerson: 4,
  maxTotalStock: 150
};

function normalizePhoneKey(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  // Remove código do país 55 se houver
  if (digits.length > 11 && digits.startsWith('55')) {
    return digits.slice(2);
  }
  return digits;
}

function isBlackPromoItem(item) {
  const id = String(item?.id || item?.product_id || '').toLowerCase();
  const name = String(item?.name || item?.product_name || '').toUpperCase();
  return id === BLACK_PROMO.productId || name.includes('BLACK DO BOY');
}

function getBlackPromoStartTs() {
  const hh = String(BLACK_PROMO.startHour).padStart(2, '0');
  const mm = String(BLACK_PROMO.startMinute).padStart(2, '0');
  return new Date(`${BLACK_PROMO.eventDate}T${hh}:${mm}:00-03:00`).getTime();
}

async function getBlackPromoStats() {
  if (!BLACK_PROMO.enabled) {
    return { enabled: false, sold: 0, remaining: 0, limit: BLACK_PROMO.maxTotalStock, isSoldOut: false, byPhone: {} };
  }
  const dayStartIso = new Date(`${BLACK_PROMO.eventDate}T00:00:00-03:00`).toISOString();
  const queryPath = `/orders?select=id,status,customer_phone,created_at,order_items(product_name,quantity)&or=(store_id.eq.lote92,store_id.is.null)&status=neq.cancelado&created_at=gte.${encodeURIComponent(dayStartIso)}&limit=1000`;
  const orders = await supabaseFetch(queryPath).catch(() => []);

  let sold = 0;
  const byPhone = {};

  if (Array.isArray(orders)) {
    for (const order of orders) {
      if (String(order.status || '').toLowerCase() === 'cancelado') continue;
      const items = Array.isArray(order.order_items) ? order.order_items : [];
      let orderPromoQty = 0;
      for (const item of items) {
        if (isBlackPromoItem(item)) {
          orderPromoQty += Math.max(0, Number(item.quantity) || 0);
        }
      }
      if (orderPromoQty > 0) {
        sold += orderPromoQty;
        const phoneKey = normalizePhoneKey(order.customer_phone);
        if (phoneKey) {
          byPhone[phoneKey] = (byPhone[phoneKey] || 0) + orderPromoQty;
        }
      }
    }
  }

  return {
    enabled: true,
    sold,
    remaining: Math.max(0, BLACK_PROMO.maxTotalStock - sold),
    limit: BLACK_PROMO.maxTotalStock,
    maxPerPerson: BLACK_PROMO.maxPerPerson,
    isSoldOut: sold >= BLACK_PROMO.maxTotalStock,
    serverTime: Date.now(),
    startTime: getBlackPromoStartTs(),
    byPhone
  };
}

function supabaseHeaders() {
  return {
    'apikey': SUPABASE_SERVICE_KEY,
    'Authorization': `Bearer ${SUPABASE_SERVICE_KEY}`,
    'Content-Type': 'application/json',
    'Prefer': 'return=representation'
  };
}

async function supabaseFetch(path, options = {}) {
  const url = `${SUPABASE_URL}/rest/v1${path}`;
  const res = await fetch(url, {
    ...options,
    headers: { ...supabaseHeaders(), ...(options.headers || {}) }
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch {}
  if (!res.ok) {
    throw new Error(data?.message || data?.error || `Supabase error ${res.status}`);
  }
  return data;
}

async function supabaseRpc(funcName, params = {}) {
  const url = `${SUPABASE_URL}/rest/v1/rpc/${funcName}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: supabaseHeaders(),
    body: JSON.stringify(params)
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch {}
  if (!res.ok) throw new Error(data?.message || `RPC error ${res.status}`);
  return data;
}

// Upload de imagem via Supabase Storage
async function uploadToStorage(base64Data, fileName, mimeType) {
  const cleanFileName = String(fileName || '').replace(/^products\//, '').replace(/[^a-zA-Z0-9_.-]/g, '_');
  const url = `${SUPABASE_URL}/storage/v1/object/products/${cleanFileName}`;
  const buffer = Buffer.from(base64Data, 'base64');
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'apikey': SUPABASE_SERVICE_KEY,
      'Authorization': `Bearer ${SUPABASE_SERVICE_KEY}`,
      'Content-Type': mimeType || 'image/jpeg',
      'cache-control': '31536000',
      'x-upsert': 'true'
    },
    body: buffer
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Storage error: ${err}`);
  }
  return `${SUPABASE_URL}/storage/v1/object/public/products/${cleanFileName}`;
}

const SALT = 'boydegusta_secure_salt_2026_';

async function hashPassword(pass) {
  const { createHash } = await import('crypto');
  return createHash('sha256').update(SALT + pass).digest('hex');
}

async function hashPasswordRaw(pass) {
  const { createHash } = await import('crypto');
  return createHash('sha256').update(pass).digest('hex');
}

function respond(statusCode, body) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS'
    },
    body: JSON.stringify(body)
  };
}

exports.handler = async function(event) {
  if (event.httpMethod === 'OPTIONS') {
    return respond(200, {});
  }

  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    return respond(500, { error: 'Variáveis de ambiente do servidor não configuradas.' });
  }

  const method = event.httpMethod;
  const path = event.queryStringParameters?.action || '';
  let body = {};
  try { body = event.body ? JSON.parse(event.body) : {}; } catch {}

  try {
    // -------------------------------------------------------
    // GET BOOTSTRAP (Carregamento unificado em 1 requisição)
    // -------------------------------------------------------
    if (method === 'GET' && path === 'get-bootstrap') {
      const store = event.queryStringParameters?.store;
      let catFilter = '';
      let prodFilter = '';
      let optFilter = '';

      if (store === 'vilarica') {
        catFilter = '&store_id=eq.vilarica';
        prodFilter = '&store_id=eq.vilarica';
        optFilter = '&store_id=eq.vilarica';
      } else if (store === 'lote92') {
        catFilter = '&or=(store_id.eq.lote92,store_id.is.null)';
        prodFilter = '&or=(store_id.eq.lote92,store_id.is.null)';
        optFilter = '&or=(store_id.eq.lote92,store_id.is.null)';
      }

      const settingsFilter = store === 'vilarica'
        ? '/settings?store_id=eq.vilarica&limit=1'
        : '/settings?or=(store_id.eq.lote92,store_id.is.null)&limit=1';

      const [settingsData, hoursData, categories, products, optionals, promotions, neighborhoods, couriers, blackPromoStats] = await Promise.all([
        supabaseFetch(settingsFilter).catch(() => null),
        supabaseFetch('/operating_hours?order=day_of_week').catch(() => []),
        supabaseFetch(`/categories?order=order_index${catFilter}`).catch(() => []),
        supabaseFetch(`/products?order=name${prodFilter}`).catch(() => []),
        supabaseFetch(`/optionals?order=name${optFilter}`).catch(() => []),
        supabaseFetch('/promotions?order=created_at.desc').catch(() => []),
        supabaseFetch('/neighborhoods?order=name').catch(() => []),
        supabaseFetch('/couriers?order=name').catch(() => []),
        (BLACK_PROMO.enabled && store !== 'vilarica') ? getBlackPromoStats().catch(() => null) : Promise.resolve(null)
      ]);
      const publicBlackPromo = blackPromoStats ? {
        enabled: blackPromoStats.enabled,
        sold: blackPromoStats.sold,
        remaining: blackPromoStats.remaining,
        limit: blackPromoStats.limit,
        maxPerPerson: blackPromoStats.maxPerPerson,
        isSoldOut: blackPromoStats.isSoldOut,
        serverTime: blackPromoStats.serverTime,
        startTime: blackPromoStats.startTime
      } : null;
      return respond(200, {
        data: {
          settings: Array.isArray(settingsData) ? settingsData[0] : settingsData,
          hours: hoursData || [],
          categories: categories || [],
          products: products || [],
          optionals: optionals || [],
          promotions: promotions || [],
          neighborhoods: neighborhoods || [],
          couriers: couriers || [],
          black_promo: publicBlackPromo
        }
      });
    }

    // -------------------------------------------------------
    // GET BLACK PROMO STATS (Contador leve em tempo real)
    // -------------------------------------------------------
    if (method === 'GET' && path === 'get-black-promo-stats') {
      const stats = await getBlackPromoStats();
      return respond(200, {
        data: {
          enabled: stats.enabled,
          sold: stats.sold,
          remaining: stats.remaining,
          limit: stats.limit,
          maxPerPerson: stats.maxPerPerson,
          isSoldOut: stats.isSoldOut,
          serverTime: stats.serverTime,
          startTime: stats.startTime
        }
      });
    }

    // -------------------------------------------------------
    // GET SETTINGS
    // -------------------------------------------------------
    if (method === 'GET' && path === 'get-settings') {
      const store = event.queryStringParameters?.store;
      const settingsUrl = store === 'vilarica'
        ? '/settings?store_id=eq.vilarica&limit=1'
        : '/settings?or=(store_id.eq.lote92,store_id.is.null)&limit=1';
      const data = await supabaseFetch(settingsUrl);
      return respond(200, { data: Array.isArray(data) ? data[0] : data });
    }

    // -------------------------------------------------------
    // UPDATE SETTINGS
    // -------------------------------------------------------
    if (method === 'POST' && path === 'update-settings') {
      const { id, ...fields } = body;
      const targetStore = fields.store_id === 'vilarica' ? 'vilarica' : 'lote92';
      fields.store_id = targetStore;
      fields.updated_at = new Date().toISOString();

      const findUrl = targetStore === 'vilarica'
        ? '/settings?store_id=eq.vilarica&limit=1'
        : '/settings?or=(store_id.eq.lote92,store_id.is.null)&limit=1';
      const existing = await supabaseFetch(findUrl).catch(() => []);
      const existingId = Array.isArray(existing) && existing[0]?.id ? existing[0].id : null;

      if (existingId) {
        const data = await supabaseFetch(`/settings?id=eq.${existingId}`, {
          method: 'PATCH',
          body: JSON.stringify(fields)
        });
        return respond(200, { data: Array.isArray(data) ? data[0] : data });
      } else {
        const data = await supabaseFetch('/settings', {
          method: 'POST',
          body: JSON.stringify(fields)
        });
        return respond(200, { data: Array.isArray(data) ? data[0] : data });
      }
    }

    // -------------------------------------------------------
    // ADMIN LOGIN
    // -------------------------------------------------------
    if (method === 'POST' && path === 'admin-login') {
      const { password } = body;
      if (!password) return respond(400, { error: 'Senha não informada.' });

      // Tenta via RPC primeiro
      try {
        const rpcResult = await supabaseRpc('verify_admin_password', { input_password: password });
        if (typeof rpcResult === 'boolean') {
          if (rpcResult) {
            return respond(200, { success: true });
          } else {
            return respond(401, { error: 'Senha incorreta.' });
          }
        }
      } catch {}

      // Fallback: verifica via coluna admin_password_hash na tabela settings
      const settingsData = await supabaseFetch('/settings?limit=1');
      const settings = Array.isArray(settingsData) ? settingsData[0] : settingsData;
      const storedHash = settings?.admin_password_hash;

      if (!storedHash) {
        return respond(500, { error: 'Senha admin não configurada no banco de dados.' });
      }

      const saltedHash = await hashPassword(password);
      const rawHash = await hashPasswordRaw(password);
      const storedLower = String(storedHash).trim().toLowerCase();

      const isValid = password === storedHash ||
                      rawHash.toLowerCase() === storedLower ||
                      saltedHash.toLowerCase() === storedLower;

      if (isValid) {
        return respond(200, { success: true });
      } else {
        return respond(401, { error: 'Senha incorreta.' });
      }
    }

    // -------------------------------------------------------
    // GET CATEGORIES
    // -------------------------------------------------------
    if (method === 'GET' && path === 'get-categories') {
      const store = event.queryStringParameters?.store;
      let filter = '';
      if (store === 'vilarica') filter = '&store_id=eq.vilarica';
      else if (store === 'lote92') filter = '&or=(store_id.eq.lote92,store_id.is.null)';
      const data = await supabaseFetch(`/categories?order=order_index${filter}`);
      return respond(200, { data });
    }

    // -------------------------------------------------------
    // SAVE CATEGORY
    // -------------------------------------------------------
    if (method === 'POST' && path === 'save-category') {
      const cat = body;
      const cleanPayload = {
        name: String(cat.name || '').trim(),
        slug: String(cat.slug || cat.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''),
        order_index: Number(cat.order_index) || 0,
        is_active: cat.is_active !== false
      };
      if (cat.store_id) cleanPayload.store_id = cat.store_id;
      let data;
      if (cat.id && /^[0-9a-f-]{36}$/i.test(cat.id)) {
        data = await supabaseFetch(`/categories?id=eq.${cat.id}`, {
          method: 'PATCH', body: JSON.stringify(cleanPayload)
        });
        if (!data || (Array.isArray(data) && data.length === 0)) {
          data = await supabaseFetch('/categories', {
            method: 'POST', body: JSON.stringify({ id: cat.id, ...cleanPayload })
          });
        }
      } else {
        data = await supabaseFetch('/categories', {
          method: 'POST', body: JSON.stringify(cleanPayload)
        });
      }
      return respond(200, { data: Array.isArray(data) ? data[0] : data });
    }

    // -------------------------------------------------------
    // DELETE CATEGORY
    // -------------------------------------------------------
    if (method === 'DELETE' && path === 'delete-category') {
      const { id } = body;
      await supabaseFetch(`/categories?id=eq.${id}`, { method: 'DELETE' });
      return respond(200, { success: true });
    }

    // -------------------------------------------------------
    // GET PRODUCTS
    // -------------------------------------------------------
    if (method === 'GET' && path === 'get-products') {
      const store = event.queryStringParameters?.store;
      let filter = '';
      if (store === 'vilarica') filter = '&store_id=eq.vilarica';
      else if (store === 'lote92') filter = '&or=(store_id.eq.lote92,store_id.is.null)';
      const data = await supabaseFetch(`/products?order=order_index${filter}`);
      return respond(200, { data });
    }

    // -------------------------------------------------------
    // SAVE PRODUCT
    // -------------------------------------------------------
    if (method === 'POST' && path === 'save-product') {
      const prod = body;
      const isExistingUuid = prod.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(prod.id);
      
      // Valida e resolve category_id
      let categoryId = prod.category_id || null;
      if (categoryId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(categoryId)) {
        const LEGACY_MAP = {
          'cat-promo': 'promocoes-do-boy',
          'cat-acomp': 'acompanhamentos-do-boy',
          'cat-pao': 'pao-de-alho-do-boy-degusta',
          'cat-adic': 'adicional',
          'cat-burguer': 'boy-degusta-burguer',
          'cat-brasa': 'boy-degusta-na-brasa',
          'cat-beirute': 'beirute-boy-degusta',
          'cat-batata': 'batatas-boy-degusta',
          'cat-bebidas': 'bebidas-do-boy'
        };
        const targetSlug = LEGACY_MAP[categoryId] || categoryId;
        try {
          const cats = await supabaseFetch(`/categories?slug=eq.${targetSlug}&limit=1`);
          if (Array.isArray(cats) && cats[0]?.id) {
            categoryId = cats[0].id;
          } else {
            const allCats = await supabaseFetch('/categories?limit=1');
            categoryId = allCats[0]?.id || null;
          }
        } catch {
          categoryId = null;
        }
      }

      const cleanPayload = {
        name: String(prod.name || '').trim(),
        store_id: prod.store_id || 'lote92',
        category_id: categoryId,
        description: prod.description ? String(prod.description).trim() : '',
        price: (prod.price !== null && prod.price !== undefined && prod.price !== '') ? Number(prod.price) : null,
        image_url: prod.image_url ? String(prod.image_url).trim() : null,
        is_available: prod.is_available !== false,
        is_active: prod.is_active !== false,
        is_promo: Boolean(prod.is_promo),
        promo_days: Array.isArray(prod.promo_days) ? prod.promo_days : [],
        promo_price: (prod.promo_price !== null && prod.promo_price !== undefined && prod.promo_price !== '') ? Number(prod.promo_price) : null,
        promo_label: prod.promo_label ? String(prod.promo_label).trim() : null,
        monday_price: (prod.monday_price !== null && prod.monday_price !== undefined && prod.monday_price !== '') ? Number(prod.monday_price) : null,
        sales_channel: prod.sales_channel ? String(prod.sales_channel).trim() : 'todos',
        customization_type: prod.customization_type ? String(prod.customization_type).trim() : 'none',
        customization_label: prod.customization_label ? String(prod.customization_label).trim() : null,
        customization_max_qty: (prod.customization_max_qty !== null && prod.customization_max_qty !== undefined && prod.customization_max_qty !== '') ? Number(prod.customization_max_qty) : 1,
        customization_min_qty: (prod.customization_min_qty !== null && prod.customization_min_qty !== undefined && prod.customization_min_qty !== '') ? Number(prod.customization_min_qty) : 1,
        customization_options: Array.isArray(prod.customization_options) ? prod.customization_options : [],
        burger_type: prod.burger_type ? String(prod.burger_type).trim() : null,
        sales_channel: prod.sales_channel ? String(prod.sales_channel).trim() : 'todos',
        order_index: Number(prod.order_index) || 0,
        updated_at: new Date().toISOString()
      };

      let data;
      try {
        if (isExistingUuid) {
          data = await supabaseFetch(`/products?id=eq.${prod.id}`, {
            method: 'PATCH', body: JSON.stringify(cleanPayload)
          });
        } else {
          data = await supabaseFetch('/products', {
            method: 'POST', body: JSON.stringify(cleanPayload)
          });
        }
      } catch (err) {
        console.warn('Falha ao salvar produto completo no Supabase, tentando com campos seguros preservando promoção:', err.message);
        const safePayload = {
          name: cleanPayload.name,
          category_id: cleanPayload.category_id,
          description: cleanPayload.description,
          price: cleanPayload.price,
          image_url: cleanPayload.image_url,
          is_available: cleanPayload.is_available,
          is_active: cleanPayload.is_active,
          is_promo: cleanPayload.is_promo,
          promo_days: cleanPayload.promo_days,
          promo_price: cleanPayload.promo_price,
          promo_label: cleanPayload.promo_label,
          monday_price: cleanPayload.monday_price,
          customization_type: cleanPayload.customization_type,
          customization_label: cleanPayload.customization_label,
          customization_max_qty: cleanPayload.customization_max_qty,
          customization_min_qty: cleanPayload.customization_min_qty,
          customization_options: cleanPayload.customization_options,
          burger_type: cleanPayload.burger_type,
          sales_channel: cleanPayload.sales_channel,
          order_index: cleanPayload.order_index,
          updated_at: cleanPayload.updated_at
        };
        try {
          if (isExistingUuid) {
            data = await supabaseFetch(`/products?id=eq.${prod.id}`, {
              method: 'PATCH', body: JSON.stringify(safePayload)
            });
          } else {
            data = await supabaseFetch('/products', {
              method: 'POST', body: JSON.stringify(safePayload)
            });
          }
        } catch (err2) {
          console.warn('Tentando salvar com promo_days serializado:', err2.message);
          safePayload.promo_days = JSON.stringify(cleanPayload.promo_days || []);
          if (isExistingUuid) {
            data = await supabaseFetch(`/products?id=eq.${prod.id}`, {
              method: 'PATCH', body: JSON.stringify(safePayload)
            });
          } else {
            data = await supabaseFetch('/products', {
              method: 'POST', body: JSON.stringify(safePayload)
            });
          }
        }
      }
      return respond(200, { data: Array.isArray(data) ? data[0] : data });
    }

    // -------------------------------------------------------
    // DELETE PRODUCT
    // -------------------------------------------------------
    if (method === 'DELETE' && path === 'delete-product') {
      const { id } = body;
      await supabaseFetch(`/products?id=eq.${id}`, { method: 'DELETE' });
      return respond(200, { success: true });
    }

    // -------------------------------------------------------
    // GET OPTIONALS
    // -------------------------------------------------------
    if (method === 'GET' && path === 'get-optionals') {
      const store = event.queryStringParameters?.store;
      let filter = '';
      if (store === 'vilarica') filter = '&store_id=eq.vilarica';
      else if (store === 'lote92') filter = '&or=(store_id.eq.lote92,store_id.is.null)';
      const data = await supabaseFetch(`/optionals?order=order_index${filter}`);
      return respond(200, { data });
    }

    // -------------------------------------------------------
    // SAVE OPTIONAL
    // -------------------------------------------------------
    if (method === 'POST' && path === 'save-optional') {
      const opt = body;
      let data;
      const isExistingUuid = opt.id && /^[0-9a-f-]{36}$/i.test(opt.id);

      try {
        if (isExistingUuid) {
          data = await supabaseFetch(`/optionals?id=eq.${opt.id}`, {
            method: 'PATCH', body: JSON.stringify(opt)
          });
        } else {
          const { id, ...payload } = opt;
          data = await supabaseFetch('/optionals', {
            method: 'POST', body: JSON.stringify(payload)
          });
        }
      } catch (err) {
        console.warn('Falha ao salvar adicional completo no Supabase, tentando campos padrão:', err.message);
        const safePayload = {
          name: opt.name,
          price: opt.price,
          is_active: opt.is_active !== false,
          order_index: opt.order_index || 0
        };
        if (isExistingUuid) {
          data = await supabaseFetch(`/optionals?id=eq.${opt.id}`, {
            method: 'PATCH', body: JSON.stringify(safePayload)
          });
        } else {
          data = await supabaseFetch('/optionals', {
            method: 'POST', body: JSON.stringify(safePayload)
          });
        }
      }
      return respond(200, { data: Array.isArray(data) ? data[0] : data });
    }

    // -------------------------------------------------------
    // DELETE OPTIONAL
    // -------------------------------------------------------
    if (method === 'DELETE' && path === 'delete-optional') {
      const { id } = body;
      await supabaseFetch(`/optionals?id=eq.${id}`, { method: 'DELETE' });
      return respond(200, { success: true });
    }

    // -------------------------------------------------------
    // GET PROMOTIONS
    // -------------------------------------------------------
    if (method === 'GET' && path === 'get-promotions') {
      const data = await supabaseFetch('/promotions?order=created_at.desc');
      return respond(200, { data });
    }

    // -------------------------------------------------------
    // SAVE PROMOTION
    // -------------------------------------------------------
    if (method === 'POST' && path === 'save-promotion') {
      const promo = body;
      let data;
      if (promo.id && /^[0-9a-f-]{36}$/i.test(promo.id)) {
        data = await supabaseFetch(`/promotions?id=eq.${promo.id}`, {
          method: 'PATCH', body: JSON.stringify(promo)
        });
      } else {
        const { id, ...payload } = promo;
        data = await supabaseFetch('/promotions', {
          method: 'POST', body: JSON.stringify(payload)
        });
      }
      return respond(200, { data: Array.isArray(data) ? data[0] : data });
    }

    // -------------------------------------------------------
    // DELETE PROMOTION
    // -------------------------------------------------------
    if (method === 'DELETE' && path === 'delete-promotion') {
      const { id } = body;
      await supabaseFetch(`/promotions?id=eq.${id}`, { method: 'DELETE' });
      return respond(200, { success: true });
    }

    // -------------------------------------------------------
    // GET ORDERS
    // -------------------------------------------------------
    if (method === 'GET' && path === 'get-orders') {
      const limit = Number(event.queryStringParameters?.limit) || 150;
      const store = event.queryStringParameters?.store;
      let ordersUrl = `/orders?select=*,order_items(*)&order=created_at.desc&limit=${limit}`;
      if (store === 'vilarica') {
        ordersUrl += `&store_id=eq.vilarica`;
      } else if (store === 'lote92') {
        ordersUrl += `&or=(store_id.eq.lote92,store_id.is.null)`;
      }
      const data = await supabaseFetch(ordersUrl);
      return respond(200, { data });
    }

    // -------------------------------------------------------
    // CREATE ORDER
    // -------------------------------------------------------
    if (method === 'POST' && path === 'create-order') {
      const { items, ...orderData } = body;

      // Validação da Promoção Black do Boy (apenas para pedidos online delivery/pickup, não trava lançamento de mesa/balcão no PDV)
      const isPosTableOrCounter = orderData.order_type === 'mesa' || orderData.order_type === 'balcao';
      if (!isPosTableOrCounter && BLACK_PROMO.enabled && (orderData.store_id || 'lote92') === BLACK_PROMO.storeId) {
        const promoQtyInOrder = Array.isArray(items)
          ? items.reduce((sum, item) => sum + (isBlackPromoItem(item) ? (Number(item.quantity) || 1) : 0), 0)
          : 0;

        if (BLACK_PROMO.exclusiveMode) {
          const hasNonPromoItem = Array.isArray(items) && items.some(item => !isBlackPromoItem(item));
          if (hasNonPromoItem) {
            return respond(400, { error: 'Hoje está disponível apenas o combo BLACK DO BOY COMBO 4 BURGUER (sem bebidas ou adicionais).' });
          }
          if (promoQtyInOrder === 0) {
            return respond(400, { error: 'Adicione o combo BLACK DO BOY COMBO 4 BURGUER para finalizar seu pedido!' });
          }
        }

        if (promoQtyInOrder > 0) {
          if (Date.now() < getBlackPromoStartTs()) {
            return respond(400, { error: 'A promoção Black do Boy começa hoje às 16:00! Aguarde o cronômetro zerar para pedir.' });
          }

          if (promoQtyInOrder > BLACK_PROMO.maxPerPerson) {
            return respond(400, { error: `Limite máximo de ${BLACK_PROMO.maxPerPerson} combos por pessoa atingido neste pedido.` });
          }

          const stats = await getBlackPromoStats();
          if (stats.remaining <= 0) {
            return respond(400, { error: 'Promoção esgotada! Todos os 150 combos já foram pedidos hoje.' });
          }
          if (promoQtyInOrder > stats.remaining) {
            return respond(400, { error: `Restam apenas ${stats.remaining} combo(s) da promoção disponível(is) no momento!` });
          }

          const phoneKey = normalizePhoneKey(orderData.customer_phone);
          if (phoneKey) {
            const alreadyOrdered = stats.byPhone[phoneKey] || 0;
            if (alreadyOrdered + promoQtyInOrder > BLACK_PROMO.maxPerPerson) {
              const canStillOrder = Math.max(0, BLACK_PROMO.maxPerPerson - alreadyOrdered);
              if (canStillOrder === 0) {
                return respond(400, { error: `Este WhatsApp já atingiu o limite máximo de ${BLACK_PROMO.maxPerPerson} combos da promoção hoje.` });
              }
              return respond(400, { error: `Este WhatsApp já pediu ${alreadyOrdered} combo(s) hoje. Você pode pedir no máximo mais ${canStillOrder} combo(s).` });
            }
          }
        }
      }

      // Obtém o maior order_number atual no banco para calcular o próximo sequencial
      // IMPORTANTE: filtra NULLs direto na query (?not.is=null) para evitar que o PostgreSQL
      // coloque NULL primeiro no ORDER BY ... DESC, zerando o contador para #0001.
      let nextOrderNumber = 1;
      try {
        const lastOrders = await supabaseFetch('/orders?select=order_number&order_number=not.is.null&order=order_number.desc&limit=20');
        if (Array.isArray(lastOrders) && lastOrders.length > 0) {
          const validNums = lastOrders
            .map(o => Number(o.order_number))
            .filter(n => !isNaN(n) && n > 0);
          const maxOrderNumber = validNums.length > 0 ? Math.max(...validNums) : 0;
          nextOrderNumber = maxOrderNumber + 1;
        }
        // Se o banco retornou vazio (sem pedidos válidos), nextOrderNumber fica em 1 — ok para banco novo.
      } catch (e) {
        console.warn('Erro ao consultar maior order_number:', e);
        // Fallback: usa o order_number enviado pelo cliente (se válido) ou timestamp
        const clientNum = Number(orderData.order_number);
        nextOrderNumber = (clientNum > 0) ? clientNum : Math.floor(Date.now() / 1000) % 10000;
      }

      // Normaliza payment_method para atender ao check constraint do PostgreSQL
      let paymentMethod = 'pix';
      if (orderData.payment_method) {
        const pm = String(orderData.payment_method).toLowerCase().trim();
        if (pm.includes('pix')) paymentMethod = 'pix';
        else if (pm.includes('dinheiro')) paymentMethod = 'dinheiro';
        else if (pm.includes('credito') || pm.includes('crédito')) paymentMethod = 'cartao_credito';
        else if (pm.includes('debito') || pm.includes('débito')) paymentMethod = 'cartao_debito';
        else if (pm.includes('cartao') || pm.includes('cartão')) paymentMethod = 'cartao';
        else if (pm.includes('pendente')) paymentMethod = 'pendente';
      }

      // Normaliza order_type
      let orderType = 'delivery';
      if (orderData.order_type) {
        const ot = String(orderData.order_type).toLowerCase().trim();
        if (ot === 'retirada' || ot === 'pickup') orderType = 'pickup';
        else if (ot === 'mesa') orderType = 'mesa';
        else if (ot === 'balcao' || ot === 'balcão') orderType = 'balcao';
      }

      // Constrói payload limpo e seguro para a tabela orders
      const cleanOrderPayload = {
        order_number: nextOrderNumber,
        store_id: orderData.store_id || 'lote92',
        customer_name: String(orderData.customer_name || 'Cliente').trim(),
        customer_phone: String(orderData.customer_phone || '').trim(),
        order_type: orderType,
        status: orderData.status || 'novo',
        delivery_address: orderData.delivery_address || null,
        payment_method: paymentMethod,
        change_for: (orderData.change_for !== null && orderData.change_for !== undefined && orderData.change_for !== '') ? Number(orderData.change_for) : null,
        subtotal: Number(orderData.subtotal) || 0,
        delivery_fee: Number(orderData.delivery_fee) || 0,
        total: Number(orderData.total) || 0,
        notes: orderData.notes ? String(orderData.notes).trim() : null,
        table_number: (orderData.table_number !== null && orderData.table_number !== undefined && orderData.table_number !== '') ? Number(orderData.table_number) : null,
        courier_name: orderData.courier_name ? String(orderData.courier_name).trim() : null,
        created_at: orderData.created_at || new Date().toISOString(),
        updated_at: new Date().toISOString()
      };

      // Só envia user_id se for um UUID válido E se o usuário existir na tabela users.
      // Caso contrário, omite para evitar violação da FK "orders_user_id_fkey".
      if (orderData.user_id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderData.user_id)) {
        try {
          const userCheck = await supabaseFetch(`/users?id=eq.${orderData.user_id}&select=id&limit=1`);
          if (Array.isArray(userCheck) && userCheck.length > 0) {
            cleanOrderPayload.user_id = orderData.user_id;
          } else {
            console.warn(`[create-order] user_id ${orderData.user_id} não encontrado na tabela users. Pedido será criado sem vínculo de usuário.`);
          }
        } catch (userCheckErr) {
          console.warn('[create-order] Falha ao verificar user_id, omitindo para evitar erro de FK:', userCheckErr.message);
        }
      }

      // Loop de inserção com até 5 tentativas e resolução de concorrência/colisão de order_number
      let insertedOrders = null;
      let lastInsertErr = null;
      for (let attempt = 1; attempt <= 5; attempt++) {
        try {
          cleanOrderPayload.order_number = nextOrderNumber;
          insertedOrders = await supabaseFetch('/orders', {
            method: 'POST',
            body: JSON.stringify(cleanOrderPayload)
          });
          if (insertedOrders) break;
        } catch (err) {
          lastInsertErr = err;
          console.warn(`Tentativa ${attempt}/5 de inserir pedido falhou (${err.message}). Recalculando order_number...`);
          try {
            // Filtra NULLs na query para evitar o bug de NULL FIRST no PostgreSQL
            const freshOrders = await supabaseFetch('/orders?select=order_number&order_number=not.is.null&order=order_number.desc&limit=20');
            if (Array.isArray(freshOrders) && freshOrders.length > 0) {
              const nums = freshOrders.map(o => Number(o.order_number)).filter(n => !isNaN(n) && n > 0);
              const maxNum = nums.length > 0 ? Math.max(...nums) : 0;
              nextOrderNumber = Math.max(maxNum + 1, nextOrderNumber + 1);
            } else {
              nextOrderNumber = nextOrderNumber + 1;
            }
          } catch {
            nextOrderNumber = nextOrderNumber + Math.floor(Math.random() * 5) + 1;
          }
          await new Promise(r => setTimeout(r, 100 * attempt));
        }
      }

      if (!insertedOrders) {
        throw new Error(`Falha ao registrar pedido no banco de dados: ${lastInsertErr?.message || 'Erro de conexão com banco'}`);
      }

      const insertedOrder = Array.isArray(insertedOrders) ? insertedOrders[0] : insertedOrders;

      if (insertedOrder?.id && items?.length > 0) {
        try {
          const orderItems = items.map(item => {
            let choicesList = item.combo_choices || [];
            if (typeof choicesList === 'string') {
              try { choicesList = JSON.parse(choicesList); } catch { choicesList = []; }
            }

            let autoNotes = [];
            if (item.flavor || item.custom_flavor) autoNotes.push(`Sabor: ${item.flavor || item.custom_flavor}`);
            if (choicesList && choicesList.length > 0) {
              const str = choicesList.map(c => typeof c === 'string' ? c : `${c.qty || 1}x ${c.name || ''}`).filter(Boolean).join(', ');
              if (str) autoNotes.push(`Escolhas: ${str}`);
            }
            if (item.burger_version === 'duplo') autoNotes.push('Versão: DUPLO');
            // Adicionais: salva os nomes nas notas como fallback legível
            const optList = item.optionals || [];
            if (Array.isArray(optList) && optList.length > 0) {
              const optStr = optList.map(o => typeof o === 'string' ? o : (o.name || '')).filter(Boolean).join(', ');
              if (optStr) autoNotes.push(`Adicionais: ${optStr}`);
            }
            if (item.notes) autoNotes.push(item.notes);

            return {
              order_id: insertedOrder.id,
              product_id: /^[0-9a-f-]{36}$/i.test(item.id) ? item.id : null,
              product_name: item.name || item.product_name,
              unit_price: Number(item.price || item.unit_price) || 0,
              quantity: Number(item.quantity) || 1,
              subtotal: Number(item.subtotal) || ((Number(item.price || item.unit_price) || 0) * (Number(item.quantity) || 1)),
              optionals: item.optionals || [],
              notes: autoNotes.join(' | ') || item.notes || '',
              is_combo: Boolean(item.is_combo || choicesList.length > 0),
              combo_choices: choicesList,
              flavor: item.flavor || item.custom_flavor || null,
              burger_version: item.burger_version || null
            };
          });
          const insertedItems = await supabaseFetch('/order_items', {
            method: 'POST', body: JSON.stringify(orderItems)
          });
          insertedOrder.items = insertedItems || items;
          insertedOrder.order_items = insertedOrder.items;
        } catch (itemErr) {
          console.warn('Falha ao salvar itens detalhados do pedido, tentando itens simplificados com notas:', itemErr.message);
          try {
            const simpleItems = items.map(item => {
              let autoNotes = [];
              if (item.flavor || item.custom_flavor) autoNotes.push(`Sabor: ${item.flavor || item.custom_flavor}`);
              if (item.combo_choices) {
                let cc = item.combo_choices;
                if (typeof cc === 'string') { try { cc = JSON.parse(cc); } catch { cc = []; } }
                if (Array.isArray(cc) && cc.length > 0) {
                  const str = cc.map(c => typeof c === 'string' ? c : `${c.qty || 1}x ${c.name || ''}`).filter(Boolean).join(', ');
                  if (str) autoNotes.push(`Escolhas: ${str}`);
                }
              }
              if (item.burger_version === 'duplo') autoNotes.push('Versão: DUPLO');
              // Adicionais no fallback simplificado
              const optList = item.optionals || [];
              if (Array.isArray(optList) && optList.length > 0) {
                const optStr = optList.map(o => typeof o === 'string' ? o : (o.name || '')).filter(Boolean).join(', ');
                if (optStr) autoNotes.push(`Adicionais: ${optStr}`);
              }
              if (item.notes) autoNotes.push(item.notes);

              return {
                order_id: insertedOrder.id,
                product_name: item.name || item.product_name || 'Item',
                unit_price: Number(item.price || item.unit_price) || 0,
                quantity: Number(item.quantity) || 1,
                subtotal: Number(item.subtotal) || 0,
                notes: autoNotes.join(' | ')
              };
            });
            await supabaseFetch('/order_items', { method: 'POST', body: JSON.stringify(simpleItems) });
            insertedOrder.items = items;
            insertedOrder.order_items = items;
          } catch {}
        }
      }

      return respond(200, { data: insertedOrder });
    }

    // -------------------------------------------------------
    // UPDATE ORDER STATUS
    // -------------------------------------------------------
    if (method === 'POST' && path === 'update-order') {
      const { id, status, payment_method, courier_name } = body;
      const payload = { status, updated_at: new Date().toISOString() };
      if (payment_method) payload.payment_method = payment_method;
      if (courier_name !== undefined) payload.courier_name = courier_name;
      const data = await supabaseFetch(`/orders?id=eq.${id}`, {
        method: 'PATCH', body: JSON.stringify(payload)
      });
      return respond(200, { data: Array.isArray(data) ? data[0] : data });
    }

    // -------------------------------------------------------
    // DELETE ORDERS (limpeza)
    // -------------------------------------------------------
    if (method === 'DELETE' && path === 'delete-orders') {
      const { ids } = body;
      if (ids && ids.length > 0) {
        // Deleta itens dos pedidos primeiro
        await supabaseFetch(`/order_items?order_id=in.(${ids.join(',')})`, { method: 'DELETE' });
        await supabaseFetch(`/orders?id=in.(${ids.join(',')})`, { method: 'DELETE' });
      } else {
        // Deleta todos
        await supabaseFetch('/order_items?id=neq.00000000-0000-0000-0000-000000000000', { method: 'DELETE' });
        await supabaseFetch('/orders?id=neq.00000000-0000-0000-0000-000000000000', { method: 'DELETE' });
      }
      return respond(200, { success: true });
    }

    // -------------------------------------------------------
    // GET NEIGHBORHOODS
    // -------------------------------------------------------
    if (method === 'GET' && path === 'get-neighborhoods') {
      const data = await supabaseFetch('/neighborhoods?order=name');
      return respond(200, { data });
    }

    // -------------------------------------------------------
    // SAVE NEIGHBORHOOD
    // -------------------------------------------------------
    if (method === 'POST' && path === 'save-neighborhood') {
      const n = body;
      const cleanPayload = {
        name: String(n.name || '').trim(),
        delivery_fee: Number(n.delivery_fee) || 0,
        delivery_time_min: Number(n.delivery_time_min) || 60,
        is_active: n.is_active !== false
      };
      let data;
      if (n.id && /^[0-9a-f-]{36}$/i.test(n.id)) {
        data = await supabaseFetch(`/neighborhoods?id=eq.${n.id}`, {
          method: 'PATCH', body: JSON.stringify(cleanPayload)
        });
        if (!data || (Array.isArray(data) && data.length === 0)) {
          data = await supabaseFetch('/neighborhoods', {
            method: 'POST', body: JSON.stringify({ id: n.id, ...cleanPayload })
          });
        }
      } else {
        data = await supabaseFetch('/neighborhoods', {
          method: 'POST', body: JSON.stringify(cleanPayload)
        });
      }
      return respond(200, { data: Array.isArray(data) ? data[0] : data });
    }

    // -------------------------------------------------------
    // DELETE NEIGHBORHOOD
    // -------------------------------------------------------
    if (method === 'DELETE' && path === 'delete-neighborhood') {
      const { id } = body;
      await supabaseFetch(`/neighborhoods?id=eq.${id}`, { method: 'DELETE' });
      return respond(200, { success: true });
    }

    // -------------------------------------------------------
    // GET COURIERS
    // -------------------------------------------------------
    if (method === 'GET' && path === 'get-couriers') {
      const data = await supabaseFetch('/couriers?order=name');
      return respond(200, { data });
    }

    // -------------------------------------------------------
    // SAVE COURIER
    // -------------------------------------------------------
    if (method === 'POST' && path === 'save-courier') {
      const c = body;
      const cleanPayload = {
        name: String(c.name || '').trim(),
        phone: String(c.phone || '').trim(),
        is_active: c.is_active !== false
      };
      let data;
      if (c.id && /^[0-9a-f-]{36}$/i.test(c.id)) {
        data = await supabaseFetch(`/couriers?id=eq.${c.id}`, {
          method: 'PATCH', body: JSON.stringify(cleanPayload)
        });
        if (!data || (Array.isArray(data) && data.length === 0)) {
          data = await supabaseFetch('/couriers', {
            method: 'POST', body: JSON.stringify({ id: c.id, ...cleanPayload })
          });
        }
      } else {
        data = await supabaseFetch('/couriers', {
          method: 'POST', body: JSON.stringify(cleanPayload)
        });
      }
      return respond(200, { data: Array.isArray(data) ? data[0] : data });
    }

    // -------------------------------------------------------
    // DELETE COURIER
    // -------------------------------------------------------
    if (method === 'DELETE' && path === 'delete-courier') {
      const { id } = body;
      await supabaseFetch(`/couriers?id=eq.${id}`, { method: 'DELETE' });
      return respond(200, { success: true });
    }

    // -------------------------------------------------------
    // GET CASH CLOSINGS
    // -------------------------------------------------------
    if (method === 'GET' && path === 'get-cash-closings') {
      const data = await supabaseFetch('/cash_closings?order=closed_at.desc');
      return respond(200, { data });
    }

    // -------------------------------------------------------
    // SAVE CASH CLOSING
    // -------------------------------------------------------
    if (method === 'POST' && path === 'save-cash-closing') {
      const c = body;
      let data;
      if (c.id && /^[0-9a-f-]{36}$/i.test(c.id)) {
        data = await supabaseFetch(`/cash_closings?id=eq.${c.id}`, {
          method: 'PATCH', body: JSON.stringify(c)
        });
      } else {
        const { id, ...payload } = c;
        data = await supabaseFetch('/cash_closings', {
          method: 'POST', body: JSON.stringify(payload)
        });
      }
      return respond(200, { data: Array.isArray(data) ? data[0] : data });
    }

    // -------------------------------------------------------
    // GET OPERATING HOURS
    // -------------------------------------------------------
    if (method === 'GET' && path === 'get-hours') {
      const data = await supabaseFetch('/operating_hours?order=day_of_week');
      return respond(200, { data });
    }

    // -------------------------------------------------------
    // UPDATE OPERATING HOURS
    // -------------------------------------------------------
    if (method === 'POST' && path === 'update-hours') {
      const { hours } = body;
      const data = await supabaseFetch('/operating_hours', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify(hours)
      });
      return respond(200, { data });
    }

    // -------------------------------------------------------
    // UPLOAD IMAGE
    // -------------------------------------------------------
    if (method === 'POST' && path === 'upload-image') {
      const { base64, fileName, mimeType } = body;
      if (!base64 || !fileName) return respond(400, { error: 'base64 e fileName são obrigatórios.' });
      const publicUrl = await uploadToStorage(base64, fileName, mimeType);
      return respond(200, { url: publicUrl });
    }

    // -------------------------------------------------------
    // GET PROFILES (users)
    // -------------------------------------------------------
    if (method === 'GET' && path === 'get-user-by-phone') {
      const { phone } = event.queryStringParameters || {};
      const data = await supabaseFetch(`/profiles?phone=eq.${phone}&limit=1`);
      return respond(200, { data: Array.isArray(data) ? data[0] : data });
    }

    if (method === 'POST' && path === 'save-user') {
      const user = body;
      let data;
      if (user.id && /^[0-9a-f-]{36}$/i.test(user.id)) {
        data = await supabaseFetch(`/profiles?id=eq.${user.id}`, {
          method: 'PATCH', body: JSON.stringify(user)
        });
      } else {
        const { id, ...payload } = user;
        data = await supabaseFetch('/profiles', {
          method: 'POST', body: JSON.stringify(payload)
        });
      }
      return respond(200, { data: Array.isArray(data) ? data[0] : data });
    }

    // -------------------------------------------------------
    // DAY PROMOTIONS
    // -------------------------------------------------------
    if (method === 'GET' && path === 'get-day-promotions') {
      const data = await supabaseFetch('/day_promotions');
      return respond(200, { data });
    }

    if (method === 'POST' && path === 'save-day-promotion') {
      const promo = body;
      let data;
      if (promo.id && /^[0-9a-f-]{36}$/i.test(promo.id)) {
        data = await supabaseFetch(`/day_promotions?id=eq.${promo.id}`, {
          method: 'PATCH', body: JSON.stringify(promo)
        });
      } else {
        const { id, ...payload } = promo;
        data = await supabaseFetch('/day_promotions', {
          method: 'POST', body: JSON.stringify(payload)
        });
      }
      return respond(200, { data: Array.isArray(data) ? data[0] : data });
    }

    if (method === 'DELETE' && path === 'delete-day-promotion') {
      const { id } = body;
      await supabaseFetch(`/day_promotions?id=eq.${id}`, { method: 'DELETE' });
      return respond(200, { success: true });
    }

    return respond(404, { error: `Ação desconhecida: ${path}` });

  } catch (err) {
    console.error('[API Error]', err);
    return respond(500, { error: err.message || 'Erro interno do servidor.' });
  }
};
