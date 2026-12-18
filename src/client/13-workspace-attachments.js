    /** @file 任务附件的 IndexedDB 存储与上传组装。 */

    // ---------- task attachments: bytes in IndexedDB, only descriptors in localStorage ----------
    const WF_ATTACH_DB = 'dsh-workflow-canvas';

    const WF_ATTACH_STORE = 'job-attachments';

    const WF_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

    const wfAttachmentMemory = new Map();

    let wfAttachmentDbPromise = null;

    function wfNewAttachmentId() {
      return 'att' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    }

    function wfAttachmentDisplayName(file, kind) {
      const name = String((file && file.name) || '').trim();
      if (name) return name;
      return kind === 'image' ? ('screenshot-' + Date.now() + '.png') : ('file-' + Date.now());
    }

    /** 附件文件卡上的类型角标：取扩展名，最多四位。 */
    function wfAttachmentBadge(name) {
      const base = String(name || '').split(/[\\/]/).pop() || '';
      const dot = base.lastIndexOf('.');
      if (dot <= 0 || dot === base.length - 1) return 'FILE';
      return base.slice(dot + 1).toUpperCase().slice(0, 4);
    }

    /** 拖拽数据是否携带文件（含 DSH 应用内文件拖拽令牌）。 */
    function wfDragHasFiles(ev) {
      const dt = ev && ev.dataTransfer;
      if (!dt) return false;
      if (dt.files && dt.files.length) return true;
      try {
        const types = Array.from(dt.types || []);
        return types.indexOf('Files') >= 0 || types.indexOf('application/x-dsh-file') >= 0;
      } catch (_e) { return false; }
    }

    /** 从 DSH 应用内文件拖拽数据还原文件；无令牌或服务不可用时返回 null。 */
    function wfReadDshFileDrag(dt) {
      try {
        const types = dt && dt.types ? Array.from(dt.types) : [];
        if (types.indexOf('application/x-dsh-file') < 0) return null;
        const svc = wfGetService('fileDrag');
        return svc && typeof svc.read === 'function' ? (svc.read(dt) || null) : null;
      } catch (_e) { return null; }
    }

    function wfNormalizeAttachmentMeta(raw) {
      if (!raw || typeof raw !== 'object' || !raw.id) return null;
      const mediaType = String(raw.mediaType || '');
      const kind = raw.kind === 'image' && wfIsImageType(mediaType) ? 'image' : 'file';
      return {
        id: String(raw.id),
        kind,
        name: String(raw.name || (kind === 'image' ? 'image.png' : 'file')),
        mediaType,
        size: Number(raw.size) || 0,
      };
    }

    function wfOpenAttachmentDb() {
      if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB unavailable'));
      if (wfAttachmentDbPromise) return wfAttachmentDbPromise;
      wfAttachmentDbPromise = new Promise((resolve, reject) => {
        let req;
        try { req = indexedDB.open(WF_ATTACH_DB, 1); } catch (err) { reject(err); return; }
        req.onupgradeneeded = () => {
          try {
            const db = req.result;
            if (!db.objectStoreNames.contains(WF_ATTACH_STORE)) db.createObjectStore(WF_ATTACH_STORE, { keyPath: 'id' });
          } catch (_e) { /* ignore */ }
        };
        req.onsuccess = () => {
          const db = req.result;
          try {
            db.onversionchange = () => {
              wfAttachmentDbPromise = null;
              try { db.close(); } catch (_e) { /* ignore */ }
            };
          } catch (_e) { /* ignore */ }
          resolve(db);
        };
        req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
        req.onblocked = () => reject(new Error('IndexedDB blocked'));
      }).catch((err) => { wfAttachmentDbPromise = null; throw err; });
      return wfAttachmentDbPromise;
    }

    async function wfPutAttachmentBlob(att) {
      const db = await wfOpenAttachmentDb();
      await new Promise((resolve, reject) => {
        let tx;
        try { tx = db.transaction(WF_ATTACH_STORE, 'readwrite'); } catch (err) { reject(err); return; }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed'));
        tx.onabort = () => reject(tx.error || new Error('IndexedDB write aborted'));
        try {
          tx.objectStore(WF_ATTACH_STORE).put({ id: att.id, name: att.name, mediaType: att.mediaType, size: att.size, file: att.file });
        } catch (err) {
          try { tx.abort(); } catch (_e) { /* ignore */ }
          reject(err);
        }
      });
    }

    async function wfGetAttachmentBlob(id) {
      if (!id) return null;
      if (wfAttachmentMemory.has(id)) return wfAttachmentMemory.get(id);
      if (typeof indexedDB === 'undefined') return null;
      const db = await wfOpenAttachmentDb();
      const record = await new Promise((resolve, reject) => {
        let req;
        try {
          req = db.transaction(WF_ATTACH_STORE, 'readonly').objectStore(WF_ATTACH_STORE).get(id);
        } catch (err) { reject(err); return; }
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('IndexedDB read failed'));
      });
      const file = record && record.file;
      if (file) wfAttachmentMemory.set(id, file);
      return file || null;
    }

    async function wfDeleteAttachmentBlobs(ids) {
      const list = (Array.isArray(ids) ? ids : [ids]).map((id) => String(id || '')).filter(Boolean);
      if (!list.length) return;
      for (const id of list) wfAttachmentMemory.delete(id);
      if (typeof indexedDB === 'undefined') return;
      try {
        const db = await wfOpenAttachmentDb();
        await new Promise((resolve, reject) => {
          let tx;
          try { tx = db.transaction(WF_ATTACH_STORE, 'readwrite'); } catch (err) { reject(err); return; }
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error || new Error('IndexedDB delete failed'));
          tx.onabort = () => reject(tx.error || new Error('IndexedDB delete aborted'));
          const store = tx.objectStore(WF_ATTACH_STORE);
          for (const id of list) store.delete(id);
        });
      } catch (_e) { /* best effort */ }
    }

    function wfCleanupJobAttachments(job) {
      if (!job || !Array.isArray(job.attachments) || !job.attachments.length) return;
      const ids = job.attachments.map((a) => a && a.id).filter(Boolean);
      if (ids.length) wfDeleteAttachmentBlobs(ids).catch(() => {});
    }

    /** Store composer drafts and report which blobs this call added; failures roll back only those. */
    async function wfPersistAttachmentDrafts(drafts, options) {
      const opts = options || {};
      const existing = new Set(Array.isArray(opts.existingIds) ? opts.existingIds : []);
      const meta = [];
      const addedIds = [];
      try {
        for (const draft of (Array.isArray(drafts) ? drafts : [])) {
          const file = draft && draft.file;
          if (!file) {
            if (opts.skipMissing) continue;
            const name = String((draft && draft.name) || '');
            throw new Error(typeof opts.missingMessage === 'function'
              ? opts.missingMessage(name)
              : 'Attachment data is missing: ' + name);
          }
          const id = draft.id ? String(draft.id) : wfNewAttachmentId();
          const mediaType = String(draft.mediaType || file.type || '');
          const kind = draft.kind === 'image' && wfIsImageType(mediaType) ? 'image' : 'file';
          const name = String(draft.name || file.name || (kind === 'image' ? 'image.png' : 'file'));
          const size = Number(draft.size != null ? draft.size : file.size) || 0;
          wfAttachmentMemory.set(id, file);
          await wfPutAttachmentBlob({ id, name, mediaType, size, file });
          if (!existing.has(id)) addedIds.push(id);
          meta.push({ id, kind, name, mediaType, size });
        }
      } catch (err) {
        if (addedIds.length) await wfDeleteAttachmentBlobs(addedIds).catch(() => {});
        throw err;
      }
      return { meta, addedIds };
    }

    /** Load stored attachment bytes for the edit composer; missing blobs are marked, not dropped. */
    async function wfLoadAttachmentDrafts(metas) {
      const loaded = [];
      for (const meta of (Array.isArray(metas) ? metas : [])) {
        let file = null;
        try { file = await wfGetAttachmentBlob(meta.id); } catch (_e) { file = null; }
        let previewUrl = '';
        if (file && meta.kind === 'image') {
          try { previewUrl = URL.createObjectURL(file); } catch (_e) { previewUrl = ''; }
        }
        loaded.push({ ...meta, file, previewUrl, missing: !file });
      }
      return loaded;
    }

    function wfAttachmentSummary(attachments, en, max) {
      const list = (Array.isArray(attachments) ? attachments : [])
        .filter(Boolean)
        .map((a) => String(a.name || ''))
        .filter(Boolean);
      if (!list.length) return '';
      const n = Number(max) || 3;
      const shown = list.slice(0, n);
      const more = list.length > n ? (en ? ' +' + (list.length - n) + ' more' : ' 等 ' + list.length + ' 个') : '';
      return shown.join(en ? ', ' : '、') + more;
    }

    function wfReadFileBase64(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const value = String(reader.result || '');
          resolve(value.slice(value.indexOf(',') + 1));
        };
        reader.onerror = () => reject(reader.error || new Error('文件读取失败'));
        reader.readAsDataURL(file);
      });
    }

    async function wfPromptPartsForJob(job, sessionId) {
      const parts = [];
      const upload = wfGetFileUploadSvc();
      for (const att of (Array.isArray(job.attachments) ? job.attachments : [])) {
        const file = await wfGetAttachmentBlob(att.id);
        if (!file) throw new Error((job.lang === 'en' ? 'Attachment data is missing: ' : '附件已丢失：') + att.name);
        const name = att.name || file.name || 'attachment';
        if (att.kind === 'image' && upload && typeof upload.uploadImage === 'function') {
          const result = await upload.uploadImage(sessionId, file, att.mediaType, name);
          if (!result || result.ok !== true) {
            throw new Error((result && result.error && result.error.message) || (job.lang === 'en' ? 'Image upload failed' : '图片上传失败'));
          }
          parts.push({ type: 'file', receiptId: result.value.receiptId });
        } else if (att.kind === 'image') {
          parts.push({ type: 'image', mediaType: att.mediaType, data: await wfReadFileBase64(file), name });
        } else {
          if (!upload || typeof upload.upload !== 'function') {
            throw new Error(job.lang === 'en' ? 'File upload is not available in this DSH.' : '当前 DSH 没有可用的文件上传服务。');
          }
          const result = await upload.upload(sessionId, file, name);
          if (!result || result.ok !== true) {
            throw new Error((result && result.error && result.error.message) || (job.lang === 'en' ? 'File upload failed' : '文件上传失败'));
          }
          parts.push({ type: 'file', receiptId: result.value.receiptId });
        }
      }
      if (job.prompt) parts.push({ type: 'text', text: job.prompt });
      return parts;
    }
