import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";
import {
  deduplicateSavedCareers,
  getSavedCareersStorageKey,
  mapDbRowToSavedCareer,
  normalizeCareerSlug,
  resolveCareerMetadata,
  type SavedCareerItem,
} from "@/lib/savedCareers";

export type { SavedCareerItem } from "@/lib/savedCareers";

const UPDATE_EVENT = "zertainity_saved_careers_updated";

function readCachedBookmarks(storageKey: string): SavedCareerItem[] {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const normalized: SavedCareerItem[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue;
      const obj = entry as Partial<SavedCareerItem>;
      const slug = normalizeCareerSlug(obj.slug || obj.title || "");
      if (!slug) continue;
      const resolved = resolveCareerMetadata(slug, {
        title: obj.title,
        category: obj.category,
      });
      normalized.push({
        id: obj.id || resolved.slug,
        slug: resolved.slug,
        title: resolved.title,
        category: resolved.category,
        saved_at: obj.saved_at || new Date().toISOString(),
        isKnownSlug: resolved.isKnownSlug,
      });
    }
    return deduplicateSavedCareers(normalized);
  } catch {
    return [];
  }
}

function writeCachedBookmarks(storageKey: string, items: SavedCareerItem[]): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(items));
    window.dispatchEvent(new CustomEvent(UPDATE_EVENT, { detail: { storageKey, items } }));
  } catch (err) {
    console.error("Failed to persist saved careers cache:", err);
  }
}

export function useSavedCareers() {
  const [userId, setUserId] = useState<string | null>(null);
  const [savedCareers, setSavedCareers] = useState<SavedCareerItem[]>(() =>
    readCachedBookmarks(getSavedCareersStorageKey(null))
  );
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const storageKey = getSavedCareersStorageKey(userId);

  useEffect(() => {
    const handleCustomUpdate = (e: Event) => {
      const detail = (e as CustomEvent<{ storageKey?: string; items?: SavedCareerItem[] }>).detail;
      if (!detail || detail.storageKey === storageKey) {
        setSavedCareers(readCachedBookmarks(storageKey));
      }
    };
    const handleStorage = (e: StorageEvent) => {
      if (!e.key || e.key === storageKey) {
        setSavedCareers(readCachedBookmarks(storageKey));
      }
    };
    window.addEventListener(UPDATE_EVENT, handleCustomUpdate);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener(UPDATE_EVENT, handleCustomUpdate);
      window.removeEventListener("storage", handleStorage);
    };
  }, [storageKey]);

  const syncFromSession = useCallback(async (uid: string | null, isActive: () => boolean) => {
    const key = getSavedCareersStorageKey(uid);
    if (!uid) {
      if (isActive()) {
        setUserId(null);
        setSavedCareers(readCachedBookmarks(key));
        setError(null);
        setIsLoading(false);
      }
      return;
    }

    if (isActive()) {
      setUserId(uid);
      setIsLoading(true);
      setError(null);
    }

    try {
      const { data, error: queryError } = await supabase
        .from("user_saved_careers")
        .select("id, career_slug, created_at")
        .eq("user_id", uid)
        .order("created_at", { ascending: false });

      if (!isActive()) return;

      if (queryError) {
        setError(queryError.message);
        setSavedCareers(readCachedBookmarks(key));
        return;
      }

      const dbItems = (data ?? [])
        .map(mapDbRowToSavedCareer)
        .filter((item): item is SavedCareerItem => item !== null);
      const merged = deduplicateSavedCareers(dbItems);
      setSavedCareers(merged);
      writeCachedBookmarks(key, merged);
    } catch (err) {
      if (!isActive()) return;
      const msg = err instanceof Error ? err.message : "Failed to load saved careers";
      setError(msg);
      setSavedCareers(readCachedBookmarks(key));
    } finally {
      if (isActive()) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    const isActive = () => mounted;

    supabase.auth
      .getSession()
      .then(({ data: { session } }) => {
        void syncFromSession(session?.user?.id ?? null, isActive);
      })
      .catch(() => {
        if (mounted) {
          setUserId(null);
          setIsLoading(false);
        }
      });

    const { data: authSubscription } = supabase.auth.onAuthStateChange((_event, session) => {
      void syncFromSession(session?.user?.id ?? null, isActive);
    });

    return () => {
      mounted = false;
      authSubscription?.subscription?.unsubscribe();
    };
  }, [syncFromSession]);

  const isSaved = useCallback(
    (slugOrTitle: string): boolean => {
      const target = normalizeCareerSlug(slugOrTitle);
      if (!target) return false;
      return savedCareers.some((c) => normalizeCareerSlug(c.slug || c.title) === target);
    },
    [savedCareers]
  );

  const toggleSaveCareer = useCallback(
    async (career: { slug?: string; title: string; category?: string }): Promise<boolean> => {
      const resolved = resolveCareerMetadata(career.slug || career.title, {
        title: career.title,
        category: career.category,
      });
      if (!resolved.slug) return false;

      const currentlySaved = savedCareers.some(
        (c) => normalizeCareerSlug(c.slug || c.title) === resolved.slug
      );
      const previous = savedCareers;
      setError(null);

      if (currentlySaved) {
        const updated = savedCareers.filter(
          (c) => normalizeCareerSlug(c.slug || c.title) !== resolved.slug
        );
        setSavedCareers(updated);
        writeCachedBookmarks(storageKey, updated);

        if (userId) {
          const { error: deleteErr } = await supabase
            .from("user_saved_careers")
            .delete()
            .eq("user_id", userId)
            .eq("career_slug", resolved.slug);

          if (deleteErr) {
            setSavedCareers(previous);
            writeCachedBookmarks(storageKey, previous);
            setError(deleteErr.message);
            toast({
              title: "Unable to Remove Bookmark",
              description: "Please sign in again or retry in a moment.",
              variant: "destructive",
            });
            return true;
          }
        }

        toast({
          title: "Removed from Saved Careers",
          description: `${resolved.title} has been removed from your saved list.`,
        });
        return false;
      }

      const newItem: SavedCareerItem = {
        id: resolved.slug,
        slug: resolved.slug,
        title: resolved.title,
        category: resolved.category,
        saved_at: new Date().toISOString(),
        isKnownSlug: resolved.isKnownSlug,
      };
      const updated = deduplicateSavedCareers([newItem, ...savedCareers]);
      setSavedCareers(updated);
      writeCachedBookmarks(storageKey, updated);

      if (userId) {
        const { data: insertedRow, error: insertErr } = await supabase
          .from("user_saved_careers")
          .insert({
            user_id: userId,
            career_slug: resolved.slug,
          })
          .select("id, career_slug, created_at")
          .single();

        if (insertErr) {
          // Treat Postgres unique violation (23505) as idempotent bookmark preservation
          if (insertErr.code !== "23505") {
            setSavedCareers(previous);
            writeCachedBookmarks(storageKey, previous);
            setError(insertErr.message);
            toast({
              title: "Unable to Save Career",
              description: "Your bookmark could not be saved. Please try again.",
              variant: "destructive",
            });
            return false;
          }
        } else if (insertedRow?.id) {
          const persisted = updated.map((item) =>
            item.slug === resolved.slug
              ? {
                  ...item,
                  id: insertedRow.id,
                  saved_at: insertedRow.created_at || item.saved_at,
                }
              : item
          );
          setSavedCareers(persisted);
          writeCachedBookmarks(storageKey, persisted);
        }
      }

      toast({
        title: "Career Saved! 🎯",
        description: `${resolved.title} is now saved in your bookmarks & dashboard.`,
      });
      return true;
    },
    [savedCareers, storageKey, userId]
  );

  const removeSavedCareer = useCallback(
    async (slugOrTitle: string): Promise<void> => {
      const target = normalizeCareerSlug(slugOrTitle);
      if (!target) return;

      const previous = savedCareers;
      const updated = savedCareers.filter(
        (c) => normalizeCareerSlug(c.slug || c.title) !== target
      );
      setError(null);
      setSavedCareers(updated);
      writeCachedBookmarks(storageKey, updated);

      if (userId) {
        const { error: deleteErr } = await supabase
          .from("user_saved_careers")
          .delete()
          .eq("user_id", userId)
          .eq("career_slug", target);

        if (deleteErr) {
          setSavedCareers(previous);
          writeCachedBookmarks(storageKey, previous);
          setError(deleteErr.message);
          toast({
            title: "Unable to Remove Bookmark",
            description: "Please retry in a moment.",
            variant: "destructive",
          });
          return;
        }
      }

      toast({
        title: "Career Removed",
        description: "Removed from your saved list.",
      });
    },
    [savedCareers, storageKey, userId]
  );

  return {
    savedCareers,
    isSaved,
    toggleSaveCareer,
    removeSavedCareer,
    isLoading,
    error,
  };
}
