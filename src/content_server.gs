// ============================================================
// Content library (built 2026-11-23, Brian: "there also needs to be a
// content library"). Reusable pieces for posts and emails: photos, videos,
// graphics, caption snippets, email text, documents (the sample report),
// testimonials, links. Files stay in Drive/Canva; this holds the link,
// the text, tags and notes. Any signed-in role adds; the owner deletes.
// ============================================================

function _contentById_(id) {
  const r = _byId_(TAB.CONTENT, id);
  if (!r) throw new Error('Content not found: ' + id);
  return r;
}

function _contentClean_(payload, row) {
  if (payload.title !== undefined) row['Title'] = String(payload.title || '').trim();
  if (payload.kind !== undefined) {
    const k = String(payload.kind || 'photo');
    if (CONTENT_KINDS.indexOf(k) === -1) throw new Error('Kind must be one of ' + CONTENT_KINDS.join(', ') + '.');
    row['Kind'] = k;
  }
  if (payload.link !== undefined) row['Link'] = String(payload.link || '').trim();
  if (payload.text !== undefined) row['Text'] = String(payload.text || '');
  if (payload.tags !== undefined) row['Tags'] = _normTags_(payload.tags).join(',');
  if (payload.notes !== undefined) row['Notes'] = String(payload.notes || '');
  return row;
}

function _contentOut_(r) {
  return {
    id: String(r['ID']), title: String(r['Title'] || ''), kind: String(r['Kind'] || 'photo'), link: String(r['Link'] || ''), text: String(r['Text'] || ''),
    tags: _csvList_(r['Tags']), notes: String(r['Notes'] || ''), uses: Number(r['Uses']) || 0,
    createdAt: r['Created At'] || '', createdBy: String(r['Created By'] || ''), updatedAt: r['Updated At'] || '', updatedBy: String(r['Updated By'] || ''),
  };
}

/** Everything in the library, newest first. Any role. */
function listContent() {
  _requireRole_(ROLES.map(function (r) { return r.key; }));
  return _readTab_(TAB.CONTENT).map(_contentOut_).sort(function (a, b) { return new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime(); });
}

function createContent(payload) {
  const me = _requireRole_(SOCIAL_WRITE_ROLES);
  payload = payload || {};
  const row = _contentClean_(Object.assign({ kind: 'photo' }, payload), {});
  if (!row['Title']) throw new Error('Give it a title.');
  if (!row['Link'] && !String(row['Text'] || '').trim()) throw new Error('Add a link or some text; an empty item is no use later.');
  const id = _nextId_(TAB.CONTENT);
  const now = new Date();
  _appendRows_(TAB.CONTENT, [Object.assign({ 'ID': id, 'Title': '', 'Kind': 'photo', 'Link': '', 'Text': '', 'Tags': '', 'Notes': '', 'Uses': 0 }, row, { 'Created At': now, 'Created By': me.email, 'Updated At': now, 'Updated By': me.email })]);
  return { id: id };
}

function saveContent(id, payload) {
  const me = _requireRole_(SOCIAL_WRITE_ROLES);
  const r = _contentById_(id);
  const row = _contentClean_(payload || {}, {});
  if (row['Title'] === '') throw new Error('Title is required.');
  row['Updated At'] = new Date(); row['Updated By'] = me.email;
  _updateRow_(TAB.CONTENT, r._row, row);
  return { ok: true };
}

function deleteContent(id) {
  _requireRole_(ADMIN_ROLES);
  const r = _contentById_(id);
  _getTab_(TAB.CONTENT).deleteRow(r._row);
  return { ok: true };
}

/** Count a use (the Social editor pulled it in, or "Use in a post"). */
function _contentUsed_(id) {
  const r = _byId_(TAB.CONTENT, id);
  if (r) _updateRow_(TAB.CONTENT, r._row, { 'Uses': (Number(r['Uses']) || 0) + 1 });
}

/** Start a social draft from a library item: text becomes the caption, a picture/video becomes the image link. */
function useContentInPost(id) {
  _requireRole_(SOCIAL_WRITE_ROLES);
  const r = _contentById_(id);
  const kind = String(r['Kind'] || '');
  const visual = ['photo', 'video', 'graphic'].indexOf(kind) !== -1;
  const post = createSocialPost({
    title: String(r['Title']), status: 'idea',
    caption: visual ? '' : String(r['Text'] || ''),
    imageLink: visual ? String(r['Link'] || '') : '',
    notes: (visual && r['Text'] ? String(r['Text']) + '\n' : '') + (r['Link'] && !visual ? 'Link: ' + String(r['Link']) + '\n' : '') + 'From the library: ' + String(r['ID']),
  });
  _contentUsed_(id);
  return post;
}

/** The Social editor's picker took this item. */
function markContentUsed(id) {
  _requireRole_(SOCIAL_WRITE_ROLES);
  _contentUsed_(id);
  return { ok: true };
}


// ============================================================
// Uploads: files dropped on the library go to Drive, the item keeps the link
// ============================================================

/**
 * The shared Drive folder. The owner creates it once (in their Drive, shared with the domain for editing);
 * everyone else finds it by id. Files uploaded by Tanner or Caitlin are created inside it, so they sit
 * in the same place whoever dropped them.
 */
function _contentFolder_(session) {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty(PROP_CONTENT_FOLDER_ID);
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (err) { /* deleted or no access: fall through */ }
  }
  if (!session || session.role !== 'owner') throw new Error('The Drive folder for uploads is not set up yet. Ask Brian to open the Content library once; that creates it.');
  const root = DriveApp.getRootFolder();
  const it = root.getFoldersByName(CONTENT_FOLDER_NAME);
  const folder = it.hasNext() ? it.next() : root.createFolder(CONTENT_FOLDER_NAME);
  try { folder.setSharing(DriveApp.Access.DOMAIN, DriveApp.Permission.EDIT); } catch (err) { /* Workspace may forbid domain sharing; files still work for the owner */ }
  props.setProperty(PROP_CONTENT_FOLDER_ID, folder.getId());
  return folder;
}

function _contentSubfolder_(folder, kind) {
  const name = CONTENT_SUBFOLDERS[kind] || 'Other';
  const it = folder.getFoldersByName(name);
  return it.hasNext() ? it.next() : folder.createFolder(name);
}

/** Where uploads go, for the page header. Any role; the owner's visit creates the folder. */
function contentFolderInfo() {
  const session = _requireRole_(ROLES.map(function (r) { return r.key; }));
  try {
    const f = _contentFolder_(session);
    return { ready: true, name: f.getName(), url: f.getUrl(), maxMb: CONTENT_MAX_UPLOAD_MB };
  } catch (err) {
    return { ready: false, name: CONTENT_FOLDER_NAME, url: '', maxMb: CONTENT_MAX_UPLOAD_MB, problem: String(err.message || err) };
  }
}

function _contentKindForMime_(mime, name) {
  const m = String(mime || '').toLowerCase(), n = String(name || '').toLowerCase();
  if (/^image\//.test(m)) return 'photo';
  if (/^video\//.test(m)) return 'video';
  if (/\.(ai|psd|sketch|fig)$/.test(n)) return 'graphic';
  return 'document';
}

/**
 * Store a dropped file in the library folder and hand back the link to put on the item.
 * @param {{name:string, mime:string, data:string}} file  data = base64 (no data: prefix)
 * @return {{id:string, name:string, mime:string, link:string, size:number, kind:string, shared:boolean}}
 */
function uploadContentFile(file) {
  const session = _requireRole_(SOCIAL_WRITE_ROLES);
  file = file || {};
  const name = String(file.name || '').trim();
  if (!name) throw new Error('The file has no name.');
  if (!file.data) throw new Error('The file is empty.');
  const bytes = Utilities.base64Decode(String(file.data));
  const size = bytes.length;
  if (size > CONTENT_MAX_UPLOAD_MB * 1024 * 1024) throw new Error('That file is over ' + CONTENT_MAX_UPLOAD_MB + ' MB. Upload it to Drive yourself and paste the link instead.');
  const mime = String(file.mime || '').trim() || 'application/octet-stream';
  const kind = _contentKindForMime_(mime, name);
  const folder = _contentSubfolder_(_contentFolder_(session), kind);
  const drive = folder.createFile(Utilities.newBlob(bytes, mime, name));
  let shared = false;
  // A link that goes into an email must open for a realtor outside the domain.
  try { drive.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); shared = true; } catch (err) { shared = false; }
  return { id: drive.getId(), name: drive.getName(), mime: mime, link: drive.getUrl(), size: size, kind: kind, shared: shared };
}
