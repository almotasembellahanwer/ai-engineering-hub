const identityScript = (pid) => `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}"; if ($p) { $p.CreationDate.ToUniversalTime().ToString('o') + '|' + $p.CommandLine }`;

export function createKillPid({ execFile, platform = process.platform, kill = (pid) => process.kill(pid) }) {
  return (pid) => {
    if (platform === 'win32') {
      execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
      return;
    }
    try {
      kill(pid);
    } catch {
      return;
    }
  };
}

export function createIdentifyPid({ execFile, platform = process.platform }) {
  const [file, argsFor] = platform === 'win32'
    ? ['powershell.exe', (pid) => ['-NoProfile', '-NonInteractive', '-Command', identityScript(pid)]]
    : ['ps', (pid) => ['-o', 'lstart=,command=', '-p', String(pid)]];
  return (pid) => new Promise((resolve) => {
    execFile(file, argsFor(pid), { windowsHide: true, timeout: 10000 }, (error, stdout) => {
      const text = String(stdout ?? '').trim();
      resolve(error || !text ? null : text);
    });
  });
}
