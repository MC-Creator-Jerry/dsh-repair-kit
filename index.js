/**
 * dsh-repair-kit
 *
 * Host plugin that exposes diagnosis and repair tools for DSH itself and for
 * installed third-party plugins. It uses local plugin/config services and the
 * web service for online lookup.
 */

const NAME = 'dsh-repair-kit';

/** @param {unknown} error */
function describeError(error) {
  if (error instanceof Error) return error.message || String(error);
  return String(error);
}

/** @param {unknown} value */
function isObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** @param {unknown} value */
function asString(value) {
  return typeof value === 'string' ? value : '';
}

/** @param {unknown} value */
function jsonSafe(value) {
  const seen = new WeakSet()
  const walk = (v) => {
    if (v === null || v === undefined) return null
    if (typeof v === 'string' || typeof v === 'boolean') return v
    if (typeof v === 'number') return Number.isFinite(v) ? v : null
    if (typeof v === 'bigint') return v.toString()
    if (typeof v === 'function' || typeof v === 'symbol') return String(v)
    if (v instanceof Date) return v.toISOString()
    if (v instanceof Error) return { name: v.name, message: v.message, stack: String(v.stack || '') }
    if (ArrayBuffer.isView(v) && !(v instanceof DataView)) return Array.from(v)
    if (v instanceof ArrayBuffer) return `[ArrayBuffer ${v.byteLength}]`
    if (Array.isArray(v)) return v.map((x) => walk(x))
    if (typeof v === 'object') {
      if (seen.has(v)) return '[Circular]'
      seen.add(v)
      const out = {}
      for (const [k, val] of Object.entries(v)) {
        const w = walk(val)
        if (w !== undefined) out[k] = w
      }
      return out
    }
    return String(v)
  }
  try {
    return walk(value)
  } catch (error) {
    return { error: String(error), value: String(value) }
  }
}

/** @param {unknown} value */
function asStringArray(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((v) => typeof v === 'string');
}

/** @param {unknown} value */
function clampInt(value, min, max, fallback) {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

/** @param {unknown} value @param {number} maxChars */
function truncateText(value, maxChars) {
  let text;
  if (typeof value === 'string') text = value;
  else {
    try { text = JSON.stringify(value, null, 2); }
    catch { text = JSON.stringify(jsonSafe(value), null, 2); }
  }
  if (text.length <= maxChars) return { text, truncated: false };
  return { text: text.slice(0, maxChars) + `\n...[truncated ${text.length - maxChars} chars]`, truncated: true };
}

/** @param {unknown} value */
function jsonText(value) {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return JSON.stringify(jsonSafe(value), null, 2);
  }
}

/** @param {unknown} value */
function textOutput(schema, render) {
  return {
    schema,
    render: (args, value) => render ? render(args, value) : [{ type: 'text', text: jsonText(value) }],
  };
}

function tool(def) {
  return def;
}

/** @param {any} ctx */
function getService(ctx, name) {
  try {
    return ctx.get(name);
  } catch {
    return undefined;
  }
}

/** @param {any} ctx */
function envSnapshot() {
  const keys = [
    'DSH_PROFILE',
    'DSH_PROFILE_DIR',
    'DSH_INSTALL_DIR',
    'DSH_NODE_EXECUTABLE',
    'DSH_HOME',
    'DSH_APP_VERSION',
    'DSH_VERSION',
    'NODE_ENV',
  ];
  /** @type {Record<string, string | null>} */
  const out = {};
  for (const key of keys) {
    const v = process.env[key];
    out[key] = typeof v === 'string' && v ? v : null;
  }
  out.cwd = (() => { try { return process.cwd(); } catch { return null; } })();
  out.platform = process.platform;
  out.arch = process.arch;
  out.node = process.versions?.node ?? null;
  out.electron = process.versions?.electron ?? null;
  out.execPath = process.execPath ?? null;
  return out;
}

/** @param {any} pm */
async function safeListBundles(pm) {
  try {
    const bundles = await pm.listBundles();
    return { ok: true, bundles: Array.isArray(bundles) ? bundles : [] };
  } catch (error) {
    return { ok: false, error: describeError(error), bundles: [] };
  }
}

/** @param {any} pm */
async function safeListPlugins(pm) {
  try {
    const plugins = await pm.listPlugins();
    return { ok: true, plugins: Array.isArray(plugins) ? plugins : [] };
  } catch (error) {
    return { ok: false, error: describeError(error), plugins: [] };
  }
}

/** @param {any} pm */
function safeListVersionExemptions(pm) {
  try {
    const exemptions = pm.listVersionExemptions();
    return { ok: true, exemptions: Array.isArray(exemptions) ? exemptions : [] };
  } catch (error) {
    return { ok: false, error: describeError(error), exemptions: [] };
  }
}

/** @param {any} pm */
async function safeRegistries(pm) {
  try {
    const registries = await pm.registries();
    return { ok: true, registries: Array.isArray(registries) ? registries : [] };
  } catch (error) {
    return { ok: false, error: describeError(error), registries: [] };
  }
}

/** @param {any} bundle */
function summarizeBundle(bundle, { verbose = false } = {}) {
  if (!isObject(bundle)) return bundle;
  const rows = Array.isArray(bundle.rows) ? bundle.rows.map((row) => {
    if (!isObject(row)) return row;
    return {
      rowId: row.rowId ?? row.id ?? null,
      moduleName: row.moduleName ?? row.name ?? null,
      entryId: row.entryId ?? null,
      enabled: row.enabled ?? null,
      fiberPhase: row.fiberPhase ?? null,
      readOnlyReason: row.readOnlyReason ?? null,
      error: row.error ?? null,
    };
  }) : [];
  const out = {
    name: bundle.name ?? null,
    version: bundle.version ?? null,
    enabled: bundle.enabled ?? null,
    installed: bundle.installed ?? null,
    official: bundle.official ?? null,
    availability: isObject(bundle.availability)
      ? (bundle.availability.status ?? (bundle.availability.available === false ? 'unavailable' : 'available'))
      : (bundle.availability ?? null),
    removable: bundle.removable ?? null,
    source: bundle.source ?? null,
    readOnlyReason: bundle.readOnlyReason ?? null,
    error: bundle.error ?? null,
    update: isObject(bundle.update)
      ? { available: bundle.update.available ?? null, latest: bundle.update.latest ?? null, current: bundle.update.current ?? null }
      : (bundle.update ?? null),
    installTarget: bundle.installTarget ?? null,
    rows: verbose ? rows : rows.filter((r) => r && (r.error || r.fiberPhase === 'failed' || r.readOnlyReason === 'management-required')),
    rowCount: rows.length,
  };
  if (verbose && isObject(bundle.meta)) out.meta = bundle.meta;
  return out;
}

/** @param {any} plugin */
function summarizePlugin(plugin, { verbose = false } = {}) {
  if (!isObject(plugin)) return plugin;
  const out = {
    entryId: plugin.entryId ?? plugin.id ?? null,
    moduleName: plugin.moduleName ?? plugin.name ?? null,
    enabled: plugin.enabled ?? null,
    fiberPhase: plugin.fiberPhase ?? null,
    patchId: plugin.patchId ?? null,
    readOnlyReason: plugin.readOnlyReason ?? null,
    error: plugin.error ?? null,
  };
  if (verbose && plugin.meta != null) {
    const meta = isObject(plugin.meta) ? plugin.meta : null;
    if (meta) {
      const title = meta.title;
      const desc = meta.description;
      out.meta = {
        title: typeof title === 'string' ? title : (isObject(title) ? (title.en || title['zh-CN'] || title.zh || Object.values(title)[0] || null) : null),
        description: typeof desc === 'string' ? desc : (isObject(desc) ? (desc.en || desc['zh-CN'] || desc.zh || Object.values(desc)[0] || null) : null),
      };
    } else {
      out.meta = plugin.meta;
    }
  }
  return out;
}

/** @param {string} name */
function normalizeName(name) {
  return asString(name).trim();
}

/** @param {any} configEditor */
function safeConfigEntries(configEditor) {
  try {
    const entries = configEditor.entries();
    return { ok: true, entries: Array.isArray(entries) ? entries : [] };
  } catch (error) {
    return { ok: false, error: describeError(error), entries: [] };
  }
}

/** @param {any} configEditor */
function safeConfigSnapshot(configEditor) {
  try {
    const config = configEditor.configuration();
    return { ok: true, config: Array.isArray(config) ? config : [] };
  } catch (error) {
    return { ok: false, error: describeError(error), config: [] };
  }
}

/** @param {any} entry */
function entryLabel(entry) {
  if (!isObject(entry)) return String(entry);
  return asString(entry.id) || asString(entry.name) || '(anonymous)';
}

function pickEntry(entries, wanted) {
  const target = normalizeName(wanted);
  if (!target) return undefined;
  return entries.find((entry) => {
    if (!isObject(entry)) return false;
    return asString(entry.id) === target || asString(entry.name) === target;
  });
}

function redactConfigValue(value, depth = 0) {
  if (depth > 4) return '[max-depth]';
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redactConfigValue(v, depth + 1));
  if (!isObject(value)) {
    if (typeof value === 'string' && value.length > 500) return value.slice(0, 500) + `...[${value.length} chars]`;
    return value;
  }
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const [k, v] of Object.entries(value).slice(0, 100)) {
    const lower = k.toLowerCase();
    if (lower.includes('token') || lower.includes('secret') || lower.includes('password') || lower.includes('apikey') || lower.includes('api_key')) {
      out[k] = typeof v === 'string' && v ? '[redacted]' : v;
    } else {
      out[k] = redactConfigValue(v, depth + 1);
    }
  }
  return out;
}

function buildStatusTool(runtime) {
  return tool({
    name: 'dsh_repair_status',
    description: 'Inspect DSH runtime and plugin state. Returns environment, plugin/bundle health, optional bundle detail, and optional config snapshot for a config entry. Use before applying repairs.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        bundle: { type: 'string', description: 'Optional bundle/package name to inspect in detail (e.g. "dsh-autorestart" or "@scope/pkg").' },
        pluginId: { type: 'string', description: 'Optional plugin id to locate in plugin list.' },
        configEntry: { type: 'string', description: 'Optional config entry id/name to include (values are redacted for secret-like keys).' },
        includeAllBundles: { type: 'boolean', description: 'Include all bundles (default false; when false only problematic bundles are returned unless bundle is specified).' },
        includeAllPlugins: { type: 'boolean', description: 'Include all plugins (default false; when false only problematic/disabled plugins are returned unless pluginId is specified).' },
      },
    },
    output: textOutput({
      type: 'object',
      additionalProperties: true,
    }),
    async execute(args = {}) {
      const pm = getService(runtime.ctx, 'pluginManager');
      const configEditor = getService(runtime.ctx, 'configEditor');
      const web = getService(runtime.ctx, 'web');

      const bundleName = normalizeName(args.bundle);
      const pluginId = normalizeName(args.pluginId);
      const configEntry = normalizeName(args.configEntry);
      const includeAllBundles = args.includeAllBundles === true;
      const includeAllPlugins = args.includeAllPlugins === true;

      /** @type {any} */
      const result = {
        ok: true,
        env: envSnapshot(),
        services: {
          pluginManager: !!pm,
          configEditor: !!configEditor,
          web: !!web,
        },
      };

      if (pm) {
        const [bundlesRes, pluginsRes, exemptionsRes, registriesRes] = await Promise.all([
          safeListBundles(pm),
          safeListPlugins(pm),
          Promise.resolve(safeListVersionExemptions(pm)),
          safeRegistries(pm),
        ]);

        result.registries = registriesRes;
        result.versionExemptions = exemptionsRes;

        const bundles = bundlesRes.bundles;
        const plugins = pluginsRes.plugins;
        result.bundlesError = bundlesRes.ok ? null : bundlesRes.error;
        result.pluginsError = pluginsRes.ok ? null : pluginsRes.error;

        const problematicBundles = bundles.filter((b) => isObject(b) && (b.error || b.readOnlyReason || (isObject(b.availability) ? b.availability.available === false : false) || (isObject(b.update) ? b.update.available === true : false) || (Array.isArray(b.rows) && b.rows.some((r) => isObject(r) && (r.error || r.fiberPhase === 'failed')))));
        const selectedBundle = bundleName ? bundles.find((b) => isObject(b) && asString(b.name) === bundleName) : undefined;
        let bundleList;
        if (bundleName) bundleList = selectedBundle ? [selectedBundle] : [];
        else if (includeAllBundles) bundleList = bundles;
        else bundleList = problematicBundles;
        result.bundles = bundleList.map((b) => summarizeBundle(b, { verbose: includeAllBundles || !!bundleName }));
        result.bundleSummary = {
          total: bundles.length,
          problematic: problematicBundles.length,
          selectedFound: bundleName ? !!selectedBundle : undefined,
          returned: bundleList.length,
        };

        const problematicPlugins = plugins.filter((p) => isObject(p) && (p.error || p.fiberPhase === 'failed'));
        const selectedPlugin = pluginId
          ? plugins.find((p) => isObject(p) && (asString(p.entryId) === pluginId || asString(p.id) === pluginId || asString(p.patchId) === pluginId || asString(p.moduleName) === pluginId))
          : undefined;
        let pluginList;
        if (pluginId) pluginList = selectedPlugin ? [selectedPlugin] : [];
        else if (includeAllPlugins) pluginList = plugins;
        else pluginList = problematicPlugins;
        pluginList = pluginList.slice(0, 200);
        result.plugins = pluginList.map((p) => summarizePlugin(p, { verbose: includeAllPlugins || !!pluginId }));
        result.pluginSummary = {
          total: plugins.length,
          problematic: problematicPlugins.length,
          selectedFound: pluginId ? !!selectedPlugin : undefined,
          returned: pluginList.length,
        };

        // Keep targeted raw details small and safe (avoid dumping large icons/base64 blobs).
        if (bundleName && selectedBundle && isObject(selectedBundle)) {
          result.bundleRawKeys = Object.keys(selectedBundle).slice(0, 60);
        }
        if (pluginId && selectedPlugin && isObject(selectedPlugin)) {
          result.pluginRawKeys = Object.keys(selectedPlugin).slice(0, 60);
        }

        if (bundleName) {
          try {
            if (typeof pm.readBundleDetail === 'function') {
              result.bundleDetail = await pm.readBundleDetail(bundleName, 'en-US', {});
            }
          } catch (error) {
            const msg = describeError(error);
            // Some environments throw internal TypeError for readBundleDetail; keep diagnostic but don't fail status.
            result.bundleDetailError = msg;
          }
          try {
            if (typeof pm.inspect === 'function') {
              result.bundleInspection = await pm.inspect(bundleName, {}, undefined);
            }
          } catch (error) {
            result.bundleInspectionError = describeError(error);
          }
        }
      } else {
        result.ok = false;
        result.error = 'pluginManager service is not available';
      }

      if (configEditor) {
        const entriesRes = safeConfigEntries(configEditor);
        const mappedEntries = entriesRes.ok ? entriesRes.entries.map((e) => isObject(e) ? { id: e.id ?? null, name: e.name ?? null } : e) : [];
        result.configEntryCount = mappedEntries.length;
        if (configEntry) {
          // Only return the full entry list when no specific entry was requested? keep small.
          result.configEntries = mappedEntries.filter((e) => isObject(e) && (e.id === configEntry || e.name === configEntry));
          const snap = safeConfigSnapshot(configEditor);
          if (!snap.ok) {
            result.configEntryError = snap.error;
          } else {
            const found = pickEntry(snap.config.map((x) => isObject(x) ? x.entry : null).filter(Boolean), configEntry);
            const item = snap.config.find((x) => isObject(x) && isObject(x.entry) && (asString(x.entry.id) === configEntry || asString(x.entry.name) === configEntry));
            result.configSelected = found ? { id: found.id ?? null, name: found.name ?? null } : null;
            if (isObject(item)) {
              result.configValue = {
                inherited: redactConfigValue(item.inherited),
                override: redactConfigValue(item.override),
              };
            } else {
              result.configValue = null;
            }
          }
        } else {
          // Omit full config list by default to keep status output bounded.
          result.configEntriesOmitted = true;
        }
        if (!entriesRes.ok) result.configEntriesError = entriesRes.error;
      } else if (configEntry) {
        result.configEntryError = 'configEditor service is not available';
      }

      return jsonSafe(result);
    },
  });
}

function buildWebTool(runtime) {
  return tool({
    name: 'dsh_repair_web',
    description: 'Search or fetch online information for DSH/plugin repair (docs, npm package pages, GitHub issues, release notes). Returns external untrusted content as data.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['search', 'fetch'], description: 'Online action to perform.' },
        query: { type: 'string', description: 'Search query (for action=search). You can also pass queries.' },
        queries: { type: 'array', items: { type: 'string' }, description: 'Search queries (for action=search).' },
        url: { type: 'string', description: 'HTTP(S) URL to fetch (for action=fetch).' },
        maxChars: { type: 'number', description: 'Max characters to return for fetched/serialized content (default 12000, max 50000).' },
      },
      required: ['action'],
    },
    output: textOutput({
      type: 'object',
      additionalProperties: true,
    }),
    async execute(args = {}, exec) {
      const web = getService(runtime.ctx, 'web');
      if (!web) {
        return jsonSafe({ ok: false, error: 'web service is not available' });
      }
      const action = asString(args.action);
      const maxChars = clampInt(args.maxChars, 1000, 50000, 12000);
      const signal = exec?.signal;

      if (action === 'search') {
        const queries = asStringArray(args.queries);
        const q = normalizeName(args.query);
        const finalQueries = (queries.length ? queries : (q ? [q] : [])).map((s) => s.trim()).filter(Boolean).slice(0, 10);
        if (!finalQueries.length) {
          return { ok: false, error: 'query or queries is required for search' };
        }
        try {
          const ready = typeof web.searchReady === 'function' ? await web.searchReady() : { ok: true };
          if (ready && ready.ok === false) {
            return { ok: false, action, ready, hint: 'Configure a web search provider in DSH settings, or use action=fetch with a known URL.' };
          }
        } catch (error) {
          // ignore readiness probe errors and try search
        }
        try {
          const result = await web.search({ queries: finalQueries, limit: 8 }, signal);
          const trimmed = truncateText(result, maxChars);
          let parsed;
          try {
            parsed = JSON.parse(trimmed.text);
          } catch {
            parsed = trimmed.text;
          }
          return jsonSafe({ ok: true, action, queries: finalQueries, result: parsed, truncated: trimmed.truncated });
        } catch (error) {
          return jsonSafe({ ok: false, action, queries: finalQueries, error: describeError(error) });
        }
      }

      if (action === 'fetch') {
        const url = normalizeName(args.url);
        if (!url) return { ok: false, error: 'url is required for fetch' };
        try {
          const result = await web.fetch({ url }, signal);
          const body = isObject(result?.body) ? asString(result.body.content) : '';
          const trimmed = truncateText(body, maxChars);
          return jsonSafe({
            ok: true,
            action,
            url: result?.url ?? url,
            statusCode: result?.statusCode ?? null,
            truncated: !!result?.truncated || trimmed.truncated,
            contentKind: isObject(result?.body) ? result.body.kind ?? null : null,
            content: trimmed.text,
          });
        } catch (error) {
          return jsonSafe({ ok: false, action, url, error: describeError(error) });
        }
      }

      return jsonSafe({ ok: false, error: `Unsupported action: ${action}` });
    },
  });
}

function buildApplyTool(runtime) {
  return tool({
    name: 'dsh_repair_apply',
    description: 'Apply a repair action for DSH or an installed plugin. Supports enabling/disabling plugins or bundles, installing/updating/removing bundles, waiting for install, and patching a config entry. Use dsh_repair_status first to confirm targets.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: [
            'set_plugin_enabled',
            'set_bundle_enabled',
            'install_bundle',
            'update_bundle',
            'remove_bundle',
            'wait_for_install',
            'cancel_install',
            'set_version_exemption',
            'edit_config_entry',
            'inspect_package',
            'list_versions',
          ],
          description: 'Repair action.',
        },
        id: { type: 'string', description: 'Plugin id (for set_plugin_enabled) or config entry id/name (for edit_config_entry).' },
        name: { type: 'string', description: 'Bundle/package name (for bundle actions).' },
        spec: { type: 'string', description: 'Install spec or package name (for install_bundle/inspect_package).' },
        version: { type: 'string', description: 'Target version (for update_bundle/list_versions).' },
        enabled: { type: 'boolean', description: 'Desired enabled state (for enable/disable actions).' },
        requestId: { type: 'string', description: 'Install request id (for wait_for_install/cancel_install/update_bundle/install_bundle).' },
        registry: { type: 'string', description: 'Optional npm registry URL.' },
        approvedBuilds: { type: 'array', items: { type: 'string' }, description: 'Approved build script package names, only when explicitly approved by the user.' },
        acceptRisk: { type: 'boolean', description: 'For set_version_exemption only, after explicit user permission for the exact version pair.' },
        runtimeVersion: { type: 'string', description: 'Exact DSH runtime version for set_version_exemption.' },
        packageVersion: { type: 'string', description: 'Exact installed package name@version for set_version_exemption.' },
        patch: { type: 'object', additionalProperties: true, description: 'For edit_config_entry: shallow-merged into current config object (top-level keys).' },
        replace: { type: 'object', additionalProperties: true, description: 'For edit_config_entry: replaces current config object entirely.' },
        removeKeys: { type: 'array', items: { type: 'string' }, description: 'For edit_config_entry: top-level keys to remove after merge/replace.' },
      },
      required: ['action'],
    },
    output: textOutput({
      type: 'object',
      additionalProperties: true,
    }),
    async execute(args = {}, exec) {
      const pm = getService(runtime.ctx, 'pluginManager');
      const configEditor = getService(runtime.ctx, 'configEditor');
      const action = asString(args.action);
      const signal = exec?.signal;

      try {
        switch (action) {
          case 'set_plugin_enabled': {
            if (!pm) return { ok: false, error: 'pluginManager service is not available' };
            const id = normalizeName(args.id);
            if (!id) return { ok: false, error: 'id is required' };
            if (typeof args.enabled !== 'boolean') return { ok: false, error: 'enabled(boolean) is required' };
            const result = await pm.setPluginEnabled(id, args.enabled);
            return { ok: true, action, id, enabled: args.enabled, result };
          }
          case 'set_bundle_enabled': {
            if (!pm) return { ok: false, error: 'pluginManager service is not available' };
            const name = normalizeName(args.name);
            if (!name) return { ok: false, error: 'name is required' };
            if (typeof args.enabled !== 'boolean') return { ok: false, error: 'enabled(boolean) is required' };
            const result = await pm.setBundleEnabled(name, args.enabled);
            return { ok: true, action, name, enabled: args.enabled, result };
          }
          case 'install_bundle': {
            if (!pm) return { ok: false, error: 'pluginManager service is not available' };
            const spec = normalizeName(args.spec || args.name);
            if (!spec) return { ok: false, error: 'spec (or name) is required' };
            const options = {
              ...(typeof args.enabled === 'boolean' ? { enabled: args.enabled } : {}),
              ...(normalizeName(args.requestId) ? { requestId: normalizeName(args.requestId) } : {}),
              ...(normalizeName(args.registry) ? { registry: normalizeName(args.registry) } : {}),
              ...(Array.isArray(args.approvedBuilds) ? { approvedBuilds: asStringArray(args.approvedBuilds) } : {}),
            };
            const result = await pm.installBundle(spec, options);
            return { ok: true, action, spec, options, result };
          }
          case 'update_bundle': {
            if (!pm) return { ok: false, error: 'pluginManager service is not available' };
            const name = normalizeName(args.name);
            if (!name) return { ok: false, error: 'name is required' };
            const version = normalizeName(args.version) || undefined;
            const options = {
              ...(normalizeName(args.registry) ? { registry: normalizeName(args.registry) } : {}),
              ...(normalizeName(args.spec) ? { spec: normalizeName(args.spec) } : {}),
              ...(normalizeName(args.requestId) ? { requestId: normalizeName(args.requestId) } : {}),
            };
            const result = await pm.updateBundle(name, version, options);
            return { ok: true, action, name, version: version ?? null, options, result };
          }
          case 'remove_bundle': {
            if (!pm) return { ok: false, error: 'pluginManager service is not available' };
            const name = normalizeName(args.name);
            if (!name) return { ok: false, error: 'name is required' };
            const result = await pm.removeBundle(name);
            return { ok: true, action, name, result };
          }
          case 'wait_for_install': {
            if (!pm) return { ok: false, error: 'pluginManager service is not available' };
            const requestId = normalizeName(args.requestId);
            if (!requestId) return { ok: false, error: 'requestId is required' };
            const result = await pm.waitForInstall(requestId);
            return { ok: true, action, requestId, result };
          }
          case 'cancel_install': {
            if (!pm) return { ok: false, error: 'pluginManager service is not available' };
            const requestId = normalizeName(args.requestId);
            if (!requestId) return { ok: false, error: 'requestId is required' };
            const result = await pm.cancelInstall(requestId);
            return { ok: true, action, requestId, result };
          }
          case 'set_version_exemption': {
            if (!pm) return { ok: false, error: 'pluginManager service is not available' };
            const packageVersion = normalizeName(args.packageVersion || args.spec || args.name);
            const runtimeVersion = normalizeName(args.runtimeVersion);
            if (!packageVersion) return { ok: false, error: 'packageVersion is required (exact name@version)' };
            if (!runtimeVersion) return { ok: false, error: 'runtimeVersion is required' };
            if (typeof args.enabled !== 'boolean') return { ok: false, error: 'enabled(boolean) is required' };
            const acceptRisk = args.acceptRisk === true;
            const result = await pm.setVersionExemption(packageVersion, runtimeVersion, args.enabled, acceptRisk);
            return { ok: true, action, packageVersion, runtimeVersion, enabled: args.enabled, acceptRisk, result };
          }
          case 'inspect_package': {
            if (!pm) return { ok: false, error: 'pluginManager service is not available' };
            const spec = normalizeName(args.spec || args.name);
            if (!spec) return { ok: false, error: 'spec (or name) is required' };
            const options = {
              ...(normalizeName(args.registry) ? { registry: normalizeName(args.registry) } : {}),
            };
            const result = await pm.inspect(spec, options, signal);
            return { ok: true, action, spec, options, result };
          }
          case 'list_versions': {
            if (!pm) return { ok: false, error: 'pluginManager service is not available' };
            const name = normalizeName(args.name || args.spec);
            if (!name) return { ok: false, error: 'name is required' };
            const options = {
              ...(normalizeName(args.registry) ? { registry: normalizeName(args.registry) } : {}),
            };
            const result = await pm.listVersions(name, options, signal);
            return { ok: true, action, name, options, result };
          }
          case 'edit_config_entry': {
            if (!configEditor) return { ok: false, error: 'configEditor service is not available' };
            const id = normalizeName(args.id);
            if (!id) return { ok: false, error: 'id (config entry id/name) is required' };
            const patch = isObject(args.patch) ? args.patch : null;
            const replace = isObject(args.replace) ? args.replace : null;
            const removeKeys = asStringArray(args.removeKeys);
            if (!patch && !replace && removeKeys.length === 0) {
              return { ok: false, error: 'Provide patch, replace, or removeKeys' };
            }
            const entries = configEditor.entries();
            const entry = pickEntry(Array.isArray(entries) ? entries : [], id);
            if (!entry) {
              return { ok: false, error: `Config entry not found: ${id}`, available: (Array.isArray(entries) ? entries : []).map(entryLabel) };
            }
            let before = null;
            let after = null;
            await configEditor.edit(entry, (current) => {
              const base = isObject(current) ? { ...current } : {};
              before = redactConfigValue(base);
              let next = replace ? { ...replace } : { ...base, ...(patch || {}) };
              for (const key of removeKeys) {
                delete next[key];
              }
              after = redactConfigValue(next);
              return next;
            });
            return { ok: true, action, entry: { id: entry.id ?? null, name: entry.name ?? null }, before, after };
          }
          default:
            return { ok: false, error: `Unsupported action: ${action}` };
        }
      } catch (error) {
        return { ok: false, action, error: describeError(error) };
      }
    },
  });
}

export default {
  name: NAME,
  inject: ['pluginManager', 'tools'],

  /**
   * @param {any} ctx
   */
  apply(ctx) {
    const log = typeof ctx.logger === 'function' ? ctx.logger(NAME) : console;
    const runtime = { ctx, log };

    const definitions = [
      buildStatusTool(runtime),
      buildWebTool(runtime),
      buildApplyTool(runtime),
    ];

    for (const definition of definitions) {
      ctx.effect(
        () => ctx.tools.register(definition),
        `dsh-repair-kit: tool ${definition.name}`,
      );
    }

    // Lightweight HTTP status endpoint for local debugging / automation.
    ctx.effect(() => {
      const webServer = getService(ctx, 'webServer');
      if (!webServer || typeof webServer.register !== 'function') return () => {};
      return webServer.register({
        method: 'GET',
        path: '/dsh-repair-kit/status',
        async handler() {
          const pm = getService(ctx, 'pluginManager');
          let bundles = [];
          let plugins = [];
          if (pm) {
            try { bundles = (await pm.listBundles()).map(summarizeBundle); } catch {}
            try { plugins = (await pm.listPlugins()).map(summarizePlugin); } catch {}
          }
          return {
            statusCode: 200,
            body: {
              name: NAME,
              env: envSnapshot(),
              bundles: bundles.length,
              plugins: plugins.length,
            },
          };
        },
      });
    }, 'dsh-repair-kit: http status');

    log.info('dsh-repair-kit loaded');
  },
};
