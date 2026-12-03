import { useEffect, useState } from "react";

export function useGalleryFavorites(publicId: string, availableIds: string[]) {
  const key = "parallax:favorites:" + publicId;
  const available = new Set(availableIds);
  const [ids, setIds] = useState<string[]>([]);

  useEffect(() => {
    try {
      const allowed = new Set(availableIds);
      const stored: unknown = JSON.parse(localStorage.getItem(key) || "[]");
      const valid = Array.isArray(stored) ? [...new Set<string>(stored.filter((id): id is string => typeof id === "string" && allowed.has(id)))] : [];
      setIds(valid);
      localStorage.setItem(key, JSON.stringify(valid));
    } catch { setIds([]); }
  }, [key, availableIds]);

  function toggle(id: string) {
    if (!available.has(id)) return;
    setIds(previous => {
      const next = previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id];
      try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Selection still works for this page. */ }
      return next;
    });
  }

  function retain(allowedIds: string[]) {
    const allowed = new Set(allowedIds);
    setIds(previous => {
      const next = previous.filter(id => allowed.has(id));
      try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Selection still works for this page. */ }
      return next;
    });
  }

  return { ids, toggle, retain };
}
