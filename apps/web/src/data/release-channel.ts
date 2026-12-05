type ReleaseChannel = "stable" | "beta";
const CHANNEL_STORAGE_KEY = "pc-next-release-channel";
const channelListeners = new Set<() => void>();

export function getReleaseChannel(): ReleaseChannel {
  try {
    return localStorage.getItem(CHANNEL_STORAGE_KEY) === "beta" ? "beta" : "stable";
  } catch {
    return "stable";
  }
}

export function setReleaseChannel(next: ReleaseChannel) {
  try {
    localStorage.setItem(CHANNEL_STORAGE_KEY, next);
  } catch {
    // Ignore storage failures in restricted contexts.
  }
  for (const listener of channelListeners) listener();
}

export function subscribeReleaseChannel(listener: () => void) {
  channelListeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === CHANNEL_STORAGE_KEY) listener();
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    channelListeners.delete(listener);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

