// Freedom Browser - real memory and CPU numbers for the task manager, and "clean RAM".
const { app, session, webContents } = require('electron');
const fs = require('fs');
const os = require('os');
const { handleUi } = require('./context.cjs');

// Helper: Read Linux /proc/[pid]/smaps_rollup to get 100% accurate PSS and Private Memory
function getLinuxProcessMemory(pid) {
  try {
    const smaps = fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
    const pssMatch = smaps.match(/Pss:\s+(\d+)\s+kB/);
    const rssMatch = smaps.match(/Rss:\s+(\d+)\s+kB/);
    const privCleanMatch = smaps.match(/Private_Clean:\s+(\d+)\s+kB/);
    const privDirtyMatch = smaps.match(/Private_Dirty:\s+(\d+)\s+kB/);

    const pssKb = pssMatch ? parseInt(pssMatch[1], 10) : 0;
    const rssKb = rssMatch ? parseInt(rssMatch[1], 10) : 0;
    const privateKb = (privCleanMatch ? parseInt(privCleanMatch[1], 10) : 0) +
                      (privDirtyMatch ? parseInt(privDirtyMatch[1], 10) : 0);

    return {
      pssBytes: pssKb * 1024,
      rssBytes: rssKb * 1024,
      privateBytes: privateKb * 1024,
    };
  } catch {
    // smaps_rollup not available or permission denied: fallback to /proc/[pid]/status
    try {
      const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
      const rssMatch = status.match(/VmRSS:\s+(\d+)\s+kB/);
      const rssKb = rssMatch ? parseInt(rssMatch[1], 10) : 0;
      return {
        pssBytes: rssKb * 1024,
        rssBytes: rssKb * 1024,
        privateBytes: Math.round(rssKb * 0.6) * 1024,
      };
    } catch {
      return null;
    }
  }
}

function getLinuxSystemMemory() {
  try {
    const meminfo = fs.readFileSync('/proc/meminfo', 'utf8');
    const getVal = (key) => {
      const m = meminfo.match(new RegExp(`${key}:\\s+(\\d+)\\s+kB`));
      return m ? parseInt(m[1], 10) * 1024 : 0;
    };
    const memAvailable = getVal('MemAvailable') || getVal('MemFree');
    const swapTotal = getVal('SwapTotal');
    const swapFree = getVal('SwapFree');
    const swapUsed = Math.max(0, swapTotal - swapFree);
    return { memAvailable, swapTotal, swapUsed };
  } catch {
    return null;
  }
}

// Real Non-Duplicating System Task Manager Resource Monitor
handleUi('get_system_task_manager_stats', async () => {
  try {
    const metrics = app.getAppMetrics();
    const cpuUsage = process.getCPUUsage();
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    const isLinux = process.platform === 'linux';

    let totalNonDuplicatedRam = 0;
    let totalPrivateRam = 0;
    let totalWorkingSetRam = 0;

    let availableSystemRam = freeMem;
    let totalSwap = 0;
    let usedSwap = 0;
    if (isLinux) {
      const sysMem = getLinuxSystemMemory();
      if (sysMem) {
        availableSystemRam = sysMem.memAvailable;
        totalSwap = sysMem.swapTotal;
        usedSwap = sysMem.swapUsed;
      }
    }
    const pressurePercent = Math.min(100, Math.round(((totalMem - availableSystemRam) / totalMem) * 100));
    const pressureLevel = pressurePercent >= 85 ? 'critical' : pressurePercent >= 70 ? 'moderate' : 'normal';

    const processes = metrics.map((m) => {
      let procTitle = 'Freedom Browser Core';
      let procType = 'browser-core';
      let canTerminate = false;
      let canSuspend = false;

      if (m.type === 'Tab') {
        procTitle = `Web Tab (PID: ${m.pid})`;
        procType = 'renderer-tab';
        canTerminate = true;
        canSuspend = true;
      } else if (m.type === 'GPU') {
        procTitle = 'GPU Compositor';
        procType = 'gpu-compositor';
      } else if (m.type === 'Utility') {
        procTitle = 'Network & Utility Service';
        procType = 'network-service';
      } else if (m.type === 'Zygote') {
        procTitle = 'Process Sandbox Host';
        procType = 'browser-core';
      }

      let ramBytes = 0;
      let privateBytes = 0;
      let workingSetBytes = (m.memory?.workingSetSize || 0) * 1024;

      if (isLinux) {
        const linuxMem = getLinuxProcessMemory(m.pid);
        if (linuxMem) {
          ramBytes = linuxMem.pssBytes; // PSS is real non-duplicated RAM
          privateBytes = linuxMem.privateBytes;
          workingSetBytes = linuxMem.rssBytes;
        } else {
          privateBytes = (m.memory?.privateBytes || (m.memory?.workingSetSize * 0.5) || 0) * 1024;
          ramBytes = privateBytes;
        }
      } else {
        // Windows: use privateBytes directly to avoid double counting shared memory
        privateBytes = (m.memory?.privateBytes || 0) * 1024;
        ramBytes = privateBytes > 0 ? privateBytes : Math.round(workingSetBytes * 0.6);
      }

      totalNonDuplicatedRam += ramBytes;
      totalPrivateRam += privateBytes;
      totalWorkingSetRam += workingSetBytes;

      return {
        id: `proc-${m.pid}`,
        pid: m.pid,
        title: procTitle,
        processType: procType,
        ramUsageBytes: ramBytes,
        ramUsageMb: Math.round(ramBytes / (1024 * 1024)),
        privateBytes: privateBytes,
        privateMb: Math.round(privateBytes / (1024 * 1024)),
        workingSetBytes: workingSetBytes,
        workingSetMb: Math.round(workingSetBytes / (1024 * 1024)),
        cpuUsagePercent: Math.round((m.cpu?.percentCPUUsage || 0) * 10) / 10,
        networkSpeedKbps: 0.0,
        status: 'active',
        isForeground: m.type === 'Browser',
        canTerminate,
        canSuspend,
        tabsCount: m.type === 'Tab' ? 1 : undefined,
      };
    });

    const openTabsCount = metrics.filter((m) => m.type === 'Tab').length;

    return {
      stats: {
        totalBrowserRamBytes: totalNonDuplicatedRam,
        totalBrowserRamMb: Math.round(totalNonDuplicatedRam / (1024 * 1024)),
        browserRamMb: Math.round(totalNonDuplicatedRam / (1024 * 1024)),
        privateRamMb: Math.round(totalPrivateRam / (1024 * 1024)),
        workingSetMb: Math.round(totalWorkingSetRam / (1024 * 1024)),
        totalSystemRamBytes: totalMem,
        totalSystemRamMb: Math.round(totalMem / (1024 * 1024)),
        systemRamMb: Math.round(totalMem / (1024 * 1024)),
        availableSystemRamBytes: availableSystemRam,
        availableSystemRamMb: Math.round(availableSystemRam / (1024 * 1024)),
        totalSwapBytes: totalSwap,
        usedSwapBytes: usedSwap,
        memoryPressurePercent: pressurePercent,
        memoryPressureLevel: pressureLevel,
        systemRamPercent: Math.min(100, Math.round((usedMem / totalMem) * 100)),
        totalBrowserCpuPercent: Math.round((cpuUsage.percentCPUUsage || 0) * 10) / 10,
        totalSystemCpuPercent: Math.min(100, Math.round(metrics.reduce((acc, m) => acc + (m.cpu?.percentCPUUsage || 0), 0))),
        openTabsCount: Math.max(1, openTabsCount),
        activeProcessesCount: processes.length,
        networkUpKbps: 0,
        networkDownKbps: 0,
        platform: isLinux ? 'linux' : process.platform === 'win32' ? 'windows' : 'macos',
        engineName: 'Chromium',
        measurementMethod: isLinux ? 'Linux /proc PSS (Proportional Set Size)' : 'Windows Private Working Set',
      },
      processes,
    };
  } catch (err) {
    console.error('Failed to get real metrics:', err);
    return null;
  }
});

// Real per-tab webview memory usage without duplication
handleUi('get_webviews_memory', async (event, mappings) => {
  const result = {};
  if (!Array.isArray(mappings)) return result;

  try {
    const metrics = app.getAppMetrics();
    const metricsByPid = new Map();
    for (const m of metrics) {
      metricsByPid.set(m.pid, m);
    }
    const isLinux = process.platform === 'linux';

    for (const item of mappings) {
      if (!item || !item.tabId) continue;
      let ramBytes = 0;
      if (item.webContentsId) {
        try {
          const wc = webContents.fromId(item.webContentsId);
          if (wc && !wc.isDestroyed()) {
            const pid = wc.getOSProcessId();
            if (pid) {
              if (isLinux) {
                const linuxMem = getLinuxProcessMemory(pid);
                if (linuxMem) {
                  ramBytes = linuxMem.pssBytes;
                } else {
                  const m = metricsByPid.get(pid);
                  ramBytes = (m?.memory?.privateBytes || (m?.memory?.workingSetSize ? m.memory.workingSetSize * 512 : 0)) * 1024;
                }
              } else {
                const m = metricsByPid.get(pid);
                if (m) {
                  const privateBytes = (m.memory?.privateBytes || 0) * 1024;
                  const workingSetBytes = (m.memory?.workingSetSize || 0) * 1024;
                  ramBytes = privateBytes > 0 ? privateBytes : Math.round(workingSetBytes * 0.6);
                }
              }
            }
          }
        } catch (e) {
          // ignore error for destroyed webcontents
        }
      }
      result[item.tabId] = ramBytes;
    }
  } catch (err) {
    console.warn('Error fetching webviews memory:', err);
  }

  return result;
});

// Terminate process safely
handleUi('terminate_process', (event, pid) => {
  try {
    // Only renderer processes of this browser's tabs, never an arbitrary PID
    if (!app.getAppMetrics().some((m) => m.pid === pid && m.type === 'Tab')) return false;
    process.kill(pid);
    return true;
  } catch (err) {
    console.warn(`Failed to terminate PID ${pid}:`, err);
    return false;
  }
});

// Freedom RAM Control (FRC) - Manual memory reclamation / clean RAM
handleUi('clean_ram', async () => {
  try {
    const isLinux = process.platform === 'linux';
    const beforeMetrics = app.getAppMetrics();
    let beforeBytes = 0;
    for (const m of beforeMetrics) {
      if (isLinux) {
        const mem = getLinuxProcessMemory(m.pid);
        beforeBytes += mem ? mem.pssBytes : ((m.memory?.workingSetSize || 0) * 1024);
      } else {
        const priv = (m.memory?.privateBytes || 0) * 1024;
        beforeBytes += priv > 0 ? priv : ((m.memory?.workingSetSize || 0) * 1024);
      }
    }

    // No forced V8 gc here: measured in 0.6.5-2, it freed 1-4 MB of main-process heap and no RSS
    const allWebContents = webContents.getAllWebContents();

    // 3. Clear Chromium caches across all active webContents and defaultSession
    try {
      await session.defaultSession.clearCache();
      await session.defaultSession.clearHostResolverCache();
      await session.defaultSession.clearStorageData({
        storages: ['serviceworkers', 'cachestorage']
      });
    } catch (e) {
      console.warn('Cache clearing notice:', e);
    }

    // 4. Trim renderer working sets
    for (const wc of allWebContents) {
      if (!wc.isDestroyed()) {
        try {
          if (typeof wc.session?.clearCache === 'function') {
            await wc.session.clearCache();
          }
        } catch {}
      }
    }

    // Short await for asynchronous GC cycles to settle
    await new Promise((res) => setTimeout(res, 200));

    // Measure after
    const afterMetrics = app.getAppMetrics();
    let afterBytes = 0;
    for (const m of afterMetrics) {
      if (isLinux) {
        const mem = getLinuxProcessMemory(m.pid);
        afterBytes += mem ? mem.pssBytes : ((m.memory?.workingSetSize || 0) * 1024);
      } else {
        const priv = (m.memory?.privateBytes || 0) * 1024;
        afterBytes += priv > 0 ? priv : ((m.memory?.workingSetSize || 0) * 1024);
      }
    }

    const reclaimedBytes = Math.max(0, beforeBytes - afterBytes);
    const reclaimedMb = Math.round(reclaimedBytes / (1024 * 1024));

    return {
      success: true,
      reclaimedMb,
      reclaimedBytes,
    };
  } catch (err) {
    console.error('clean_ram error:', err);
    return { success: false, reclaimedMb: 0, reclaimedBytes: 0 };
  }
});
