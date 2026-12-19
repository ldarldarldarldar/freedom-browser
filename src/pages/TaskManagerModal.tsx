import React, { useState, useEffect } from 'react';
import {
  X,
  Cpu,
  HardDrive,
  Activity,
  Layers,
  ArrowUpDown,
  Moon,
  Trash2,
  RefreshCw,
  Server,
  Layers2,
  ShieldAlert,
} from 'lucide-react';
import { ProcessMetric, SystemStats } from '../taskmanager/types';
import { BrowserTab } from '../browser/types';
import { nativeBridge } from '../services/nativeBridge';
import { useTranslation } from '../i18n';

interface TaskManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  tabs: BrowserTab[];
  onTerminateTab: (tabId: string) => void;
  onReloadTab: (tabId: string) => void;
  onSuspendTab: (tabId: string) => void;
}

export const TaskManagerModal: React.FC<TaskManagerModalProps> = ({
  isOpen,
  onClose,
  tabs,
  onTerminateTab,
  onReloadTab,
  onSuspendTab,
}) => {
  const { t } = useTranslation();
  const [stats, setStats] = useState<SystemStats | null>(null);
  const [processes, setProcesses] = useState<ProcessMetric[]>([]);
  const [selectedProcessId, setSelectedProcessId] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<'ram' | 'cpu' | 'workingset'>('ram');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Poll real system metrics strictly while modal is open
  const fetchMetrics = async () => {
    try {
      const data = await nativeBridge.getSystemMetrics(tabs.length);
      if (data) {
        setStats(data.stats);
        setProcesses(data.processes || []);
      }
    } catch (err) {
      console.error('Failed to fetch task manager metrics:', err);
    }
  };

  useEffect(() => {
    if (!isOpen) return;

    fetchMetrics();
    // Poll every 3 seconds to keep task manager lightweight and avoid CPU overhead
    const interval = setInterval(fetchMetrics, 3000);
    return () => clearInterval(interval);
  }, [isOpen, tabs.length]);

  if (!isOpen) return null;

  // Sorting logic
  const sortedProcesses = [...processes].sort((a, b) => {
    let diff = 0;
    if (sortBy === 'ram') diff = a.ramUsageBytes - b.ramUsageBytes;
    else if (sortBy === 'workingset') diff = (a.workingSetBytes || a.ramUsageBytes) - (b.workingSetBytes || b.ramUsageBytes);
    else if (sortBy === 'cpu') diff = a.cpuUsagePercent - b.cpuUsagePercent;

    return sortOrder === 'desc' ? -diff : diff;
  });

  const selectedProcess = processes.find((p) => p.id === selectedProcessId);

  const toggleSort = (column: 'ram' | 'cpu' | 'workingset') => {
    if (sortBy === column) {
      setSortOrder(sortOrder === 'desc' ? 'asc' : 'desc');
    } else {
      setSortBy(column);
      setSortOrder('desc');
    }
  };

  const formatBytes = (bytes: number) => {
    if (bytes >= 1024 * 1024 * 1024) {
      return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const getProcessIcon = (type: string) => {
    switch (type) {
      case 'gpu-compositor':
        return <Cpu className="w-3.5 h-3.5 text-purple-400" />;
      case 'renderer-tab':
        return <Layers className="w-3.5 h-3.5 text-sky-400" />;
      case 'network-service':
        return <Activity className="w-3.5 h-3.5 text-amber-400" />;
      default:
        return <Server className="w-3.5 h-3.5 text-neutral-400" />;
    }
  };

  const getProcessLabel = (type: string) => {
    switch (type) {
      case 'gpu-compositor':
        return t('taskmgr.typeGpu');
      case 'renderer-tab':
        return t('taskmgr.typeRenderer');
      case 'network-service':
        return t('taskmgr.typeNetwork');
      default:
        return t('taskmgr.typeEngine');
    }
  };

  const handleEndProcess = async () => {
    if (!selectedProcess) return;

    if (selectedProcess.canTerminate) {
      if ((window as any).electronAPI?.terminateProcess) {
        await (window as any).electronAPI.terminateProcess(selectedProcess.pid);
      }
      if (selectedProcess.tabId) {
        onTerminateTab(selectedProcess.tabId);
      }
      setSelectedProcessId(null);
      await fetchMetrics();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
      <div
        id="freedom-task-manager-dialog"
        className="w-full max-w-4xl bg-[var(--fb-surface)]/98 backdrop-blur-3xl border border-white/10 rounded-2xl shadow-[0_25px_80px_rgba(0,0,0,0.85)] overflow-hidden flex flex-col max-h-[85vh] text-neutral-200 font-sans"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 bg-[var(--fb-bg)] border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <Activity className="w-5 h-5 text-neutral-400" />
            <div>
              <h2 className="text-sm font-semibold text-white tracking-wide">
                {t('taskmgr.title')}
              </h2>
              <span className="text-[10px] text-neutral-400 font-mono">
                {stats?.measurementMethod || t('taskmgr.accounting')} • {t('taskmgr.osProcessTree', { engine: stats?.engineName || 'Chromium' })}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                setIsRefreshing(true);
                await fetchMetrics();
                setIsRefreshing(false);
              }}
              className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
              title={t('taskmgr.refreshTooltip')}
            >
              <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Global Overview Bar */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-4 bg-black/20 border-b border-white/[0.08] text-xs font-mono">
          <div className="p-3.5 rounded-2xl bg-white/[0.025] border border-white/[0.07]">
            <div className="text-[10px] text-neutral-400 uppercase tracking-wider flex items-center gap-1.5">
              <HardDrive className="w-3.5 h-3.5 text-neutral-400" />
              <span>{t('taskmgr.physicalRam')}</span>
            </div>
            <div className="text-lg font-bold text-white mt-0.5">
              {stats ? `${stats.totalBrowserRamMb} MB` : '...'}
            </div>
            <div className="text-[10px] text-neutral-400 flex items-center gap-1">
              <span>{stats?.privateRamMb ? t('taskmgr.private', { amount: stats.privateRamMb }) : t('taskmgr.proportional')}</span>
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-white/[0.03] border border-white/[0.06]">
            <div className="text-[10px] text-neutral-400 uppercase tracking-wider flex items-center gap-1.5">
              <Layers2 className="w-3.5 h-3.5 text-purple-400" />
              <span>{t('taskmgr.workingSet')}</span>
            </div>
            <div className="text-lg font-bold text-neutral-300 mt-0.5">
              {stats?.workingSetMb ? `${stats.workingSetMb} MB` : (stats ? formatBytes(stats.totalBrowserRamBytes * 1.6) : '...')}
            </div>
            <div className="text-[10px] text-neutral-400">
              {t('taskmgr.sharedPages')}
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-white/[0.03] border border-white/[0.06]">
            <div className="text-[10px] text-neutral-400 uppercase tracking-wider flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-neutral-400" />
              <span>{t('taskmgr.browserCpu')}</span>
            </div>
            <div className="text-lg font-bold text-neutral-100 mt-0.5">
              {stats ? `${stats.totalBrowserCpuPercent}%` : '0.5%'}
            </div>
            <div className="text-[10px] text-neutral-400">
              {t('taskmgr.activeProcesses', { count: processes.length })}
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-white/[0.03] border border-white/[0.06]">
            <div className="text-[10px] text-neutral-400 uppercase tracking-wider flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-sky-400" />
              <span>{t('taskmgr.tabsOpen')}</span>
            </div>
            <div className="text-lg font-bold text-white mt-0.5">
              {tabs.length}
            </div>
            <div className="text-[10px] text-neutral-400">
              {t('taskmgr.hibernatedCount', { count: tabs.filter((t) => t.isSuspended).length })}
            </div>
          </div>
        </div>

        {/* Process Table */}
        <div className="flex-1 overflow-y-auto no-scrollbar">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 bg-neutral-950 text-neutral-400 border-b border-white/10 font-mono text-[11px]">
              <tr>
                <th className="py-2.5 px-3 font-medium">{t('taskmgr.thProcess')}</th>
                <th className="py-2.5 px-2 font-medium">{t('taskmgr.thType')}</th>
                <th className="py-2.5 px-2 font-medium">{t('taskmgr.thPid')}</th>
                <th
                  className="py-2.5 px-3 font-medium cursor-pointer hover:text-white"
                  onClick={() => toggleSort('ram')}
                  title="Unique physical memory (Private/PSS)"
                >
                  <div className="flex items-center gap-1">
                    <span>{t('taskmgr.thRam')}</span>
                    <ArrowUpDown className="w-3 h-3 text-neutral-400" />
                  </div>
                </th>
                <th
                  className="py-2.5 px-3 font-medium cursor-pointer hover:text-white"
                  onClick={() => toggleSort('workingset')}
                  title="Total mapped virtual and shared memory"
                >
                  <div className="flex items-center gap-1">
                    <span>{t('taskmgr.thWorkingSet')}</span>
                    <ArrowUpDown className="w-3 h-3 text-neutral-400" />
                  </div>
                </th>
                <th
                  className="py-2.5 px-3 font-medium cursor-pointer hover:text-white"
                  onClick={() => toggleSort('cpu')}
                >
                  <div className="flex items-center gap-1">
                    <span>{t('taskmgr.thCpu')}</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </div>
                </th>
                <th className="py-2.5 px-3 font-medium text-right">{t('taskmgr.thStatus')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 font-mono text-neutral-300">
              {sortedProcesses.map((proc) => {
                const isSelected = selectedProcessId === proc.id;

                return (
                  <tr
                    key={proc.id}
                    onClick={() => setSelectedProcessId(proc.id)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-white/[0.08] text-white'
                        : 'hover:bg-white/[0.04]'
                    }`}
                  >
                    <td className="py-2 px-3 flex items-center gap-2">
                      <div className="p-1 rounded bg-white/[0.05] shrink-0">
                        {getProcessIcon(proc.processType)}
                      </div>
                      <span className="font-sans font-medium truncate max-w-xs text-neutral-200">
                        {proc.title}
                      </span>
                    </td>
                    <td className="py-2 px-2 text-[11px] text-neutral-400">
                      {getProcessLabel(proc.processType)}
                    </td>
                    <td className="py-2 px-2 text-[11px] text-neutral-500">
                      {proc.pid}
                    </td>
                    <td className="py-2 px-3 font-semibold text-neutral-100">
                      {formatBytes(proc.ramUsageBytes)}
                    </td>
                    <td className="py-2 px-3 text-neutral-400">
                      {formatBytes(proc.workingSetBytes || proc.ramUsageBytes)}
                    </td>
                    <td className="py-2 px-3">
                      <span
                        className={
                          proc.cpuUsagePercent > 10
                            ? 'text-rose-400 font-bold'
                            : proc.cpuUsagePercent > 0
                            ? 'text-emerald-400'
                            : 'text-neutral-500'
                        }
                      >
                        {proc.cpuUsagePercent}%
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right">
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                        {t('taskmgr.statusActive')}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Footer with Controls */}
        <div className="px-6 py-3.5 bg-[var(--fb-bg)] border-t border-white/[0.08] flex items-center justify-between">
          <div className="text-neutral-400 text-xs">
            {selectedProcess ? (
              <span>
                {t('taskmgr.selected', { title: selectedProcess.title, pid: selectedProcess.pid })}
              </span>
            ) : (
              <span>{t('taskmgr.selectProcess')}</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {selectedProcess && selectedProcess.processType === 'renderer-tab' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedProcess.tabId) onReloadTab(selectedProcess.tabId);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/10 text-neutral-200 hover:text-white flex items-center gap-1.5 transition-colors text-xs font-medium cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{t('taskmgr.reloadPage')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (selectedProcess.tabId) onSuspendTab(selectedProcess.tabId);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-[var(--fb-accent)] hover:bg-[var(--fb-accent-strong)] border border-transparent text-[var(--fb-on-accent)] flex items-center gap-1.5 transition-colors text-xs font-medium cursor-pointer"
                  title="Suspend tab to instantly reclaim RAM"
                >
                  <Moon className="w-3.5 h-3.5" />
                  <span>{t('taskmgr.suspendRam')}</span>
                </button>
              </>
            )}

            {selectedProcess && selectedProcess.canTerminate && (
              <button
                type="button"
                onClick={handleEndProcess}
                className="px-3.5 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 flex items-center gap-1.5 transition-colors text-xs font-medium cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{t('taskmgr.endProcess')}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
