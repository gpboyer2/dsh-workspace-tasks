    /** @file 会话任务的模型能力公共工具。 */

    // 官方 composer 的模型座策略：DeepSeek 自家路由的默认不是 off 时隐藏 off。
    const WF_MODEL_OFF_HIDDEN_PROVIDERS = ['deepseek-account', 'deepseek-official'];

    // DSH composer 的提供方排序：DeepSeek 自家路由优先，其余保持目录顺序。
    const MODEL_PROVIDER_ORDER = ['deepseek-account', 'deepseek-official'];

    let wfModelCatalogCache = { groups: [], defaultSelection: null, loaded: false, failed: false };

    /** Keep the last usable catalog, but stop the picker from claiming it is still loading. */
    function wfModelCatalogFailed() {
      wfModelCatalogCache = { ...wfModelCatalogCache, loaded: true, failed: true };
      return wfModelCatalogCache;
    }

    /** Normalize an optional per-task model choice ({ provider, model, reasoningEffort? }). */
    function wfNormalizeModelSelection(raw) {
      if (!raw || typeof raw !== 'object') return null;
      const provider = String(raw.provider || '').trim();
      const model = String(raw.model || '').trim();
      if (!provider || !model) return null;
      const reasoningEffort = raw.reasoningEffort === undefined || raw.reasoningEffort === null
        ? ''
        : String(raw.reasoningEffort).trim();
      return reasoningEffort ? { provider, model, reasoningEffort } : { provider, model };
    }

    /** Resolve one provider/model choice against the catalog groups. */
    function wfModelEntry(selection, groups) {
      if (!selection) return null;
      const list = Array.isArray(groups) ? groups : [];
      for (const group of list) {
        if (!group || group.id !== selection.provider) continue;
        for (const model of (Array.isArray(group.models) ? group.models : [])) {
          if (!model || model.id !== selection.model) continue;
          const reasoning = model.reasoning || {};
          return {
            provider: group.id,
            providerName: group.name || group.id,
            model: model.id,
            modelName: model.name || model.id,
            efforts: Array.isArray(reasoning.efforts) ? reasoning.efforts : [],
            defaultEffort: reasoning.defaultEffort || '',
          };
        }
      }
      return null;
    }

    /** Visible reasoning efforts for one model entry (official DeepSeek off policy). */
    function wfModelEfforts(entry) {
      if (!entry) return [];
      const hidesOff = WF_MODEL_OFF_HIDDEN_PROVIDERS.indexOf(entry.provider) >= 0 && entry.defaultEffort !== 'off';
      return entry.efforts.filter((effort) => effort && effort.id && !(hidesOff && effort.id === 'off'));
    }

    /** Provider heading copy matching DSH's model menu. */
    function wfModelGroupName(group, en) {
      if (group && group.id === 'deepseek-account') return en ? 'DeepSeek Account' : 'DeepSeek 账号';
      return (group && (group.name || group.id)) || '';
    }

    const orderModelGroups = (groups) => {
      const list = Array.isArray(groups) ? groups.filter(Boolean) : [];
      const rank = (group) => {
        const i = MODEL_PROVIDER_ORDER.indexOf(group && group.id);
        return i === -1 ? MODEL_PROVIDER_ORDER.length : i;
      };
      return list
        .map((group, i) => ({ group, i }))
        .sort((a, b) => rank(a.group) - rank(b.group) || a.i - b.i)
        .map((entry) => entry.group);
    };

    const modelProviderName = (group, translate) => {
      if (group && group.id === 'deepseek-account') return translate('providerAccount');
      return (group && (group.name || group.id)) || '';
    };

    /** Fetch DSH's shared model catalog lazily; a missing host namespace fails quiet. */
    function wfFetchModelCatalog() {
      const modelsRemote = wfGetRemoteNamespace('models');
      if (!modelsRemote || typeof modelsRemote.catalog !== 'function') return Promise.resolve(wfModelCatalogFailed());
      return modelsRemote.catalog().then((res) => {
        if (!res || !res.ok || !res.value) return wfModelCatalogFailed();
        const value = res.value;
        wfModelCatalogCache = {
          groups: Array.isArray(value.groups) ? value.groups : [],
          defaultSelection: wfNormalizeModelSelection(value.default || value.current),
          loaded: true,
          failed: false,
        };
        return wfModelCatalogCache;
      }).catch(() => wfModelCatalogFailed());
    }

    /** Apply a task's chosen model to its target session before the prompt is queued. */
    async function wfApplyTaskModel(selection, sessionId) {
      const sel = wfNormalizeModelSelection(selection);
      if (!sel) return;
      const remoteSession = wfGetRemoteNamespace('session');
      if (!remoteSession || typeof remoteSession.selectModel !== 'function') throw new Error('模型服务不可用');
      const request = { sessionId, provider: sel.provider, model: sel.model };
      if (sel.reasoningEffort) request.reasoningEffort = sel.reasoningEffort;
      const res = await remoteSession.selectModel(request);
      if (!res || res.ok !== true) {
        const detail = res && res.error && (res.error.message || res.error.code);
        throw new Error('模型切换失败' + (detail ? '：' + detail : ''));
      }
    }
