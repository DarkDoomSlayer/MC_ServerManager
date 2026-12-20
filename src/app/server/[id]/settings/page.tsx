"use client";

import { useEffect, useState, useCallback, use } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Folder,
  HardDrive,
  Sliders,
  Users,
  Globe,
  ArrowLeft,
  Upload,
  Trash2,
  Shield,
  ShieldOff,
  UserMinus,
  Ban,
  Map,
  ExternalLink,
  RotateCcw,
  RefreshCw,
  AlertTriangle
} from "lucide-react";
import RotatingBackground from "../../../components/RotatingBackground";

interface ServerDetail {
  id: number;
  name: string;
  type: string;
  port: number;
  mapPort?: number;
}

interface FileItem {
  name: string;
  isDirectory: boolean;
  size: number;
}

interface BackupItem {
  name: string;
  size: number;
  createdAt: string;
}

interface PlayerEntry {
  name?: string;
}

const PROPERTY_DEFAULTS: Record<string, string> = {
  gamemode: "survival",
  difficulty: "normal",
  "max-players": "20",
  pvp: "true",
  "allow-flight": "false",
  "online-mode": "true",
  "white-list": "false",
  hardcore: "false",
  "view-distance": "10",
  "simulation-distance": "10",
  motd: "A Minecraft Server"
};

export default function ServerSettings({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();

  const [activeTab, setActiveTab] = useState<"files" | "backups" | "config" | "players" | "map" | "tunnel">("files");
  const [server, setServer] = useState<ServerDetail | null>(null);
  const [actionError, setActionError] = useState("");
  const [actionSuccess, setActionSuccess] = useState("");

  // Files state
  const [files, setFiles] = useState<FileItem[]>([]);
  const [currentPath, setCurrentPath] = useState("mods");
  const [uploading, setUploading] = useState(false);

  // Backups state
  const [backups, setBackups] = useState<BackupItem[]>([]);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState<string | null>(null);

  // Config state
  const [properties, setProperties] = useState<Record<string, string>>({});
  const [savingConfig, setSavingConfig] = useState(false);
  const [configMessage, setConfigMessage] = useState("");

  // Players state
  const [playerData, setPlayerData] = useState<{ online: number; max: number; players: Array<PlayerEntry | string> }>({
    online: 0,
    max: 20,
    players: []
  });

  // Live Map status
  const [mapStatus, setMapStatus] = useState<{ checking: boolean; available: boolean; mapPort: number }>({
    checking: true,
    available: false,
    mapPort: 8123
  });

  // Tunnel state
  const [tunnelInfo, setTunnelInfo] = useState<{ status: string; claimUrl: string | null; logs: string }>({
    status: "stopped",
    claimUrl: null,
    logs: ""
  });
  const [tunnelLoading, setTunnelLoading] = useState(false);

  const loadFiles = useCallback(async (pathStr: string) => {
    try {
      const res = await fetch(`/api/servers/${id}/files?path=${encodeURIComponent(pathStr)}`);
      if (res.status === 401) {
        router.push("/login");
        return;
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load files");
      setFiles(Array.isArray(data) ? data : []);
      setCurrentPath(pathStr);
    } catch (e: unknown) {
      setActionError(e instanceof Error ? e.message : "Failed to load files");
    }
  }, [id, router]);

  const loadBackups = useCallback(async () => {
    try {
      const res = await fetch(`/api/servers/${id}/backups`);
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data)) setBackups(data);
    } catch {}
  }, [id]);

  const loadProperties = useCallback(async () => {
    try {
      const res = await fetch(`/api/servers/${id}/config/properties`);
      if (!res.ok) return;
      const data = await res.json();
      if (data && typeof data === "object") {
        setProperties({ ...PROPERTY_DEFAULTS, ...data });
      }
    } catch {}
  }, [id]);

  const loadPlayers = useCallback(async () => {
    try {
      const res = await fetch(`/api/servers/${id}/players`);
      if (!res.ok) return;
      const data = await res.json();
      if (data && Array.isArray(data.players)) setPlayerData(data);
    } catch {}
  }, [id]);

  const loadMapStatus = useCallback(async () => {
    setMapStatus((prev) => ({ ...prev, checking: true }));
    try {
      const res = await fetch(`/api/servers/${id}/map-status`);
      if (!res.ok) {
        setMapStatus((prev) => ({ ...prev, checking: false, available: false }));
        return;
      }
      const data = await res.json();
      setMapStatus({
        checking: false,
        available: Boolean(data.available),
        mapPort: Number(data.mapPort) || 8123
      });
    } catch {
      setMapStatus((prev) => ({ ...prev, checking: false, available: false }));
    }
  }, [id]);

  const loadTunnel = useCallback(async () => {
    try {
      const res = await fetch(`/api/tunnel/status`);
      if (!res.ok) return;
      const data = await res.json();
      setTunnelInfo(data);
    } catch {}
  }, []);

  useEffect(() => {
    let active = true;

    async function init() {
      try {
        const res = await fetch(`/api/servers/${id}`);
        if (res.status === 401) {
          router.push("/login");
          return;
        }
        const data = await res.json();
        if (active && data && !data.error) setServer(data);
      } catch {}

      if (!active) return;
      await Promise.all([
        loadFiles("mods"),
        loadBackups(),
        loadProperties(),
        loadPlayers(),
        loadMapStatus(),
        loadTunnel()
      ]);
    }

    void init();
    return () => {
      active = false;
    };
  }, [id, router, loadFiles, loadBackups, loadProperties, loadPlayers, loadMapStatus, loadTunnel]);

  // Auto-refresh live players every 10s when viewing Players tab
  useEffect(() => {
    if (activeTab !== "players") return;
    const timer = setInterval(() => {
      void loadPlayers();
    }, 10000);
    return () => clearInterval(timer);
  }, [activeTab, loadPlayers]);

  // ---------------- FILES HANDLERS ----------------
  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    setUploading(true);
    setActionError("");
    setActionSuccess("");
    const formData = new FormData();
    formData.append("file", e.target.files[0]);
    formData.append("path", currentPath);

    try {
      const res = await fetch(`/api/servers/${id}/files/upload`, { method: "POST", body: formData });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Upload failed");
      await loadFiles(currentPath);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Upload failed");
    }
    setUploading(false);
    e.target.value = "";
  };

  const handleDeleteFile = async (fileName: string) => {
    if (!confirm(`Delete ${fileName}?`)) return;
    setActionError("");
    try {
      const relPath = currentPath ? `${currentPath}/${fileName}` : fileName;
      const res = await fetch(`/api/servers/${id}/files/delete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filePath: relPath })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Delete failed");
      await loadFiles(currentPath);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Delete failed");
    }
  };

  const handleToggleFile = async (fileName: string) => {
    setActionError("");
    const isDisabled = fileName.endsWith(".disabled");
    const newName = isDisabled ? fileName.replace(/\.disabled$/, "") : `${fileName}.disabled`;
    const oldPath = currentPath ? `${currentPath}/${fileName}` : fileName;
    const newPath = currentPath ? `${currentPath}/${newName}` : newName;
    try {
      const res = await fetch(`/api/servers/${id}/files/rename`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ oldPath, newPath })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Rename failed");
      await loadFiles(currentPath);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Rename failed");
    }
  };

  // ---------------- BACKUPS HANDLERS ----------------
  const handleCreateBackup = async () => {
    setCreatingBackup(true);
    setActionError("");
    setActionSuccess("");
    try {
      const res = await fetch(`/api/servers/${id}/backups/create`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Backup failed");
      setActionSuccess(`Backup created: ${data.fileName}`);
      await loadBackups();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Backup failed");
    }
    setCreatingBackup(false);
  };

  const handleRestoreBackup = async (fileName: string) => {
    if (
      !confirm(
        `Restore backup "${fileName}"? The server will stop temporarily, replace current files (keeping backups/), and restart if it was running.`
      )
    ) {
      return;
    }
    setRestoringBackup(fileName);
    setActionError("");
    setActionSuccess("");
    try {
      const res = await fetch(`/api/servers/${id}/backups/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileName })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to restore backup");
      setActionSuccess(
        data.restarted
          ? `Backup "${fileName}" restored and server is restarting.`
          : `Backup "${fileName}" restored successfully.`
      );
      await loadProperties();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Failed to restore backup");
    }
    setRestoringBackup(null);
  };

  const handleDeleteBackup = async (fileName: string) => {
    if (!confirm(`Delete backup ${fileName}?`)) return;
    setActionError("");
    setActionSuccess("");
    try {
      const res = await fetch(`/api/servers/${id}/backups/delete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileName })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to delete backup");
      await loadBackups();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Failed to delete backup");
    }
  };

  // ---------------- CONFIG HANDLERS ----------------
  const handleSaveProperties = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    setConfigMessage("");
    try {
      const res = await fetch(`/api/servers/${id}/config/properties`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ properties })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save settings.");
      const liveText =
        Array.isArray(data.liveApplied) && data.liveApplied.length > 0
          ? ` Applied live: ${data.liveApplied.join(", ")}. Restart server for other changes.`
          : " Restart the server to apply changes.";
      setConfigMessage(`Settings saved successfully!${liveText}`);
    } catch (err: unknown) {
      setConfigMessage(err instanceof Error ? err.message : "Failed to save settings.");
    }
    setSavingConfig(false);
  };

  // ---------------- PLAYERS HANDLERS ----------------
  const handlePlayerAction = async (action: string, playerName: string) => {
    setActionError("");
    setActionSuccess("");
    try {
      const res = await fetch(`/api/servers/${id}/players/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, playerName })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Player action failed");
      setActionSuccess(`Executed "${action}" on ${playerName}.`);
      setTimeout(() => void loadPlayers(), 1000);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Player action failed");
    }
  };

  // ---------------- TUNNEL HANDLERS ----------------
  const handleToggleTunnel = async () => {
    setTunnelLoading(true);
    setActionError("");
    const endpoint = tunnelInfo.status === "running" ? "/api/tunnel/stop" : "/api/tunnel/start";
    try {
      const res = await fetch(endpoint, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Tunnel operation failed");
      setTunnelInfo(data);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Tunnel operation failed");
    }
    setTunnelLoading(false);
  };

  if (!server) return <div className="min-h-screen bg-neutral-950 text-white p-10 flex items-center justify-center">Loading...</div>;

  const mapProxyUrl = `/api/servers/${id}/map/`;

  return (
    <div className="min-h-screen text-neutral-100 font-sans p-8 relative overflow-x-hidden">
      <RotatingBackground />

      <div className="max-w-5xl mx-auto relative z-10">
        <header className="mb-8 flex items-center justify-between">
          <div>
            <Link href="/" className="inline-flex items-center gap-2 text-neutral-400 hover:text-white mb-2 transition-colors">
              <ArrowLeft className="w-4 h-4" /> Back to Dashboard
            </Link>
            <div className="flex items-center gap-3">
              <img src="/grass_block.png" alt="Grass block" className="w-10 h-10 object-contain" />
              <div>
                <h1 className="text-3xl font-extrabold font-pixel text-white tracking-wide bg-clip-text text-transparent bg-gradient-to-r from-indigo-400 to-cyan-400">{server.name} Management</h1>
                <p className="text-xs text-neutral-400 capitalize font-mono">{server.type} • Port {server.port}</p>
              </div>
            </div>
          </div>
        </header>

        {actionError && (
          <div className="mb-4 p-3 bg-red-500/15 border border-red-500/30 text-red-300 rounded-xl text-xs font-pixel">
            {actionError}
          </div>
        )}
        {actionSuccess && (
          <div className="mb-4 p-3 bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 rounded-xl text-xs font-pixel">
            {actionSuccess}
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="flex gap-2 border-b border-neutral-800/80 mb-8 overflow-x-auto pb-2 font-pixel">
          <button
            onClick={() => setActiveTab("files")}
            className={`flex items-center gap-2 px-5 py-3 rounded-2xl font-medium text-xs transition-colors ${activeTab === "files" ? "bg-indigo-600 text-white shadow-lg shadow-indigo-950/50" : "bg-neutral-900/80 text-neutral-400 hover:text-white backdrop-blur-md"}`}
          >
            <Folder className="w-4 h-4" /> Mods & Files
          </button>
          <button
            onClick={() => {
              setActiveTab("map");
              void loadMapStatus();
            }}
            className={`flex items-center gap-2 px-5 py-3 rounded-2xl font-medium text-xs transition-colors ${activeTab === "map" ? "bg-indigo-600 text-white shadow-lg shadow-indigo-950/50" : "bg-neutral-900/80 text-neutral-400 hover:text-white backdrop-blur-md"}`}
          >
            <Map className="w-4 h-4" /> Live Map (Dynmap)
          </button>
          <button
            onClick={() => setActiveTab("backups")}
            className={`flex items-center gap-2 px-5 py-3 rounded-2xl font-medium text-xs transition-colors ${activeTab === "backups" ? "bg-indigo-600 text-white shadow-lg shadow-indigo-950/50" : "bg-neutral-900/80 text-neutral-400 hover:text-white backdrop-blur-md"}`}
          >
            <HardDrive className="w-4 h-4" /> Backups
          </button>
          <button
            onClick={() => setActiveTab("config")}
            className={`flex items-center gap-2 px-5 py-3 rounded-2xl font-medium text-xs transition-colors ${activeTab === "config" ? "bg-indigo-600 text-white shadow-lg shadow-indigo-950/50" : "bg-neutral-900/80 text-neutral-400 hover:text-white backdrop-blur-md"}`}
          >
            <Sliders className="w-4 h-4" /> Server Properties
          </button>
          <button
            onClick={() => {
              setActiveTab("players");
              void loadPlayers();
            }}
            className={`flex items-center gap-2 px-5 py-3 rounded-2xl font-medium text-xs transition-colors ${activeTab === "players" ? "bg-indigo-600 text-white shadow-lg shadow-indigo-950/50" : "bg-neutral-900/80 text-neutral-400 hover:text-white backdrop-blur-md"}`}
          >
            <Users className="w-4 h-4" /> Players ({playerData.online})
          </button>
          <button
            onClick={() => setActiveTab("tunnel")}
            className={`flex items-center gap-2 px-5 py-3 rounded-2xl font-medium text-xs transition-colors ${activeTab === "tunnel" ? "bg-indigo-600 text-white shadow-lg shadow-indigo-950/50" : "bg-neutral-900/80 text-neutral-400 hover:text-white backdrop-blur-md"}`}
          >
            <Globe className="w-4 h-4" /> Remote Tunnel
          </button>
        </div>

        {/* Tab: Live Map */}
        {activeTab === "map" && (
          <div className="bg-neutral-900/80 backdrop-blur-xl border border-neutral-800/80 rounded-3xl p-6 shadow-2xl space-y-4">
            <div className="flex justify-between items-center">
              <div>
                <h3 className="text-lg font-bold text-white font-pixel flex items-center gap-2">
                  <Map className="w-5 h-5 text-indigo-400" /> REAL-TIME LIVE MAP (DYNMAP / BLUEMAP)
                </h3>
                <p className="text-xs text-neutral-400 font-pixel">
                  Proxied over HTTPS from local port {mapStatus.mapPort} (no extra open ports required).
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => void loadMapStatus()}
                  className="px-3.5 py-2 bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-xs font-pixel rounded-xl flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Check
                </button>
                {mapStatus.available && (
                  <a
                    href={mapProxyUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-pixel font-semibold rounded-xl flex items-center gap-2 transition-colors shadow-lg"
                  >
                    Open in Full Window <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            </div>

            {mapStatus.checking ? (
              <div className="w-full h-[360px] rounded-2xl border border-neutral-800 bg-neutral-950/80 flex items-center justify-center text-neutral-400 font-pixel text-sm">
                Checking Live Map service on port {mapStatus.mapPort}...
              </div>
            ) : mapStatus.available ? (
              <div className="w-full h-[600px] rounded-2xl border border-neutral-800 overflow-hidden bg-neutral-950 relative">
                <iframe
                  src={mapProxyUrl}
                  className="w-full h-full border-none"
                  title="Dynmap Live Map"
                />
              </div>
            ) : (
              <div className="w-full py-16 px-8 rounded-2xl border border-amber-500/20 bg-neutral-950/80 text-center space-y-3">
                <AlertTriangle className="w-10 h-10 text-amber-400 mx-auto" />
                <h4 className="text-lg font-pixel text-amber-300">LIVE MAP SERVICE NOT DETECTED ON PORT {mapStatus.mapPort}</h4>
                <p className="text-xs text-neutral-400 max-w-xl mx-auto leading-relaxed">
                  To view the live map, install a web map plugin/mod such as <strong className="text-neutral-200">BlueMap</strong> or{" "}
                  <strong className="text-neutral-200">Dynmap</strong> in the <span className="text-indigo-300">Mods &amp; Files</span> tab
                  (configured to listen on port <code className="font-mono text-indigo-300">8123</code> inside Docker), ensure the container maps port{" "}
                  <code className="font-mono text-indigo-300">{mapStatus.mapPort}:8123</code>, and restart the server.
                </p>
              </div>
            )}
          </div>
        )}

        {/* Tab 1: Mods & Files */}
        {activeTab === "files" && (
          <div className="bg-neutral-900/80 backdrop-blur-xl border border-neutral-800/80 rounded-3xl overflow-hidden shadow-2xl">
            <div className="p-6 border-b border-neutral-800 flex justify-between items-center bg-neutral-900/50">
              <div className="flex gap-3">
                {["", "mods", "plugins"].map((folder) => (
                  <button
                    key={folder}
                    onClick={() => loadFiles(folder)}
                    className={`px-4 py-2 rounded-xl text-xs font-pixel capitalize ${currentPath === folder ? "bg-indigo-600 text-white" : "bg-neutral-800/80 text-neutral-400 hover:bg-neutral-700"}`}
                  >
                    {folder || "Root"}
                  </button>
                ))}
              </div>
              <label className="cursor-pointer bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 rounded-xl text-xs font-pixel font-semibold flex items-center gap-2 transition-colors">
                <Upload className="w-4 h-4" /> {uploading ? "Uploading..." : "Upload File"}
                <input type="file" className="hidden" onChange={handleUpload} disabled={uploading} />
              </label>
            </div>
            <div className="divide-y divide-neutral-800">
              {files.length === 0 ? (
                <div className="p-12 text-center text-neutral-500 font-pixel">Folder is empty.</div>
              ) : (
                files.map((f) => (
                  <div key={f.name} className="p-4 flex items-center justify-between hover:bg-neutral-800/50 transition-colors">
                    <span className={`font-medium text-sm ${f.name.endsWith(".disabled") ? "text-neutral-500 line-through" : "text-neutral-200"}`}>
                      {f.isDirectory ? "📁" : "📄"} {f.name}
                    </span>
                    {!f.isDirectory && (
                      <div className="flex gap-2 font-pixel">
                        {(f.name.endsWith(".jar") || f.name.endsWith(".disabled")) && (
                          <button
                            onClick={() => handleToggleFile(f.name)}
                            className={`px-3 py-1 rounded-lg text-xs ${f.name.endsWith(".disabled") ? "bg-emerald-500/20 text-emerald-400" : "bg-amber-500/20 text-amber-400"}`}
                          >
                            {f.name.endsWith(".disabled") ? "Enable" : "Disable"}
                          </button>
                        )}
                        <button onClick={() => handleDeleteFile(f.name)} className="p-1 text-red-400 hover:text-red-300">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* Tab 2: Backups */}
        {activeTab === "backups" && (
          <div className="bg-neutral-900/80 backdrop-blur-xl border border-neutral-800/80 rounded-3xl p-6 shadow-2xl space-y-6">
            <div className="flex justify-between items-center">
              <div>
                <h3 className="text-lg font-bold font-pixel text-white">WORLD & SERVER BACKUPS</h3>
                <p className="text-xs text-neutral-400 font-pixel">Create, restore, or delete compressed .zip archives of your server data.</p>
              </div>
              <button
                onClick={handleCreateBackup}
                disabled={creatingBackup || restoringBackup !== null}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-pixel transition-colors disabled:opacity-50"
              >
                {creatingBackup ? "Compressing..." : "Create Backup (.zip)"}
              </button>
            </div>
            <div className="space-y-3">
              {backups.length === 0 ? (
                <div className="p-12 text-center text-neutral-500 font-pixel">No backups found.</div>
              ) : (
                backups.map((b) => (
                  <div key={b.name} className="p-4 bg-neutral-950/80 border border-neutral-800 rounded-2xl flex justify-between items-center gap-4">
                    <div>
                      <h4 className="font-mono text-xs font-semibold">{b.name}</h4>
                      <p className="text-xs text-neutral-500 font-mono">
                        {(b.size / (1024 * 1024)).toFixed(2)} MB • {new Date(b.createdAt).toLocaleString()}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleRestoreBackup(b.name)}
                        disabled={restoringBackup !== null || creatingBackup}
                        className="px-3 py-1.5 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 rounded-xl text-xs font-pixel flex items-center gap-1.5 disabled:opacity-50"
                        title="Restore this backup"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        {restoringBackup === b.name ? "Restoring..." : "Restore"}
                      </button>
                      <button
                        onClick={() => handleDeleteBackup(b.name)}
                        disabled={restoringBackup !== null}
                        className="p-2 text-red-400 hover:bg-red-500/10 rounded-xl disabled:opacity-50"
                        title="Delete backup"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* Tab 3: Config Editor */}
        {activeTab === "config" && (
          <form onSubmit={handleSaveProperties} className="bg-neutral-900/80 backdrop-blur-xl border border-neutral-800/80 rounded-3xl p-6 shadow-2xl space-y-6">
            <div className="flex justify-between items-center border-b border-neutral-800/80 pb-4">
              <div>
                <h3 className="text-lg font-bold font-pixel text-white">SERVER.PROPERTIES EDITOR</h3>
                <p className="text-xs text-neutral-400 font-pixel">Modify Minecraft server settings. Difficulty updates live via RCON when online.</p>
              </div>
              <button type="submit" disabled={savingConfig} className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-pixel rounded-xl text-xs transition-colors">
                {savingConfig ? "Saving..." : "Save Properties"}
              </button>
            </div>
            {configMessage && <div className="p-3 bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 rounded-xl text-xs font-pixel">{configMessage}</div>}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Difficulty dropdown (4 required options) */}
              <div className="space-y-1">
                <label className="text-xs font-pixel text-neutral-400 uppercase">DIFFICULTY</label>
                <select
                  value={properties["difficulty"] || "normal"}
                  onChange={(e) => setProperties({ ...properties, difficulty: e.target.value })}
                  className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono"
                >
                  <option value="peaceful">Pacífico (peaceful)</option>
                  <option value="easy">Fácil (easy)</option>
                  <option value="normal">Normal (normal)</option>
                  <option value="hard">Difícil (hard)</option>
                </select>
              </div>

              {/* Gamemode dropdown */}
              <div className="space-y-1">
                <label className="text-xs font-pixel text-neutral-400 uppercase">GAMEMODE</label>
                <select
                  value={properties["gamemode"] || "survival"}
                  onChange={(e) => setProperties({ ...properties, gamemode: e.target.value })}
                  className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono"
                >
                  <option value="survival">Survival</option>
                  <option value="creative">Creative</option>
                  <option value="adventure">Adventure</option>
                  <option value="spectator">Spectator</option>
                </select>
              </div>

              {/* Boolean dropdowns */}
              {(["pvp", "allow-flight", "online-mode", "white-list", "hardcore"] as const).map((key) => (
                <div key={key} className="space-y-1">
                  <label className="text-xs font-pixel text-neutral-400 uppercase">{key}</label>
                  <select
                    value={properties[key] || PROPERTY_DEFAULTS[key]}
                    onChange={(e) => setProperties({ ...properties, [key]: e.target.value })}
                    className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono"
                  >
                    <option value="true">true</option>
                    <option value="false">false</option>
                  </select>
                </div>
              ))}

              {/* Numeric inputs */}
              {(["max-players", "view-distance", "simulation-distance"] as const).map((key) => (
                <div key={key} className="space-y-1">
                  <label className="text-xs font-pixel text-neutral-400 uppercase">{key}</label>
                  <input
                    type="number"
                    min={1}
                    value={properties[key] || PROPERTY_DEFAULTS[key]}
                    onChange={(e) => setProperties({ ...properties, [key]: e.target.value })}
                    className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono"
                  />
                </div>
              ))}

              {/* MOTD */}
              <div className="space-y-1 md:col-span-2">
                <label className="text-xs font-pixel text-neutral-400 uppercase">MOTD</label>
                <input
                  type="text"
                  value={properties["motd"] || ""}
                  onChange={(e) => setProperties({ ...properties, motd: e.target.value })}
                  className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono"
                />
              </div>
            </div>
          </form>
        )}

        {/* Tab 4: Players */}
        {activeTab === "players" && (
          <div className="bg-neutral-900/80 backdrop-blur-xl border border-neutral-800/80 rounded-3xl p-6 shadow-2xl space-y-6">
            <div className="flex justify-between items-center">
              <div>
                <h3 className="text-lg font-bold font-pixel text-white">CONNECTED PLAYERS</h3>
                <p className="text-xs text-neutral-400 font-pixel">{playerData.online} / {playerData.max} players online</p>
              </div>
              <button onClick={() => void loadPlayers()} className="px-4 py-2 bg-neutral-800 hover:bg-neutral-700 text-xs font-pixel rounded-xl flex items-center gap-1.5">
                <RefreshCw className="w-3.5 h-3.5" /> Refresh
              </button>
            </div>

            <div className="space-y-3">
              {playerData.players.length === 0 ? (
                <div className="p-12 text-center text-neutral-500 font-pixel">No players connected right now.</div>
              ) : (
                playerData.players.map((p) => {
                  const playerName = typeof p === "string" ? p : p.name || "";
                  return (
                    <div key={playerName} className="p-4 bg-neutral-950/80 border border-neutral-800 rounded-2xl flex items-center justify-between">
                      <span className="font-semibold text-sm text-neutral-100 font-mono">{playerName}</span>
                      <div className="flex gap-2 font-pixel">
                        <button onClick={() => handlePlayerAction("op", playerName)} className="px-3 py-1 bg-amber-500/20 hover:bg-amber-500/30 text-amber-400 rounded-lg text-xs flex items-center gap-1">
                          <Shield className="w-3 h-3" /> OP
                        </button>
                        <button onClick={() => handlePlayerAction("deop", playerName)} className="px-3 py-1 bg-neutral-700/60 hover:bg-neutral-700 text-neutral-300 rounded-lg text-xs flex items-center gap-1">
                          <ShieldOff className="w-3 h-3" /> Deop
                        </button>
                        <button onClick={() => handlePlayerAction("kick", playerName)} className="px-3 py-1 bg-orange-500/20 hover:bg-orange-500/30 text-orange-400 rounded-lg text-xs flex items-center gap-1">
                          <UserMinus className="w-3 h-3" /> Kick
                        </button>
                        <button onClick={() => handlePlayerAction("ban", playerName)} className="px-3 py-1 bg-red-500/20 hover:bg-red-500/30 text-red-400 rounded-lg text-xs flex items-center gap-1">
                          <Ban className="w-3 h-3" /> Ban
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Tab 5: Remote Tunnel */}
        {activeTab === "tunnel" && (
          <div className="bg-neutral-900/80 backdrop-blur-xl border border-neutral-800/80 rounded-3xl p-6 shadow-2xl space-y-6">
            <div className="flex justify-between items-center">
              <div>
                <h3 className="text-lg font-bold font-pixel text-white">PLAYIT.GG REMOTE TUNNEL</h3>
                <p className="text-xs text-neutral-400 font-pixel">Expose your local servers to the Internet for free.</p>
              </div>
              <button
                onClick={handleToggleTunnel}
                disabled={tunnelLoading}
                className={`px-5 py-2.5 rounded-xl font-semibold text-xs font-pixel transition-colors ${tunnelInfo.status === "running" ? "bg-red-600 hover:bg-red-500 text-white" : "bg-emerald-600 hover:bg-emerald-500 text-white"}`}
              >
                {tunnelLoading ? "Processing..." : tunnelInfo.status === "running" ? "Stop Tunnel" : "Start Tunnel"}
              </button>
            </div>

            {tunnelInfo.claimUrl && (
              <div className="p-4 bg-indigo-600/10 border border-indigo-500/20 rounded-xl font-pixel">
                <p className="text-xs text-indigo-400 font-semibold mb-1">Claim your tunnel account:</p>
                <a href={tunnelInfo.claimUrl} target="_blank" rel="noreferrer" className="text-xs text-indigo-300 underline font-mono break-all">
                  {tunnelInfo.claimUrl}
                </a>
              </div>
            )}

            <div className="bg-neutral-950 p-4 rounded-xl border border-neutral-800 font-mono text-xs text-neutral-400 h-48 overflow-y-auto whitespace-pre-wrap">
              {tunnelInfo.logs || "Tunnel agent is offline."}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
