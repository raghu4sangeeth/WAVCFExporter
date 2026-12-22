'use strict';

const loadMerge = document.getElementById('merge-load');
const saveMerge = document.getElementById('merge-save');
const mergeStatus = document.getElementById('merge-status');
const review = document.getElementById('merge-review');
const country = document.getElementById('country');
const workflow = document.getElementById('merge-mode');
const search = document.getElementById('merge-search');
const filter = document.getElementById('merge-filter');
const bulk = document.getElementById('merge-bulk');
const applyBulk = document.getElementById('merge-apply');
const pageSize = document.getElementById('review-page-size');
const previous = document.getElementById('merge-prev');
const next = document.getElementById('merge-next');
const photoDialog = document.getElementById('photo-dialog');
const sessions = {
  combine: { loaded: null, choices: new Map(), page: 0, search: '', filter: 'all', message: '', error: false },
  photos: { loaded: null, choices: new Map(), page: 0, search: '', filter: 'all', message: '', error: false }
};
let busy = false;
const session = () => sessions[workflow.value];

function message(text, isError = false) {
  session().message = text;
  session().error = isError;
  mergeStatus.textContent = text;
  mergeStatus.className = isError ? 'error' : '';
}

function textNode(parent, tag, text, className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  parent.append(node);
  return node;
}

function options(select, entries, value = '') {
  select.replaceChildren();
  for (const [key, label] of entries) {
    const option = document.createElement('option');
    option.value = key;
    option.textContent = label;
    select.append(option);
  }
  select.value = value;
}

function pendingRows() {
  return (session().loaded?.rows || []).filter(row => workflow.value === 'combine' || row.needsInput);
}

function filteredRows() {
  const query = session().search.trim().toLowerCase();
  return pendingRows().filter(row => {
    const action = session().choices.get(row.id).action;
    if (filter.value === 'pending' && (row.kind !== 'matched' || action)) return false;
    if (['matched', 'new'].includes(filter.value) && row.kind !== filter.value) return false;
    if (['merge', 'keep'].includes(filter.value) && action !== filter.value) return false;
    const haystack = row.members
      ? row.members.map(member => `${member.name} ${member.numbers} ${member.emails} ${member.source}`).join(' ')
      : `${row.name} ${row.targetName} ${row.numbers}`;
    return !query || haystack.toLowerCase().includes(query);
  });
}

function photoPreview(parent, label, image, hasPhoto) {
  const panel = document.createElement('div');
  panel.className = 'photo-preview';
  textNode(panel, 'span', label, 'muted');
  if (image) {
    const img = document.createElement('img');
    img.src = image;
    img.alt = `${label} photo`;
    img.className = 'contact-photo';
    img.loading = 'lazy';
    const zoom = document.createElement('button');
    zoom.type = 'button';
    zoom.className = 'photo-zoom';
    zoom.setAttribute('aria-label', `Enlarge ${label} photo`);
    zoom.disabled = busy;
    zoom.append(img);
    zoom.addEventListener('click', () => {
      document.getElementById('photo-dialog-title').textContent = `${label} photo`;
      const detail = document.getElementById('photo-detail');
      detail.src = image;
      detail.alt = `${label} photo preview`;
      photoDialog.showModal();
    });
    panel.append(zoom);
  } else {
    textNode(panel, 'span', hasPhoto ? 'Stored' : 'None', 'photo-placeholder');
    if (hasPhoto) panel.title = 'Stored photo; preview unavailable';
  }
  parent.append(panel);
}

function choiceSelect(parent, row, entries, label, key) {
  const id = `${key}-${workflow.value}-${row.id}`;
  const caption = textNode(parent, 'label', label, 'visually-hidden');
  caption.htmlFor = id;
  const select = document.createElement('select');
  select.id = id;
  options(select, entries, String(session().choices.get(row.id)[key]));
  select.disabled = busy;
  select.addEventListener('change', () => {
    session().choices.get(row.id)[key] = key === 'primary' ? Number(select.value) : select.value;
    renderReview(id);
  });
  parent.append(select);
  return select;
}

function renderDuplicate(row, tr) {
  const identity = document.createElement('td');
  textNode(identity, 'strong', row.members[0].name || '(Unnamed)');
  const details = document.createElement('details');
  textNode(details, 'summary', `Compare ${row.members.length} records`);
  for (const member of row.members) {
    const record = document.createElement('div');
    record.className = 'record-details';
    textNode(record, 'strong', member.name || '(Unnamed)');
    textNode(record, 'div', `${member.source} - vCard ${member.version}`, 'muted');
    photoPreview(record, 'Record', member.photo, member.hasPhoto);
    for (const field of member.fields) textNode(record, 'div', field, 'field-preview');
    details.append(record);
  }
  identity.append(details);
  tr.append(identity);
  const identifiers = document.createElement('td');
  const numbers = [...new Set(row.members.map(member => member.numbers).filter(Boolean))];
  const emails = [...new Set(row.members.map(member => member.emails).filter(Boolean))];
  textNode(identifiers, 'div', numbers.slice(0, 2).join(' / ') || 'No normalized phone', 'identifier');
  textNode(identifiers, 'div', emails.slice(0, 2).join(' / '), 'muted identifier');
  if (numbers.length > 2 || emails.length > 2) textNode(identifiers, 'div', 'More in Compare records', 'muted');
  tr.append(identifiers);
  const actions = document.createElement('td');
  const action = choiceSelect(actions, row, [['keep', 'Keep separate'], ['merge', 'Merge this group']], 'Operation', 'action');
  if (!row.mergeable) {
    action.options[1].disabled = true;
    textNode(actions, 'div', row.reason || 'Mixed vCard versions: keep separate or re-export in the same version.', 'review-warning');
  } else if (session().choices.get(row.id).action === 'merge') {
    choiceSelect(actions, row, row.members.map(member => [String(member.id), `Primary: ${member.name || '(Unnamed)'} - ${member.source}`]), 'Primary record (wins conflicts)', 'primary');
  }
  tr.append(actions);
}

function renderPhotoRow(row, tr) {
  const identity = document.createElement('td');
  textNode(identity, 'strong', row.targetName || row.name || '(Unnamed)');
  if (row.targetName && row.name !== row.targetName) textNode(identity, 'div', `WhatsApp: ${row.name}`, 'muted');
  textNode(identity, 'div', row.numbers || 'No usable phone number', 'identifier muted');
  textNode(identity, 'span', row.kind === 'matched' ? 'Photo conflict' : 'Proposed addition', 'row-badge');
  tr.append(identity);
  const photos = document.createElement('td');
  const pair = document.createElement('div');
  pair.className = 'photo-options';
  if (row.kind === 'matched') photoPreview(pair, 'iCloud', row.existingPhoto, row.hasExistingPhoto);
  photoPreview(pair, 'WhatsApp', row.whatsappPhoto, row.hasWhatsappPhoto);
  photos.append(pair);
  tr.append(photos);
  const actions = document.createElement('td');
  if (row.kind === 'matched') {
    choiceSelect(actions, row, [['', 'Choose a photo...'], ['keep', 'Keep iCloud photo'], ['whatsapp', 'Use WhatsApp photo']], 'Photo to keep', 'action');
  } else {
    choiceSelect(actions, row, [['skip', 'Skip addition'], ['add', 'Add this contact']], 'Operation', 'action');
  }
  tr.append(actions);
}

function renderReview(focusId) {
  const state = session();
  const loaded = !!state.loaded;
  const nameWarning = document.getElementById('merge-name-warning');
  nameWarning.hidden = !state.loaded?.repairedNames;
  nameWarning.textContent = state.loaded?.repairedNames
    ? `Filled ${state.loaded.repairedNames} missing or blank contact names; ${state.loaded.unnamedContacts} use "Unnamed contact" labels. None skipped for missing names. Source files unchanged.`
    : '';
  document.querySelector('.merge-workspace').classList.toggle('is-loaded', loaded);
  document.getElementById('merge-sources').hidden = !loaded;
  document.getElementById('merge-tools').hidden = !loaded;
  saveMerge.hidden = !loaded;
  document.getElementById('merge-pagination').hidden = !loaded;
  document.getElementById('merge-files').textContent = state.loaded?.files.join(' + ') || '';
  review.replaceChildren();
  if (!loaded) {
    saveMerge.disabled = true;
    return;
  }
  const all = pendingRows();
  const rows = filteredRows();
  const pages = Math.max(1, Math.ceil(rows.length / Number(pageSize.value)));
  state.page = Math.min(state.page, pages - 1);
  const start = state.page * Number(pageSize.value);
  const visible = rows.slice(start, start + Number(pageSize.value));
  if (!all.length) {
    textNode(review, 'p', workflow.value === 'combine'
      ? 'No duplicate candidates. All contacts will be combined; any name repairs are reported above.'
      : 'No decisions needed. Save to apply the automatic photo selections.');
  } else if (!rows.length) {
    textNode(review, 'p', 'No contacts match these filters. Other review choices are retained.');
  } else {
    const table = document.createElement('table');
    table.className = 'contact-table';
    textNode(table, 'caption', workflow.value === 'combine' ? 'Potential duplicate groups' : 'Contacts needing your input', 'visually-hidden');
    const head = document.createElement('thead');
    const headings = document.createElement('tr');
    for (const title of ['Contact', workflow.value === 'combine' ? 'Phones / emails' : 'Photos', 'Review operation']) {
      const th = textNode(headings, 'th', title);
      th.scope = 'col';
    }
    head.append(headings);
    table.append(head);
    const body = document.createElement('tbody');
    for (const row of visible) {
      const tr = document.createElement('tr');
      if (['merge', 'whatsapp', 'add'].includes(state.choices.get(row.id).action)) tr.className = 'row-selected';
      if (workflow.value === 'combine') renderDuplicate(row, tr);
      else renderPhotoRow(row, tr);
      body.append(tr);
    }
    table.append(body);
    review.append(table);
  }
  const unresolved = all.filter(row => row.kind === 'matched' && !state.choices.get(row.id).action).length;
  const merging = all.filter(row => state.choices.get(row.id).action === 'merge').length;
  document.getElementById('merge-count').textContent = `${rows.length ? start + 1 : 0}-${start + visible.length} of ${rows.length} matching rows (${all.length} total). ` +
    (workflow.value === 'combine' ? `${merging} groups approved to merge; other groups stay separate.` : `${unresolved} photo decisions remaining. New contacts are skipped unless added.`);
  document.getElementById('merge-page').textContent = `Page ${state.page + 1} of ${pages}`;
  previous.disabled = busy || state.page === 0;
  next.disabled = busy || state.page >= pages - 1;
  applyBulk.textContent = `Apply to filtered (${rows.length})`;
  applyBulk.disabled = busy || !rows.length || !bulk.value;
  saveMerge.disabled = busy || unresolved > 0;
  if (focusId) (document.getElementById(focusId) || review).focus();
}

function renderWorkflow() {
  const combine = workflow.value === 'combine';
  document.getElementById('merge-help').textContent = combine
    ? 'Choose up to five VCF files. Unique contacts are retained; potential duplicates stay separate unless you approve merging them. No WhatsApp connection is needed.'
    : 'Select the iCloud export first, then the WhatsApp export. Select numbered parts together in each dialog. Only photo conflicts and proposed additions are shown; other iCloud fields are preserved.';
  loadMerge.textContent = combine ? 'Select up to 5 VCF files' : 'Select iCloud + WhatsApp VCFs';
  search.value = session().search;
  options(filter, combine
    ? [['all', 'All duplicate groups'], ['merge', 'Approved to merge'], ['keep', 'Kept separate']]
    : [['all', 'All decisions'], ['pending', 'Unresolved photo conflicts'], ['matched', 'All photo conflicts'], ['new', 'Proposed additions']], session().filter);
  options(bulk, combine
    ? [['', 'Choose a bulk action...'], ['keep', 'Keep groups separate'], ['merge', 'Merge compatible groups']]
    : [['', 'Choose a bulk action...'], ['keep', 'Keep iCloud photos'], ['whatsapp', 'Use WhatsApp photos'], ['add', 'Add new contacts'], ['skip', 'Skip new contacts']]);
  message(session().message, session().error);
  renderReview();
}

function setBusy(value) {
  busy = value;
  loadMerge.disabled = value;
  workflow.disabled = value;
  country.disabled = value;
  for (const element of [search, filter, bulk, pageSize]) element.disabled = value;
  renderReview();
}

workflow.addEventListener('change', renderWorkflow);
photoDialog.addEventListener('close', () => document.getElementById('photo-detail').removeAttribute('src'));
photoDialog.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.preventDefault();
    photoDialog.close();
  }
});
search.addEventListener('input', () => {
  session().search = search.value;
  session().page = 0;
  renderReview();
});
filter.addEventListener('change', () => {
  session().filter = filter.value;
  session().page = 0;
  renderReview();
});
bulk.addEventListener('change', () => renderReview());
pageSize.addEventListener('change', () => {
  for (const state of Object.values(sessions)) state.page = 0;
  renderReview();
});
previous.addEventListener('click', () => { session().page--; renderReview(); });
next.addEventListener('click', () => { session().page++; renderReview(); });

applyBulk.addEventListener('click', () => {
  let changed = 0;
  let incompatible = 0;
  for (const row of filteredRows()) {
    if (workflow.value === 'combine') {
      if (bulk.value === 'merge' && !row.mergeable) { incompatible++; continue; }
    } else if (row.kind === 'matched' ? !['keep', 'whatsapp'].includes(bulk.value) : !['add', 'skip'].includes(bulk.value)) {
      continue;
    }
    session().choices.get(row.id).action = bulk.value;
    changed++;
  }
  message(`Applied to ${changed} matching rows across all pages.` +
    (incompatible ? ` ${incompatible} incompatible groups remain separate; inspect their row warnings.` : '') +
    (!changed && !incompatible ? ' This action does not apply to the matching contact types.' : ''), !changed);
  renderReview();
});

loadMerge.addEventListener('click', async () => {
  const state = session();
  state.loaded = null;
  state.choices.clear();
  state.page = 0;
  state.search = '';
  state.filter = 'all';
  renderWorkflow();
  setBusy(true);
  message(workflow.value === 'combine' ? 'Select up to five VCF files...' : 'Select the iCloud export, then the WhatsApp export...');
  try {
    const loaded = await (workflow.value === 'combine' ? window.exporter.loadCombine(country.value) : window.exporter.loadMerge(country.value));
    if (loaded.canceled) {
      message('File selection canceled.');
      return;
    }
    state.loaded = loaded;
    for (const row of loaded.rows) state.choices.set(row.id, workflow.value === 'combine'
      ? { action: 'keep', primary: row.members[0].id }
      : { action: row.needsInput ? row.kind === 'new' ? 'skip' : '' : row.defaultAction });
    if (workflow.value === 'combine') {
      message(`${loaded.total} contacts from ${loaded.files.length} file(s). ${loaded.unique} contacts outside duplicate groups will be retained. ${loaded.rows.length} potential duplicate groups need consideration; all stay separate unless you approve merging.`);
    } else {
      const count = kind => loaded.rows.filter(row => row.kind === kind).length;
      const automatic = loaded.rows.filter(row => row.kind === 'matched' && row.whatsappPhoto && !row.hasExistingPhoto).length;
      const conflicts = loaded.rows.filter(row => row.kind === 'matched' && row.needsInput).length;
      const unsupported = loaded.rows.filter(row => row.kind === 'matched' && row.hasWhatsappPhoto && !row.whatsappPhoto).length;
      message(`${loaded.existing} iCloud contacts preserved. ${count('matched')} matched; ${automatic} photos filled automatically; ${count('combined')} additional WhatsApp entries consolidated. Review ${conflicts} photo conflicts and ${count('new')} proposed additions. ${count('ambiguous') + count('unmatchable')} ambiguous/unusable contacts skipped; ${unsupported} unsupported photos left unchanged.`);
    }
  } catch (error) {
    message(error.message, true);
  } finally {
    setBusy(false);
  }
});

saveMerge.addEventListener('click', async () => {
  setBusy(true);
  try {
    const decisions = session().loaded.rows.map(row => ({ id: row.id, ...session().choices.get(row.id) }));
    const saved = await (workflow.value === 'combine' ? window.exporter.saveCombine(decisions) : window.exporter.saveMerge(decisions));
    if (saved.canceled) message('Save canceled. Your review choices are retained.');
    else if (workflow.value === 'combine') {
      message(`Saved ${saved.exported} contacts in ${saved.files.length} VCF file(s), each at most 5 MB. Merged ${saved.mergedGroups} approved groups, removing ${saved.removed} duplicate records from the output. Source files unchanged. Importing may still create duplicates in your live account.`);
    } else {
      message(`Saved ${saved.existing} existing contacts in ${saved.files.length} VCF file(s), each at most 5 MB, with ${saved.updated} photo updates and ${saved.added} approved additions. Skipped ${saved.skipped}. Source files unchanged. Importing may still create duplicates.`);
    }
  } catch (error) {
    message(error.message, true);
  } finally {
    setBusy(false);
  }
});

renderWorkflow();
