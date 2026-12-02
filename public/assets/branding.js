(function () {
  'use strict';

  var brand = null;
  var pendingPage = null;

  function pageFromDom() {
    var page = document.documentElement.getAttribute('data-brand-page');
    return page ? String(page).trim() : '';
  }

  function applyTitle() {
    if (!brand || !pendingPage) return;
    document.title = brand.systemName + ' · ' + pendingPage;
  }

  function setText(selector, value) {
    if (!value) return;
    document.querySelectorAll(selector).forEach(function (node) {
      node.textContent = value;
    });
  }

  function apply(next) {
    brand = next;
    if (!brand || !brand.systemName) return;

    var page = pendingPage || pageFromDom();
    if (page) {
      pendingPage = page;
      applyTitle();
    }

    setText('[data-brand="orgName"]', brand.orgName);
    setText('[data-brand="orgNameEn"]', brand.orgNameEn);
    setText('[data-brand="systemName"]', brand.systemName);

    document.querySelectorAll('[data-brand="footer"]').forEach(function (node) {
      node.textContent = '© ' + new Date().getFullYear() + ' ' + brand.orgNameEn + ' · 仅限授权人员使用';
    });

    if (brand.logoUrl) {
      document.querySelectorAll('[data-brand-logo]').forEach(function (img) {
        img.src = brand.logoUrl;
      });
      document.querySelectorAll('[data-brand-favicon]').forEach(function (link) {
        link.href = brand.logoUrl;
      });
    }
    if (brand.sealUrl) {
      document.querySelectorAll('[data-brand-seal]').forEach(function (img) {
        img.src = brand.sealUrl;
      });
    }
  }

  window.LSPDBranding = {
    get data() {
      return brand;
    },
    apply: apply,
    setTitle: function (page) {
      pendingPage = page ? String(page) : '';
      if (brand) applyTitle();
    },
  };

  function load() {
    return fetch('/api/branding', {
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
    })
      .then(function (response) {
        return response.ok ? response.json() : null;
      })
      .then(function (data) {
        if (data) apply(data);
        document.dispatchEvent(new CustomEvent('branding:ready'));
      })
      .catch(function () {
        document.dispatchEvent(new CustomEvent('branding:ready'));
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', load);
  } else {
    load();
  }
})();
