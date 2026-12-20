"use client";

import { useEffect, useState, useCallback, use } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Folder,
  FolderPlus,
  HardDrive,
  Sliders,
  Users,
  Globe,
  ArrowLeft,
  Upload,
  Download,
  Trash2,
  Shield,
  ShieldOff,
  UserMinus,
  Ban,
  Map,
  ExternalLink,
  RotateCcw,
  RefreshCw,
  AlertTriangle,
  FileText,
  X,
  Plus,
  CheckCircle2,
  CornerLeftUp
} from "lucide-react";
import RotatingBackground from "../../../components/RotatingBackground";

interface ServerDetail {
  id: number;
  name: string;
  type: string;
  port: number;
  mapPort?: number;
  connectAddress?: string | null;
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

interface WorldItem {
  name: string;
  isActive: boolean;
  size: number;
  dimensions: string[];
  updatedAt: string;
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

const EDITABLE_EXTS = [
  ".properties",
  ".yml",
  ".yaml",
  ".toml",
  ".json",
  ".conf",
  ".txt",
  ".cfg",
  ".log",
  ".sh",
  ".mcmeta",
  ".md"
];

function isEditableFile(fileName: string) {
  const lower = fileName.toLowerCase();
  return EDITABLE_EXTS.some((ext) => lower.endsWith(ext));
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export default function ServerSettings({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();

  const [activeTab, setActiveTab] = useState<"files" | "backups" | "config" | "players" | "map" | "tunnel">("files");
  const [server, setServer] = useState<ServerDetail | null>(null);
  const [actionError, setActionError] = useState("");
  const [actionSuccess, setActionSuccess] = useState("");

  // Files state
  const [files, setFiles] = useState<FileItem[]>([]);
  const [currentPath, setCurrentPath] = useState("");
  const [uploading, setUploading] = useState(false);
  const [editorFile, setEditorFile] = useState<{ path: string; content: string } | null>(null);
  const [savingEditor, setSavingEditor] = useState(false);

  // Backups & Worlds state
  const [backups, setBackups] = useState<BackupItem[]>([]);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState<string | null>(null);
  const [activeWorld, setActiveWorld] = useState("world");
  const [worlds, setWorlds] = useState<WorldItem[]>([]);
  const [newWorldName, setNewWorldName] = useState("");
  const [newWorldSeed, setNewWorldSeed] = useState("");
  const [worldBusy, setWorldBusy] = useState(false);

  // Config state
  const [properties, setProperties] = useState<Record<string, string>>({});
  const [connectAddress, setConnectAddress] = useState("");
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
      const normalized = pathStr.replace(/^\/+|\/+$/g, "");
      const res = await fetch(`/api/servers/${id}/files?path=${encodeURIComponent(normalized)}`);
      if (res.status === 401) {
        router.push("/login");
        return;
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load files");
      setFiles(Array.isArray(data) ? data : []);
      setCurrentPath(normalized);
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

  const loadWorlds = useCallback(async () => {
    try {
      const res = await fetch(`/api/servers/${id}/worlds`);
      if (!res.ok) return;
      const data = await res.json();
      if (data && Array.isArray(data.worlds)) {
        setActiveWorld(data.activeWorld || "world");
        setWorlds(data.worlds);
      }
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
        if (active && data && !data.error) {
          setServer(data);
          setConnectAddress(data.connectAddress || "");
        }
      } catch {}

      if (!active) return;
      await Promise.all([
        loadFiles(""),
        loadBackups(),
        loadWorlds(),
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
  }, [id, router, loadFiles, loadBackups, loadWorlds, loadProperties, loadPlayers, loadMapStatus, loadTunnel]);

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

  const handleCreateFolder = async () => {
    const folderName = prompt("New folder name:");
    if (!folderName || !folderName.trim()) return;
    setActionError("");
    try {
      const dirPath = currentPath ? `${currentPath}/${folderName.trim()}` : folderName.trim();
      const res = await fetch(`/api/servers/${id}/files/mkdir`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dirPath })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create folder");
      await loadFiles(currentPath);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Failed to create folder");
    }
  };

  const handleOpenEditor = async (fileName: string) => {
    setActionError("");
    const relPath = currentPath ? `${currentPath}/${fileName}` : fileName;
    try {
      const res = await fetch(`/api/servers/${id}/files/content?path=${encodeURIComponent(relPath)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Cannot open file");
      setEditorFile({ path: relPath, content: data.content });
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Cannot open file");
    }
  };

  const handleSaveEditor = async () => {
    if (!editorFile) return;
    setSavingEditor(true);
    setActionError("");
    setActionSuccess("");
    try {
      const res = await fetch(`/api/servers/${id}/files/content`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filePath: editorFile.path, content: editorFile.content })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save file");
      setActionSuccess(`Saved ${editorFile.path}`);
      setEditorFile(null);
      await loadFiles(currentPath);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Failed to save file");
    }
    setSavingEditor(false);
  };

  const handleDeleteFile = async (item: FileItem) => {
    const label = item.isDirectory ? `folder "${item.name}" and ALL its contents` : `file "${item.name}"`;
    if (!confirm(`Delete ${label}?`)) return;
    setActionError("");
    try {
      const relPath = currentPath ? `${currentPath}/${item.name}` : item.name;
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

  const handleGoUp = () => {
    if (!currentPath) return;
    const parts = currentPath.split("/").filter(Boolean);
    parts.pop();
    void loadFiles(parts.join("/"));
  };

  // ---------------- WORLDS HANDLERS ----------------
  const handleCreateWorld = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWorldName.trim()) return;
    if (
      !confirm(
        `Generate new world "${newWorldName.trim()}" and switch to it? Existing worlds will NOT be deleted, and the server will restart if running.`
      )
    ) {
      return;
    }
    setWorldBusy(true);
    setActionError("");
    setActionSuccess("");
    try {
      const res = await fetch(`/api/servers/${id}/worlds/create`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          worldName: newWorldName.trim(),
          seed: newWorldSeed.trim(),
          activateNow: true
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create world");
      setNewWorldName("");
      setNewWorldSeed("");
      setActionSuccess(
        data.restarted
          ? `World "${data.worldName}" created and activated. Server is restarting to generate it.`
          : `World "${data.worldName}" configured as active. Start the server to generate it.`
      );
      await Promise.all([loadWorlds(), loadProperties()]);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Failed to create world");
    }
    setWorldBusy(false);
  };

  const handleSwitchWorld = async (worldName: string) => {
    if (!confirm(`Switch active world to "${worldName}"? The server will restart if currently online.`)) return;
    setWorldBusy(true);
    setActionError("");
    setActionSuccess("");
    try {
      const res = await fetch(`/api/servers/${id}/worlds/switch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ worldName })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to switch world");
      setActionSuccess(
        data.restarted
          ? `Switched to world "${data.activeWorld}" and restarting server.`
          : `Active world set to "${data.activeWorld}".`
      );
      await Promise.all([loadWorlds(), loadProperties()]);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Failed to switch world");
    }
    setWorldBusy(false);
  };

  const handleDeleteWorld = async (world: WorldItem) => {
    const promptMsg = world.isActive
      ? `DELETE ACTIVE WORLD "${world.name}" (including ${world.dimensions.join(", ")})? The server will stop, delete the world files, and regenerate a fresh world keeping all mods & config.`
      : `Permanently DELETE world "${world.name}" (${world.dimensions.join(", ")})? This cannot be undone unless you have a backup.`;
    if (!confirm(promptMsg)) return;

    setWorldBusy(true);
    setActionError("");
    setActionSuccess("");
    try {
      const res = await fetch(`/api/servers/${id}/worlds/delete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          worldName: world.name,
          regenerateIfActive: world.isActive
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to delete world");
      setActionSuccess(
        data.wasActive && data.restarted
          ? `World "${data.deleted}" deleted and server is regenerating a fresh world.`
          : `World "${data.deleted}" deleted successfully.`
      );
      await loadWorlds();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Failed to delete world");
    }
    setWorldBusy(false);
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
      await Promise.all([loadProperties(), loadWorlds()]);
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
      const [propsRes, addrRes] = await Promise.all([
        fetch(`/api/servers/${id}/config/properties`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ properties })
        }),
        fetch(`/api/servers/${id}/address`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ connectAddress })
        })
      ]);
      const data = await propsRes.json();
      if (!propsRes.ok) throw new Error(data.error || "Failed to save settings.");
      const addrData = await addrRes.json();
      if (!addrRes.ok) throw new Error(addrData.error || "Failed to save domain.");
      setServer((prev) => (prev ? { ...prev, connectAddress: addrData.connectAddress } : prev));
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
  const pathSegments = currentPath ? currentPath.split("/").filter(Boolean) : [];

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
          <div className="mb-4 p-3 bg-red-500/15 border border-red-500/30 text-red-300 rounded-xl text-xs font-pixel flex justify-between items-center">
            <span>{actionError}</span>
            <button onClick={() => setActionError("")}><X className="w-4 h-4" /></button>
          </div>
        )}
        {actionSuccess && (
          <div className="mb-4 p-3 bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 rounded-xl text-xs font-pixel flex justify-between items-center">
            <span>{actionSuccess}</span>
            <button onClick={() => setActionSuccess("")}><X className="w-4 h-4" /></button>
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="flex gap-2 border-b border-neutral-800/80 mb-8 overflow-x-auto pb-2 font-pixel">
          <button
            onClick={() => setActiveTab("files")}
            className={`flex items-center gap-2 px-5 py-3 rounded-2xl font-medium text-xs transition-colors ${activeTab === "files" ? "bg-indigo-600 text-white shadow-lg shadow-indigo-950/50" : "bg-neutral-900/80 text-neutral-400 hover:text-white backdrop-blur-md"}`}
          >
            <Folder className="w-4 h-4" /> Files &amp; Mods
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
            onClick={() => {
              setActiveTab("backups");
              void Promise.all([loadBackups(), loadWorlds()]);
            }}
            className={`flex items-center gap-2 px-5 py-3 rounded-2xl font-medium text-xs transition-colors ${activeTab === "backups" ? "bg-indigo-600 text-white shadow-lg shadow-indigo-950/50" : "bg-neutral-900/80 text-neutral-400 hover:text-white backdrop-blur-md"}`}
          >
            <HardDrive className="w-4 h-4" /> Backups &amp; Worlds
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
                  <strong className="text-neutral-200">Dynmap</strong> in the <span className="text-indigo-300">Files &amp; Mods</span> tab
                  (configured to listen on port <code className="font-mono text-indigo-300">8123</code> inside Docker), ensure the container maps port{" "}
                  <code className="font-mono text-indigo-300">{mapStatus.mapPort}:8123</code>, and restart the server.
                </p>
              </div>
            )}
          </div>
        )}

        {/* Tab 1: Full File Explorer & Mods */}
        {activeTab === "files" && (
          <div className="bg-neutral-900/80 backdrop-blur-xl border border-neutral-800/80 rounded-3xl overflow-hidden shadow-2xl">
            <div className="p-5 border-b border-neutral-800 flex flex-wrap justify-between items-center gap-3 bg-neutral-900/50">
              <div className="flex flex-wrap gap-2">
                {[
                  { label: "Root", path: "" },
                  { label: `World (${activeWorld})`, path: activeWorld },
                  { label: "Mods", path: "mods" },
                  { label: "Plugins", path: "plugins" },
                  { label: "Config", path: "config" }
                ].map((shortcut) => (
                  <button
                    key={shortcut.label}
                    onClick={() => void loadFiles(shortcut.path)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-pixel ${
                      currentPath === shortcut.path
                        ? "bg-indigo-600 text-white"
                        : "bg-neutral-800/80 text-neutral-400 hover:bg-neutral-700 hover:text-white"
                    }`}
                  >
                    {shortcut.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleCreateFolder}
                  className="bg-neutral-800 hover:bg-neutral-700 text-neutral-200 px-3.5 py-2 rounded-xl text-xs font-pixel flex items-center gap-1.5 transition-colors"
                >
                  <FolderPlus className="w-4 h-4" /> New Folder
                </button>
                <label className="cursor-pointer bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 rounded-xl text-xs font-pixel font-semibold flex items-center gap-2 transition-colors">
                  <Upload className="w-4 h-4" /> {uploading ? "Uploading..." : "Upload File"}
                  <input type="file" className="hidden" onChange={handleUpload} disabled={uploading} />
                </label>
              </div>
            </div>

            {/* Breadcrumb Path Bar */}
            <div className="px-5 py-2.5 bg-neutral-950/70 border-b border-neutral-800/80 flex items-center gap-2 text-xs font-mono text-neutral-400 overflow-x-auto">
              <button onClick={() => void loadFiles("")} className="hover:text-white text-indigo-300">
                /
              </button>
              {pathSegments.map((seg, idx) => {
                const target = pathSegments.slice(0, idx + 1).join("/");
                return (
                  <span key={target} className="flex items-center gap-2">
                    <span className="text-neutral-600">/</span>
                    <button onClick={() => void loadFiles(target)} className="hover:text-white text-neutral-200">
                      {seg}
                    </button>
                  </span>
                );
              })}
              {currentPath && (
                <button
                  onClick={handleGoUp}
                  className="ml-auto flex items-center gap-1 px-2.5 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-300 font-pixel text-[11px]"
                >
                  <CornerLeftUp className="w-3.5 h-3.5" /> Up
                </button>
              )}
            </div>

            <div className="divide-y divide-neutral-800 max-h-[540px] overflow-y-auto">
              {files.length === 0 ? (
                <div className="p-12 text-center text-neutral-500 font-pixel">Folder is empty.</div>
              ) : (
                files.map((f) => {
                  const relPath = currentPath ? `${currentPath}/${f.name}` : f.name;
                  return (
                    <div key={f.name} className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-neutral-800/50 transition-colors">
                      {f.isDirectory ? (
                        <button
                          onClick={() => void loadFiles(relPath)}
                          className="font-medium text-sm text-indigo-300 hover:text-indigo-200 flex items-center gap-2 text-left"
                        >
                          <span>📁</span>
                          <span>{f.name}</span>
                        </button>
                      ) : (
                        <div className="flex items-center gap-3 min-w-0">
                          <span className={`font-medium text-sm truncate ${f.name.endsWith(".disabled") ? "text-neutral-500 line-through" : "text-neutral-200"}`}>
                            📄 {f.name}
                          </span>
                          <span className="text-[11px] font-mono text-neutral-500 shrink-0">{formatBytes(f.size)}</span>
                        </div>
                      )}

                      <div className="flex items-center gap-2 font-pixel shrink-0">
                        {!f.isDirectory && isEditableFile(f.name) && (
                          <button
                            onClick={() => void handleOpenEditor(f.name)}
                            className="px-2.5 py-1 rounded-lg text-xs bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 flex items-center gap-1"
                            title="Edit text file"
                          >
                            <FileText className="w-3.5 h-3.5" /> Edit
                          </button>
                        )}
                        {!f.isDirectory && (f.name.endsWith(".jar") || f.name.endsWith(".disabled")) && (
                          <button
                            onClick={() => void handleToggleFile(f.name)}
                            className={`px-2.5 py-1 rounded-lg text-xs ${f.name.endsWith(".disabled") ? "bg-emerald-500/20 text-emerald-400" : "bg-amber-500/20 text-amber-400"}`}
                          >
                            {f.name.endsWith(".disabled") ? "Enable" : "Disable"}
                          </button>
                        )}
                        {!f.isDirectory && (
                          <a
                            href={`/api/servers/${id}/files/download?path=${encodeURIComponent(relPath)}`}
                            className="p-1.5 text-neutral-400 hover:text-cyan-300 rounded-lg hover:bg-cyan-500/10"
                            title="Download file"
                          >
                            <Download className="w-4 h-4" />
                          </a>
                        )}
                        <button
                          onClick={() => void handleDeleteFile(f)}
                          className="p-1.5 text-red-400 hover:text-red-300 rounded-lg hover:bg-red-500/10"
                          title={f.isDirectory ? "Delete folder" : "Delete file"}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Tab 2: Backups & Worlds */}
        {activeTab === "backups" && (
          <div className="space-y-6">
            {/* World Manager Section */}
            <div className="bg-neutral-900/80 backdrop-blur-xl border border-neutral-800/80 rounded-3xl p-6 shadow-2xl space-y-6">
              <div>
                <h3 className="text-lg font-bold font-pixel text-white flex items-center gap-2">
                  <Globe className="w-5 h-5 text-emerald-400" /> WORLD MANAGER (MULTIPLE WORLDS IN THIS SERVER)
                </h3>
                <p className="text-xs text-neutral-400 font-pixel">
                  Generate new worlds without deleting existing ones, switch active worlds, or delete/reset any world while keeping all mods &amp; config.
                </p>
              </div>

              {/* Create New World Form */}
              <form onSubmit={handleCreateWorld} className="grid grid-cols-1 md:grid-cols-3 gap-3 p-4 bg-neutral-950/80 border border-neutral-800 rounded-2xl">
                <input
                  type="text"
                  required
                  value={newWorldName}
                  onChange={(e) => setNewWorldName(e.target.value)}
                  placeholder="New world name (e.g. season_2)"
                  pattern="[A-Za-z0-9_-]{1,40}"
                  title="Letters, numbers, _ or - (max 40 chars)"
                  className="bg-neutral-900 border border-neutral-800 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-emerald-500 font-mono"
                />
                <input
                  type="text"
                  value={newWorldSeed}
                  onChange={(e) => setNewWorldSeed(e.target.value)}
                  placeholder="Optional seed (leave blank for random)"
                  className="bg-neutral-900 border border-neutral-800 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-emerald-500 font-mono"
                />
                <button
                  type="submit"
                  disabled={worldBusy}
                  className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-pixel font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                >
                  <Plus className="w-4 h-4" /> {worldBusy ? "Working..." : "Generate New World"}
                </button>
              </form>

              {/* Worlds List */}
              <div className="space-y-3">
                {worlds.length === 0 ? (
                  <div className="p-8 text-center text-neutral-500 font-pixel">No worlds detected yet in this server folder.</div>
                ) : (
                  worlds.map((w) => (
                    <div key={w.name} className="p-4 bg-neutral-950/80 border border-neutral-800 rounded-2xl flex flex-wrap justify-between items-center gap-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="font-mono text-sm font-semibold text-white">{w.name}</h4>
                          {w.isActive && (
                            <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 text-[10px] font-pixel flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" /> ACTIVE
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-neutral-500 font-mono mt-1">
                          {formatBytes(w.size)} • Folders: {w.dimensions.join(", ")}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 font-pixel">
                        <button
                          onClick={() => {
                            setActiveTab("files");
                            void loadFiles(w.name);
                          }}
                          className="px-3 py-1.5 bg-neutral-800 hover:bg-neutral-700 text-neutral-200 rounded-xl text-xs flex items-center gap-1.5"
                          title="Browse world files"
                        >
                          <Folder className="w-3.5 h-3.5" /> Files
                        </button>
                        {!w.isActive && (
                          <button
                            onClick={() => void handleSwitchWorld(w.name)}
                            disabled={worldBusy}
                            className="px-3 py-1.5 bg-indigo-600/25 hover:bg-indigo-600/40 text-indigo-300 rounded-xl text-xs disabled:opacity-50"
                          >
                            Use World
                          </button>
                        )}
                        <button
                          onClick={() => void handleDeleteWorld(w)}
                          disabled={worldBusy}
                          className="px-3 py-1.5 bg-red-500/15 hover:bg-red-500/25 text-red-400 rounded-xl text-xs flex items-center gap-1 disabled:opacity-50"
                          title={w.isActive ? "Delete and regenerate active world" : "Delete world"}
                        >
                          <Trash2 className="w-3.5 h-3.5" /> {w.isActive ? "Reset" : "Delete"}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Backups Section */}
            <div className="bg-neutral-900/80 backdrop-blur-xl border border-neutral-800/80 rounded-3xl p-6 shadow-2xl space-y-6">
              <div className="flex justify-between items-center">
                <div>
                  <h3 className="text-lg font-bold font-pixel text-white">WORLD &amp; SERVER BACKUPS</h3>
                  <p className="text-xs text-neutral-400 font-pixel">Create, download, restore, or delete compressed .zip archives of your server data.</p>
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
                          {formatBytes(b.size)} • {new Date(b.createdAt).toLocaleString()}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <a
                          href={`/api/servers/${id}/backups/download?fileName=${encodeURIComponent(b.name)}`}
                          className="p-2 text-cyan-400 hover:bg-cyan-500/10 rounded-xl"
                          title="Download backup"
                        >
                          <Download className="w-4 h-4" />
                        </a>
                        <button
                          onClick={() => void handleRestoreBackup(b.name)}
                          disabled={restoringBackup !== null || creatingBackup}
                          className="px-3 py-1.5 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 rounded-xl text-xs font-pixel flex items-center gap-1.5 disabled:opacity-50"
                          title="Restore this backup"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          {restoringBackup === b.name ? "Restoring..." : "Restore"}
                        </button>
                        <button
                          onClick={() => void handleDeleteBackup(b.name)}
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

              {/* Public Connect Domain */}
              <div className="space-y-1 md:col-span-2">
                <label className="text-xs font-pixel text-neutral-400 uppercase">CONNECT DOMAIN (DISPLAYED IN DASHBOARD)</label>
                <input
                  type="text"
                  value={connectAddress}
                  onChange={(e) => setConnectAddress(e.target.value)}
                  placeholder="e.g. integrated.chuychan.dev or chuychan.dev"
                  className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-4 py-2.5 text-xs text-emerald-400 placeholder-neutral-600 focus:outline-none focus:border-indigo-500 font-mono"
                />
              </div>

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

        {/* Inline Text File Editor Modal */}
        {editorFile && (
          <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-6">
            <div className="bg-neutral-900 border border-neutral-800 w-full max-w-4xl rounded-3xl p-6 shadow-2xl flex flex-col max-h-[85vh]">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-lg font-bold font-pixel text-indigo-400 flex items-center gap-2">
                    <FileText className="w-5 h-5" /> EDIT FILE
                  </h2>
                  <p className="text-xs font-mono text-neutral-400">{editorFile.path}</p>
                </div>
                <button onClick={() => setEditorFile(null)} className="text-neutral-400 hover:text-white">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <textarea
                value={editorFile.content}
                onChange={(e) => setEditorFile({ ...editorFile, content: e.target.value })}
                spellCheck={false}
                className="flex-1 min-h-[380px] w-full bg-neutral-950 border border-neutral-800 rounded-2xl p-4 font-mono text-xs text-neutral-200 focus:outline-none focus:border-indigo-500 resize-none"
              />
              <div className="flex justify-end gap-3 mt-4 font-pixel">
                <button
                  onClick={() => setEditorFile(null)}
                  className="px-4 py-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-300 text-xs"
                >
                  Cancel
                </button>
                <button
                  onClick={() => void handleSaveEditor()}
                  disabled={savingEditor}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {savingEditor ? "Saving..." : "Save File"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
