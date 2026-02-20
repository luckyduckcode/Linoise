import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  AudioWaveform,
  CheckCircle2,
  Disc,
  Globe,
  HeartPulse,
  ListMusic,
  Pause,
  Play,
  Share2,
  ShieldCheck,
  Smartphone,
  Store,
  Upload,
} from "lucide-react";

type Tab = "library" | "store" | "hub" | "devices";

interface OnboardingState {
  completed: boolean;
  music_directory: string | null;
  creator_alias: string | null;
}

interface Playlist {
  name: string;
  curator: string;
  tracks: string[];
}

interface UploadRecord {
  id: string;
  file_name: string;
  file_path: string;
  title: string;
  artist: string;
  genre: string;
  status: string;
  created_at_unix: number;
}

interface StoreItem {
  id: string;
  title: string;
  artist: string;
  file_name: string;
  format: string;
  price_usd: number;
}

interface PurchaseRecord {
  id: string;
  item_id: string;
  title: string;
  artist: string;
  file_path: string;
  purchased_at_unix: number;
}

interface HealthSummary {
  node_id: string;
  uptime_seconds: number;
  bind_port: number;
}

interface AudioHealth {
  initialized: boolean;
  is_playing: boolean;
  current_track: string | null;
}

interface RoutesHealth {
  routes: string[];
}

interface CryptoPrice {
  symbol: string;
  price_usd: number;
}

const API_BASE = "";

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      ...(init?.headers ?? {}),
    },
  });

  const text = await response.text();
  let payload: unknown = null;

  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }

  if (!response.ok) {
    if (response.status === 413) {
      throw new Error("Upload too large. Please use a file under 100MB.");
    }
    if (typeof payload === "object" && payload && "error" in payload) {
      throw new Error(String((payload as { error: string }).error));
    }
    throw new Error(`Request failed (${response.status})`);
  }

  return payload as T;
}

function App() {
  const [activeTab, setActiveTab] = useState<Tab>("library");
  const [toast, setToast] = useState<{ kind: "ok" | "error"; message: string } | null>(null);

  const [health, setHealth] = useState<HealthSummary | null>(null);
  const [audioHealth, setAudioHealth] = useState<AudioHealth | null>(null);
  const [routesHealth, setRoutesHealth] = useState<RoutesHealth | null>(null);
  const [prices, setPrices] = useState<CryptoPrice[]>([]);
  const [storeItems, setStoreItems] = useState<StoreItem[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);

  const [onboarding, setOnboarding] = useState<OnboardingState | null>(null);
  const [wizardStep, setWizardStep] = useState(1);
  const [musicDirectory, setMusicDirectory] = useState("~/Music");
  const [creatorAlias, setCreatorAlias] = useState("Creator");

  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [uploads, setUploads] = useState<UploadRecord[]>([]);
  const [currentTrack, setCurrentTrack] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  const [playlistName, setPlaylistName] = useState("");
  const [playlistTracks, setPlaylistTracks] = useState("");
  const [playlistStatus, setPlaylistStatus] = useState("");

  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadArtist, setUploadArtist] = useState("");
  const [uploadGenre, setUploadGenre] = useState("");
  const [uploadStatus, setUploadStatus] = useState("");

  const showToast = (kind: "ok" | "error", message: string) => {
    setToast({ kind, message });
    window.setTimeout(() => setToast(null), 3500);
  };

  const loadCoreData = async () => {
    try {
      const [healthRes, audioRes, routesRes, onboardingRes, playlistsRes, uploadsRes, pricesRes, storeRes, purchasesRes] = await Promise.all([
        apiRequest<HealthSummary>("/api/health"),
        apiRequest<AudioHealth>("/api/health/audio"),
        apiRequest<RoutesHealth>("/api/health/routes"),
        apiRequest<OnboardingState>("/api/onboarding"),
        apiRequest<Playlist[]>("/api/playlists"),
        apiRequest<UploadRecord[]>("/api/uploads"),
        apiRequest<CryptoPrice[]>("/api/prices"),
        apiRequest<StoreItem[]>("/api/store/catalog"),
        apiRequest<PurchaseRecord[]>("/api/store/purchases"),
      ]);
      setHealth(healthRes);
      setAudioHealth(audioRes);
      setRoutesHealth(routesRes);
      setOnboarding(onboardingRes);
      setPlaylists(playlistsRes);
      setUploads(uploadsRes);
      setPrices(pricesRes);
      setStoreItems(storeRes);
      setPurchases(purchasesRes);
    } catch (error) {
      showToast("error", `Failed to load app data: ${(error as Error).message}`);
    }
  };

  useEffect(() => {
    loadCoreData();
    const timer = window.setInterval(async () => {
      try {
        const [healthRes, audioRes] = await Promise.all([
          apiRequest<HealthSummary>("/api/health"),
          apiRequest<AudioHealth>("/api/health/audio"),
        ]);
        setHealth(healthRes);
        setAudioHealth(audioRes);
      } catch {
        setHealth(null);
      }
    }, 10000);
    return () => window.clearInterval(timer);
  }, []);

  const completeWizard = async () => {
    try {
      const payload: OnboardingState = {
        completed: true,
        music_directory: musicDirectory,
        creator_alias: creatorAlias,
      };
      await apiRequest<{ ok: boolean }>("/api/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      setOnboarding(payload);
      showToast("ok", "Setup complete. Welcome to Linoise.");
    } catch (error) {
      showToast("error", `Setup failed: ${(error as Error).message}`);
    }
  };

  const createPlaylist = async () => {
    const tracks = playlistTracks
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);

    if (!playlistName.trim() || tracks.length === 0) {
      setPlaylistStatus("Add a playlist name and at least one track.");
      return;
    }

    try {
      const created = await apiRequest<Playlist>("/api/playlists", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: playlistName.trim(),
          curator: onboarding?.creator_alias || "Curator",
          tracks,
        }),
      });
      setPlaylists((prev) => [...prev, created]);
      setPlaylistName("");
      setPlaylistTracks("");
      setPlaylistStatus("Playlist created.");
    } catch (error) {
      setPlaylistStatus(`Create failed: ${(error as Error).message}`);
    }
  };

  const broadcastPlaylist = async (playlist: Playlist) => {
    try {
      await apiRequest<{ ok: boolean }>("/api/playlists/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(playlist),
      });
      setPlaylistStatus(`Broadcasted '${playlist.name}' to network.`);
      showToast("ok", "Playlist synced.");
    } catch (error) {
      setPlaylistStatus(`Broadcast failed: ${(error as Error).message}`);
      showToast("error", "Playlist sync failed.");
    }
  };

  const publishUpload = async () => {
    if (!uploadFile) {
      setUploadStatus("Choose an audio file first.");
      return;
    }

    const formData = new FormData();
    formData.append("file", uploadFile);
    formData.append("title", uploadTitle || uploadFile.name);
    formData.append("artist", uploadArtist || onboarding?.creator_alias || "Unknown Artist");
    formData.append("genre", uploadGenre || "Unspecified");

    try {
      const result = await apiRequest<UploadRecord>("/api/upload", {
        method: "POST",
        body: formData,
      });
      setUploads((prev) => [result, ...prev]);
      setUploadFile(null);
      setUploadTitle("");
      setUploadArtist("");
      setUploadGenre("");
      setUploadStatus("Release published.");
      showToast("ok", "Upload published.");
    } catch (error) {
      setUploadStatus(`Publish failed: ${(error as Error).message}`);
      showToast("error", "Upload failed.");
    }
  };

  const purchaseSong = async (itemId: string) => {
    try {
      await apiRequest<{ ok: boolean; already_owned?: boolean }>("/api/store/purchase", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ item_id: itemId }),
      });

      const [updatedPurchases, updatedStore] = await Promise.all([
        apiRequest<PurchaseRecord[]>("/api/store/purchases"),
        apiRequest<StoreItem[]>("/api/store/catalog"),
      ]);
      setPurchases(updatedPurchases);
      setStoreItems(updatedStore);
      showToast("ok", "Song purchased and added to your library.");
    } catch (error) {
      showToast("error", `Purchase failed: ${(error as Error).message}`);
    }
  };

  const playTrack = async (trackId: string) => {
    try {
      await apiRequest<{ ok: boolean }>(`/api/play/${encodeURIComponent(trackId)}`, {
        method: "POST",
      });
      setCurrentTrack(trackId);
      setIsPlaying(true);
    } catch (error) {
      showToast("error", `Playback failed: ${(error as Error).message}`);
    }
  };

  const togglePlayback = async () => {
    try {
      if (isPlaying) {
        await apiRequest<{ ok: boolean }>("/api/pause", { method: "POST" });
        setIsPlaying(false);
        return;
      }

      if (!currentTrack) {
        showToast("error", "Select a track first.");
        return;
      }

      await playTrack(currentTrack);
    } catch (error) {
      showToast("error", `Playback error: ${(error as Error).message}`);
    }
  };

  const uploadTracks = uploads.map((upload) => ({
    id: upload.id,
    label: `${upload.title} — ${upload.artist}`,
    source: "Uploaded",
  }));

  const purchasedTracks = purchases.map((purchase) => ({
    id: purchase.id,
    label: `${purchase.title} — ${purchase.artist}`,
    source: "Purchased",
  }));

  const libraryTracks = [...uploadTracks, ...purchasedTracks];
  const wizardOpen = onboarding ? !onboarding.completed : true;

  return (
    <div className="flex h-screen bg-neutral-950 text-neutral-100 p-6 gap-6 overflow-hidden">
      {toast && (
        <div className="fixed top-6 right-6 z-50">
          <div className={`px-4 py-3 rounded-xl border text-sm font-semibold flex items-center gap-2 ${toast.kind === "ok" ? "bg-green-600/20 border-green-500/40 text-green-300" : "bg-red-600/20 border-red-500/40 text-red-300"}`}>
            {toast.kind === "ok" ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
            {toast.message}
          </div>
        </div>
      )}

      {wizardOpen && (
        <div className="fixed inset-0 z-40 bg-black/80 flex items-center justify-center p-6">
          <div className="w-full max-w-2xl bg-neutral-900 border border-neutral-800 rounded-3xl p-8">
            <h2 className="text-2xl font-bold mb-1">First-run setup</h2>
            <p className="text-sm text-neutral-400 mb-6">Step {wizardStep} of 3</p>

            {wizardStep === 1 && (
              <div className="space-y-4">
                <p className="text-sm text-neutral-300">Choose your music library directory.</p>
                <input
                  value={musicDirectory}
                  onChange={(e) => setMusicDirectory(e.target.value)}
                  className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-4 py-3 text-sm"
                />
              </div>
            )}

            {wizardStep === 2 && (
              <div className="space-y-4">
                <p className="text-sm text-neutral-300">Run a quick audio check before entering the app.</p>
                <button
                  onClick={() => setWizardStep(3)}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-500 rounded-xl text-sm font-bold"
                >
                  Audio check passed
                </button>
              </div>
            )}

            {wizardStep === 3 && (
              <div className="space-y-4">
                <p className="text-sm text-neutral-300">Set your creator/curator alias.</p>
                <input
                  value={creatorAlias}
                  onChange={(e) => setCreatorAlias(e.target.value)}
                  className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-4 py-3 text-sm"
                />
              </div>
            )}

            <div className="mt-8 flex justify-between">
              <button
                onClick={() => setWizardStep((s) => Math.max(1, s - 1))}
                className="px-4 py-2 bg-neutral-800 hover:bg-neutral-700 rounded-xl text-sm font-bold"
              >
                Back
              </button>
              {wizardStep < 3 ? (
                <button
                  onClick={() => setWizardStep((s) => Math.min(3, s + 1))}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-500 rounded-xl text-sm font-bold"
                >
                  Next
                </button>
              ) : (
                <button
                  onClick={completeWizard}
                  className="px-4 py-2 bg-green-600 hover:bg-green-500 rounded-xl text-sm font-bold"
                >
                  Finish setup
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <section className="flex-1 flex flex-col overflow-hidden">
        <header className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className="bg-blue-600 p-2 rounded-xl">
              <Disc className="w-6 h-6 text-white" />
            </div>
            <h1 className="text-2xl font-black tracking-tighter">LINOISE</h1>
          </div>
          <div className="text-xs text-neutral-500 uppercase tracking-widest">v0.1.0-alpha</div>
        </header>

        <nav className="flex gap-3 mb-6">
          {[
            { id: "library", icon: ListMusic, label: "Library" },
            { id: "store", icon: Store, label: "Store" },
            { id: "hub", icon: AudioWaveform, label: "Creator Hub" },
            { id: "devices", icon: Smartphone, label: "Sync" },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as Tab)}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl border text-sm font-bold ${activeTab === tab.id ? "bg-blue-600 border-blue-500" : "bg-neutral-900 border-neutral-800 text-neutral-400"}`}
            >
              <tab.icon className="w-4 h-4" />
              {tab.label}
            </button>
          ))}
        </nav>

        <main className="flex-1 bg-neutral-900/40 border border-neutral-800 rounded-3xl p-6 overflow-y-auto">
          {activeTab === "library" && (
            <div>
              <h2 className="text-sm font-bold uppercase tracking-[0.2em] text-neutral-300 mb-4">Library</h2>
              {libraryTracks.length === 0 ? (
                <div className="p-8 rounded-2xl border border-neutral-800 bg-neutral-900/60 text-center">
                  <p className="font-bold mb-2">No tracks yet</p>
                  <p className="text-sm text-neutral-500 mb-4">Publish your first release in Creator Hub to populate the library.</p>
                  <button onClick={() => setActiveTab("hub")} className="px-4 py-2 bg-blue-600 hover:bg-blue-500 rounded-xl text-sm font-bold">Go to Creator Hub</button>
                </div>
              ) : (
                <div className="space-y-3">
                  {libraryTracks.map((track) => (
                    <button
                      key={track.id}
                      onClick={() => playTrack(track.id)}
                      className={`w-full text-left p-4 rounded-xl border ${currentTrack === track.id ? "bg-blue-600/30 border-blue-500" : "bg-neutral-900 border-neutral-800"}`}
                    >
                      <div className="font-bold text-sm">{track.label}</div>
                      <div className="text-[10px] text-neutral-500 mt-1 uppercase tracking-widest">{track.source}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === "store" && (
            <div>
              <h2 className="text-sm font-bold uppercase tracking-[0.2em] text-neutral-300 mb-4">Store</h2>
              <div className="grid grid-cols-2 gap-4">
                {storeItems.length === 0 ? (
                  <div className="col-span-2 p-5 rounded-2xl border border-neutral-800 bg-neutral-900 text-sm text-neutral-500">
                    No songs in the store yet. Publish songs in Creator Hub to populate the app store.
                  </div>
                ) : (
                  storeItems.map((item) => (
                  <div key={item.id} className="p-5 rounded-2xl border border-neutral-800 bg-neutral-900">
                    <div className="aspect-square rounded-xl bg-neutral-800 flex items-center justify-center mb-4">
                      <Store className="w-10 h-10 text-blue-400/40" />
                    </div>
                    <p className="font-bold text-sm">{item.title}</p>
                    <p className="text-xs text-neutral-500 mb-1">By {item.artist}</p>
                    <p className="text-[10px] text-neutral-600 mb-3 uppercase tracking-widest">Format: {item.format}</p>
                    <div className="flex items-center justify-between">
                      <span className="text-blue-400 font-bold">${item.price_usd.toFixed(2)}</span>
                      <button
                        onClick={() => purchaseSong(item.id)}
                        className="px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-bold"
                      >
                        Buy
                      </button>
                    </div>
                  </div>
                ))) }
              </div>

              <div className="mt-6 p-4 rounded-2xl border border-neutral-800 bg-neutral-900 flex items-center justify-between">
                <p className="text-xs uppercase tracking-widest text-neutral-500 font-bold">USD-pegged price feed</p>
                <div className="flex items-center gap-4">
                  {prices.length === 0 ? (
                    <span className="text-xs text-neutral-500">Unavailable</span>
                  ) : (
                    prices.map((price) => (
                      <span key={price.symbol} className="text-xs">
                        <span className="text-neutral-500">{price.symbol}</span>{" "}
                        <span className="font-bold text-blue-400">${price.price_usd.toLocaleString()}</span>
                      </span>
                    ))
                  )}
                </div>
              </div>

              <div className="mt-4 p-4 rounded-xl border border-neutral-800 bg-neutral-900/70 text-xs text-neutral-400 flex items-start gap-2">
                <Globe className="w-4 h-4 mt-0.5 text-blue-400" />
                Purchased songs appear in Library with a Purchased badge and can be played directly in-app.
              </div>
            </div>
          )}

          {activeTab === "hub" && (
            <div className="grid grid-cols-2 gap-6">
              <div className="space-y-4">
                <h2 className="text-sm font-bold uppercase tracking-[0.2em] text-neutral-300">Musician Upload</h2>
                <input type="file" accept="audio/*" onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)} className="w-full text-sm" />
                <input value={uploadTitle} onChange={(e) => setUploadTitle(e.target.value)} placeholder="Track title" className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-3 py-2 text-sm" />
                <input value={uploadArtist} onChange={(e) => setUploadArtist(e.target.value)} placeholder="Artist" className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-3 py-2 text-sm" />
                <input value={uploadGenre} onChange={(e) => setUploadGenre(e.target.value)} placeholder="Genre" className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-3 py-2 text-sm" />
                <button onClick={publishUpload} className="px-4 py-2 bg-purple-600 hover:bg-purple-500 rounded-xl text-sm font-bold flex items-center gap-2"><Upload className="w-4 h-4" />Publish release</button>
                {uploadStatus && <p className="text-xs text-neutral-400">{uploadStatus}</p>}

                <h3 className="text-xs uppercase tracking-widest text-neutral-500 font-bold mt-6">Publish status</h3>
                {uploads.length === 0 ? (
                  <div className="p-4 rounded-xl border border-neutral-800 bg-neutral-900 text-sm text-neutral-500">No releases published yet.</div>
                ) : (
                  <div className="space-y-2">
                    {uploads.slice(0, 5).map((upload) => (
                      <div key={upload.id} className="p-3 rounded-xl border border-neutral-800 bg-neutral-900">
                        <div className="text-sm font-bold">{upload.title}</div>
                        <div className="text-xs text-neutral-500">{upload.artist} • {upload.genre} • {upload.status}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-4">
                <h2 className="text-sm font-bold uppercase tracking-[0.2em] text-neutral-300">Curator Flow</h2>
                <input value={playlistName} onChange={(e) => setPlaylistName(e.target.value)} placeholder="Playlist name" className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-3 py-2 text-sm" />
                <textarea value={playlistTracks} onChange={(e) => setPlaylistTracks(e.target.value)} placeholder="One track per line" rows={5} className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-3 py-2 text-sm" />
                <button onClick={createPlaylist} className="px-4 py-2 bg-blue-600 hover:bg-blue-500 rounded-xl text-sm font-bold flex items-center gap-2"><ListMusic className="w-4 h-4" />Create playlist</button>
                {playlistStatus && <p className="text-xs text-neutral-400">{playlistStatus}</p>}

                <h3 className="text-xs uppercase tracking-widest text-neutral-500 font-bold mt-6">Published playlists</h3>
                {playlists.length === 0 ? (
                  <div className="p-4 rounded-xl border border-neutral-800 bg-neutral-900 text-sm text-neutral-500">No playlists yet. Create your first one.</div>
                ) : (
                  <div className="space-y-2">
                    {playlists.map((playlist) => (
                      <div key={`${playlist.curator}-${playlist.name}`} className="p-3 rounded-xl border border-neutral-800 bg-neutral-900 flex items-center justify-between gap-3">
                        <div>
                          <div className="text-sm font-bold">{playlist.name}</div>
                          <div className="text-xs text-neutral-500">{playlist.tracks.length} tracks • curator {playlist.curator}</div>
                        </div>
                        <button onClick={() => broadcastPlaylist(playlist)} className="px-3 py-2 bg-neutral-800 hover:bg-purple-500/20 border border-neutral-700 rounded-lg text-xs font-bold flex items-center gap-2">
                          <Share2 className="w-3 h-3" />Sync
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === "devices" && (
            <div className="p-8 rounded-2xl border border-neutral-800 bg-neutral-900/60 text-center">
              <ShieldCheck className="w-10 h-10 text-blue-400 mx-auto mb-3" />
              <p className="font-bold mb-2">Sync Center</p>
              <p className="text-sm text-neutral-500">Network sync controls are available after playlists are published in Curator Flow.</p>
            </div>
          )}
        </main>

        <footer className="mt-6 flex items-center justify-center gap-4">
          <button onClick={togglePlayback} className="p-4 rounded-full bg-blue-600 hover:bg-blue-500">
            {isPlaying ? <Pause className="w-6 h-6" /> : <Play className="w-6 h-6" />}
          </button>
        </footer>
      </section>

      <aside className="w-80 bg-neutral-900/40 border border-neutral-800 rounded-3xl p-5 space-y-4">
        <h2 className="text-xs font-bold uppercase tracking-[0.2em] text-neutral-400">Health Panel</h2>

        <div className="p-4 rounded-xl bg-neutral-900 border border-neutral-800">
          <div className="text-[10px] uppercase tracking-widest text-neutral-500 mb-2">Backend</div>
          {health ? (
            <div className="text-sm space-y-1">
              <div>Node: <span className="font-mono text-xs">{health.node_id}</span></div>
              <div>Port: <span className="font-mono">{health.bind_port}</span></div>
              <div>Uptime: <span className="font-mono">{health.uptime_seconds}s</span></div>
            </div>
          ) : (
            <div className="text-sm text-red-400 flex items-center gap-2"><AlertTriangle className="w-4 h-4" />Unavailable</div>
          )}
        </div>

        <div className="p-4 rounded-xl bg-neutral-900 border border-neutral-800">
          <div className="text-[10px] uppercase tracking-widest text-neutral-500 mb-2">Audio</div>
          {audioHealth ? (
            <div className="text-sm space-y-1">
              <div className="flex items-center gap-2"><HeartPulse className="w-4 h-4 text-blue-400" />{audioHealth.initialized ? "Engine ready" : "Engine unavailable"}</div>
              <div>Status: <span className="font-mono">{audioHealth.is_playing ? "playing" : "paused"}</span></div>
              <div className="truncate">Track: <span className="font-mono">{audioHealth.current_track || "none"}</span></div>
            </div>
          ) : (
            <div className="text-sm text-neutral-500">No audio telemetry</div>
          )}
        </div>

        <div className="p-4 rounded-xl bg-neutral-900 border border-neutral-800">
          <div className="text-[10px] uppercase tracking-widest text-neutral-500 mb-2">Routes</div>
          <div className="text-xs text-neutral-400">{routesHealth ? `${routesHealth.routes.length} endpoints healthy` : "Route health unavailable"}</div>
        </div>
      </aside>
    </div>
  );
}

export default App;
