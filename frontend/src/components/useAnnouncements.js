import { useCallback, useEffect, useRef, useState } from 'react';
import api, { errorMessage } from '../api/client';

const path = '/v1/help-desk/announcements';
const stamp = item => [Date.parse(item.created_at), item.id];
function newer(item, previous) {
  const [time, id] = stamp(item);
  return !previous || time > previous[0] || (time === previous[0] && id > previous[1]);
}

function stored(key) {
  try { return JSON.parse(sessionStorage.getItem(key)); } catch { return null; }
}

function remember(key, value) {
  try { sessionStorage.setItem(key, JSON.stringify(value)); } catch {}
}

export default function useAnnouncements(userId, enabled, reactToUpdate) {
  const [feed, setFeed] = useState(null);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(null);
  const [dismissed, setDismissed] = useState(null);
  const request = useRef(null);
  const pending = useRef(new Set());
  const lastArrival = useRef(null);
  const site = feed?.site_id;
  const key = `beebo:${userId}:${site}`;
  const items = feed?.items ?? [];
  const unread = items.filter(item => !item.is_read);
  const latest = unread[0];

  const refresh = useCallback(async () => {
    if (!enabled || request.current || pending.current.size) return;
    const controller = new AbortController();
    request.current = controller;
    try {
      const { data: { data } } = await api.get(path, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setFeed(data);
      setError('');
    } catch (err) {
      if (!controller.signal.aborted) setError(errorMessage(err));
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    const first = setTimeout(refresh, 0);
    const poll = setInterval(refresh, 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(poll);
      request.current?.abort();
      request.current = null;
    };
  }, [enabled, refresh]);

  useEffect(() => {
    setExpanded(null);
    setDismissed(null);
  }, [site]);

  const showBubble = latest && newer(latest, dismissed?.key === key ? dismissed.value : stored(key + ':later'));
  useEffect(() => {
    if (!showBubble) return;
    const previous = lastArrival.current?.key === key ? lastArrival.current.value : stored(key + ':seen');
    if (newer(latest, previous)) {
      lastArrival.current = { key, value: stamp(latest) };
      remember(key + ':seen', stamp(latest));
      reactToUpdate('arrival');
    }
  }, [latest, key, showBubble, reactToUpdate]);

  const dismiss = () => {
    const value = stamp(latest);
    remember(key + ':later', value);
    setDismissed({ key, value });
  };

  const markRead = async targets => {
    const ids = targets.filter(item => !item.is_read && !pending.current.has(item.id)).map(item => item.id);
    if (!ids.length) return;
    // Discard an older poll so it cannot undo an optimistic read.
    request.current?.abort();
    ids.forEach(id => pending.current.add(id));
    const selected = new Set(ids);
    const update = is_read => setFeed(current => ({
      ...current, items: current.items.map(item => selected.has(item.id) ? { ...item, is_read } : item),
    }));
    update(true);
    setError('');
    try {
      const url = ids.length === 1 ? `${path}/${ids[0]}/read` : path + '/read';
      await api.post(url, { site_id: site, ids });
    } catch {
      update(false);
      setError('Could not save read status. Expand the update again to retry.');
    } finally {
      ids.forEach(id => pending.current.delete(id));
    }
  };

  const expand = item => {
    setExpanded(item.id);
    markRead([item]);
  };

  return {
    items, latest, count: unread.length, showBubble, dismiss, error, refresh, loading: !feed && !error,
    expanded, expand, collapse: () => setExpanded(null), markAll: () => markRead(unread),
  };
}
