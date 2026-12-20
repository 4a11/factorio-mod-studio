const minIdLength = 4;
const maxIdLength = 49;

// A suggestion only. The user can set the exact internal name independently of the title.
const letters = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i', й: 'y',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
  і: 'i', ї: 'yi', є: 'ye', ґ: 'g', ł: 'l', ß: 'ss', œ: 'oe',
};

export function suggestModName(title) {
  const ascii = Array.from(title.toLowerCase(), c => letters[c] ?? c).join('')
    .normalize('NFKD').replace(/\p{M}/gu, '');
  return ascii.replace(/[^a-z0-9_]+/g, '-').replace(/^-/, '').slice(0, maxIdLength).replace(/-$/, '');
}

const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function nameProblem(name) {
  if (!name) return 'dialog.error.enter';
  if (!/^[A-Za-z0-9_-]+$/.test(name)) return 'dialog.error.chars';
  if (reserved.test(name)) return 'dialog.error.reserved';
  return name.length < minIdLength || name.length > maxIdLength ? 'dialog.error.length' : '';
}

export function firstModFile(files, template) {
  const order = template === 'runtime-script' ? ['control.lua', 'data.lua'] : ['data.lua', 'control.lua'];
  return order.find(path => files.some(f => f.path === path));
}

// Reserve room for the suffix even when the original ID is already at the portal limit.
export function alternativeIds(id) {
  const suffixes = ['-plus', '-custom', '-2', '-extra', '-3', '-4'];
  return suffixes.map(suffix => id.slice(0, maxIdLength - suffix.length).replace(/[-_]+$/, '') + suffix)
    .filter(candidate => candidate !== id && !nameProblem(candidate));
}

// Keep the initial request and all its alternatives under one cancellation signal.
export function createPortalCheck(lookup, show, inWorkspace = () => false) {
  let current = '';
  let timer;
  let controller;

  async function suggest(id, signal) {
    const candidates = alternativeIds(id).filter(name => !inWorkspace(name));
    const options = [];
    show('taken', 'searching');
    while (candidates.length && options.length < 3) {
      const batch = candidates.splice(0, 3 - options.length);
      const results = await Promise.all(batch.map(async name => {
        try { return (await lookup(name, signal))?.status; }
        catch { return 'unknown'; }
      }));
      if (signal.aborted) return;
      for (const [i, name] of batch.entries()) {
        if (results[i] === 'notFound' && !inWorkspace(name)) options.push(name);
      }
      // Avoid sending another batch on a timeout, network failure or rate limit.
      if (results.some(status => status !== 'taken' && status !== 'notFound')) {
        show('taken', options.length ? 'suggestions' : 'unavailable', options);
        return;
      }
    }
    show('taken', options.length ? 'suggestions' : 'none', options);
  }

  return function check(name) {
    const id = nameProblem(name) ? '' : name;
    if (id === current) return;
    current = id;
    clearTimeout(timer);
    controller?.abort();
    show(id ? 'checking' : '');
    if (!id) return;
    timer = setTimeout(async () => {
      controller = new AbortController();
      const { signal } = controller;
      let status = 'unknown';
      try {
        const result = await lookup(id, signal);
        if (result?.status === 'taken' || result?.status === 'notFound') status = result.status;
      } catch { /* Offline, timeout or expired session. Local creation stays available. */ }
      if (signal.aborted) return;
      if (status === 'taken') await suggest(id, signal);
      else show(status);
    }, 600);
  };
}
