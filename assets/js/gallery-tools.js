/* Shared pure helpers: no source mutation, network access or permission changes. */
((root, factory) => {
  const tools = factory();
  if (typeof module === 'object' && module.exports) module.exports = tools;
  else root.GalleryTools = tools;
})(globalThis, () => {
  'use strict';
  const sections = ['What the figure shows', 'Statistics & symbols', 'Color & encoding', 'Design lessons'];
  const universalCategories = new Set(['Color references', 'Legends, color scales & symbols']);
  const browsingCategories = figure => (figure.categories || []).filter(name => !universalCategories.has(name));
  // Browsing facets only: do not rewrite the reviewed source categories.
  const figureTypes = new Set(['Maps', 'Scatter plots', 'Lines, curves & time series',
    'Bar charts', 'Histograms', 'Composition charts', 'Polar plots',
    'Box, violin & raincloud plots', 'Heatmaps & matrices',
    'Density, ridgelines & cumulative distributions', 'Error bars, intervals & forest plots',
    'Bubble plots', 'Contours & response surfaces', 'Sankey & chord diagrams']);
  const categoryGroup = name => figureTypes.has(name) ? 'type' : 'focus';
  const terms = value => String(value || '').toLocaleLowerCase('en').trim().split(/\s+/).filter(Boolean);
  const contains = (value, query) => terms(query).every(term => String(value || '').toLocaleLowerCase('en').includes(term));
  const referencePattern = /^(?:(Extended Data|Supplementary)\s+)?fig(?:ure)?\.?\s*(s)?(\d+)(.*)$/i;
  const searchParameters = ['q', 'type', 'focus', 'sort', 'title', 'author', 'doi', 'journal', 'year', 'panel', 'color', 'method'];

  // Presentation only: retain the reviewed source reference and its panel case.
  // Never infer panel letters from a journal name or a positional description.
  function formatFigureReference(value) {
    const original = String(value || '').trim();
    const match = original.match(referencePattern);
    if (!match) return original;
    const [, group, supplement, number, remaining] = match;
    const base = group?.toLowerCase() === 'extended data' ? `Extended Data Fig. ${number}`
      : group ? `Supplementary Fig. S${number}` : `Fig. ${supplement ? 'S' : ''}${number}`;
    const suffix = remaining.trim().replace(/^[·:]\s*/, '').replace(/^\(\s*/, '').replace(/\s*\)$/, '');
    if (!suffix || /^(?:full\s+figure|complete|all)(?:\b|$)/i.test(suffix)) return base;
    const handles = new Set(['aims','bars','budget','changes','curves','density','distributions','histograms','importance','key','left','leftmaps','lower','lowermaps','map','map_callouts','maps','middle','photo','photos','plot','points','regional','rest','right','rightmaps','sections','series','stats','summary','trajectories','uppermaps','violin','violins']);
    if (handles.has(suffix.toLowerCase())
        || /^(?:(?:left|right|top)_density|right_bars|panel label pending translation)$/i.test(suffix)) return base;
    const numbered = suffix.match(/^(?:[a-z]\d+){2,}$|^(?:[A-Z]\d+){2,}$/);
    if (numbered) return base + suffix.match(/[A-Za-z]\d+/g).join(',');
    if (/^(?:[a-z]{2,12}|[A-Z]{2,12})$/.test(suffix)) {
      const panels = [...suffix];
      if (panels.every((p, i) => i === 0 || p.charCodeAt(0) > panels[i - 1].charCodeAt(0))) {
        const runs = [];
        for (let i = 0; i < panels.length;) {
          let end = i;
          while (end + 1 < panels.length && panels[end + 1].charCodeAt(0) === panels[end].charCodeAt(0) + 1) end++;
          runs.push(i === end ? panels[i] : panels[i]+'–'+panels[end]);
          i = end + 1;
        }
        return base + runs.join(',');
      }
    }
    const letter = '[A-Za-z](?:\\s*[-–—−]\\s*[A-Za-z])?';
    const panels = suffix.match(new RegExp(`^(${letter}(?:\\s*(?:[, +&]\\s*)${letter})*)(?=$|[\\s_)])`));
    if (panels) {
      const compact = panels[1].replace(/\s+/g, '').replace(/[—−-]/g, '–').replace(/[+&]/g, ',');
      const annotation = suffix.match(/(?:\(|·)\s*(map inset|matrix|sankey diagram)$/i)?.[1].toLowerCase();
      return annotation ? base + compact + ' · ' + annotation[0].toUpperCase() + annotation.slice(1) : base + compact;
    }
    // Known source-library descriptors are not part of the figure citation.
    if (/^(?:(?:left|right|top|bottom|central)\s+)?(?:maps?|regions?|region locator|global|area curve|ecosystem pies|box-plot panels)\b/i.test(suffix)) return base;
    // Preserve unfamiliar references rather than silently inventing a panel set.
    return original;
  }

  function inPaperOrder(figures) {
    const compare = new Intl.Collator('en', {numeric: true, sensitivity: 'base'});
    const position = figure => {
      const match = formatFigureReference(figure.figure).match(referencePattern);
      if (!match) return {figure, group: 3, number: 0, panel: '', excerpt: ''};
      const [, group, supplement, number, tail] = match;
      const [panel, excerpt = ''] = tail.trim().split(' · ');
      const kind = group?.toLowerCase() === 'extended data' ? 1 : group || supplement ? 2 : 0;
      return {figure, group: kind, number: Number(number), panel, excerpt};
    };
    return figures.map(position).sort((a, b) =>
      a.group - b.group || a.number - b.number || compare.compare(a.panel, b.panel)
      || compare.compare(a.excerpt, b.excerpt)).map(row => row.figure);
  }
  function fields(figure) {
    // The compact index carries only searchable text, not full notes or rights.
    if (figure.search_fields && typeof figure.search_fields === 'object') {
      return Object.fromEntries(['title', 'author', 'doi', 'journal', 'year', 'figure', 'color', 'method']
        .map(key => [key, key === 'figure' ? [figure.figure, formatFigureReference(figure.figure)].join(' ') : String(figure.search_fields[key] ?? '')]));
    }
    const notes = figure.sections || {};
    const draft = figure.pdf_reference?.candidate || {};
    return {
      title: [figure.title, figure.paper, figure.pdf_reference?.candidate_title].join(' '), author: figure.author,
      doi: figure.doi, journal: figure.journal, year: figure.year, figure: [figure.figure, formatFigureReference(figure.figure)].join(' '),
      color: [notes['Color & encoding'], draft['Color & encoding'], ...(figure.colors?.hex_values || [])].join(' '),
      method: [figure.title, ...browsingCategories(figure), ...sections.filter(s => s !== 'Color & encoding').flatMap(s => [notes[s], draft[s]])].join(' '),
    };
  }
  function expandSearchIndex(figures, rows) {
    if (!Array.isArray(rows) || rows.length !== figures.length) throw new Error('Incomplete figure search index');
    return rows.map((row, index) => {
      const figure = figures[index];
      if (row?.id !== figure.id
          || !['paper', 'author', 'color', 'method'].every(key => typeof row[key] === 'string')
          || (row.original_title !== undefined && typeof row.original_title !== 'string')) {
        throw new Error('Search index does not match the gallery');
      }
      const originalTitle = row.original_title || figure.title;
      return {
        title: [figure.title, originalTitle, row.paper].join(' '),
        author: row.author,
        doi: figure.doi,
        journal: figure.journal,
        year: figure.year,
        figure: figure.figure,
        color: row.color,
        method: [originalTitle, ...browsingCategories(figure), row.method].join(' '),
      };
    });
  }
  function matches(figure, query, category, advanced = {}, focus = '') {
    const values = fields(figure);
    if (category && !(figure.categories || []).includes(category)) return false;
    if (focus && !(figure.categories || []).includes(focus)) return false;
    if (!contains(Object.values(values).join(' '), query)) return false;
    return Object.entries(advanced).every(([key, value]) => {
      if (!String(value).trim()) return true;
      if (!Object.hasOwn(values, key)) return false;
      if (key === 'year') {
        const range = String(value).trim().match(/^(\d{4})(?:\s*[-–]\s*(\d{4}))?$/);
        return Boolean(range && Number(figure.year) >= Number(range[1]) && Number(figure.year) <= Number(range[2] || range[1]));
      }
      if (key === 'figure') {
        const normalize = text => String(text || '').replace(/\bfig(?:ure)?\.?\s*/gi, 'figure ').replace(/(\d)\s+(?=[a-z](?:[\s,).+&–-]|$))/gi, '$1').replace(/[–—−]/g, '-');
        return contains(normalize(values[key]), normalize(value));
      }
      return contains(values[key], value);
    });
  }

  function normalizePaperLink(value) {
    const input = String(value || '').trim();
    const link = input.replace(/^(?=(?:(?:dx\.)?doi\.org|(?:www\.)?nature\.com)\/)/i, 'https://');
    if (!/^https?:\/\/\S+$/i.test(link)) return input;

    try {
      const url = new URL(link);
      const path = decodeURIComponent(url.pathname);
      const embedded = path.match(/(?:^|\/)(10\.\d{4,9}\/\S+?)\/?$/i);
      if (embedded) return embedded[1];
      if (url.hostname === 'nature.com' || url.hostname === 'www.nature.com') {
        // Nature article links omit the DOI prefix.
        const article = path.match(/^\/articles\/([a-z\d][a-z\d.-]*?)(?:\.pdf)?\/?$/i);
        if (article) return `10.1038/${article[1]}`;
      }
    } catch {
      // Invalid URLs remain ordinary search text.
    }
    return input;
  }

  function facetResults(figures, query, advanced = {}, type, focus) {
    const search = normalizePaperLink(query);
    const advancedSearch = advanced.doi ? {...advanced, doi: normalizePaperLink(advanced.doi)} : advanced;
    const records = [], typeCounts = new Map([['', 0]]), focusCounts = new Map([['', 0]]);
    const tally = (counts, value) => counts.set(value, (counts.get(value) || 0) + 1);
    for (const figure of figures) {
      if (!matches(figure, search, '', advancedSearch)) continue;
      const labels = new Set(browsingCategories(figure));
      const hasType = !type || labels.has(type);
      const hasFocus = !focus || labels.has(focus);
      if (hasType && hasFocus) records.push(figure);
      if (hasFocus) tally(typeCounts, '');
      if (hasType) tally(focusCounts, '');
      for (const value of labels) {
        if (categoryGroup(value) === 'type') {
          if (hasFocus) tally(typeCounts, value);
        } else if (hasType) tally(focusCounts, value);
      }
    }
    return {records, typeCounts, focusCounts};
  }
  function creditSegments(value) {
    const source = String(value || ''), parts = [];
    let position = 0;
    for (const match of source.matchAll(/https:\/\/[^\s<>"']+/gi)) {
      let candidate = match[0].replace(/[.,;:!?]+$/, '');
      // Credit prose often surrounds a URL with parentheses; keep those as text.
      while (candidate.endsWith(')') && (candidate.match(/\)/g) || []).length > (candidate.match(/\(/g) || []).length)
        candidate = candidate.slice(0, -1);
      let url;
      try { url = new URL(candidate); } catch { continue; }
      const host = url.hostname.toLowerCase();
      if (url.protocol !== 'https:' || url.username || url.password || url.port
          || !host.includes('.') || /[:\[\]]/.test(host) || /^[\d.]+$/.test(host)
          || /(?:^|\.)(?:localhost|local|internal|test|invalid|example)$/.test(host)) continue;
      if (match.index > position) parts.push({text: source.slice(position, match.index)});
      parts.push({text: candidate, href: url.href});
      position = match.index + candidate.length;
    }
    if (position < source.length) parts.push({text: source.slice(position)});
    return parts;
  }
  function figureURL(href, id) {
    const url = new URL(href);
    if (id == null) url.searchParams.delete('figure');
    else url.searchParams.set('figure', String(id));
    return url.href;
  }

  function readSearch(href) {
    const {searchParams} = new URL(href);
    return Object.fromEntries(searchParameters.map(key => [key, searchParams.get(key) || '']));
  }
  function searchURL(href, values = {}) {
    const url = new URL(href);
    for (const key of searchParameters) {
      const value = String(values[key] ?? '').trim();
      if (value && (key !== 'sort' || value !== 'library')) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    return url.href;
  }
  function resolveFigureLink(href, records) {
    const ids = new URL(href).searchParams.getAll('figure');
    if (!ids.length) return {status: 'none', figure: null};
    if (ids.length !== 1 || !ids[0]) return {status: 'unknown', figure: null};
    const figure = records.find(record => record.id === ids[0]);
    return {status: figure ? 'found' : 'unknown', figure: figure || null};
  }
  function batch(records, shown, size = 48) {
    return records.slice(shown, shown + size);
  }
  function createDetailLoader(fetcher, baseURL) {
    const cache = new Map();
    return async (figure, signal) => {
      if (!figure.details_url) return figure;
      const base = new URL(baseURL), url = new URL(figure.details_url, base);
      if (url.origin !== base.origin || !/^https?:$/.test(url.protocol) || url.username || url.password
          || url.search || url.hash || !url.pathname.endsWith('.json')) throw new Error('Invalid figure details URL');
      if (cache.has(url.href)) {
        const record = cache.get(url.href);
        if (record.id !== figure.id) throw new Error('Figure details do not match');
        return record;
      }
      const response = await fetcher(url.href, {signal, credentials: 'omit', mode: 'same-origin'});
      if (!response.ok) throw new Error('Figure details unavailable');
      const record = await response.json();
      if (!record || typeof record !== 'object' || Array.isArray(record) || record.id !== figure.id)
        throw new Error('Figure details do not match');
      if (signal?.aborted) throw new Error('Figure details cancelled');
      cache.set(url.href, record);
      return record;
    };
  }
  function recordedColors(figure) {
    const value = [figure.sections?.['Color & encoding'], figure.pdf_reference?.candidate?.['Color & encoding'], ...(figure.colors?.hex_values || [])].join(' ');
    const colors = value.match(/#(?:[a-f0-9]{6}|[a-f0-9]{3})(?![a-z0-9_])/gi) || [];
    return [...new Set(colors.map(hex => hex.length === 4 ? '#'+[...hex.slice(1)].map(c => c+c).join('').toUpperCase() : hex.toUpperCase()))].slice(0, 8);
  }
  function sampleColors(pixels, limit = 6) {
    const colorful = new Map(), neutral = new Map();
    for (let i = 0; i + 3 < pixels.length; i += 4) {
      const [r, g, b, a] = pixels.slice(i, i + 4);
      if (a < 220 || Math.min(r, g, b) > 240) continue;
      const table = Math.max(r, g, b) - Math.min(r, g, b) >= 24 ? colorful : neutral;
      const key = [r, g, b].map(v => Math.floor(v / 24)).join(',');
      const group = table.get(key) || {count: 0, sum: [0, 0, 0]};
      group.count++; [r, g, b].forEach((v, j) => { group.sum[j] += v; }); table.set(key, group);
    }
    const groups = [...(colorful.size ? colorful : neutral).values()].sort((a, b) => b.count - a.count);
    const selected = [];
    for (const group of groups) {
      const rgb = group.sum.map(v => Math.round(v / group.count));
      if (selected.every(other => Math.hypot(...rgb.map((v, i) => v - other[i])) >= 60)) selected.push(rgb);
      if (selected.length >= limit) break;
    }
    return selected.map(rgb => '#'+rgb.map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase());
  }
  return {sections, browsingCategories, categoryGroup, formatFigureReference, inPaperOrder, fields,
    expandSearchIndex, matches, facetResults, creditSegments, figureURL, readSearch, searchURL,
    resolveFigureLink, batch, createDetailLoader, recordedColors, sampleColors};
});
