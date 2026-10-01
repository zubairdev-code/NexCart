document.addEventListener('DOMContentLoaded', function () {
  /* ---------- PWA: register service worker ---------- */
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('/sw.js').catch(function () { /* non-critical */ });
    });
  }

  /* ---------- AI shopping assistant ---------- */
  (function () {
    const widget = document.getElementById('chatWidget');
    const toggle = document.getElementById('chatToggle');
    const closeBtn = document.getElementById('chatClose');
    const form = document.getElementById('chatForm');
    const input = document.getElementById('chatInput');
    const messagesEl = document.getElementById('chatMessages');
    if (!widget || !toggle || !form) return;

    const HISTORY_KEY = 'veylo_chat_history';
    function loadHistory() {
      try { return JSON.parse(sessionStorage.getItem(HISTORY_KEY) || '[]'); } catch (e) { return []; }
    }
    function saveHistory(history) {
      sessionStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(-20)));
    }
    function appendMessage(role, text) {
      const div = document.createElement('div');
      div.className = 'chat-msg ' + role;
      div.textContent = text;
      messagesEl.appendChild(div);
      messagesEl.scrollTop = messagesEl.scrollHeight;
      return div;
    }

    let history = loadHistory();
    if (history.length === 0) {
      appendMessage('assistant', "Hi! I'm your shopping assistant. Ask me about products, shipping, or how to track an order.");
    } else {
      history.forEach((m) => appendMessage(m.role, m.content));
    }

    toggle.addEventListener('click', function () {
      widget.classList.add('open');
      input.focus();
    });
    closeBtn.addEventListener('click', function () { widget.classList.remove('open'); });

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      appendMessage('user', text);
      history.push({ role: 'user', content: text });
      saveHistory(history);

      const typingEl = appendMessage('typing', 'Typing…');

      try {
        const res = await fetch('/api/chat/message', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: text, history: history.slice(-12) })
        });
        const data = await res.json();
        typingEl.remove();
        appendMessage('assistant', data.reply || "Sorry, I couldn't respond just now.");
        history.push({ role: 'assistant', content: data.reply || '' });
        saveHistory(history);
      } catch (err) {
        typingEl.remove();
        appendMessage('assistant', "Sorry, I couldn't reach the server. Please try again.");
      }
    });
  })();

  /* ---------- Show/hide password toggle (login/register) ---------- */
  document.querySelectorAll('[data-toggle-password]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var input = document.getElementById(btn.getAttribute('data-toggle-password'));
      if (!input) return;
      var showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      var icon = btn.querySelector('i');
      icon.classList.toggle('fa-eye', showing);
      icon.classList.toggle('fa-eye-slash', !showing);
    });
  });

  /* ---------- Auto-dismiss flash toasts ---------- */
  document.querySelectorAll('.flash-toast').forEach(function (el, idx) {
    setTimeout(function () {
      el.style.transition = 'opacity .3s ease';
      el.style.opacity = '0';
      setTimeout(function () { el.remove(); }, 300);
    }, 3500 + idx * 300);
  });

  /* ---------- Live search suggestions ---------- */
  const searchInput = document.getElementById('searchInput');
  const suggestionsBox = document.getElementById('searchSuggestions');
  if (searchInput && suggestionsBox) {
    let debounceTimer;
    searchInput.addEventListener('input', function () {
      clearTimeout(debounceTimer);
      const q = searchInput.value.trim();
      if (!q) { suggestionsBox.classList.remove('show'); suggestionsBox.innerHTML = ''; return; }
      debounceTimer = setTimeout(function () {
        fetch('/products/search-suggestions?q=' + encodeURIComponent(q))
          .then(function (r) { return r.json(); })
          .then(function (items) {
            if (!items.length) { suggestionsBox.classList.remove('show'); suggestionsBox.innerHTML = ''; return; }
            suggestionsBox.innerHTML = items.map(function (p) {
              const img = (p.images && p.images[0]) || 'https://placehold.co/60x60?text=V';
              const price = p.discountPrice ? p.discountPrice : p.price;
              return '<a class="search-suggestion-item" href="/products/' + p.slug + '">' +
                '<img src="' + img + '" onerror="this.src=\'https://placehold.co/60x60?text=V\'" />' +
                '<span>' + p.name + '</span><span style="margin-left:auto;font-weight:700;">$' + Number(price).toFixed(2) + '</span></a>';
            }).join('');
            suggestionsBox.classList.add('show');
          })
          .catch(function () {});
      }, 250);
    });
    document.addEventListener('click', function (e) {
      if (!suggestionsBox.contains(e.target) && e.target !== searchInput) {
        suggestionsBox.classList.remove('show');
      }
    });
  }

  /* ---------- Quantity selectors (data-qty-input inside .qty-selector) ---------- */
  document.querySelectorAll('.qty-selector').forEach(function (box) {
    const input = box.querySelector('input');
    const max = parseInt(input.getAttribute('max')) || 999;
    box.querySelector('.qty-minus').addEventListener('click', function () {
      input.value = Math.max(1, (parseInt(input.value) || 1) - 1);
    });
    box.querySelector('.qty-plus').addEventListener('click', function () {
      input.value = Math.min(max, (parseInt(input.value) || 1) + 1);
    });
  });

  /* ---------- Product detail: color/size variant selection ---------- */
  const pdRoot = document.getElementById('productDetailRoot');
  if (pdRoot) {
    let variants = [];
    try { variants = JSON.parse(pdRoot.getAttribute('data-variants') || '[]'); } catch (e) {}
    let colorImages = [];
    try { colorImages = JSON.parse(pdRoot.getAttribute('data-color-images') || '[]'); } catch (e) {}
    const defaultImage = pdRoot.getAttribute('data-default-image') || '';
    const baseStock = parseInt(pdRoot.getAttribute('data-base-stock')) || 0;
    const colorInput = document.getElementById('selectedColor');
    const sizeInput = document.getElementById('selectedSize');
    const stockPill = document.getElementById('stockPill');
    const qtyInput = document.getElementById('qtyInput');
    const addBtn = document.getElementById('addToCartBtn');
    const buyBtn = document.getElementById('buyNowBtn');

    function currentStock() {
      if (!variants.length) return baseStock;
      const match = variants.find(function (v) {
        return (v.color || '') === (colorInput.value || '') && (v.size || '') === (sizeInput.value || '');
      });
      return match ? match.stock : 0;
    }

    function refreshStockUI() {
      const stock = currentStock();
      qtyInput.max = Math.max(1, stock);
      if (parseInt(qtyInput.value) > stock) qtyInput.value = Math.max(1, stock);
      stockPill.className = 'stock-pill ' + (stock <= 0 ? 'stock-out' : stock <= 5 ? 'stock-low' : 'stock-in');
      stockPill.textContent = stock <= 0 ? 'Out of stock' : (stock <= 5 ? 'Only ' + stock + ' left' : 'In stock');
      const disable = stock <= 0;
      if (addBtn) addBtn.disabled = disable;
      if (buyBtn) buyBtn.disabled = disable;
    }

    // Swaps the big photo (and highlights the matching thumbnail, if that picture is also
    // in the gallery) to whichever image was set for the chosen color — falls back to the
    // product's default photo for any color that doesn't have its own.
    function updateImageForColor(color) {
      const mainImg = document.getElementById('mainImage');
      if (!mainImg) return;
      const match = colorImages.find(function (ci) { return (ci.color || '').toLowerCase() === (color || '').toLowerCase(); });
      const targetSrc = (match && match.image) || defaultImage;
      if (targetSrc) mainImg.src = targetSrc;
      document.querySelectorAll('.pd-thumbs img').forEach(function (t) {
        t.classList.toggle('active', t.getAttribute('src') === targetSrc);
      });
    }

    document.querySelectorAll('.option-swatch[data-color]').forEach(function (sw) {
      sw.addEventListener('click', function () {
        document.querySelectorAll('.option-swatch[data-color]').forEach(function (s) { s.classList.remove('selected'); });
        sw.classList.add('selected');
        colorInput.value = sw.getAttribute('data-color');
        refreshStockUI();
        updateImageForColor(colorInput.value);
      });
    });
    if (colorImages.length && colorInput.value) updateImageForColor(colorInput.value);
    document.querySelectorAll('.option-chip[data-size]').forEach(function (chip) {
      chip.addEventListener('click', function () {
        document.querySelectorAll('.option-chip[data-size]').forEach(function (c) { c.classList.remove('selected'); });
        chip.classList.add('selected');
        sizeInput.value = chip.getAttribute('data-size');
        refreshStockUI();
      });
    });

    refreshStockUI();

    if (buyBtn) {
      buyBtn.addEventListener('click', function () {
        document.getElementById('addToCartForm').submit();
      });
    }
  }

  /* ---------- Mobile dashboard sidebar toggle ---------- */
  const sidebarToggle = document.getElementById('sidebarToggle');
  const dashSidebar = document.getElementById('dashSidebar');
  if (sidebarToggle && dashSidebar) {
    sidebarToggle.addEventListener('click', function () { dashSidebar.classList.toggle('open'); });
  }

  /* ---------- Print buttons ---------- */
  document.querySelectorAll('[data-print]').forEach(function (btn) {
    btn.addEventListener('click', function () { window.print(); });
  });

  /* ---------- Confirm-before-delete forms ---------- */
  document.querySelectorAll('form[data-confirm]').forEach(function (form) {
    form.addEventListener('submit', function (e) {
      if (!confirm(form.getAttribute('data-confirm'))) e.preventDefault();
    });
  });

  /* ---------- Product comparison ---------- */
  const COMPARE_KEY = 'veylo_compare';
  const COMPARE_MAX = 4;

  function getCompareList() {
    try { return JSON.parse(localStorage.getItem(COMPARE_KEY) || '[]'); } catch (e) { return []; }
  }
  function setCompareList(list) {
    localStorage.setItem(COMPARE_KEY, JSON.stringify(list));
    renderCompareBar();
    syncToggleButtons();
  }

  function syncToggleButtons() {
    const list = getCompareList().map((x) => x.id);
    document.querySelectorAll('[data-compare-id]').forEach(function (btn) {
      btn.classList.toggle('active', list.indexOf(btn.getAttribute('data-compare-id')) !== -1);
    });
  }

  function renderCompareBar() {
    let bar = document.getElementById('compareBar');
    const list = getCompareList();

    if (!bar) {
      if (!list.length) return;
      bar = document.createElement('div');
      bar.id = 'compareBar';
      bar.className = 'compare-bar';
      bar.innerHTML = '<div class="container compare-bar-inner">' +
        '<div class="compare-bar-items" id="compareBarItems"></div>' +
        '<a href="#" id="compareBarGo" class="btn btn-brand btn-sm">Compare</a>' +
        '<button type="button" id="compareBarClear" class="btn btn-link btn-sm text-white">Clear</button>' +
        '</div>';
      document.body.appendChild(bar);
      document.getElementById('compareBarClear').addEventListener('click', function () { setCompareList([]); });
    }

    if (!list.length) { bar.classList.remove('visible'); return; }

    const itemsEl = document.getElementById('compareBarItems');
    itemsEl.innerHTML = list.map(function (item) {
      return '<span class="compare-bar-chip">' + item.name.slice(0, 22) +
        '<button type="button" data-remove="' + item.id + '"><i class="fa-solid fa-xmark"></i></button></span>';
    }).join('');
    itemsEl.querySelectorAll('[data-remove]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setCompareList(getCompareList().filter((x) => x.id !== btn.getAttribute('data-remove')));
      });
    });

    const goBtn = document.getElementById('compareBarGo');
    goBtn.href = '/products/compare?ids=' + list.map((x) => x.id).join(',');
    goBtn.classList.toggle('disabled', list.length < 2);

    bar.classList.add('visible');
  }

  document.querySelectorAll('[data-compare-id]').forEach(function (btn) {
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      const id = btn.getAttribute('data-compare-id');
      const name = btn.getAttribute('data-compare-name') || 'Product';
      let list = getCompareList();
      if (list.some((x) => x.id === id)) {
        list = list.filter((x) => x.id !== id);
      } else {
        if (list.length >= COMPARE_MAX) {
          alert('You can compare up to ' + COMPARE_MAX + ' products at a time.');
          return;
        }
        list.push({ id: id, name: name });
      }
      setCompareList(list);
    });
  });

  renderCompareBar();
  syncToggleButtons();

  /* ---------- Frequently bought together ---------- */
  const fbtChecks = document.querySelectorAll('.fbt-check');
  const fbtTotalEl = document.getElementById('fbtTotal');
  const fbtAddAllBtn = document.getElementById('fbtAddAll');

  function recalcFbtTotal() {
    if (!fbtTotalEl) return;
    const basePrice = parseFloat(fbtTotalEl.getAttribute('data-base-price'));
    const symbol = fbtTotalEl.getAttribute('data-currency') || '$';
    let total = basePrice;
    fbtChecks.forEach((c) => { if (c.checked) total += parseFloat(c.getAttribute('data-price')); });
    fbtTotalEl.textContent = symbol + total.toFixed(2);
  }
  fbtChecks.forEach((c) => c.addEventListener('change', recalcFbtTotal));

  if (fbtAddAllBtn) {
    fbtAddAllBtn.addEventListener('click', async function () {
      fbtAddAllBtn.disabled = true;
      fbtAddAllBtn.textContent = 'Adding…';
      const ids = [fbtAddAllBtn.getAttribute('data-product-id')];
      fbtChecks.forEach((c) => { if (c.checked) ids.push(c.getAttribute('data-id')); });

      try {
        for (const id of ids) {
          const fd = new URLSearchParams();
          fd.set('productId', id);
          fd.set('quantity', '1');
          await fetch('/cart/add', { method: 'POST', body: fd, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
        }
        window.location.href = '/cart';
      } catch (e) {
        fbtAddAllBtn.disabled = false;
        fbtAddAllBtn.textContent = 'Add selected to cart';
        alert('Something went wrong adding those items. Please try again.');
      }
    });
  }

  /* ---------- Live password-strength checklist ---------- */
  // Attach to any <input type="password"> with data-strength-for="<hintElementId>". The hint
  // element just needs an empty <ul> inside it with four <li data-rule="length|letter|number|special">
  // items — see partials/password-hint.ejs.
  document.querySelectorAll('input[data-strength-for]').forEach(function (input) {
    const hint = document.getElementById(input.getAttribute('data-strength-for'));
    if (!hint) return;
    function check() {
      const v = input.value;
      const rules = {
        length: v.length >= 8,
        letter: /[A-Za-z]/.test(v),
        number: /[0-9]/.test(v),
        special: /[^A-Za-z0-9]/.test(v)
      };
      Object.keys(rules).forEach(function (key) {
        const li = hint.querySelector('[data-rule="' + key + '"]');
        if (li) li.classList.toggle('rule-met', rules[key]);
      });
    }
    input.addEventListener('input', check);
    check();
  });

  /* ---------- Live dashboard notifications (poll, not websockets — works on serverless hosting) ---------- */
  (function () {
    const bell = document.getElementById('notifBell');
    const badge = document.getElementById('notifBadge');
    if (!bell || !badge) return; // only on dashboard pages

    let since = new Date().toISOString();
    let wrap = null;

    function toast(n) {
      if (!wrap) {
        wrap = document.createElement('div');
        wrap.className = 'notif-toast-wrap';
        document.body.appendChild(wrap);
      }
      const el = document.createElement('div');
      el.className = 'notif-toast';
      el.textContent = n.message;
      el.addEventListener('click', function () { if (n.link) window.location.href = n.link; });
      wrap.appendChild(el);
      setTimeout(function () { el.remove(); }, 8000);
    }

    async function poll() {
      try {
        const res = await fetch('/api/notifications/poll?after=' + encodeURIComponent(since));
        if (!res.ok) return;
        const data = await res.json();
        badge.textContent = data.unread > 99 ? '99+' : String(data.unread);
        badge.style.display = data.unread > 0 ? 'flex' : 'none';
        (data.items || []).forEach(toast);
        since = data.now;
      } catch (e) { /* offline / server hiccup — try again next tick */ }
    }
    poll();
    setInterval(poll, 20000);
  })();

  /* ---------- "We're hiring" popup ---------- */

  (function () {
    const modalEl = document.getElementById('hiringModal');
    if (!modalEl || typeof bootstrap === 'undefined') return;

    const infoView = document.getElementById('hiringInfoView');
    const applyForm = document.getElementById('hiringApplyForm');
    const backBtn = document.getElementById('hiringBackBtn');
    const modal = new bootstrap.Modal(modalEl);

    // Show once per browser tab session — reappears next visit/session, but won't
    // nag on every single page navigation within the same session.
    const SEEN_KEY = 'veylo_hiring_popup_seen';
    if (!sessionStorage.getItem(SEEN_KEY)) {
      setTimeout(function () {
        modal.show();
        sessionStorage.setItem(SEEN_KEY, '1');
      }, 1200);
    }

    const postingIdInput = document.getElementById('hiringPostingId');
    const applyingFor = document.getElementById('hiringApplyingFor');
    document.querySelectorAll('.hiring-apply-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        postingIdInput.value = btn.getAttribute('data-id');
        applyingFor.textContent = btn.getAttribute('data-title');
        infoView.style.display = 'none';
        applyForm.style.display = 'block';
        const nameField = applyForm.querySelector('input[name="name"]');
        if (nameField) nameField.focus();
      });
    });
    if (backBtn) {
      backBtn.addEventListener('click', function () {
        applyForm.style.display = 'none';
        infoView.style.display = 'block';
      });
    }
  })();
});
