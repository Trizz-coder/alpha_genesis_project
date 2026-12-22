import React, { useEffect, useState } from 'react';
import { AlertTriangle, ExternalLink, Newspaper, RefreshCw } from 'lucide-react';
import { fetchJson } from '../services/fetchJson';

interface NewsItem {
  id: string;
  title: string;
  source: string;
  url: string;
  publishedAt: string;
  category: string;
}

interface MarketNewsPanelProps {
  filterKeyword?: string;
}

// Shared across widget mounts (homepage + hero card) so simultaneous mounts
// issue one request, and remounts reuse the last good headlines.
interface NewsResponse { items?: NewsItem[]; fetchedAt?: string; error?: string; warning?: string; stale?: boolean; cached?: boolean }
let sharedNews: { items: NewsItem[]; fetchedAt: string | null; stale: boolean } | null = null;
let sharedInFlight: Promise<NewsResponse> | null = null;

function fetchNewsShared(force: boolean): Promise<NewsResponse> {
  if (!sharedInFlight) {
    sharedInFlight = (async () => {
      let lastErr: unknown = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const json = await fetchJson<NewsResponse>(`/api/news?force=${force ? '1' : '0'}`);
          if (Array.isArray(json.items) && json.items.length > 0) return json;
          lastErr = new Error(json.error || 'Live news headlines unavailable right now.');
        } catch (err) { lastErr = err; }
        if (attempt < 2) await new Promise((r) => setTimeout(r, attempt === 0 ? 1000 : 3000));
      }
      throw lastErr instanceof Error ? lastErr : new Error('Unable to reach /api/news.');
    })().finally(() => { sharedInFlight = null; });
  }
  return sharedInFlight;
}

export const MarketNewsPanel: React.FC<MarketNewsPanelProps> = ({ filterKeyword }) => {
  const [items, setItems] = useState<NewsItem[]>(sharedNews?.items ?? []);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fetchedAt, setFetchedAt] = useState<string | null>(sharedNews?.fetchedAt ?? null);
  const [stale, setStale] = useState(Boolean(sharedNews?.stale));

  const loadNews = async (force = false) => {
    setLoading(true);
    try {
      const json = await fetchNewsShared(force);
      const nextItems = json.items as NewsItem[];
      const nextFetchedAt = json.fetchedAt || new Date().toISOString();
      sharedNews = { items: nextItems, fetchedAt: nextFetchedAt, stale: Boolean(json.stale) };
      setItems(nextItems);
      setFetchedAt(nextFetchedAt);
      setStale(Boolean(json.stale));
      setErrorMsg(null);
    } catch (err) {
      // Keep showing last good headlines; only surface an error when we have none.
      if (sharedNews && sharedNews.items.length > 0) {
        setItems(sharedNews.items); setFetchedAt(sharedNews.fetchedAt); setStale(true); setErrorMsg(null);
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to reach /api/news.');
      }
    } finally { setLoading(false); }
  };

  useEffect(() => {
    void loadNews(false);
    const id = setInterval(() => { if (!document.hidden) void loadNews(false); }, 5 * 60_000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const visibleItems = filterKeyword
    ? items.filter(
        (n) =>
          n.title.toLowerCase().includes(filterKeyword.toLowerCase()) ||
          n.category.toLowerCase().includes(filterKeyword.toLowerCase())
      )
    : items;

  const displayed = visibleItems.length > 0 ? visibleItems : items;

  return (
    <section className="glass-panel rounded-xl overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 px-5 py-3.5 dark:border-slate-800/80">
        <div className="flex items-center gap-2">
          <Newspaper className="h-4 w-4 text-sky-500" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Live Market News Feed
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              Public crypto &amp; equity headlines ·{' '}
              {fetchedAt
                ? `Updated ${new Date(fetchedAt).toLocaleTimeString('en-US', { hour12: false })}${stale ? ' · showing last headlines' : ''}`
                : 'Connecting'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadNews(true)}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white/80 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh News
        </button>
      </div>

      {loading && items.length === 0 ? (
        <div className="p-5 space-y-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-12 rounded-lg skeleton-shimmer" />
          ))}
        </div>
      ) : errorMsg && items.length === 0 ? (
        <div className="p-5 flex items-start gap-2.5 text-xs text-amber-700 dark:text-amber-400">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">Market news feed unavailable</div>
            <p className="mt-0.5 opacity-90">{errorMsg}</p>
          </div>
        </div>
      ) : (
        <div className="divide-y divide-slate-200/60 dark:divide-slate-800/70 max-h-96 overflow-y-auto">
          {displayed.slice(0, 8).map((item) => (
            <a
              key={item.id}
              href={item.url}
              target="_blank"
              rel="noreferrer"
              className="flex items-start justify-between gap-3 px-5 py-3 text-xs hover:bg-slate-50/70 dark:hover:bg-slate-800/35 transition-colors"
            >
              <div className="space-y-1 min-w-0">
                <div className="font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                  {item.title}
                </div>
                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  <span className="text-sky-600 dark:text-sky-400">{item.source}</span>
                  <span>·</span>
                  <span>{item.category}</span>
                  <span>·</span>
                  <span>
                    {new Date(item.publishedAt).toLocaleString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false,
                    })}
                  </span>
                </div>
              </div>
              <ExternalLink className="h-3.5 w-3.5 text-slate-400 shrink-0 mt-0.5" />
            </a>
          ))}
        </div>
      )}
    </section>
  );
};
