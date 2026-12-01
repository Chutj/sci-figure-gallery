(() => {
  'use strict';
  const data = document.getElementById('gallery-data');
  if (!data) return;
  let raw;
  try { raw = JSON.parse(data.textContent); } catch { raw = []; }
  const candidateMode = data.dataset.mode === 'candidate';
  const publicMode = data.dataset.mode === 'public' || candidateMode;
  const publicHosts = (data.dataset.imageHosts || '').split(',').filter(Boolean);
  const tools = globalThis.GalleryTools;
  const safePath = value => {
    if (typeof value !== 'string') return '';
    if (!publicMode || candidateMode) return /^\/(?!\/)[^\\]*$/.test(value) ? value : '';
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
        && publicHosts.includes(url.host) ? value : '';
    } catch { return ''; }
  };
  const normalizeFigure = f => ({
    ...f, title: f.title || 'Untitled figure', primary: f.primary || 'Uncategorized',
    categories: Array.isArray(f.categories) ? f.categories.filter(v => typeof v === 'string') : [],
    sections: f.sections && typeof f.sections === 'object' ? f.sections : {},
    image: safePath(f.image), thumbnail: safePath(f.thumbnail),
    width: Number(f.width) > 0 ? Number(f.width) : 4,
    height: Number(f.height) > 0 ? Number(f.height) : 3,
  });
  const figures = (Array.isArray(raw) ? raw : []).map(normalizeFigure);
  const doiKey = value => {
    const doi = typeof value === 'string' ? value.trim() : '';
    return /^10\.\d{4,9}\/\S+$/.test(doi) ? doi.toLowerCase() : '';
  };
  const figuresByPaper = new Map();
  for (const figure of figures) {
    const doi = doiKey(figure.doi || figure.search_fields?.doi);
    if (!doi) continue;
    if (!figuresByPaper.has(doi)) figuresByPaper.set(doi, []);
    figuresByPaper.get(doi).push(figure);
  }
  const paperDOI = doiKey(new URL(window.location.href).searchParams.get('paper'));
  const browseFigures = paperDOI ? tools.inPaperOrder(figuresByPaper.get(paperDOI) || []) : figures;
  function paperURL(doi) {
    const url = new URL(tools.searchURL(window.location.href));
    url.searchParams.delete('figure');
    if (doi) url.searchParams.set('paper', doi);
    else url.searchParams.delete('paper');
    url.hash = '';
    return url.href;
  }
  document.body.classList.add('gallery-page');
  const query = document.getElementById('gallery-query');
  const category = document.getElementById('gallery-category');
  const focus = document.getElementById('gallery-focus');
  const sort = document.getElementById('gallery-sort');
  const grid = document.getElementById('gallery-grid');
  const dialog = document.getElementById('figure-detail');
  const image = document.getElementById('detail-image');
  const viewport = document.getElementById('detail-viewport');
  const count = document.getElementById('gallery-count');
  const searchError = document.getElementById('gallery-search-error');
  const searchURL = data.dataset.searchUrl;
  let searchLoaded = !searchURL, searchPending = false;
  const advancedPanel = document.getElementById('gallery-advanced');
  const advancedToggle = document.getElementById('gallery-advanced-toggle');
  function setAdvancedOpen(open) {
    advancedPanel.open = open;
    advancedToggle?.setAttribute('aria-expanded', String(open));
  }
  advancedToggle?.addEventListener('click', () => setAdvancedOpen(!advancedPanel.open));
  advancedPanel.addEventListener('toggle', () => advancedToggle?.setAttribute('aria-expanded', String(advancedPanel.open)));
  const advancedInputs = [...advancedPanel.querySelectorAll('[data-search-field]')];
  const searchControls = [['q', query], ['type', category], ['focus', focus], ['sort', sort],
    ...advancedInputs.map(input => [input.dataset.searchField === 'figure' ? 'panel' : input.dataset.searchField, input])];
  const searchValues = () => Object.fromEntries(searchControls.map(([key, control]) => [key, control.value.trim()]));
  function updateSearchURL() {
    const next = tools.searchURL(window.location.href, searchValues());
    if (next !== window.location.href) window.history.replaceState(window.history.state, '', next);
  }
  function restoreSearch() {
    const values = tools.readSearch(window.location.href);
    let changed = false;
    for (const [key, control] of searchControls) {
      let value = values[key];
      if (control.options && ![...control.options].some(option => option.value === value)) {
        value = control === sort ? 'library' : '';
      }
      if (control.value === value) continue;
      control.value = value;
      changed = true;
    }
    if (changed && advancedInputs.some(input => input.value.trim())) setAdvancedOpen(true);
    return changed;
  }
  const filters = document.getElementById('gallery-filters');
  const filtersToggle = document.getElementById('gallery-filters-toggle');
  const activeFilters = document.getElementById('gallery-active-filters');
  function updateFilterSummary() {
    const order = sort.value === 'library' ? '' : sort.selectedOptions[0]?.textContent;
    const labels = [category.value, focus.value, order].filter(Boolean);
    filtersToggle.textContent = labels.length ? `Filters (${labels.length})` : 'Filters';
    activeFilters.textContent = labels.join(' · ');
    activeFilters.hidden = !labels.length || filtersToggle.getAttribute('aria-expanded') === 'true';
  }
  function setFiltersOpen(open) {
    filters.classList.toggle('is-open', open);
    filtersToggle.setAttribute('aria-expanded', String(open));
    updateFilterSummary();
  }
  filtersToggle.addEventListener('click', () => setFiltersOpen(filtersToggle.getAttribute('aria-expanded') !== 'true'));
  const paletteCache = new Map();
  const paletteCopyLabel = 'Copy all colors';
  const loadDetail = tools.createDetailLoader(window.fetch.bind(window), window.location.href);
  const more = document.getElementById('gallery-more');
  const progress = document.getElementById('gallery-progress');
  const detailStatus = document.getElementById('detail-status');
  const detailRetry = document.getElementById('detail-retry');
  const detailBody = dialog.querySelector('.detail-body');
  const linkStatus = document.getElementById('gallery-link-status');
  const copyLink = document.getElementById('detail-copy-link');
  const copySearch = document.getElementById('gallery-copy-search');
  const copySearchStatus = document.getElementById('gallery-copy-search-status');
  const shareStatus = document.getElementById('detail-share-status');
  let shareTimer, searchCopyTimer;
  function showShareStatus(message) {
    if (!shareStatus) return;
    window.clearTimeout(shareTimer);
    shareStatus.textContent = message;
    if (message) shareTimer = window.setTimeout(() => { shareStatus.textContent = ''; }, 3000);
  }
  const cardButtons = new Map();
  const historyKey = '__sciFigureGallery';
  const historyOwner = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;
  function setLinkStatus(value) {
    if (linkStatus) { linkStatus.hidden = !value; linkStatus.textContent = value || ''; }
  }
  function clearDetailHistory(state) {
    const next = state && typeof state === 'object' ? {...state} : {};
    delete next[historyKey];
    return next;
  }
  function updateFigureURL(figure) {
    updateSearchURL();
    const next = tools.figureURL(window.location.href, figure.id);
    if (next === window.location.href) return;
    const state = clearDetailHistory(window.history.state);
    state[historyKey] = {owner: historyOwner, figure: figure.id};
    window.history.pushState(state, '', next);
  }
  function requestClose() {
    if (!dialog.open) return;
    const current = tools.resolveFigureLink(window.location.href, figures);
    const state = window.history.state?.[historyKey];
    if (current.status !== 'none') {
      if (state?.owner === historyOwner && state.figure === current.figure?.id) window.history.back();
      else window.history.replaceState(clearDetailHistory(window.history.state), '', tools.figureURL(window.location.href, null));
    }
    dialog.close();
  }
  function syncFigureFromURL() {
    const link = tools.resolveFigureLink(window.location.href, figures);
    setLinkStatus(link.status === 'unknown' ? 'This figure is not available in the current library. You can search the library below.' : '');
    if (link.status === 'found') {
      if (!dialog.open || pendingFigure?.id !== link.figure.id) openFigure(link.figure, cardButtons.get(link.figure.id), false);
    } else if (dialog.open) dialog.close();
  }
  window.addEventListener('popstate', () => {
    if (restoreSearch()) renderNow();
    syncFigureFromURL();
  });
  async function writeToClipboard(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
  copyLink?.addEventListener('click', async () => {
    const figure = pendingFigure;
    if (!figure || !dialog.open) return;
    const request = detailRequest;
    const link = tools.figureURL(window.location.href, figure.id);
    const message = await writeToClipboard(link) ? 'Link copied.' : 'Copy from address bar.';
    if (dialog.open && detailRequest === request) showShareStatus(message);
  });
  copySearch.addEventListener('click', async () => {
    const link = tools.figureURL(window.location.href, null);
    const copied = await writeToClipboard(link);
    if (link !== tools.figureURL(window.location.href, null)) return;
    clearTimeout(searchCopyTimer);
    copySearch.textContent = copied ? 'Copied' : 'Copy from address bar';
    copySearchStatus.textContent = copied ? 'Results link copied.' : 'Copy the results link from the address bar.';
    searchCopyTimer = setTimeout(() => {
      copySearch.textContent = 'Copy link';
      copySearchStatus.textContent = '';
    }, 3000);
  });
  let matches = [], shown = 0, searchTimer, detailRequest = 0, detailController, pendingFigure;
  let opener, activeFigure, zoom = 1, pendingLayout = 0;
  const text = (id, value) => { document.getElementById(id).textContent = value || ''; };
  const meta = figure => [figure.journal, figure.year, tools.formatFigureReference(figure.figure)].filter(Boolean).join(' · ') || 'Source information unavailable';
  function detailMeta(figure) {
    const labels = tools.browsingCategories(figure);
    const source = meta(figure);
    return labels.length ? source + ': ' + labels.join(' · ') : source;
  }
  if (paperDOI) {
    const firstFigure = browseFigures[0];
    const doi = document.getElementById('gallery-paper-doi');
    doi.textContent = paperDOI;
    doi.href = `https://doi.org/${paperDOI}`;
    document.getElementById('gallery-clear-paper').href = paperURL('');
    document.getElementById('gallery-paper-filter').hidden = false;
    sort.options[0].textContent = 'Figure order';
    if (firstFigure) {
      text('gallery-paper-meta', [firstFigure.journal, firstFigure.year].filter(Boolean).join(' · ') + ' · ');
      if (firstFigure.paper) text('gallery-paper-title', firstFigure.paper);
      else loadDetail(firstFigure).then(figure => {
        if (figure.paper) text('gallery-paper-title', figure.paper);
      }).catch(() => {});
    }
  }
  const categories = [...new Set(browseFigures.flatMap(f => tools.browsingCategories(f)))].sort();
  categories.forEach(name => {
    const option = document.createElement('option');
    option.value = name;
    option.textContent = name;
    (tools.categoryGroup(name) === 'type' ? category : focus).append(option);
  });
  function updateFacet(select, counts, allLabel) {
    for (const option of select.options) {
      const total = counts.get(option.value) || 0;
      option.textContent = `${option.value || allLabel} (${total})`;
      option.disabled = Boolean(option.value && option.value !== select.value && !total);
    }
  }
  function layout() {
    pendingLayout = 0;
    const style = getComputedStyle(grid);
    const columns = Number(style.getPropertyValue('--gallery-columns')) || 1;
    const gap = Number.parseFloat(style.getPropertyValue('--gallery-gap')) || 12;
    const width = (grid.clientWidth - gap * (columns - 1)) / columns;
    if (width <= 0) return;
    const cards = [...grid.children];
    grid.classList.add('is-masonry');
    cards.forEach(card => { card.style.width = `${width}px`; });
    // DOM/tab order remains the sorted catalog order. Each next card starts at
    // the lowest available top position, leftmost column on ties.
    const heights = new Array(columns).fill(0);
    const measured = cards.map(card => card.getBoundingClientRect().height);
    cards.forEach((card, index) => {
      const column = heights.indexOf(Math.min(...heights));
      card.style.transform = `translate(${column * (width + gap)}px, ${heights[column]}px)`;
      heights[column] += measured[index] + gap;
    });
    grid.style.height = `${cards.length ? Math.max(...heights) - gap : 0}px`;
  }
  function scheduleLayout() {
    if (!pendingLayout) pendingLayout = requestAnimationFrame(layout);
  }
  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(scheduleLayout) : null;
  resizeObserver?.observe(grid);
  window.addEventListener('resize', scheduleLayout);
  document.fonts?.ready.then(scheduleLayout);
  function setZoom(value) {
    if (!activeFigure) return;
    zoom = Math.max(0.05, Math.min(4, value));
    image.style.width = `${activeFigure.width * zoom}px`;
    text('zoom-level', `${Math.round(zoom * 100)}%`);
  }
  function fitImage() {
    if (!activeFigure) return;
    setZoom(Math.min(1, (viewport.clientWidth - 2) / activeFigure.width,
      window.innerHeight * 0.65 / activeFigure.height));
    viewport.scrollTo(0, 0);
  }
  image.addEventListener('error', () => {
    image.hidden = true;
    text('zoom-level', 'Image unavailable');
    document.getElementById('detail-image-error').hidden = false;
    const caption = document.getElementById('detail-color-caption');
    if (caption && !tools.recordedColors(activeFigure || {}).length) caption.textContent = 'Color samples are unavailable for this image.';
  });
  function showPalette(colors, emptyMessage = 'No distinct colors could be sampled from this image.') {
    const palette = document.getElementById('detail-palette');
    if (!palette) return;

    const recorded = new Set(tools.recordedColors(activeFigure || {}));
    const status = document.getElementById('detail-color-status');
    let sourceNote = 'HEX values from the figure notes.';
    if (colors.some(hex => !recorded.has(hex))) {
      sourceNote = recorded.size ? 'Figure notes and approximate image samples.' : 'Image samples are approximate.';
    }
    text('detail-color-caption', colors.length ? `${sourceNote} Select a swatch to copy.` : emptyMessage);
    document.getElementById('detail-copy-palette').hidden = !colors.length;
    palette.replaceChildren();

    colors.forEach(hex => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'color-swatch';
      const source = recorded.has(hex) ? 'from figure notes' : 'approximate image sample';
      const label = `Copy ${hex} (${source})`;
      button.setAttribute('aria-label', label);
      button.title = label;

      const chip = document.createElement('span');
      chip.className = 'color-chip';
      chip.style.backgroundColor = hex;
      chip.setAttribute('aria-hidden', 'true');
      const code = document.createElement('code');
      code.textContent = hex;
      button.append(chip, code);
      palette.append(button);

      button.addEventListener('click', async () => {
        const copied = await writeToClipboard(hex);
        const message = copied ? `Copied ${hex}` : `Copy unavailable. HEX: ${hex}`;
        if (status?.isConnected) status.textContent = message;
      });
    });
  }
  function updatePalette() {
    if (!activeFigure || !document.getElementById('detail-palette')) return;
    const recorded = tools.recordedColors(activeFigure);
    const key = `${activeFigure.id}|${activeFigure.image}`;
    const showSamples = colors => showPalette([...new Set([...recorded, ...colors])].slice(0, 8));
    if (paletteCache.has(key)) { showSamples(paletteCache.get(key)); return; }
    if (!image.complete || !image.naturalWidth) {
      if (recorded.length) showPalette(recorded);
      return;
    }
    try {
      const canvas = document.createElement('canvas');
      const ratio = Math.min(1, 220 / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
      const context = canvas.getContext('2d', {willReadFrequently: true});
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const colors = tools.sampleColors(context.getImageData(0, 0, canvas.width, canvas.height).data);
      paletteCache.set(key, colors);
      showSamples(colors);
    } catch {
      showPalette(recorded, 'Image sampling is unavailable.');
    }
  }
  image.addEventListener('load', updatePalette);
  async function openFigure(figure, button, navigate = true) {
    if (navigate) updateFigureURL(figure);
    setLinkStatus('');
    showShareStatus('');
    opener = button; pendingFigure = figure;
    const request = ++detailRequest;
    detailController?.abort();
    detailController = new AbortController();
    activeFigure = null;
    image.removeAttribute('src');
    document.getElementById('detail-notes').replaceChildren();
    text('detail-title', figure.title); text('detail-meta', detailMeta(figure));
    detailBody.hidden = true;
    if (detailStatus) { detailStatus.hidden = false; detailStatus.textContent = 'Loading figure details…'; }
    if (detailRetry) detailRetry.hidden = true;
    if (!dialog.open) dialog.showModal();
    document.body.classList.add('gallery-modal-open');
    dialog.scrollTop = 0;
    try {
      const loaded = await loadDetail(figure, detailController.signal);
      if (request !== detailRequest || !dialog.open) return;
      const full = normalizeFigure(loaded);
      detailBody.hidden = false;
      if (detailStatus) detailStatus.hidden = true;
      populateFigure(full);
    } catch {
      if (request !== detailRequest || !dialog.open) return;
      if (detailStatus) detailStatus.textContent = 'Figure details could not be loaded. Please try again.';
      if (detailRetry) detailRetry.hidden = false;
    }
  }
  detailRetry?.addEventListener('click', () => { if (pendingFigure) openFigure(pendingFigure, opener, false); });
  function populateFigure(figure) {
    activeFigure = figure;
    text('detail-title', figure.title); text('detail-meta', detailMeta(figure));
    text('detail-paper', figure.paper || 'Paper title unavailable');
    document.getElementById('detail-translation').hidden = publicMode;
    text('detail-translation', publicMode ? '' : !figure.translation_status || figure.translation_status === 'reviewed'
      ? 'English translation of the existing library notes.'
      : 'English translation pending review. Original notes are retained in the local inventory. Any PDF-based candidate below is a draft requiring human review.');
    text('detail-author', figure.author ? `${publicMode ? 'Authors' : 'First author'}: ${figure.author}` : 'Author information unavailable');
    const rights = document.getElementById('detail-rights');
    rights.hidden = !publicMode;
    rights.textContent = '';
    if (publicMode) {
      const r = figure.rights || {};
      [['Authors / Attribution', r.attribution], ['License Type and Version', r.license],
        ['Modification Status', r.modification_status], ['Additional Credit or Permission Notice', r.additional_credit]]
        .forEach(([label, value]) => {
          const p = document.createElement('span'); p.style.display = 'block';
          const credit = `${label}: ${value || 'Not recorded — publication review incomplete'}`;
          if (label === 'Authors / Attribution' || label === 'Additional Credit or Permission Notice') {
            tools.creditSegments(credit).forEach(segment => {
              if (segment.href) {
                const link = document.createElement('a'); link.href = segment.href;
                link.textContent = segment.text; link.target = '_blank'; link.rel = 'noopener noreferrer';
                p.append(link);
              } else p.append(document.createTextNode(segment.text));
            });
          } else p.textContent = credit;
          rights.append(p);
        });
    }
    if (publicMode && typeof figure.rights?.license_url === 'string'
        && figure.rights.license_url.startsWith('https://')) {
      const license = document.createElement('a'); license.href = figure.rights.license_url;
      license.textContent = ' License terms'; license.target = '_blank'; license.rel = 'noopener';
      rights.append(license);
    }
    image.hidden = !figure.image;
    document.getElementById('detail-image-error').hidden = Boolean(figure.image);
    image.removeAttribute('src'); image.alt = figure.title;
    image.width = figure.width; image.height = figure.height;
    if (figure.image) image.src = figure.image;
    const original = document.getElementById('detail-original');
    original.hidden = !figure.image; original.removeAttribute('href');
    if (figure.image) original.href = figure.image;
    const doi = document.getElementById('detail-doi');
    doi.removeAttribute('href');
    const validDOI = typeof figure.doi === 'string' && /^10\.\d{4,9}\/\S+$/.test(figure.doi);
    doi.textContent = validDOI ? `DOI: ${figure.doi}` : 'DOI unavailable';
    if (validDOI) doi.href = `https://doi.org/${figure.doi}`;
    const related = document.getElementById('detail-paper-figures');
    const paper = doiKey(figure.doi);
    related.hidden = (figuresByPaper.get(paper)?.length || 0) < 2;
    if (related.hidden) related.removeAttribute('href');
    else related.href = paperURL(paper);
    const notes = document.getElementById('detail-notes'); notes.replaceChildren();
    tools.sections.forEach(heading => {
      const section = document.createElement('section');
      const h3 = document.createElement('h3'); h3.textContent = heading;
      const p = document.createElement('p'); p.textContent = figure.sections[heading] || 'Not recorded in the source notes.';
      section.append(h3, p); notes.append(section);
      if (heading === 'Color & encoding') {
        const paletteHeading = document.createElement('div'); paletteHeading.className = 'figure-palette-heading';
        const copyPalette = document.createElement('button');
        copyPalette.id = 'detail-copy-palette'; copyPalette.type = 'button'; copyPalette.hidden = true;
        copyPalette.textContent = paletteCopyLabel; copyPalette.title = 'Copy all displayed HEX values';
        const copyFeedback = document.createElement('span'); copyFeedback.className = 'gallery-sr-only';
        copyFeedback.setAttribute('role', 'status');
        paletteHeading.append(h3, copyPalette, copyFeedback);
        section.prepend(paletteHeading);
        const palette = document.createElement('div'); palette.id = 'detail-palette'; palette.className = 'figure-palette';
        palette.setAttribute('role', 'group'); palette.setAttribute('aria-label', 'Copy figure colors');
        const caption = document.createElement('span');
        caption.id = 'detail-color-caption';
        caption.textContent = 'Color samples appear when the figure finishes loading.';
        const status = document.createElement('span');
        status.id = 'detail-color-status';
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');
        const feedback = document.createElement('p');
        feedback.className = 'gallery-muted';
        feedback.append(caption, ' ', status);
        const manualCopy = document.createElement('input');
        manualCopy.type = 'text'; manualCopy.readOnly = true; manualCopy.hidden = true;
        manualCopy.className = 'figure-palette-values'; manualCopy.setAttribute('aria-label', 'Palette HEX values');
        section.append(palette, feedback, manualCopy);

        let copyTimer;
        copyPalette.addEventListener('click', async () => {
          const hexValues = [...palette.querySelectorAll('code')].map(code => code.textContent).join(', ');
          if (!hexValues) return;
          const copied = await writeToClipboard(hexValues);
          if (!dialog.open || !copyPalette.isConnected) return;
          clearTimeout(copyTimer);
          if (copied) {
            if (!manualCopy.hidden) status.textContent = '';
            manualCopy.hidden = true;
            copyPalette.textContent = 'Copied';
            copyFeedback.textContent = 'All HEX values copied.';
            copyTimer = setTimeout(() => {
              copyPalette.textContent = paletteCopyLabel;
              copyFeedback.textContent = '';
            }, 3000);
            return;
          }
          copyPalette.textContent = paletteCopyLabel;
          copyFeedback.textContent = '';
          status.textContent = 'Clipboard unavailable. Select and copy the HEX values below.';
          manualCopy.value = hexValues;
          manualCopy.hidden = false;
          manualCopy.focus();
          manualCopy.select();
        });
        const legend = figure.legend;
        const legendPath = legend && safePath(legend.image);
        if (legendPath) {
          const details = document.createElement('details'); details.className = 'figure-legend';
          const summary = document.createElement('summary'); summary.textContent = 'Shared source legend';
          const link = document.createElement('a'); link.href = legendPath; link.target = '_blank'; link.rel = 'noopener';
          const img = document.createElement('img'); img.alt = legend.label || 'Shared source legend';
          img.width = legend.width; img.height = legend.height; img.loading = 'lazy';
          const note = document.createElement('p'); note.className = 'gallery-muted'; note.textContent = 'Shown separately from the original panel excerpt. Open the legend for full size.';
          img.addEventListener('error', () => { img.hidden = true; note.textContent = 'Legend preview unavailable. Open the source legend in a new tab.'; });
          link.append(img); details.append(summary, link, note); section.append(details);
          details.addEventListener('toggle', () => { if (details.open && !img.hasAttribute('src')) img.src = legendPath; });
        }
      }
    });
    if (!publicMode && figure.pdf_reference) {
      const ref = figure.pdf_reference;
      const section = document.createElement('section');
      const heading = document.createElement('h3'); heading.textContent = 'Local PDF evidence and review';
      const summary = document.createElement('p');
      summary.textContent = `${tools.formatFigureReference(ref.figure || figure.figure)} · PDF page ${ref.page || 'unresolved'} · Article license candidate: ${ref.article_license || 'unverified'} · Review: ${ref.review_status || 'unverified'}. No publication permission has been granted.`;
      section.append(heading, summary);
      if (ref.candidate_title) {
        const title = document.createElement('h3'); title.textContent = `English draft — ${ref.candidate_title}`;
        section.append(title);
      }
      tools.sections.forEach(label => {
        const value = (ref.candidate || {})[label];
        if (!value) return;
        const h = document.createElement('h4'); h.textContent = label;
        const p = document.createElement('p'); p.textContent = value;
        section.append(h, p);
      });
      notes.append(section);
    }
    fitImage(); updatePalette();
  }
  function needsSearchIndex() {
    const textFields = ['title', 'author', 'color', 'method'];
    return Boolean(query.value.trim()) || advancedInputs.some(input =>
      input.value.trim() && textFields.includes(input.dataset.searchField));
  }
  async function loadSearchIndex() {
    if (searchPending) return;
    searchPending = true;
    try {
      const response = await window.fetch(searchURL, {credentials: 'omit', mode: 'same-origin'});
      if (!response.ok) throw new Error('Search index unavailable');
      const fields = tools.expandSearchIndex(figures, await response.json());
      fields.forEach((entry, index) => { figures[index].search_fields = entry; });
      searchLoaded = true;
    } catch {
      if (needsSearchIndex()) {
        count.textContent = 'Search unavailable';
        searchError.hidden = false;
        grid.removeAttribute('aria-busy');
      }
      return;
    } finally {
      searchPending = false;
    }
    if (needsSearchIndex()) renderNow();
  }
  function render() {
    const advanced = Object.fromEntries(advancedInputs.map(input => [input.dataset.searchField, input.value]));
    const active = advancedInputs.filter(input => input.value.trim()).length;
    text('gallery-advanced-active', active ? ` (${active})` : '');
    copySearch.hidden = !paperDOI && !query.value.trim() && !category.value && !focus.value && sort.value === 'library' && !active;
    updateFilterSummary();
    searchError.hidden = true;
    if (!searchLoaded && needsSearchIndex()) {
      count.textContent = 'Loading search…';
      grid.setAttribute('aria-busy', 'true');
      if (more) more.disabled = true;
      loadSearchIndex();
      return;
    }
    grid.removeAttribute('aria-busy');
    if (more) more.disabled = false;
    const facets = tools.facetResults(browseFigures, query.value, advanced, category.value, focus.value);
    matches = facets.records;
    updateFacet(category, facets.typeCounts, 'All types');
    updateFacet(focus, facets.focusCounts, 'Any focus');
    if (sort.value === 'title') matches.sort((a, b) => a.title.localeCompare(b.title, 'en'));
    if (sort.value === 'newest') matches.sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0) || a.title.localeCompare(b.title, 'en'));
    [...grid.children].forEach(card => resizeObserver?.unobserve(card));
    grid.replaceChildren(); cardButtons.clear();
    shown = 0;
    appendBatch();
    count.textContent = matches.length === browseFigures.length ? `${browseFigures.length} figures` : `${matches.length} of ${browseFigures.length} figures`;
    document.getElementById('gallery-empty').hidden = matches.length > 0;
    layout();
  }
  function appendBatch() {
    const next = tools.batch(matches, shown);
    next.forEach(figure => {
      const article = document.createElement('article'); article.className = 'figure-card';
      const button = document.createElement('button'); button.type = 'button';
      button.setAttribute('aria-label', `View figure: ${figure.title}`);
      cardButtons.set(figure.id, button);
      const unavailable = document.createElement('span'); unavailable.className = 'figure-image-missing';
      unavailable.textContent = 'Image unavailable'; unavailable.hidden = Boolean(figure.thumbnail);
      const img = document.createElement('img'); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
      img.width = figure.width; img.height = figure.height;
      img.style.aspectRatio = `${figure.width} / ${figure.height}`;
      img.style.objectFit = 'contain';
      img.hidden = !figure.thumbnail;
      img.addEventListener('error', () => { img.hidden = true; unavailable.hidden = false; scheduleLayout(); }, { once: true });
      img.addEventListener('load', scheduleLayout, { once: true });
      if (figure.thumbnail) {
        if (figure.srcset && figure.srcset.split(',').every(part => safePath(part.trim().split(/\s+/)[0]))) img.srcset = figure.srcset;
        img.sizes = '(min-width: 1230px) 380px, (min-width: 1100px) 31vw, (min-width: 360px) 46vw, 92vw';
        img.src = figure.thumbnail;
      }
      const body = document.createElement('div'); body.className = 'figure-card-body';
      const label = document.createElement('span'); label.className = 'figure-category'; label.textContent = figure.primary;
      const title = document.createElement('h2'); title.textContent = figure.title;
      const source = document.createElement('p'); source.textContent = meta(figure);
      body.append(label, title, source); button.append(img, unavailable, body); article.append(button); grid.append(article);
      resizeObserver?.observe(article);
      button.addEventListener('click', () => openFigure(figure, button));
    });
    shown += next.length;
    if (more) more.hidden = shown >= matches.length;
    if (progress) { progress.hidden = !matches.length; progress.textContent = `Showing ${shown} of ${matches.length} figures`; }
    scheduleLayout();
  }
  more?.addEventListener('click', appendBatch);
  function renderNow() { clearTimeout(searchTimer); render(); }
  function updateSearch() { updateSearchURL(); renderNow(); }
  function scheduleRender() {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(updateSearch, 120);
  }
  document.getElementById('gallery-search-retry').addEventListener('click', renderNow);
  for (const [, control] of searchControls) {
    if (control.options) control.addEventListener('change', updateSearch);
    else control.addEventListener('input', scheduleRender);
  }
  document.getElementById('gallery-reset').addEventListener('click', () => {
    if (paperDOI) { window.location.assign(paperURL('')); return; }
    query.value = ''; category.value = ''; focus.value = ''; sort.value = 'library';
    advancedInputs.forEach(input => { input.value = ''; }); setAdvancedOpen(false);
    setFiltersOpen(false); updateSearch(); query.focus();
  });
  document.getElementById('zoom-fit').addEventListener('click', fitImage);
  document.getElementById('zoom-actual').addEventListener('click', () => setZoom(1));
  document.getElementById('zoom-out').addEventListener('click', () => setZoom(zoom / 1.5));
  document.getElementById('zoom-in').addEventListener('click', () => setZoom(zoom * 1.5));
  dialog.addEventListener('keydown', e => {
    if (e.key === '+' || e.key === '=') { e.preventDefault(); setZoom(zoom * 1.5); }
    if (e.key === '-') { e.preventDefault(); setZoom(zoom / 1.5); }
    if (e.key === '0') { e.preventDefault(); fitImage(); }
    if (e.key === '1') { e.preventDefault(); setZoom(1); }
  });
  document.getElementById('detail-close').addEventListener('click', requestClose);
  dialog.addEventListener('cancel', e => { e.preventDefault(); requestClose(); });
  dialog.addEventListener('click', e => { if (e.target === dialog) {
    const rect = dialog.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) requestClose();
  }});
  dialog.addEventListener('close', () => {
    // A queued close event must not clear a newly reopened history entry.
    if (dialog.open) return;
    detailRequest++; detailController?.abort(); pendingFigure = null;
    showShareStatus('');
    document.body.classList.remove('gallery-modal-open');
    // Do not leave a full-resolution src active on the overview page.
    image.removeAttribute('src'); activeFigure = null;
    if (opener?.isConnected) opener.focus();
  });
  window.addEventListener('resize', () => { if (dialog.open) fitImage(); });
  restoreSearch();
  render();
  syncFigureFromURL();
})();
