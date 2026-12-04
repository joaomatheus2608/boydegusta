/**
 * BOYDEGUSTA - LANDING / PÁGINA DE APRESENTAÇÃO
 * Controla status da loja em tempo real, expansão de horários e compartilhamento.
 */
document.addEventListener('DOMContentLoaded', async () => {
  const dom = {
    welcomeStatusIndicator: document.getElementById('welcomeStatusIndicator'),
    btnToggleHours: document.getElementById('btnToggleHours'),
    hoursAccordionContent: document.getElementById('hoursAccordionContent'),
    hoursArrow: document.getElementById('hoursArrow'),
    btnShareRestaurant: document.getElementById('btnShareRestaurant'),
    appToastNotification: document.getElementById('appToastNotification')
  };

  function showToast(message) {
    if (!dom.appToastNotification) return;
    dom.appToastNotification.innerHTML = `<span>${message}</span>`;
    dom.appToastNotification.classList.add('show');
    setTimeout(() => {
      dom.appToastNotification.classList.remove('show');
    }, 3000);
  }

  // Obter configurações do banco ou fallback
  let settings = null;
  let operatingHours = [];

  try {
    if (window.db) {
      const [s, h] = await Promise.all([
        window.db.getSettings(),
        window.db.getOperatingHours()
      ]);
      settings = s;
      operatingHours = h;
    }
  } catch (e) {
    console.warn('Usando dados locais para horário da loja');
  }

  function updateStoreStatus() {
    let isOpen = true;

    if (settings && settings.store_status_mode === 'force_open') {
      isOpen = true;
    } else if (settings && settings.store_status_mode === 'force_closed') {
      isOpen = false;
    } else {
      // Automático: Segunda a Domingo, 18:00 às 23:00
      const now = new Date();
      const currentDay = now.getDay();
      const currentMinutes = now.getHours() * 60 + now.getMinutes();

      const dayConfig = operatingHours.find(h => h.day_of_week === currentDay) || {
        is_open: true,
        open_time: '18:00',
        close_time: '23:00'
      };

      if (!dayConfig.is_open) {
        isOpen = false;
      } else {
        const [openH, openM] = (window.BLACK_PROMO_CONFIG?.enabled ? '16:00' : (dayConfig.open_time || '18:00')).split(':').map(Number);
        const [closeH, closeM] = (dayConfig.close_time || '23:00').split(':').map(Number);
        const openMin = openH * 60 + (openM || 0);
        const closeMin = closeH * 60 + (closeM || 0);
        isOpen = currentMinutes >= openMin && currentMinutes <= closeMin;
      }
    }

    const openTimeLabel = window.BLACK_PROMO_CONFIG?.enabled ? '16:00' : '18:00';
    if (dom.welcomeStatusIndicator) {
      dom.welcomeStatusIndicator.className = `welcome-status-text ${isOpen ? 'is-open' : 'is-closed'}`;
      dom.welcomeStatusIndicator.innerHTML = `
        <span class="status-indicator-dot"></span>
        <span>${isOpen ? '<i class="fi fi-sr-circle" style="color: #22c55e; font-size: 0.75em;"></i> Aberto agora • Fecha às 23:00' : `<i class="fi fi-sr-circle" style="color: #ef4444; font-size: 0.75em;"></i> Abre hoje, às ${openTimeLabel}`}</span>
      `;
    }
  }

  updateStoreStatus();
  setInterval(updateStoreStatus, 60000);

  // Destaque da Promoção Black do Boy (Lote 92 aberta, Vila Rica fechada hoje)
  if (window.BLACK_PROMO_CONFIG && window.BLACK_PROMO_CONFIG.enabled) {
    const btnLote92 = document.getElementById('btnStoreLote92');
    const btnVilaRica = document.getElementById('btnStoreVilaRica');
    if (btnLote92) {
      const tag = btnLote92.querySelector('.store-select-tag');
      if (tag) {
        tag.innerHTML = `<span style="color:#fbbf24; font-weight:800;">🔥 BLACK DO BOY HOJE: 4 Burguers R$ 25 (às ${window.BLACK_PROMO_CONFIG.startHour || 18}h)</span>`;
      }
    }
    if (btnVilaRica && window.BLACK_PROMO_CONFIG.closeOtherStore) {
      btnVilaRica.style.opacity = '0.55';
      const tag = btnVilaRica.querySelector('.store-select-tag');
      if (tag) {
        tag.innerHTML = `<span style="color:#f87171; font-weight:700;">Fechada hoje • Promoção exclusiva no Lote 92</span>`;
      }
      btnVilaRica.addEventListener('click', (e) => {
        e.preventDefault();
        alert('A unidade Vila Rica está fechada hoje! A promoção Black do Boy (4 Hambúrgueres por R$ 25,00) acontece exclusivamente na unidade Lote 92 a partir das 16:00.');
      });
    }
  }

  // Toggle do menu de horários
  if (dom.btnToggleHours && dom.hoursAccordionContent) {
    dom.btnToggleHours.addEventListener('click', () => {
      const isShown = dom.hoursAccordionContent.style.display === 'block';
      dom.hoursAccordionContent.style.display = isShown ? 'none' : 'block';
      if (dom.hoursArrow) {
        dom.hoursArrow.textContent = isShown ? '▾' : '▴';
      }
    });
  }

  // Compartilhar cardápio
  if (dom.btnShareRestaurant) {
    dom.btnShareRestaurant.addEventListener('click', async () => {
      const shareData = {
        title: 'Hamburgueria Boy Degusta',
        text: 'Confira o cardápio e faça seu pedido na Boy Degusta!',
        url: window.location.href
      };
      if (navigator.share) {
        try {
          await navigator.share(shareData);
        } catch (err) {}
      } else {
        try {
          await navigator.clipboard.writeText(window.location.href);
          showToast('<i class="fi fi-sr-check-circle"></i> Link copiado para a área de transferência!');
        } catch {
          showToast('<i class="fi fi-sr-check-circle"></i> Link: ' + window.location.href);
        }
      }
    });
  }
});
