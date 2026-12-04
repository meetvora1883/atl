/**
 * Global Searchable Dropdown – Portal Edition (with searchable toggle)
 * 
 * Supports a `searchable` option (default: true). When false, the search input is hidden.
 */
(function(window, document) {
  'use strict';

  function getEl(id) { return document.getElementById(id); }

  function debounce(fn, delay) {
    let timer = null;
    return function(...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), delay);
    };
  }

  function createDropdown(options) {
    const {
      id,
      placeholder = 'Select...',
      emptyText = 'No options',
      onSelect = null,
      initialValue = null,
      items = [],
      labelKey = 'label',
      valueKey = 'value',
      minWidth = 200,
      searchable = true,  // NEW: whether to show search input
    } = options;

    console.log(`[Dropdown] Creating dropdown with id: "${id}"`);

    let selectedValue = initialValue;
    let currentItems = items;
    let filteredItems = [];
    let searchTerm = '';
    let isOpen = false;
    let selectedIndex = -1;

    let container, labelEl, hiddenInput, panel, searchInput, listContainer, emptyEl, searchWrap;
    let resizeListener = null;
    let scrollListener = null;
    let outsideClickListener = null;

    function getLabel(value) {
      const item = currentItems.find(i => i[valueKey] === value);
      return item ? item[labelKey] : value;
    }

    function renderList(itemsToRender) {
      listContainer.innerHTML = '';
      if (!itemsToRender.length) {
        emptyEl.style.display = 'block';
        listContainer.style.display = 'none';
        panel.style.minHeight = '60px';
        return;
      }
      emptyEl.style.display = 'none';
      listContainer.style.display = 'block';
      panel.style.minHeight = '';

      itemsToRender.forEach((item, index) => {
        const div = document.createElement('div');
        div.className = 'hc-dropdown-item';
        if (selectedValue === item[valueKey]) div.classList.add('selected');
        if (item.disabled) div.classList.add('disabled');
        div.dataset.value = item[valueKey];
        div.dataset.index = index;
        if (item.data) div.dataset.data = JSON.stringify(item.data);

        if (item.icon) {
          const icon = document.createElement('i');
          icon.className = item.icon;
          div.appendChild(icon);
        } else if (item.avatar) {
          const img = document.createElement('img');
          img.src = item.avatar;
          img.className = 'hc-dropdown-avatar';
          div.appendChild(img);
        }

        const textSpan = document.createElement('span');
        textSpan.textContent = item[labelKey];
        div.appendChild(textSpan);

        if (item.suffix) {
          const suffix = document.createElement('span');
          suffix.className = 'hc-dropdown-suffix';
          suffix.textContent = item.suffix;
          div.appendChild(suffix);
        }

        div.addEventListener('click', function(e) {
          e.stopPropagation();
          const val = this.dataset.value;
          const data = this.dataset.data ? JSON.parse(this.dataset.data) : null;
          selectItem(val, data);
        });

        listContainer.appendChild(div);
      });
    }

    function filterItems() {
      const q = searchTerm.trim().toLowerCase();
      if (!q) {
        filteredItems = currentItems;
      } else {
        filteredItems = currentItems.filter(item =>
          String(item[labelKey]).toLowerCase().includes(q)
        );
      }
      renderList(filteredItems);
      selectedIndex = -1;
      listContainer.querySelectorAll('.hc-dropdown-item').forEach(el => el.classList.remove('highlighted'));
    }

    function selectItem(value, data) {
      selectedValue = value;
      if (hiddenInput) hiddenInput.value = value || '';
      const labelItem = currentItems.find(i => i[valueKey] === value);
      labelEl.innerHTML = `<span>${labelItem ? labelItem[labelKey] : (value || placeholder)}</span><i class="bi bi-chevron-down"></i>`;
      listContainer.querySelectorAll('.hc-dropdown-item').forEach(el => {
        el.classList.toggle('selected', el.dataset.value === String(value));
      });
      close();
      if (typeof onSelect === 'function') {
        onSelect(value, data || (labelItem ? labelItem.data : null));
      }
    }

    function positionPanel() {
      if (!isOpen || !panel) return;

      panel.style.setProperty('display', 'flex', 'important');
      panel.style.visibility = 'visible';
      panel.style.opacity = '1';

      panel.offsetHeight;

      const rect = labelEl.getBoundingClientRect();
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;

      const panelRect = panel.getBoundingClientRect();
      const panelHeight = panelRect.height || 60;
      const panelWidth = Math.max(rect.width, minWidth);

      const spaceBelow = viewportHeight - rect.bottom;
      const spaceAbove = rect.top;
      const flip = (spaceBelow < panelHeight + 10) && (spaceAbove > panelHeight + 10);

      panel.style.width = panelWidth + 'px';

      let left = rect.left;
      if (left + panelWidth > viewportWidth - 10) {
        left = viewportWidth - panelWidth - 10;
      }
      if (left < 10) {
        left = 10;
      }
      panel.style.left = Math.round(left) + 'px';

      if (flip) {
        panel.style.top = Math.round(rect.top - panelHeight - 4) + 'px';
        panel.style.transformOrigin = 'bottom center';
      } else {
        panel.style.top = Math.round(rect.bottom + 4) + 'px';
        panel.style.transformOrigin = 'top center';
      }

      console.log('[Dropdown] Positioned:', {
        left: panel.style.left,
        top: panel.style.top,
        width: panelWidth,
        height: panelHeight,
        flip,
        rect,
        panelRect,
      });

      const computed = window.getComputedStyle(panel);
      console.log('[Dropdown] Panel computed style:', {
        display: computed.display,
        visibility: computed.visibility,
        opacity: computed.opacity,
        zIndex: computed.zIndex,
        position: computed.position,
        top: computed.top,
        left: computed.left,
        width: computed.width,
        height: computed.height,
      });

      const isActuallyVisible = panelRect.width > 0 && panelRect.height > 0 &&
                                panelRect.bottom > 0 && panelRect.right > 0 &&
                                panelRect.top < viewportHeight && panelRect.left < viewportWidth;
      console.log('[Dropdown] Panel is actually visible in viewport?', isActuallyVisible);
      if (!isActuallyVisible) {
        console.warn('[Dropdown] Panel not visible – possible CSS issue or off-screen');
      }
    }

    function open() {
      console.log('[Dropdown] open() called');
      if (isOpen) {
        console.log('[Dropdown] Already open');
        return;
      }

      isOpen = true;
      panel.style.setProperty('display', 'flex', 'important');
      panel.style.visibility = 'visible';
      panel.style.opacity = '1';
      container.classList.add('open');

      requestAnimationFrame(() => {
        positionPanel();
      });

      // Focus logic – if searchable, focus search; otherwise, focus the label to keep keyboard nav
      if (searchable && window.innerWidth > 768 && searchInput) {
        setTimeout(() => {
          searchInput.focus();
          searchInput.select();
        }, 100);
      } else if (!searchable) {
        // Focus the label so keyboard navigation (arrow keys) works on the list
        setTimeout(() => labelEl.focus(), 100);
      }

      if (!resizeListener) {
        resizeListener = debounce(() => positionPanel(), 80);
        window.addEventListener('resize', resizeListener);
      }
      if (!scrollListener) {
        scrollListener = debounce(() => positionPanel(), 80);
        window.addEventListener('scroll', scrollListener, true);
      }

      if (!outsideClickListener) {
        outsideClickListener = function(e) {
          if (isOpen && !container.contains(e.target) && !panel.contains(e.target)) {
            console.log('[Dropdown] Outside click – closing');
            close();
          }
        };
        document.addEventListener('click', outsideClickListener);
      }
    }

    function close() {
      console.log('[Dropdown] close() called');
      if (!isOpen) return;

      isOpen = false;
      panel.style.display = 'none';
      container.classList.remove('open');

      if (resizeListener) {
        window.removeEventListener('resize', resizeListener);
        resizeListener = null;
      }
      if (scrollListener) {
        window.removeEventListener('scroll', scrollListener, true);
        scrollListener = null;
      }
      if (outsideClickListener) {
        document.removeEventListener('click', outsideClickListener);
        outsideClickListener = null;
      }
    }

    function toggle() {
      console.log('[Dropdown] toggle() called');
      isOpen ? close() : open();
    }

    function buildDOM() {
      console.log('[Dropdown] buildDOM() for:', id);

      container = getEl(id);
      if (!container) {
        console.warn(`[Dropdown] Container #${id} not found.`);
        return null;
      }
      console.log('[Dropdown] Container found:', container);

      container.classList.add('hc-dropdown');
      container.innerHTML = '';

      labelEl = document.createElement('div');
      labelEl.className = 'hc-dropdown-label';
      labelEl.setAttribute('role', 'button');
      labelEl.setAttribute('tabindex', '0');
      labelEl.setAttribute('aria-haspopup', 'listbox');
      labelEl.innerHTML = `<span>${selectedValue ? getLabel(selectedValue) : placeholder}</span><i class="bi bi-chevron-down"></i>`;
      container.appendChild(labelEl);

      hiddenInput = document.createElement('input');
      hiddenInput.type = 'hidden';
      hiddenInput.name = id + '_value';
      hiddenInput.value = selectedValue || '';
      container.appendChild(hiddenInput);

      panel = document.createElement('div');
      panel.className = 'hc-dropdown-panel';
      panel.style.display = 'none';
      panel.style.position = 'fixed';
      panel.style.zIndex = '99999';
      panel.style.minWidth = minWidth + 'px';
      panel.style.left = 'auto';
      panel.style.right = 'auto';
      panel.style.top = 'auto';
      panel.style.bottom = 'auto';
      panel.style.visibility = 'visible';
      panel.style.opacity = '1';
      panel.style.minHeight = '50px';
      document.body.appendChild(panel);
      console.log('[Dropdown] Panel appended to body.', panel);

      // Search bar – hidden if not searchable
      searchWrap = document.createElement('div');
      searchWrap.className = 'hc-dropdown-search-wrap';
      if (!searchable) {
        searchWrap.style.display = 'none';
      }
      const searchIcon = document.createElement('i');
      searchIcon.className = 'bi bi-search';
      searchWrap.appendChild(searchIcon);
      searchInput = document.createElement('input');
      searchInput.type = 'text';
      searchInput.className = 'hc-dropdown-search';
      searchInput.placeholder = placeholder;
      searchInput.autocomplete = 'off';
      searchWrap.appendChild(searchInput);
      panel.appendChild(searchWrap);

      listContainer = document.createElement('div');
      listContainer.className = 'hc-dropdown-list';
      panel.appendChild(listContainer);

      emptyEl = document.createElement('div');
      emptyEl.className = 'hc-dropdown-empty';
      emptyEl.textContent = emptyText;
      emptyEl.style.display = 'none';
      emptyEl.style.padding = '12px';
      emptyEl.style.textAlign = 'center';
      emptyEl.style.color = 'var(--text-muted)';
      emptyEl.style.fontSize = '0.85rem';
      panel.appendChild(emptyEl);

      labelEl.addEventListener('click', toggle);
      labelEl.addEventListener('keydown', function(e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggle();
        }
      });

      if (searchable) {
        searchInput.addEventListener('input', function() {
          searchTerm = this.value;
          filterItems();
          if (!isOpen) open();
          if (isOpen) {
            requestAnimationFrame(() => positionPanel());
          }
        });
      }

      listContainer.addEventListener('keydown', function(e) {
        if (!isOpen) return;
        const items = listContainer.querySelectorAll('.hc-dropdown-item:not(.disabled)');
        if (!items.length) return;
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          selectedIndex = (selectedIndex + 1) % items.length;
          updateHighlight(items);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          selectedIndex = (selectedIndex - 1 + items.length) % items.length;
          updateHighlight(items);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (selectedIndex >= 0 && selectedIndex < items.length) {
            const item = items[selectedIndex];
            const value = item.dataset.value;
            const data = item.dataset.data ? JSON.parse(item.dataset.data) : null;
            selectItem(value, data);
          }
        } else if (e.key === 'Escape') {
          close();
        }
      });

      setItems(currentItems);
      if (selectedValue) setValue(selectedValue);

      console.log('[Dropdown] buildDOM() complete');
      return container;
    }

    function updateHighlight(items) {
      items.forEach((el, i) => {
        el.classList.toggle('highlighted', i === selectedIndex);
      });
      if (selectedIndex >= 0 && selectedIndex < items.length) {
        items[selectedIndex].scrollIntoView({ block: 'nearest' });
      }
    }

    // ---------- Public API ----------
    function setItems(newItems) {
      currentItems = newItems;
      if (selectedValue && !currentItems.some(i => i[valueKey] === selectedValue)) {
        selectedValue = null;
        if (hiddenInput) hiddenInput.value = '';
        labelEl.innerHTML = `<span>${placeholder}</span><i class="bi bi-chevron-down"></i>`;
      }
      filterItems();
      if (isOpen) {
        requestAnimationFrame(() => positionPanel());
      }
    }

    function setValue(value) {
      const item = currentItems.find(i => i[valueKey] === value);
      if (item) {
        selectItem(value, item.data);
      } else {
        selectedValue = null;
        if (hiddenInput) hiddenInput.value = '';
        labelEl.innerHTML = `<span>${placeholder}</span><i class="bi bi-chevron-down"></i>`;
        renderList(filteredItems);
      }
      if (isOpen) {
        requestAnimationFrame(() => positionPanel());
      }
    }

    function refresh() {
      filterItems();
      if (selectedValue) {
        const label = getLabel(selectedValue);
        labelEl.innerHTML = `<span>${label || placeholder}</span><i class="bi bi-chevron-down"></i>`;
      }
      if (isOpen) {
        requestAnimationFrame(() => positionPanel());
      }
    }

    function destroy() {
      close();
      if (panel && panel.parentNode) {
        panel.parentNode.removeChild(panel);
      }
      labelEl.removeEventListener('click', toggle);
      labelEl.removeEventListener('keydown', toggle);
      container.innerHTML = '';
    }

    function getValue() { return selectedValue; }

    buildDOM();

    return {
      setItems,
      setValue,
      refresh,
      destroy,
      getValue,
      _open: open,
      _close: close,
      _panel: panel,
    };
  }

  window.HyperCity = window.HyperCity || {};
  window.HyperCity.Dropdown = createDropdown;

  console.log('[Dropdown] Global HyperCity.Dropdown exposed.');
})(window, document);