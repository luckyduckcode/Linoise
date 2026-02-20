import React, { useState, useEffect, useRef } from "react";
import { Play, Pause, SkipBack, SkipForward, Disc, ListMusic, AudioWaveform, Wallet, Smartphone, ShieldCheck, Globe, Store, Upload, Share2 } from "lucide-react";

interface CryptoPrice {
  symbol: string;
  price_usd: number;
}

// ---------------------------------------------------------
// AXUM BACKEND BRIDGE (Replaces Tauri Invoke)
// ---------------------------------------------------------
const API_BASE = "http://127.0.0.1:3000";

const invoke = async <T,>(command: string, args?: any): Promise<T> => {
  let url = `${API_BASE}`;
  let method = "GET";
  let body: any = null;

  switch (command) {
    case "get_node_id":
      url += "/api/node/id";
      break;
    case "get_crypto_prices":
      url += "/api/prices";
      break;
    case "create_sync_ticket":
      url += "/api/sync/ticket";
      method = "POST";
      break;
    case "generate_checkout_address":
      url += "/api/crypto/checkout";
      method = "POST";
      body = args;
      break;
    case "pause_audio":
      url += "/api/pause";
      method = "POST";
      break;
    case "resume_audio":
      url += "/api/resume";
      method = "POST";
      break;
    case "play_audio":
      url += `/api/play/${encodeURIComponent(args.path)}`;
      method = "POST";
      break;
    default:
      throw new Error(`Unknown command: ${command}`);
  }

  const response = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });

  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }

  return await response.json() as T;
};
// ---------------------------------------------------------

function App() {
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTrack, setCurrentTrack] = useState<string | null>(null);
  const [nodeId, setNodeId] = useState<string>("Initializing Node...");
  const [activeTab, setActiveTab] = useState<"library" | "marketplace" | "devices" | "hub">("library");
  const [prices, setPrices] = useState<CryptoPrice[]>([]);
  const [syncTicket, setSyncTicket] = useState<string | null>(null);
  const [checkout, setCheckout] = useState<{address: string, amount: number} | null>(null);
  const [checkoutAsset, setCheckoutAsset] = useState<string | null>(null);
  
  const [fftData, setFftData] = useState<number[]>([]);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    invoke<string>("get_node_id").then(setNodeId);
    invoke<CryptoPrice[]>("get_crypto_prices").then(setPrices);

    // TODO: Implement FFT data over WebSocket or SSE if needed
    // For now, visualizer is static
  }, []);

  const generateSyncTicket = async () => {
    try {
      const ticket = await invoke<string>("create_sync_ticket");
      setSyncTicket(ticket);
    } catch (e) {
      console.error(e);
    }
  };

  const handleBuy = async (asset: string, priceUsd: number) => {
    try {
      setCheckoutAsset(asset);
      const xpub = "xpub661MyMwAqRbcFsqN9U69Xy..."; // Placeholder XPUB for demo
      const res = await invoke<{address: string, amount: number}>("generate_checkout_address", { 
        asset, 
        xpub, 
        index: Math.floor(Math.random() * 100), 
        price_usd: priceUsd 
      });
      setCheckout(res);
    } catch (e) {
      console.error(e);
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files?.[0]) return;
    const file = e.target.files[0];
    const formData = new FormData();
    formData.append("file", file);
    
    try {
      await fetch(`${API_BASE}/api/upload`, {
        method: "POST",
        body: formData,
      });
      alert("Track uploaded to network portal!");
    } catch (err) {
      console.error("Upload failed:", err);
    }
  };

  const broadcastPlaylist = async (playlist: any) => {
    try {
      await fetch(`${API_BASE}/api/playlists/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(playlist),
      });
      alert(`Playlist '${playlist.name}' broadcasted to network!`);
    } catch (err) {
      console.error("Broadcast failed:", err);
    }
  };

  const drawVisualizer = (data: number[]) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;
    ctx.clearRect(0, 0, width, height);

    const barWidth = width / data.length;
    data.forEach((value, i) => {
      const barHeight = (value / 255) * height * 1.5;
      const x = i * barWidth;
      const y = height - barHeight;
      
      const gradient = ctx.createLinearGradient(0, y, 0, height);
      gradient.addColorStop(0, "#3b82f6"); // blue-500
      gradient.addColorStop(1, "#1e40af"); // blue-800
      
      ctx.fillStyle = gradient;
      ctx.fillRect(x, y, barWidth - 1, barHeight);
    });
  };

  const togglePlayback = async () => {
    try {
      if (isPlaying) {
        await invoke("pause_audio");
      } else {
        await invoke("resume_audio");
      }
      setIsPlaying(!isPlaying);
    } catch (error) {
      console.error("Playback error:", error);
    }
  };

  const selectAndPlay = async (path: string) => {
    try {
      // In a real flow, we'd validate here before playing
      await invoke("play_audio", { path });
      setCurrentTrack(path);
      setIsPlaying(true);
    } catch (error: any) {
      console.error("Play error:", error);
      alert(`Security Alert: This file could not be verified as safe audio. ${error}`);
    }
  };

  return (
    <div className="flex flex-col h-screen bg-neutral-950 text-neutral-100 font-sans p-6 overflow-hidden">
      {/* Header */}
      <header className="flex items-center justify-between mb-8">
        <div className="flex items-center gap-3">
          <div className="bg-blue-600 p-2 rounded-xl">
             <Disc className={`w-6 h-6 text-white ${isPlaying ? 'animate-[spin_4s_linear_infinite]' : ''}`} />
          </div>
          <h1 className="text-2xl font-black tracking-tighter">LINOISE</h1>
        </div>
        <div className="flex items-center gap-4">
          <div className="px-3 py-1 bg-neutral-900 border border-neutral-800 rounded-full flex items-center gap-2">
             <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse"></div>
             <span className="text-[10px] font-mono text-neutral-400 truncate max-w-[120px]">NODE: {nodeId}</span>
          </div>
          <div className="text-xs font-mono text-neutral-500 uppercase tracking-widest">
            v0.1.0-alpha
          </div>
        </div>
      </header>

      {/* Navigation */}
      <nav className="flex gap-4 mb-8 overflow-x-auto pb-2 custom-scrollbar no-scrollbar::-webkit-scrollbar">
        {[
          { id: "library", icon: ListMusic, label: "Your Library" },
          { id: "marketplace", icon: Globe, label: "Marketplace" },
          { id: "hub", icon: AudioWaveform, label: "Creator Hub" },
          { id: "devices", icon: Smartphone, label: "Sync Devices" },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id as any)}
            className={`flex-shrink-0 flex items-center gap-2 px-4 py-2 rounded-xl border text-sm font-bold transition-all ${activeTab === tab.id ? 'bg-blue-600 border-blue-500 shadow-lg shadow-blue-500/20' : 'bg-neutral-900/50 border-neutral-800 text-neutral-400 hover:text-neutral-200 hover:bg-neutral-800'}`}
          >
            <tab.icon className="w-4 h-4" />
            {tab.label}
          </button>
        ))}
      </nav>

      {/* Main Content Area */}
      <main className="flex-1 flex gap-8 overflow-hidden">
        {/* Left: Library Content */}
        {activeTab === "library" && (
          <section className="flex-1 bg-neutral-900/40 rounded-3xl border border-neutral-800 p-8 flex flex-col">
            <div className="flex items-center justify-between mb-8">
              <div className="flex items-center gap-3">
                <ListMusic className="w-5 h-5 text-blue-400" />
                <h2 className="text-sm font-bold uppercase tracking-[0.2em] text-neutral-300">LIBRARY</h2>
              </div>
              <button className="text-xs text-blue-500 hover:text-blue-400 font-semibold transition-colors">IMPORT FILES</button>
            </div>
            <div className="space-y-3 overflow-y-auto pr-2 custom-scrollbar">
              {[
                { id: 1, name: "Neon District", artist: "Syntax Error", length: "3:42" },
                { id: 2, name: "Lost Memory", artist: "Bit Crushed", length: "4:15" },
                { id: 3, name: "PipeWire Pulse", artist: "The Audiophiles", length: "2:58" },
                { id: 4, name: "Iroh Sync", artist: "P2P Kings", length: "5:20" },
                { id: 5, name: "AES-GCM", artist: "Privacy Pulse", length: "3:12" },
              ].map((track) => (
                <button 
                  key={track.id}
                  onClick={() => selectAndPlay(track.name)}
                  className={`w-full text-left p-4 rounded-2xl transition-all group flex items-center justify-between ${currentTrack === track.name ? 'bg-blue-600 shadow-lg shadow-blue-500/20' : 'hover:bg-neutral-800'}`}
                >
                    <div className="flex items-center gap-4">
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${currentTrack === track.name ? 'bg-blue-500' : 'bg-neutral-800 group-hover:bg-neutral-700'}`}>
                        <Play className={`w-4 h-4 ${currentTrack === track.name ? 'text-white' : 'text-neutral-500 group-hover:text-neutral-300'}`} />
                      </div>
                      <div>
                        <div className={`font-bold ${currentTrack === track.name ? 'text-white' : 'text-neutral-200'}`}>{track.name}</div>
                        <div className={`text-xs ${currentTrack === track.name ? 'text-blue-200' : 'text-neutral-500'}`}>{track.artist}</div>
                      </div>
                    </div>
                    <div className={`text-xs font-mono ${currentTrack === track.name ? 'text-blue-100' : 'text-neutral-500'}`}>{track.length}</div>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Creator Hub */}
        {activeTab === "hub" && (
          <section className="flex-1 bg-neutral-900/40 rounded-3xl border border-neutral-800 p-8 overflow-hidden flex flex-col">
            <div className="flex items-center justify-between mb-8">
              <div className="flex items-center gap-3">
                <AudioWaveform className="w-5 h-5 text-purple-400" />
                <h2 className="text-sm font-bold uppercase tracking-[0.2em] text-neutral-300">ARTIST & CURATOR HUB</h2>
              </div>
              <div className="flex items-center gap-2">
                 <label className="px-4 py-2 bg-purple-600 hover:bg-purple-500 rounded-xl text-xs font-bold transition-all shadow-lg shadow-purple-500/10 cursor-pointer flex items-center gap-2">
                    <Upload className="w-3 h-3" />
                    <span>PUBLISH RELEASE</span>
                    <input type="file" className="hidden" accept="audio/*" onChange={handleUpload} />
                 </label>
                 <button className="px-4 py-2 bg-neutral-800 hover:bg-neutral-700 rounded-xl text-xs font-bold transition-all border border-neutral-700 flex items-center gap-2">
                    <ListMusic className="w-3 h-3" />
                    <span>NEW PLAYLIST</span>
                 </button>
              </div>
            </div>
            
            <div className="grid grid-cols-2 gap-8 flex-1 overflow-y-auto pr-2 custom-scrollbar">
              <div className="space-y-6">
                 <div>
                    <h3 className="text-xs font-bold text-neutral-500 uppercase tracking-widest mb-4">Your Artist Profile</h3>
                    <div className="bg-neutral-800/50 p-6 rounded-2xl border border-neutral-700/50 flex items-center gap-4">
                       <div className="w-16 h-16 bg-gradient-to-br from-purple-500 to-blue-500 rounded-full flex items-center justify-center text-xl font-black italic">S</div>
                       <div>
                          <p className="font-bold text-lg">Syntax Error</p>
                          <p className="text-xs text-neutral-500">Decentralized Creator ID: 0x71C...4f31</p>
                          <div className="flex gap-2 mt-2">
                             <span className="px-2 py-0.5 bg-green-500/10 text-green-500 text-[10px] font-bold rounded ring-1 ring-green-500/20 uppercase tracking-tighter">Verified Artist</span>
                             <span className="px-2 py-0.5 bg-blue-500/10 text-blue-500 text-[10px] font-bold rounded ring-1 ring-blue-500/20 uppercase tracking-tighter">Top Curator</span>
                          </div>
                       </div>
                    </div>
                 </div>

                 <div>
                    <h3 className="text-xs font-bold text-neutral-500 uppercase tracking-widest mb-4">Creator Stats</h3>
                    <div className="grid grid-cols-2 gap-4">
                       <div className="bg-neutral-900/40 border border-neutral-800 p-4 rounded-xl">
                          <p className="text-[10px] text-neutral-500 uppercase font-black tracking-widest">Global Plays</p>
                          <p className="text-xl font-bold font-mono">1.2M</p>
                       </div>
                       <div className="bg-neutral-900/40 border border-neutral-800 p-4 rounded-xl">
                          <p className="text-[10px] text-neutral-500 uppercase font-black tracking-widest">Revenue (USD)</p>
                          <p className="text-xl font-bold font-mono">$4,821.50</p>
                       </div>
                    </div>
                 </div>
              </div>

              <div className="space-y-6">
                 <div>
                    <h3 className="text-xs font-bold text-neutral-500 uppercase tracking-widest mb-4">Curated Playlists</h3>
                    <div className="space-y-3">
                       {[
                         { name: "Deep Techno 2026", tracks: 24, subscribers: "12K" },
                         { name: "Linoise Essentials", tracks: 50, subscribers: "4.5K" },
                         { name: "Encryption Wave", tracks: 12, subscribers: "890" },
                       ].map((pl, i) => (
                          <div key={i} className="flex items-center justify-between p-4 bg-neutral-900/30 border border-neutral-800/50 rounded-2xl group hover:border-purple-500/30 transition-all cursor-pointer">
                             <div className="flex items-center gap-3">
                                <div className="w-10 h-10 bg-neutral-800 rounded-lg flex items-center justify-center font-bold text-neutral-500">{i+1}</div>
                                <div>
                                   <p className="font-bold text-sm">{pl.name}</p>
                                   <p className="text-[10px] text-neutral-500">{pl.tracks} Tracks • {pl.subscribers} Subs</p>
                                </div>
                             </div>
                             <div className="flex gap-2">
                                <button 
                                  onClick={(e) => { e.stopPropagation(); broadcastPlaylist(pl); }}
                                  className="p-2 bg-neutral-800 rounded-lg hover:bg-purple-500/20 hover:text-purple-400 transition-all border border-neutral-700"
                                  title="Broadcast to Network"
                                >
                                   <Share2 className="w-4 h-4" />
                                </button>
                                <div className="p-2 bg-neutral-800 rounded-lg group-hover:bg-purple-500/10 group-hover:text-purple-400 transition-all">
                                   <ShieldCheck className="w-4 h-4" />
                                </div>
                             </div>
                          </div>
                       ))}
                    </div>
                 </div>
              </div>
            </div>
          </section>
        )}

        {/* Marketplace View */}
        {activeTab === "marketplace" && (
          <section className="flex-1 bg-neutral-900/40 rounded-3xl border border-neutral-800 p-8 overflow-hidden flex flex-col">
            <div className="flex items-center justify-between mb-8">
              <div className="flex items-center gap-3">
                <Store className="w-5 h-5 text-blue-400" />
                <h2 className="text-sm font-bold uppercase tracking-[0.2em] text-neutral-300">CURATED MARKETPLACE</h2>
              </div>
              <div className="flex items-center gap-2 bg-neutral-800/80 px-4 py-2 rounded-2xl border border-neutral-700/50">
                <Wallet className="w-3 h-3 text-blue-400" />
                <span className="text-[10px] font-bold text-blue-400">CONNECT WALLET</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 overflow-y-auto pr-2 custom-scrollbar">
               {[
                 { id: "p1", name: "High Energy Pack", curator: "NeonCurator", tracks: 20, price: 9.99 },
                 { id: "p2", name: "Deep Focus 20", curator: "BitZen", tracks: 20, price: 5.49 },
                 { id: "p3", name: "Linux Audiophile", curator: "ThePigg", tracks: 20, price: 12.99 },
               ].map((playlist) => (
                 <div key={playlist.id} className="bg-neutral-800/50 p-6 rounded-3xl border border-neutral-700/50 hover:border-blue-500/50 transition-all group">
                    <div className="aspect-square bg-gradient-to-br from-neutral-700 to-neutral-800 rounded-2xl mb-4 flex items-center justify-center relative shadow-xl overflow-hidden">
                       <ShieldCheck className="w-12 h-12 text-blue-500/20" />
                       <div className="absolute inset-0 bg-blue-600/0 group-hover:bg-blue-600/10 transition-colors"></div>
                    </div>
                    <h3 className="font-bold text-lg mb-1">{playlist.name}</h3>
                    <p className="text-xs text-neutral-500 mb-4 block truncate">Curated by {playlist.curator}</p>
                    <div className="flex items-center justify-between">
                       <div className="text-sm font-bold text-blue-400">${playlist.price}</div>
                       <button 
                         onClick={() => handleBuy("BTC", playlist.price)}
                         className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-xs font-bold rounded-xl transition-all shadow-lg shadow-blue-500/20"
                       >
                         BUY
                       </button>
                    </div>
                 </div>
               ))}
            </div>

            {/* Checkout Modal Overlay */}
            {checkout && (
               <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-8 animate-in fade-in duration-300">
                  <div className="bg-neutral-900 border border-neutral-800 p-8 rounded-[40px] max-w-sm w-full text-center shadow-2xl">
                     <div className="w-16 h-16 bg-blue-600/20 rounded-full flex items-center justify-center mx-auto mb-6">
                        <Wallet className="w-8 h-8 text-blue-500" />
                     </div>
                     <h3 className="text-2xl font-bold mb-2">Secure Settlement</h3>
                     <p className="text-neutral-500 text-sm mb-6">Send the exact amount below to verify ownership on-chain.</p>
                     
                     <div className="bg-neutral-950 p-6 rounded-3xl border border-neutral-800 mb-6 font-mono">
                        <div className="text-xl font-bold text-blue-400 mb-1">{checkout.amount.toFixed(8)} {checkoutAsset}</div>
                        <div className="text-[10px] text-neutral-600 break-all mb-4">{checkout.address}</div>
                        <div className="bg-white/5 w-32 h-32 mx-auto rounded-2xl flex items-center justify-center opacity-40">
                          <Globe className="w-12 h-12" />
                        </div>
                     </div>
                     
                     <button 
                        onClick={() => { setCheckout(null); setCheckoutAsset(null); }}
                        className="text-neutral-500 hover:text-white transition-colors text-sm font-bold"
                     >
                        CANCEL TRANSACTION
                     </button>
                  </div>
               </div>
            )}
            
            <div className="mt-6 p-4 bg-neutral-900 border border-neutral-800 rounded-2xl flex items-center justify-between">
               <div className="text-xs text-neutral-500 uppercase tracking-widest font-bold">USD-Pegged Price Feed</div>
               <div className="flex gap-4">
                  {prices.map(p => (
                    <div key={p.symbol} className="text-[10px]"><span className="text-neutral-500">{p.symbol}</span> <span className="text-blue-500 font-bold">${p.price_usd.toLocaleString()}</span></div>
                  ))}
               </div>
            </div>
          </section>
        )}

        {/* Sync Devices View */}
        {activeTab === "devices" && (
          <section className="flex-1 bg-neutral-900/40 rounded-3xl border border-neutral-800 p-8 flex flex-col items-center justify-center text-center">
            <div className="bg-blue-600/10 p-6 rounded-full mb-6">
              <Smartphone className="w-12 h-12 text-blue-500" />
            </div>
            <h2 className="text-2xl font-bold mb-2">Sync Your Music P2P</h2>
            <p className="text-neutral-500 text-sm max-w-md mb-8">
              Use Iroh-powered synchronization to seamlessly share your library between devices. No cloud required—direct peer-to-peer data transfer with AES-GCM encryption.
            </p>
            
            {syncTicket ? (
              <div className="w-full max-w-lg p-6 bg-neutral-900 border border-neutral-800 rounded-3xl">
                <div className="text-xs uppercase tracking-widest font-bold text-neutral-400 mb-4">Your Sync Ticket</div>
                <div className="p-3 bg-neutral-950 rounded-xl border border-neutral-800 text-[10px] font-mono break-all mb-4 text-neutral-300">
                  {syncTicket}
                </div>
                <button 
                  onClick={() => setSyncTicket(null)}
                  className="px-6 py-2 bg-neutral-800 hover:bg-neutral-700 text-sm font-bold rounded-xl transition-all"
                >
                  Close
                </button>
              </div>
            ) : (
              <div className="flex gap-4">
                <button 
                  onClick={generateSyncTicket}
                  className="px-8 py-3 bg-blue-600 hover:bg-blue-500 text-sm font-bold rounded-2xl transition-all shadow-lg shadow-blue-500/20"
                >
                  CREATE TICKET
                </button>
                <button className="px-8 py-3 bg-neutral-800 hover:bg-neutral-700 text-sm font-bold rounded-2xl transition-all">
                  JOIN TICKET
                </button>
              </div>
            )}
          </section>
        )}

        {/* Right: Now Playing / Visualizer Preview */}
        <section className="w-80 flex flex-col gap-6">
          <div className="aspect-square bg-neutral-900 rounded-2xl border border-neutral-800 flex flex-col items-center justify-center p-4 overflow-hidden group">
            <canvas ref={canvasRef} width={256} height={128} className="w-full h-32 rounded-lg opacity-80 group-hover:opacity-100 transition-opacity" />
            <div className="mt-6 relative w-32 h-32 flex items-center justify-center ring-4 ring-blue-500/10 rounded-full">
               <div className={`w-24 h-24 bg-neutral-800 rounded-full shadow-2xl flex items-center justify-center border border-neutral-700 ${isPlaying ? 'animate-[spin_10s_linear_infinite]' : ''}`}>
                  <Disc className="w-12 h-12 text-blue-500/40" />
               </div>
               <div className="absolute w-2 h-2 bg-neutral-950 rounded-full border border-neutral-700 shadow-inner"></div>
            </div>
          </div>
          
          <div className="text-center">
            <div className="flex items-center justify-center gap-2 mb-1">
               <AudioWaveform className={`w-4 h-4 text-blue-500 ${isPlaying ? 'animate-pulse' : ''}`} />
               <h3 className="text-xl font-bold truncate max-w-[200px]">{currentTrack ? currentTrack.split("/").pop() : "No Track Selected"}</h3>
            </div>
            <p className="text-neutral-500 text-xs uppercase tracking-widest font-medium">Local Files / Decentralized</p>
          </div>
        </section>
      </main>

      {/* Modern Player Bar */}
      <footer className="mt-8 flex items-center justify-center gap-6">
        <button className="p-3 rounded-full hover:bg-neutral-800 text-neutral-400 transition-colors">
          <SkipBack className="w-6 h-6" />
        </button>
        <button 
          onClick={togglePlayback}
          className="p-5 rounded-full bg-blue-600 hover:bg-blue-500 text-white shadow-lg shadow-blue-500/20 transition-all scale-active"
        >
          {isPlaying ? <Pause className="w-8 h-8" /> : <Play className="w-8 h-8 fill-current" />}
        </button>
        <button className="p-3 rounded-full hover:bg-neutral-800 text-neutral-400 transition-colors">
          <SkipForward className="w-6 h-6" />
        </button>
      </footer>
    </div>
  );
}

export default App;
