// Shared helper for the 局 -> 分局/处 -> 科组 picker. Option value is "division|section".
(function () {
  function opt(value, text) {
    var o = document.createElement('option');
    o.value = value;
    o.textContent = text;
    return o;
  }
  window.OrgPicker = {
    fill: function (select, org, unit, division, section) {
      var current = (division || '') + '|' + (section || '');
      select.textContent = '';
      select.appendChild(opt('|', '不指定分局 / 科组'));
      ((org || {})[unit] || []).forEach(function (div) {
        select.appendChild(opt(div.name + '|', div.name));
        div.sections.forEach(function (sec) {
          select.appendChild(opt(div.name + '|' + sec, div.name + ' / ' + sec));
        });
      });
      select.value = current;
      if (select.value !== current) select.value = '|';
      select.disabled = select.options.length <= 1;
    },
    parse: function (value) {
      var parts = String(value || '|').split('|');
      return { division: parts[0] || '', section: parts[1] || '' };
    },
    label: function (user) {
      return [user.division, user.section].filter(Boolean).join(' · ');
    },
  };
})();
