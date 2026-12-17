import { useCallback, useRef, useState } from 'react';
import { api, errorText, type Session } from '../bridge';
import { chatTrace } from '../lib/chat-debug';
import { SessionTitles } from '../lib/session-titles';

const PAGE_SIZE = 50;

function recentFirst(rows: Session[]) {
  const latest = new Map<string, Session>();
  for (const row of rows) {
    const prior = latest.get(row.id);
    if (!prior || row.updatedAt >= prior.updatedAt) latest.set(row.id, row);
  }
  return [...latest.values()].sort((a, b) => b.updatedAt - a.updatedAt || b.id.localeCompare(a.id));
}

export function useSessions() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');
  const cursor = useRef(0);
  const more = useRef(false);
  const fetching = useRef(false);
  const epoch = useRef(0);
  const refreshPromise = useRef<Promise<Session[]> | null>(null);
  const refreshPending = useRef(false);
  const titleRevision = useRef(0);
  const titleChanges = useRef(new Map<string, { revision: number; title: string }>());
  const [titles] = useState(
    () =>
      new SessionTitles({
        generate: (id, content) => api(`/session/${id}/title-suggestion`, 'POST', { content }),
        save: (id, title, generation) =>
          api(`/session/${id}/title`, 'PATCH', {
            title,
            ...(generation ? { generation } : {}),
          }),
        changed: ({ id, title }) => {
          titleChanges.current.set(id, { revision: ++titleRevision.current, title });
          while (titleChanges.current.size > 100)
            titleChanges.current.delete(titleChanges.current.keys().next().value!);
          setSessions((rows) => rows.map((row) => (row.id === id ? { ...row, title } : row)));
        },
      }),
  );
  const mergeTitles = (rows: Session[], started: number) =>
    rows.map((row) => {
      const change = titleChanges.current.get(row.id);
      return change && change.revision > started ? { ...row, title: change.title } : row;
    });

  const refreshSessions = useCallback((): Promise<Session[]> => {
    if (refreshPromise.current) {
      // An update arriving after the server read its snapshot needs a trailing read.
      refreshPending.current = true;
      chatTrace('session-list').mark('joined');
      return refreshPromise.current;
    }
    const trace = chatTrace('session-list');
    const request = ++epoch.current;
    const titlesStarted = titleRevision.current;
    const count = Math.max(PAGE_SIZE, cursor.current);
    fetching.current = true;
    setLoading(true);
    setError('');
    const promise = (async () => {
      try {
        // Refresh the loaded window, not just page one: title/run events must not
        // discard older sessions or leave an offset pointing into a reordered list.
        const rows: Session[] = [];
        let batch: Session[];
        do {
          trace.mark('page', { cursor: rows.length });
          batch = await api<Session[]>(`/session?limit=${PAGE_SIZE}&offset=${rows.length}`);
          rows.push(...batch);
        } while (batch.length === PAGE_SIZE && rows.length < count);
        const mergedRows = mergeTitles(recentFirst(rows), titlesStarted);
        if (request === epoch.current) {
          cursor.current = rows.length;
          more.current = batch.length === PAGE_SIZE;
          setHasMore(more.current);
          setSessions(mergedRows);
          for (const [id, change] of titleChanges.current)
            if (change.revision <= titlesStarted) titleChanges.current.delete(id);
        }
        return mergedRows;
      } catch (cause) {
        trace.mark('error');
        if (request === epoch.current) setError(errorText(cause));
        throw cause;
      } finally {
        if (request === epoch.current) {
          fetching.current = false;
          setLoading(false);
        }
        refreshPromise.current = null;
        if (refreshPending.current) {
          refreshPending.current = false;
          void refreshSessions().catch(() => {});
        }
        trace.mark('end');
      }
    })();
    refreshPromise.current = promise;
    return promise;
  }, []);

  const loadMore = useCallback(async () => {
    if (fetching.current || !more.current) return;
    const request = epoch.current;
    const titlesStarted = titleRevision.current;
    const offset = cursor.current;
    fetching.current = true;
    setLoading(true);
    setError('');
    try {
      const batch = await api<Session[]>(`/session?limit=${PAGE_SIZE}&offset=${offset}`);
      if (request !== epoch.current) return;
      cursor.current = offset + batch.length;
      more.current = batch.length === PAGE_SIZE;
      setHasMore(more.current);
      setSessions((previous) => recentFirst([...previous, ...mergeTitles(batch, titlesStarted)]));
    } catch (cause) {
      if (request === epoch.current) setError(errorText(cause));
    } finally {
      if (request === epoch.current) {
        fetching.current = false;
        setLoading(false);
      }
    }
  }, []);

  const renameSession = useCallback(
    (id: string, title: string) => titles.rename(id, title),
    [titles],
  );
  const prepareSessionTitle = useCallback((id: string) => titles.prepare(id), [titles]);
  const generateSessionTitle = useCallback(
    (id: string, content: string) => titles.accepted(id, content),
    [titles],
  );
  const clearSessionTitles = useCallback(() => titles.clear(), [titles]);

  return {
    sessions,
    loading,
    hasMore,
    error,
    refreshSessions,
    loadMore,
    renameSession,
    prepareSessionTitle,
    generateSessionTitle,
    clearSessionTitles,
  };
}
