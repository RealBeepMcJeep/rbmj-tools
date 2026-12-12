export type CachedAssetSource = 'cache' | 'network-cached' | 'network';

export interface LoadCachedTextAssetOptions {
  cacheName: string;
  prefix: string;
}

export interface LoadCachedTextAssetResult {
  text: string;
  source: CachedAssetSource;
  url: string;
}

function resolveAssetUrl(assetUrl: string): string {
  const base =
    typeof globalThis.location !== 'undefined' && typeof globalThis.location.href === 'string'
      ? globalThis.location.href
      : 'http://localhost/';
  return new URL(assetUrl, base).toString();
}

function matchesPrefix(url: string, prefix: string): boolean {
  if (!prefix) return false;
  try {
    const pathname = new URL(url).pathname;
    const filename = pathname.slice(pathname.lastIndexOf('/') + 1);
    return filename.startsWith(prefix);
  } catch {
    return url.includes(prefix);
  }
}

export async function loadCachedTextAsset(
  assetUrl: string,
  options: LoadCachedTextAssetOptions,
): Promise<LoadCachedTextAssetResult> {
  const resolvedUrl = resolveAssetUrl(assetUrl);

  let cache: Cache | null = null;
  if (typeof globalThis.caches !== 'undefined') {
    try {
      cache = await globalThis.caches.open(options.cacheName);
    } catch {
      cache = null;
    }
  }

  if (cache) {
    try {
      const cachedResponse = await cache.match(resolvedUrl);
      if (cachedResponse) {
        const text = await cachedResponse.text();
        return { text, source: 'cache', url: resolvedUrl };
      }
    } catch {
      cache = null;
    }
  }

  const response = await fetch(resolvedUrl);
  if (!response.ok) {
    throw new Error(`Failed to fetch model asset (${response.status} ${response.statusText})`);
  }

  if (cache) {
    let cloneForCache: Response | null = null;
    try {
      cloneForCache = response.clone();
    } catch {
      cloneForCache = null;
    }
    const text = await response.text();
    if (cloneForCache) {
      try {
        await cache.put(resolvedUrl, cloneForCache);
        const keys = await cache.keys();
        for (const req of keys) {
          if (req.url !== resolvedUrl && matchesPrefix(req.url, options.prefix)) {
            await cache.delete(req);
          }
        }
        return { text, source: 'network-cached', url: resolvedUrl };
      } catch {
        return { text, source: 'network', url: resolvedUrl };
      }
    }
    return { text, source: 'network', url: resolvedUrl };
  }

  const text = await response.text();
  return { text, source: 'network', url: resolvedUrl };
}
